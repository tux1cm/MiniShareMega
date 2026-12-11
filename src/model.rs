use crate::crypto::PasswordHash;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}
pub fn handle(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}
pub fn name(s: &str) -> bool {
    !s.trim().is_empty()
        && s.chars().count() <= 200
        && !s.chars().any(|c| c.is_control() || "/\\".contains(c))
}

// The MEGA session includes account-wide key material. Only the protected vault may
// persist it; catalog, logs, client snapshots and audit outputs must never include it.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MegaGrant {
    pub key: String,
    pub sid: String,
    pub user: String,
    pub root_handle: String,
}
impl MegaGrant {
    pub fn validate(&self) -> bool {
        use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
        URL_SAFE_NO_PAD
            .decode(&self.key)
            .is_ok_and(|x| x.len() == 16)
            && self.sid.len() >= 32
            && self.sid.len() <= 256
            && handle(&self.sid)
            && handle(&self.user)
            && handle(&self.root_handle)
    }
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Vault {
    pub password: PasswordHash,
    pub mega: MegaGrant,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct FileRecord {
    pub id: Uuid,
    pub account_id: String,
    pub root_handle: String,
    pub node_handle: String,
    pub name: String,
    pub size: i64,
    pub mime: String,
    pub sha256: Option<String>,
    pub parent_id: Option<Uuid>,
    pub is_folder: bool,
    #[serde(default = "ready")]
    pub status: String,
    #[serde(default = "now")]
    pub created_at: i64,
    #[serde(default = "now")]
    pub updated_at: i64,
}
fn ready() -> String {
    "ready".into()
}
impl FileRecord {
    // Keep in sync with web/public/limits.js and backend/model.mjs.
    const MAX_FILE_BYTES: i64 = 5 * 1024 * 1024 * 1024;
    pub fn validate(&self) -> bool {
        name(&self.name)
            && handle(&self.account_id)
            && handle(&self.root_handle)
            && handle(&self.node_handle)
            && self.mime.len() <= 100
            && !self.mime.chars().any(char::is_control)
            && ((!self.is_folder
                && self.size > 0
                && self.size <= Self::MAX_FILE_BYTES
                && self.sha256.as_ref().is_some_and(|s| {
                    s.len() == 64
                        && s.bytes()
                            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
                }))
                || (self.is_folder && self.size == 0 && self.sha256.is_none()))
            && self.status == "ready"
    }
    pub fn same_upload(&self, other: &Self) -> bool {
        self.id == other.id
            && self.account_id == other.account_id
            && self.root_handle == other.root_handle
            && self.node_handle == other.node_handle
            && self.name == other.name
            && self.size == other.size
            && self.mime == other.mime
            && self.sha256 == other.sha256
            && self.parent_id == other.parent_id
            && self.is_folder == other.is_folder
            && self.status == other.status
    }
}
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Message {
    pub id: Uuid,
    pub text: Option<String>,
    pub file_id: Option<Uuid>,
    pub created_at: i64,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewMessage {
    pub id: Uuid,
    pub text: Option<String>,
    pub file_id: Option<Uuid>,
}
impl NewMessage {
    pub fn valid(&self) -> bool {
        match (&self.text, self.file_id) {
            (Some(s), None) => !s.trim().is_empty() && s.chars().count() <= 2047,
            (None, Some(_)) => true,
            _ => false,
        }
    }
}
#[derive(Serialize, Deserialize)]
pub struct Change {
    pub revision: i64,
    pub kind: String,
    pub id: Uuid,
    pub data: serde_json::Value,
}
