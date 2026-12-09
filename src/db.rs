use crate::{
    crypto::{Crypto, SafeResult, random_token, token_hash},
    model::*,
};
use serde_json::{Value, json};
use sqlx::{AnyPool, Row, any::AnyPoolOptions};
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

#[derive(Clone)]
pub struct Db {
    pub pool: AnyPool,
    pub crypto: Crypto,
    pub writer: Arc<Mutex<()>>,
}
pub struct Identity {
    pub hash: String,
    pub role: String,
}
pub fn sqlite_url(path: &std::path::Path) -> String {
    // canonicalize() adds \\?\ on Windows. A raw '?' corrupts URL parsing and
    // raw drive-letter ':' is parsed as a URL authority/port by AnyConnectOptions.
    let value = path.to_string_lossy();
    let value = value
        .strip_prefix(r"\\?\")
        .unwrap_or(&value)
        .replace('\\', "/");
    format!(
        "sqlite://{}?mode=rwc",
        percent_encoding::utf8_percent_encode(&value, percent_encoding::NON_ALPHANUMERIC)
    )
}

impl Db {
    pub async fn connect(url: &str, crypto: Crypto, initialize: bool) -> SafeResult<Self> {
        sqlx::any::install_default_drivers();
        let pool = AnyPoolOptions::new()
            .max_connections(if url.starts_with("sqlite:") { 1 } else { 3 })
            .connect(url)
            .await
            .map_err(|_| "Database connection failed")?;
        let db = Self {
            pool,
            crypto,
            writer: Arc::new(Mutex::new(())),
        };
        if url.starts_with("sqlite:") {
            sqlx::query("PRAGMA foreign_keys=ON")
                .execute(&db.pool)
                .await
                .map_err(|_| "Database configuration failed")?;
            sqlx::query("PRAGMA busy_timeout=10000")
                .execute(&db.pool)
                .await
                .map_err(|_| "Database configuration failed")?;
        }
        if initialize {
            db.initialize().await?;
        }
        sqlx::query("SELECT revision FROM ms_mega_clock WHERE id=1")
            .fetch_one(&db.pool)
            .await
            .map_err(
                |_| "New database schema missing; initialize only the intended NEW database",
            )?;
        Ok(db)
    }
    pub async fn initialize(&self) -> SafeResult<()> {
        let statements = [
            "CREATE TABLE IF NOT EXISTS ms_mega_clock(id BIGINT PRIMARY KEY, revision BIGINT NOT NULL)",
            "INSERT INTO ms_mega_clock(id,revision) VALUES(1,0) ON CONFLICT(id) DO NOTHING",
            "CREATE TABLE IF NOT EXISTS ms_mega_vault(id BIGINT PRIMARY KEY,payload TEXT NOT NULL)",
            "CREATE TABLE IF NOT EXISTS ms_mega_auth(hash TEXT PRIMARY KEY,role TEXT NOT NULL,expires BIGINT NOT NULL,label TEXT NOT NULL)",
            "CREATE TABLE IF NOT EXISTS ms_mega_files(id TEXT PRIMARY KEY,node TEXT UNIQUE NOT NULL,status TEXT NOT NULL,parent TEXT,payload TEXT NOT NULL,revision BIGINT UNIQUE NOT NULL)",
            "CREATE TABLE IF NOT EXISTS ms_mega_messages(id TEXT PRIMARY KEY,file_id TEXT REFERENCES ms_mega_files(id) ON DELETE CASCADE,payload TEXT NOT NULL,revision BIGINT UNIQUE NOT NULL)",
            "CREATE INDEX IF NOT EXISTS ms_mega_message_file ON ms_mega_messages(file_id)",
            "CREATE TABLE IF NOT EXISTS ms_mega_changes(revision BIGINT PRIMARY KEY,kind TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL)",
            "CREATE TABLE IF NOT EXISTS ms_mega_tombstones(id TEXT PRIMARY KEY,node TEXT UNIQUE,kind TEXT NOT NULL)",
        ];
        for s in statements {
            sqlx::query(s)
                .execute(&self.pool)
                .await
                .map_err(|_| "Could not initialize NEW database")?;
        }
        Ok(())
    }
    pub async fn vault(&self) -> SafeResult<Option<Vault>> {
        let value: Option<String> =
            sqlx::query_scalar("SELECT payload FROM ms_mega_vault WHERE id=1")
                .fetch_optional(&self.pool)
                .await
                .map_err(|_| "metadata_unavailable")?;
        value.map(|v| self.crypto.open("vault", &v)).transpose()
    }
    pub async fn setup(&self, vault: Vault) -> SafeResult<()> {
        let _lock = self.writer.lock().await;
        let sealed = self.crypto.seal("vault", &vault)?;
        sqlx::query("INSERT INTO ms_mega_vault(id,payload) VALUES(1,$1)")
            .bind(sealed)
            .execute(&self.pool)
            .await
            .map_err(|_| "already_configured")?;
        Ok(())
    }
    pub async fn issue(&self, role: &str, label: &str) -> SafeResult<String> {
        let token = random_token();
        let expires = if role == "device" {
            0
        } else {
            now() + 12 * 60 * 60
        };
        sqlx::query("INSERT INTO ms_mega_auth(hash,role,expires,label) VALUES($1,$2,$3,$4)")
            .bind(token_hash(&token))
            .bind(role)
            .bind(expires)
            .bind(label)
            .execute(&self.pool)
            .await
            .map_err(|_| "metadata_unavailable")?;
        Ok(token)
    }
    pub async fn identity(&self, token: &str) -> SafeResult<Option<Identity>> {
        if token.len() != 64 {
            return Ok(None);
        }
        let hash = token_hash(token);
        let row = sqlx::query("SELECT role,expires FROM ms_mega_auth WHERE hash=$1")
            .bind(&hash)
            .fetch_optional(&self.pool)
            .await
            .map_err(|_| "metadata_unavailable")?;
        Ok(row.and_then(|r| {
            let expires: i64 = r.get("expires");
            if expires != 0 && expires <= now() {
                None
            } else {
                Some(Identity {
                    hash,
                    role: r.get("role"),
                })
            }
        }))
    }
    pub async fn revoke(&self, hash: &str) -> SafeResult<()> {
        sqlx::query("DELETE FROM ms_mega_auth WHERE hash=$1")
            .bind(hash)
            .execute(&self.pool)
            .await
            .map_err(|_| "metadata_unavailable")?;
        Ok(())
    }
    async fn begin(&self) -> SafeResult<sqlx::Transaction<'_, sqlx::Any>> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|_| "metadata_unavailable")?;
        // Actual UPDATE acquires a SQLite write lock or a PostgreSQL row lock.
        sqlx::query("UPDATE ms_mega_clock SET revision=revision WHERE id=1")
            .execute(&mut *tx)
            .await
            .map_err(|_| "metadata_unavailable")?;
        Ok(tx)
    }
    async fn event(
        &self,
        tx: &mut sqlx::Transaction<'_, sqlx::Any>,
        kind: &str,
        id: Uuid,
        data: Value,
    ) -> SafeResult<i64> {
        let rev: i64 = sqlx::query_scalar(
            "UPDATE ms_mega_clock SET revision=revision+1 WHERE id=1 RETURNING revision",
        )
        .fetch_one(&mut **tx)
        .await
        .map_err(|_| "metadata_unavailable")?;
        let sealed = self.crypto.seal(&format!("change:{rev}"), &data)?;
        sqlx::query("INSERT INTO ms_mega_changes(revision,kind,id,payload) VALUES($1,$2,$3,$4)")
            .bind(rev)
            .bind(kind)
            .bind(id.to_string())
            .bind(sealed)
            .execute(&mut **tx)
            .await
            .map_err(|_| "metadata_unavailable")?;
        Ok(rev)
    }
    pub async fn files(&self) -> SafeResult<Vec<FileRecord>> {
        let values: Vec<(String, String)> =
            sqlx::query_as("SELECT id,payload FROM ms_mega_files ORDER BY revision")
                .fetch_all(&self.pool)
                .await
                .map_err(|_| "metadata_unavailable")?;
        values
            .into_iter()
            .map(|(id, p)| self.crypto.open(&format!("file:{id}"), &p))
            .collect()
    }
    pub async fn messages(&self, before: Option<i64>, limit: i64) -> SafeResult<Value> {
        let rows=sqlx::query("SELECT id,payload,revision FROM ms_mega_messages WHERE revision<$1 ORDER BY revision DESC LIMIT $2")
            .bind(before.unwrap_or(i64::MAX)).bind(limit+1).fetch_all(&self.pool).await.map_err(|_|"metadata_unavailable")?;
        let more = rows.len() > limit as usize;
        let mut list = vec![];
        let mut cursor = before.unwrap_or(i64::MAX);
        for row in rows.into_iter().take(limit as usize) {
            let id: String = row.get("id");
            cursor = row.get("revision");
            list.push(
                self.crypto
                    .open::<Message>(&format!("message:{id}"), &row.get::<String, _>("payload"))?,
            );
        }
        Ok(json!({"messages":list,"has_more":more,"next_cursor":cursor}))
    }
    pub async fn snapshot(&self) -> SafeResult<Value> {
        // Single transaction/lock gives a consistent initial file snapshot + delta cursor.
        let _lock = self.writer.lock().await;
        let mut tx = self.begin().await?;
        let revision: i64 = sqlx::query_scalar("SELECT revision FROM ms_mega_clock WHERE id=1")
            .fetch_one(&mut *tx)
            .await
            .map_err(|_| "metadata_unavailable")?;
        let rows: Vec<(String, String)> =
            sqlx::query_as("SELECT id,payload FROM ms_mega_files ORDER BY revision")
                .fetch_all(&mut *tx)
                .await
                .map_err(|_| "metadata_unavailable")?;
        let files: Vec<FileRecord> = rows
            .into_iter()
            .map(|(id, p)| self.crypto.open(&format!("file:{id}"), &p))
            .collect::<SafeResult<_>>()?;
        tx.commit().await.map_err(|_| "metadata_unavailable")?;
        // Chat has a separate history cursor; recent page is fetched independently.
        Ok(json!({"files":files,"cursor":revision}))
    }
    pub async fn changes(&self, after: i64, limit: i64) -> SafeResult<Value> {
        let rows=sqlx::query("SELECT revision,kind,id,payload FROM ms_mega_changes WHERE revision>$1 ORDER BY revision LIMIT $2")
            .bind(after).bind(limit+1).fetch_all(&self.pool).await.map_err(|_|"metadata_unavailable")?;
        let more = rows.len() > limit as usize;
        let mut cursor = after;
        let mut changes = vec![];
        for row in rows.into_iter().take(limit as usize) {
            cursor = row.get("revision");
            let data: Value = self.crypto.open(
                &format!("change:{cursor}"),
                &row.get::<String, _>("payload"),
            )?;
            changes.push(json!({"revision":cursor,"kind":row.get::<String,_>("kind"),"id":row.get::<String,_>("id"),"data":data}));
        }
        Ok(json!({"changes":changes,"cursor":cursor,"has_more":more}))
    }
    pub async fn commit(&self, mut file: FileRecord) -> SafeResult<FileRecord> {
        if !file.validate() {
            return Err("invalid_file");
        }
        let vault = self.vault().await?.ok_or("setup_required")?;
        if file.account_id != vault.mega.user || file.root_handle != vault.mega.root_handle {
            return Err("binding_mismatch");
        }
        let _lock = self.writer.lock().await;
        let mut tx = self.begin().await?;
        let id = file.id.to_string();
        if let Some(old) =
            sqlx::query_scalar::<_, String>("SELECT payload FROM ms_mega_files WHERE id=$1")
                .bind(&id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|_| "metadata_unavailable")?
        {
            let old: FileRecord = self.crypto.open(&format!("file:{id}"), &old)?;
            if !old.same_upload(&file) {
                return Err("id_conflict");
            }
            tx.commit().await.map_err(|_| "metadata_unavailable")?;
            return Ok(old);
        }
        let deleted: Option<String> =
            sqlx::query_scalar("SELECT id FROM ms_mega_tombstones WHERE id=$1 OR node=$2")
                .bind(&id)
                .bind(&file.node_handle)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|_| "metadata_unavailable")?;
        if deleted.is_some() {
            return Err("deleted_id");
        }
        if let Some(parent) = file.parent_id {
            let parent: Option<String> = sqlx::query_scalar(
                "SELECT payload FROM ms_mega_files WHERE id=$1 AND status='ready'",
            )
            .bind(parent.to_string())
            .fetch_optional(&mut *tx)
            .await
            .map_err(|_| "metadata_unavailable")?;
            let parent: FileRecord = self.crypto.open(
                &format!("file:{}", file.parent_id.unwrap()),
                &parent.ok_or("invalid_parent")?,
            )?;
            if !parent.is_folder {
                return Err("invalid_parent");
            }
        }
        file.created_at = now();
        file.updated_at = now();
        let rev = self
            .event(
                &mut tx,
                "file.upsert",
                file.id,
                serde_json::to_value(&file).map_err(|_| "invalid_file")?,
            )
            .await?;
        let sealed = self.crypto.seal(&format!("file:{id}"), &file)?;
        sqlx::query("INSERT INTO ms_mega_files(id,node,status,parent,payload,revision) VALUES($1,$2,'ready',$3,$4,$5)")
            .bind(id).bind(&file.node_handle).bind(file.parent_id.map(|x|x.to_string())).bind(sealed).bind(rev)
            .execute(&mut *tx).await.map_err(|_|"id_conflict")?;
        tx.commit().await.map_err(|_| "metadata_unavailable")?;
        Ok(file)
    }
    pub async fn message(&self, p: NewMessage) -> SafeResult<Message> {
        if !p.valid() {
            return Err("invalid_message");
        }
        let _lock = self.writer.lock().await;
        let mut tx = self.begin().await?;
        let id = p.id.to_string();
        if let Some(old) =
            sqlx::query_scalar::<_, String>("SELECT payload FROM ms_mega_messages WHERE id=$1")
                .bind(&id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|_| "metadata_unavailable")?
        {
            let old: Message = self.crypto.open(&format!("message:{id}"), &old)?;
            if old.text != p.text || old.file_id != p.file_id {
                return Err("id_conflict");
            }
            tx.commit().await.map_err(|_| "metadata_unavailable")?;
            return Ok(old);
        }
        let dead: Option<String> =
            sqlx::query_scalar("SELECT id FROM ms_mega_tombstones WHERE id=$1")
                .bind(&id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|_| "metadata_unavailable")?;
        if dead.is_some() {
            return Err("deleted_id");
        }
        if let Some(fid) = p.file_id {
            let row: Option<String> = sqlx::query_scalar(
                "SELECT payload FROM ms_mega_files WHERE id=$1 AND status='ready'",
            )
            .bind(fid.to_string())
            .fetch_optional(&mut *tx)
            .await
            .map_err(|_| "metadata_unavailable")?;
            let f: FileRecord = self
                .crypto
                .open(&format!("file:{fid}"), &row.ok_or("file_not_ready")?)?;
            if f.is_folder {
                return Err("cannot_attach_folder");
            }
        }
        let msg = Message {
            id: p.id,
            text: p.text,
            file_id: p.file_id,
            created_at: now(),
        };
        let rev = self
            .event(
                &mut tx,
                "message.upsert",
                msg.id,
                serde_json::to_value(&msg).map_err(|_| "invalid_message")?,
            )
            .await?;
        sqlx::query(
            "INSERT INTO ms_mega_messages(id,file_id,payload,revision) VALUES($1,$2,$3,$4)",
        )
        .bind(&id)
        .bind(msg.file_id.map(|x| x.to_string()))
        .bind(self.crypto.seal(&format!("message:{id}"), &msg)?)
        .bind(rev)
        .execute(&mut *tx)
        .await
        .map_err(|_| "metadata_unavailable")?;
        tx.commit().await.map_err(|_| "metadata_unavailable")?;
        Ok(msg)
    }
    async fn remove_message_tx(
        &self,
        tx: &mut sqlx::Transaction<'_, sqlx::Any>,
        id: Uuid,
    ) -> SafeResult<()> {
        let count = sqlx::query("DELETE FROM ms_mega_messages WHERE id=$1")
            .bind(id.to_string())
            .execute(&mut **tx)
            .await
            .map_err(|_| "metadata_unavailable")?
            .rows_affected();
        if count == 0 {
            return Ok(());
        }
        sqlx::query("INSERT INTO ms_mega_tombstones(id,node,kind) VALUES($1,NULL,'message') ON CONFLICT(id) DO NOTHING")
            .bind(id.to_string()).execute(&mut **tx).await.map_err(|_|"metadata_unavailable")?;
        // Scrub historical message bodies; a new tombstone informs already-synced clients.
        let old: Vec<i64> = sqlx::query_scalar(
            "SELECT revision FROM ms_mega_changes WHERE id=$1 AND kind='message.upsert'",
        )
        .bind(id.to_string())
        .fetch_all(&mut **tx)
        .await
        .map_err(|_| "metadata_unavailable")?;
        for rev in old {
            sqlx::query(
                "UPDATE ms_mega_changes SET kind='message.delete',payload=$2 WHERE revision=$1",
            )
            .bind(rev)
            .bind(
                self.crypto
                    .seal(&format!("change:{rev}"), &json!({"id":id}))?,
            )
            .execute(&mut **tx)
            .await
            .map_err(|_| "metadata_unavailable")?;
        }
        self.event(tx, "message.delete", id, json!({"id":id}))
            .await?;
        Ok(())
    }
    pub async fn remove_message(&self, id: Uuid) -> SafeResult<()> {
        let _lock = self.writer.lock().await;
        let mut tx = self.begin().await?;
        self.remove_message_tx(&mut tx, id).await?;
        tx.commit().await.map_err(|_| "metadata_unavailable")
    }
    pub async fn change_file(
        &self,
        id: Uuid,
        name: Option<String>,
        parent: Option<Option<Uuid>>,
        delete: bool,
        confirm: Option<String>,
    ) -> SafeResult<Option<FileRecord>> {
        let _lock = self.writer.lock().await;
        let mut tx = self.begin().await?;
        let row: Option<String> =
            sqlx::query_scalar("SELECT payload FROM ms_mega_files WHERE id=$1")
                .bind(id.to_string())
                .fetch_optional(&mut *tx)
                .await
                .map_err(|_| "metadata_unavailable")?;
        let Some(payload) = row else {
            return if confirm.is_some() {
                Ok(None)
            } else {
                Err("not_found")
            };
        };
        let mut file: FileRecord = self.crypto.open(&format!("file:{id}"), &payload)?;
        if let Some(node) = confirm {
            if file.status != "deleting" || node != file.node_handle {
                return Err("state_conflict");
            }
            let attachments: Vec<String> =
                sqlx::query_scalar("SELECT id FROM ms_mega_messages WHERE file_id=$1")
                    .bind(id.to_string())
                    .fetch_all(&mut *tx)
                    .await
                    .map_err(|_| "metadata_unavailable")?;
            for mid in attachments {
                self.remove_message_tx(
                    &mut tx,
                    Uuid::parse_str(&mid).map_err(|_| "invalid_record")?,
                )
                .await?;
            }
            sqlx::query("DELETE FROM ms_mega_files WHERE id=$1")
                .bind(id.to_string())
                .execute(&mut *tx)
                .await
                .map_err(|_| "metadata_unavailable")?;
            sqlx::query("INSERT INTO ms_mega_tombstones(id,node,kind) VALUES($1,$2,'file')")
                .bind(id.to_string())
                .bind(&file.node_handle)
                .execute(&mut *tx)
                .await
                .map_err(|_| "metadata_unavailable")?;
            self.event(&mut tx, "file.delete", id, json!({"id":id}))
                .await?;
            tx.commit().await.map_err(|_| "metadata_unavailable")?;
            return Ok(None);
        }
        if delete {
            let children: Option<String> =
                sqlx::query_scalar("SELECT id FROM ms_mega_files WHERE parent=$1 LIMIT 1")
                    .bind(id.to_string())
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(|_| "metadata_unavailable")?;
            if children.is_some() {
                return Err("folder_not_empty");
            }
            file.status = "deleting".into();
        } else {
            if file.status != "ready" {
                return Err("state_conflict");
            }
            if let Some(n) = name {
                if !crate::model::name(&n) {
                    return Err("invalid_name");
                }
                file.name = n;
            }
            if let Some(parent) = parent {
                // Verify ancestry inside the same transaction; prevent cycles.
                let mut cursor = parent;
                let mut seen = std::collections::HashSet::new();
                while let Some(pid) = cursor {
                    if pid == id || !seen.insert(pid) {
                        return Err("folder_cycle");
                    }
                    let payload: Option<String> = sqlx::query_scalar(
                        "SELECT payload FROM ms_mega_files WHERE id=$1 AND status='ready'",
                    )
                    .bind(pid.to_string())
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(|_| "metadata_unavailable")?;
                    let p: FileRecord = self
                        .crypto
                        .open(&format!("file:{pid}"), &payload.ok_or("invalid_parent")?)?;
                    if !p.is_folder {
                        return Err("invalid_parent");
                    }
                    cursor = p.parent_id;
                }
                file.parent_id = parent;
            }
        }
        file.updated_at = now();
        let rev = self
            .event(
                &mut tx,
                "file.upsert",
                id,
                serde_json::to_value(&file).map_err(|_| "invalid_file")?,
            )
            .await?;
        sqlx::query(
            "UPDATE ms_mega_files SET status=$2,parent=$3,payload=$4,revision=$5 WHERE id=$1",
        )
        .bind(id.to_string())
        .bind(&file.status)
        .bind(file.parent_id.map(|x| x.to_string()))
        .bind(self.crypto.seal(&format!("file:{id}"), &file)?)
        .bind(rev)
        .execute(&mut *tx)
        .await
        .map_err(|_| "metadata_unavailable")?;
        tx.commit().await.map_err(|_| "metadata_unavailable")?;
        Ok(Some(file))
    }
}
