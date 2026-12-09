use crate::{
    crypto::*,
    db::{Db, Identity},
    model::*,
};
use axum::{
    Extension, Json, Router,
    extract::{ConnectInfo, DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::VecDeque, net::SocketAddr, sync::Arc};
use tokio::sync::Mutex;
use tower_http::{cors::CorsLayer, set_header::SetResponseHeaderLayer};
static ASSETS: include_dir::Dir<'static> =
    include_dir::include_dir!("$CARGO_MANIFEST_DIR/web/public");
use uuid::Uuid;

#[derive(Clone)]
pub struct App {
    pub db: Db,
    pub mode: &'static str,
    pub origins: Vec<String>,
    attempts: Arc<Mutex<VecDeque<i64>>>,
}
impl App {
    pub async fn open(port: u16) -> SafeResult<Self> {
        let directory = std::env::var("MINISHARE_DATA_DIR").unwrap_or_else(|_| {
            std::env::var("LOCALAPPDATA")
                .map(|base| format!("{base}/MiniShareMega/backend"))
                .unwrap_or_else(|_| ".state".into())
        });
        std::fs::create_dir_all(&directory).map_err(|_| "Cannot create private state directory")?;
        let path =
            std::fs::canonicalize(&directory).map_err(|_| "Cannot resolve state directory")?;
        let url = std::env::var("MINISHARE_DATABASE_URL")
            .ok()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| crate::db::sqlite_url(&path.join("catalog.db")));
        let local = url.starts_with("sqlite:");
        if !local {
            let parsed = url::Url::parse(&url).map_err(|_| "Invalid database URL")?;
            if !["postgres", "postgresql"].contains(&parsed.scheme())
                || !parsed
                    .query_pairs()
                    .any(|(k, v)| k == "sslmode" && v == "verify-full")
            {
                return Err(
                    "PostgreSQL requires sslmode=verify-full; use only a newly approved database",
                );
            }
        }
        let crypto = Crypto::load(&token_hash(&format!("{}|{}", path.display(), url)))?;
        let initialize = local || std::env::args().any(|s| s == "--init-new-db");
        let db = Db::connect(&url, crypto, initialize).await?;
        // Validate the existing vault/key before exposing any routes.
        let _ = db.vault().await?;
        let mut origins = vec![
            format!("http://localhost:{port}"),
            format!("http://127.0.0.1:{port}"),
            "http://tauri.localhost".into(),
            "https://tauri.localhost".into(),
            "tauri://localhost".into(),
        ];
        origins.extend(
            std::env::var("MINISHARE_ALLOWED_ORIGINS")
                .unwrap_or_default()
                .split(',')
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.trim().to_string()),
        );
        Ok(Self {
            db,
            mode: if local {
                "local-sqlite"
            } else {
                "neon-postgres"
            },
            origins,
            attempts: Arc::new(Mutex::new(VecDeque::new())),
        })
    }
    pub fn for_test(db: Db) -> Self {
        Self {
            db,
            mode: "test",
            origins: vec!["http://localhost:8788".into()],
            attempts: Arc::new(Mutex::new(VecDeque::new())),
        }
    }
}
pub async fn serve(listener: tokio::net::TcpListener, state: App) -> std::io::Result<()> {
    axum::serve(
        listener,
        router(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
}
pub struct Error(pub StatusCode, pub &'static str);
impl From<&'static str> for Error {
    fn from(code: &'static str) -> Self {
        let status = match code {
            "not_found" => StatusCode::NOT_FOUND,
            "already_configured" | "id_conflict" | "deleted_id" | "binding_mismatch"
            | "state_conflict" | "folder_cycle" | "folder_not_empty" | "invalid_parent"
            | "file_not_ready" => StatusCode::CONFLICT,
            "metadata_unavailable" => StatusCode::SERVICE_UNAVAILABLE,
            _ => StatusCode::BAD_REQUEST,
        };
        Self(status, code)
    }
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error":self.1,"message":self.1}))).into_response()
    }
}
type ResultJson = Result<Json<Value>, Error>;

pub fn router(app: App) -> Router {
    let private = Router::new()
        .route("/v1/auth/logout", post(logout))
        .route("/v1/auth/enroll", post(enroll))
        .route("/v1/devices", get(devices))
        .route("/v1/devices/{id}", delete(revoke_device))
        .route("/v1/storage/session", get(grant))
        .route("/v1/storage/relink", post(relink))
        .route("/v1/snapshot", get(snapshot))
        .route("/v1/changes", get(changes))
        .route("/v1/files", get(files))
        .route("/v1/files/commit", post(commit))
        .route("/v1/files/{id}/update", post(update_file))
        .route("/v1/files/{id}/delete-intent", post(delete_intent))
        .route("/v1/files/{id}/delete-confirm", post(delete_confirm))
        .route("/v1/messages", get(messages).post(message))
        .route("/v1/messages/{id}", delete(remove_message))
        .layer(middleware::from_fn_with_state(app.clone(), authenticate));
    let allowed: Vec<HeaderValue> = app.origins.iter().filter_map(|s| s.parse().ok()).collect();
    Router::new()
        .route("/v1/health",get(health))
        .route("/v1/setup/status",get(setup_status))
        .route("/v1/setup",post(setup))
        .route("/v1/web/login",post(login))
        .merge(private)
        .fallback(static_asset)
        .layer(DefaultBodyLimit::max(16*1024))
        .layer(middleware::from_fn_with_state(app.clone(),origin_guard))
        .layer(CorsLayer::new().allow_origin(allowed)
            .allow_methods([axum::http::Method::GET,axum::http::Method::POST,axum::http::Method::DELETE])
            .allow_headers([header::AUTHORIZATION,header::CONTENT_TYPE]))
        .layer(SetResponseHeaderLayer::overriding(header::CACHE_CONTROL,HeaderValue::from_static("no-store")))
        .layer(SetResponseHeaderLayer::overriding(header::X_CONTENT_TYPE_OPTIONS,HeaderValue::from_static("nosniff")))
        .layer(SetResponseHeaderLayer::overriding(header::REFERRER_POLICY,HeaderValue::from_static("no-referrer")))
        .layer(SetResponseHeaderLayer::overriding(header::CONTENT_SECURITY_POLICY,HeaderValue::from_static(
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https: http://localhost:8788 http://127.0.0.1:8788 http://ipc.localhost ipc:; img-src 'self' blob: data:; media-src blob:; frame-src blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
        )))
        .with_state(app)
}
async fn static_asset(uri: axum::http::Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };
    if path.split('/').any(|s| s.starts_with('.') || s == "..") {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(file) = ASSETS.get_file(path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    (
        [(header::CONTENT_TYPE, mime.as_ref())],
        file.contents().to_vec(),
    )
        .into_response()
}
async fn origin_guard(State(app): State<App>, request: Request, next: Next) -> Response {
    if let Some(origin) = request.headers().get(header::ORIGIN)
        && !origin
            .to_str()
            .is_ok_and(|s| app.origins.iter().any(|o| o == s))
    {
        return Error(StatusCode::FORBIDDEN, "origin_not_allowed").into_response();
    }
    if request.uri().path().starts_with("/v1/")
        && request.method() == axum::http::Method::POST
        && !request
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.split(';').next().unwrap_or("").trim() == "application/json")
    {
        return Error(StatusCode::UNSUPPORTED_MEDIA_TYPE, "metadata_json_only").into_response();
    }
    next.run(request).await
}
async fn authenticate(State(app): State<App>, mut request: Request, next: Next) -> Response {
    let token = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));
    let Some(token) = token else {
        return Error(StatusCode::UNAUTHORIZED, "locked").into_response();
    };
    match app.db.identity(token).await {
        Ok(Some(identity)) => {
            request.extensions_mut().insert(Arc::new(identity));
            next.run(request).await
        }
        Ok(None) => Error(StatusCode::UNAUTHORIZED, "session_expired").into_response(),
        Err(code) => Error::from(code).into_response(),
    }
}
async fn health(State(app): State<App>) -> Json<Value> {
    Json(
        json!({"app":"MiniShare Rust + MEGA","version":"0.2.0","mode":app.mode,"file_proxy":false,"production_ready":false}),
    )
}
async fn setup_status(State(app): State<App>) -> ResultJson {
    Ok(Json(
        json!({"configured":app.db.vault().await?.is_some(),"mode":app.mode}),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Setup {
    password: String,
    mega: MegaGrant,
}
async fn setup(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Json(p): Json<Setup>,
) -> ResultJson {
    if !peer.ip().is_loopback()
        || std::env::var("MINISHARE_ALLOW_SETUP").is_ok_and(|v| v == "false")
    {
        return Err(Error(StatusCode::FORBIDDEN, "local_setup_only"));
    }
    if !p.mega.validate() {
        return Err("invalid_mega_session".into());
    }
    let password = zeroize::Zeroizing::new(p.password);
    let hash = tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|_| "password_worker_failed")??;
    app.db
        .setup(Vault {
            password: hash,
            mega: p.mega,
        })
        .await?;
    let token = app.db.issue("web", "Initial setup").await?;
    Ok(Json(json!({"access_token":token,"expires_in":43200})))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Login {
    password: String,
}
async fn login(State(app): State<App>, Json(p): Json<Login>) -> ResultJson {
    {
        let mut attempts = app.attempts.lock().await;
        while attempts.front().is_some_and(|time| *time < now() - 900) {
            attempts.pop_front();
        }
        if attempts.len() >= 7 {
            return Err(Error(StatusCode::TOO_MANY_REQUESTS, "wait_15_minutes"));
        }
        attempts.push_back(now());
    }
    let vault = app
        .db
        .vault()
        .await?
        .ok_or(Error(StatusCode::SERVICE_UNAVAILABLE, "setup_required"))?;
    let password = zeroize::Zeroizing::new(p.password);
    let valid = tokio::task::spawn_blocking(move || verify_password(&password, &vault.password))
        .await
        .map_err(|_| "password_worker_failed")?;
    if !valid {
        return Err(Error(StatusCode::UNAUTHORIZED, "wrong_password"));
    }
    app.attempts.lock().await.clear();
    let token = app.db.issue("web", "Web / Mobile").await?;
    Ok(Json(json!({"access_token":token,"expires_in":43200})))
}
async fn logout(State(app): State<App>, Extension(id): Extension<Arc<Identity>>) -> ResultJson {
    app.db.revoke(&id.hash).await?;
    Ok(Json(json!({"ok":true})))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Label {
    label: String,
}
async fn enroll(
    State(app): State<App>,
    Extension(id): Extension<Arc<Identity>>,
    Json(p): Json<Label>,
) -> ResultJson {
    if id.role != "web" {
        return Err(Error(StatusCode::FORBIDDEN, "password_session_required"));
    }
    if p.label.trim().is_empty() || p.label.chars().count() > 80 {
        return Err("invalid_label".into());
    }
    let token = app.db.issue("device", &p.label).await?;
    Ok(Json(json!({"device_token":token})))
}
async fn devices(State(app): State<App>) -> ResultJson {
    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT hash,label FROM ms_mega_auth WHERE role='device'")
            .fetch_all(&app.db.pool)
            .await
            .map_err(|_| "metadata_unavailable")?;
    Ok(Json(
        json!({"devices":rows.into_iter().map(|(id,label)|json!({"id":id,"label":label})).collect::<Vec<_>>()}),
    ))
}
async fn revoke_device(State(app): State<App>, Path(hash): Path<String>) -> ResultJson {
    app.db.revoke(&hash).await?;
    Ok(Json(json!({"ok":true})))
}
async fn grant(State(app): State<App>) -> ResultJson {
    let vault = app.db.vault().await?.ok_or("setup_required")?;
    Ok(Json(json!({"mega":vault.mega})))
}
async fn relink(State(app): State<App>, Json(mega): Json<MegaGrant>) -> ResultJson {
    if !mega.validate() {
        return Err("invalid_mega_session".into());
    }
    let mut vault = app.db.vault().await?.ok_or("setup_required")?;
    if vault.mega.user != mega.user || vault.mega.root_handle != mega.root_handle {
        return Err("binding_mismatch".into());
    }
    vault.mega = mega;
    let sealed = app.db.crypto.seal("vault", &vault)?;
    sqlx::query("UPDATE ms_mega_vault SET payload=$1 WHERE id=1")
        .bind(sealed)
        .execute(&app.db.pool)
        .await
        .map_err(|_| "metadata_unavailable")?;
    Ok(Json(json!({"ok":true})))
}
async fn snapshot(State(app): State<App>) -> ResultJson {
    Ok(Json(app.db.snapshot().await?))
}
async fn files(State(app): State<App>) -> ResultJson {
    Ok(Json(json!({"files":app.db.files().await?})))
}
async fn commit(State(app): State<App>, Json(p): Json<FileRecord>) -> ResultJson {
    Ok(Json(json!({"file":app.db.commit(p).await?})))
}
#[derive(Deserialize)]
struct Paging {
    after: Option<i64>,
    before: Option<i64>,
    limit: Option<i64>,
}
fn limit(p: &Paging) -> Result<i64, Error> {
    let n = p.limit.unwrap_or(50);
    if !(1..=100).contains(&n) {
        Err("invalid_page".into())
    } else {
        Ok(n)
    }
}
async fn changes(State(app): State<App>, Query(p): Query<Paging>) -> ResultJson {
    let after = p.after.unwrap_or(0);
    if after < 0 {
        return Err("invalid_page".into());
    }
    Ok(Json(app.db.changes(after, limit(&p)?).await?))
}
async fn messages(State(app): State<App>, Query(p): Query<Paging>) -> ResultJson {
    Ok(Json(app.db.messages(p.before, limit(&p)?).await?))
}
async fn message(State(app): State<App>, Json(p): Json<NewMessage>) -> ResultJson {
    Ok(Json(json!({"message":app.db.message(p).await?})))
}
async fn remove_message(State(app): State<App>, Path(id): Path<Uuid>) -> ResultJson {
    app.db.remove_message(id).await?;
    Ok(Json(json!({"ok":true,"file_untouched":true})))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update {
    name: Option<String>,
    parent_id: Option<Uuid>,
    #[serde(default)]
    move_parent: bool,
}
async fn update_file(
    State(app): State<App>,
    Path(id): Path<Uuid>,
    Json(p): Json<Update>,
) -> ResultJson {
    Ok(Json(
        json!({"file":app.db.change_file(id,p.name,if p.move_parent{Some(p.parent_id)}else{None},false,None).await?}),
    ))
}
async fn delete_intent(State(app): State<App>, Path(id): Path<Uuid>) -> ResultJson {
    Ok(Json(
        json!({"file":app.db.change_file(id,None,None,true,None).await?}),
    ))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    node_handle: String,
}
async fn delete_confirm(
    State(app): State<App>,
    Path(id): Path<Uuid>,
    Json(p): Json<Receipt>,
) -> ResultJson {
    app.db
        .change_file(id, None, None, false, Some(p.node_handle))
        .await?;
    Ok(Json(
        json!({"ok":true,"confirmation":"authenticated_client_receipt"}),
    ))
}
