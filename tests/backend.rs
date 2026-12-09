use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use http_body_util::BodyExt;
use minishare_mega::{
    crypto::*,
    db::Db,
    model::*,
    server::{App, router},
};
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

async fn db() -> Db {
    let db = Db::connect("sqlite::memory:", Crypto::new([7; 32]), true)
        .await
        .unwrap();
    db.setup(Vault {
        password: hash_password("123456").unwrap(),
        mega: MegaGrant {
            key: "AAAAAAAAAAAAAAAAAAAAAA".into(),
            sid: "a".repeat(58),
            user: "account".into(),
            root_handle: "root".into(),
        },
    })
    .await
    .unwrap();
    db
}
fn file() -> FileRecord {
    FileRecord {
        id: Uuid::new_v4(),
        account_id: "account".into(),
        root_handle: "root".into(),
        node_handle: Uuid::new_v4().simple().to_string(),
        name: "Tiếng Việt.txt".into(),
        size: 1024,
        mime: "text/plain".into(),
        sha256: Some("a".repeat(64)),
        parent_id: None,
        is_folder: false,
        status: "ready".into(),
        created_at: 0,
        updated_at: 0,
    }
}
#[tokio::test]
async fn idempotent_commit_and_binding_checks() {
    let db = db().await;
    let f = file();
    let a = db.commit(f.clone()).await.unwrap();
    let b = db.commit(f.clone()).await.unwrap();
    assert_eq!(a, b);
    assert_eq!(db.files().await.unwrap().len(), 1);
    let mut bad = f.clone();
    bad.size = 5;
    assert_eq!(db.commit(bad).await.unwrap_err(), "id_conflict");
    let mut bad = file();
    bad.account_id = "other".into();
    assert_eq!(db.commit(bad).await.unwrap_err(), "binding_mismatch");
    let delta = db.changes(0, 100).await.unwrap();
    assert_eq!(delta["changes"].as_array().unwrap().len(), 1);
}
#[tokio::test]
async fn message_delete_keeps_file_and_scrubs_history() {
    let db = db().await;
    let f = db.commit(file()).await.unwrap();
    let mid = Uuid::new_v4();
    db.message(NewMessage {
        id: mid,
        text: Some("private body".into()),
        file_id: None,
    })
    .await
    .unwrap();
    db.remove_message(mid).await.unwrap();
    assert_eq!(db.files().await.unwrap().len(), 1);
    assert!(
        !db.changes(0, 100)
            .await
            .unwrap()
            .to_string()
            .contains("private body")
    );
    assert!(
        db.message(NewMessage {
            id: mid,
            text: Some("private body".into()),
            file_id: None
        })
        .await
        .is_err()
    );
    assert_eq!(f.status, "ready");
}
#[tokio::test]
async fn delete_saga_cascades_and_prevents_late_resurrection() {
    let db = db().await;
    let f = db.commit(file()).await.unwrap();
    let a = Uuid::new_v4();
    let b = Uuid::new_v4();
    for id in [a, b] {
        db.message(NewMessage {
            id,
            text: None,
            file_id: Some(f.id),
        })
        .await
        .unwrap();
    }
    db.change_file(f.id, None, None, true, None).await.unwrap();
    assert!(
        db.message(NewMessage {
            id: Uuid::new_v4(),
            text: None,
            file_id: Some(f.id)
        })
        .await
        .is_err()
    );
    assert!(
        db.change_file(f.id, None, None, false, Some("wrong-node".into()))
            .await
            .is_err()
    );
    db.change_file(f.id, None, None, false, Some(f.node_handle.clone()))
        .await
        .unwrap();
    db.change_file(f.id, None, None, false, Some(f.node_handle.clone()))
        .await
        .unwrap();
    assert!(db.files().await.unwrap().is_empty());
    assert!(
        db.messages(None, 50).await.unwrap()["messages"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert_eq!(db.commit(f).await.unwrap_err(), "deleted_id");
    let kinds: Vec<_> = db.changes(0, 100).await.unwrap()["changes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["kind"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(
        kinds
            .iter()
            .filter(|k| k.as_str() == "message.delete")
            .count(),
        4
    );
}
#[tokio::test]
async fn folder_cycles_and_nonempty_deletion_rejected() {
    let db = db().await;
    let mut parent = file();
    parent.is_folder = true;
    parent.size = 0;
    parent.sha256 = None;
    let parent = db.commit(parent).await.unwrap();
    let mut child = file();
    child.parent_id = Some(parent.id);
    db.commit(child).await.unwrap();
    assert_eq!(
        db.change_file(parent.id, None, None, true, None)
            .await
            .unwrap_err(),
        "folder_not_empty"
    );
    assert_eq!(
        db.change_file(parent.id, None, Some(Some(parent.id)), false, None)
            .await
            .unwrap_err(),
        "folder_cycle"
    );
}
#[tokio::test]
async fn committed_cursor_does_not_skip_concurrent_mutations() {
    let db = db().await;
    let mut tasks = vec![];
    for _ in 0..8 {
        let d = db.clone();
        tasks.push(tokio::spawn(async move {
            d.commit(file()).await.unwrap();
        }));
    }
    for t in tasks {
        t.await.unwrap();
    }
    let a = db.changes(0, 3).await.unwrap();
    assert_eq!(a["cursor"], 3);
    assert_eq!(a["has_more"], true);
    let b = db.changes(3, 100).await.unwrap();
    assert_eq!(b["changes"].as_array().unwrap().len(), 5);
    assert_eq!(b["cursor"], 8);
    assert_eq!(db.snapshot().await.unwrap()["cursor"], 8);
}
#[tokio::test]
async fn locked_routes_binary_bodies_and_foreign_origins_rejected() {
    let db = db().await;
    let token = db.issue("web", "test").await.unwrap();
    let api = router(App::for_test(db));
    let response = api
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/storage/session")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    let response = api
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/files/commit")
                .header("Authorization", format!("Bearer {token}"))
                .header("Content-Type", "application/octet-stream")
                .body(Body::from("FILE_BYTES"))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
    let response = api
        .clone()
        .oneshot(
            Request::builder()
                .uri("/v1/storage/session")
                .header("Origin", "https://evil.example")
                .header("Authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let response = api
        .oneshot(
            Request::builder()
                .uri("/v1/files/any/content")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}
#[tokio::test]
async fn password_login_logout_and_device_credentials() {
    let db = db().await;
    let api = router(App::for_test(db.clone()));
    let login = |password: &str| {
        Request::builder()
            .method("POST")
            .uri("/v1/web/login")
            .header("Content-Type", "application/json")
            .body(Body::from(json!({"password":password}).to_string()))
            .unwrap()
    };
    let wrong = api.clone().oneshot(login("wrong")).await.unwrap();
    assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);
    let response = api.clone().oneshot(login("123456")).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let result: Value = serde_json::from_slice(&bytes).unwrap();
    let token = result["access_token"].as_str().unwrap();
    assert!(db.identity(token).await.unwrap().is_some());
    let id = token_hash(token);
    db.revoke(&id).await.unwrap();
    assert!(db.identity(token).await.unwrap().is_none());
    let device = db.issue("device", "desktop").await.unwrap();
    assert_eq!(db.identity(&device).await.unwrap().unwrap().role, "device");
}
#[tokio::test]
async fn stored_payloads_are_encrypted() {
    let db = db().await;
    let f = db.commit(file()).await.unwrap();
    let sealed: String = sqlx::query_scalar("SELECT payload FROM ms_mega_files WHERE id=$1")
        .bind(f.id.to_string())
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert!(!sealed.contains(&f.name));
    assert!(!sealed.contains("account"));
    assert!(
        db.crypto
            .open::<FileRecord>(&format!("file:{}", Uuid::new_v4()), &sealed)
            .is_err()
    );
}
#[tokio::test]
async fn disk_sqlite_url_handles_windows_prefix_spaces_unicode_and_hash() {
    let dir = std::env::current_dir()
        .unwrap()
        .join("target")
        .join(format!("sqlite test ệ # {}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = std::fs::canonicalize(&dir).unwrap().join("catalog.db");
    let db = Db::connect(
        &minishare_mega::db::sqlite_url(&path),
        Crypto::new([9; 32]),
        true,
    )
    .await
    .unwrap();
    db.pool.close().await;
    std::fs::remove_file(path).unwrap();
    std::fs::remove_dir(dir).unwrap();
}
