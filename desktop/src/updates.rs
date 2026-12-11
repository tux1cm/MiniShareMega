use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, path::PathBuf, sync::Mutex, time::Duration};
use tauri::{Manager, State};

const FEED: &str = "https://github.com/tux1cm/MiniShareMega/releases/latest/download/update.json";
const PUBLIC_KEY: &str = include_str!("../update-public-key.txt");
type Result<T> = std::result::Result<T, String>;
fn fail() -> String {
    "Chưa cập nhật được. Kiểm tra mạng/quyền ghi hoặc thử lại; bản hiện tại được giữ nguyên.".into()
}
#[derive(Clone, Deserialize, Serialize)]
pub struct Asset {
    url: String,
    size: u64,
    sha256: String,
}
#[derive(Clone, Deserialize, Serialize)]
pub struct Release {
    version: String,
    released_at: String,
    assets: HashMap<String, Asset>,
}
#[derive(Deserialize)]
struct Envelope {
    payload: String,
    signature: String,
}
#[derive(Clone)]
struct Staged {
    path: PathBuf,
    release: Release,
    asset: Asset,
}
#[derive(Default)]
pub struct Updates {
    candidate: Mutex<Option<Release>>,
    staged: Mutex<Option<Staged>>,
    busy: Mutex<bool>,
}
struct Busy<'a>(&'a Mutex<bool>);
impl Drop for Busy<'_> {
    fn drop(&mut self) {
        if let Ok(mut value) = self.0.lock() {
            *value = false;
        }
    }
}
fn enter(state: &Updates) -> Result<Busy<'_>> {
    let mut busy = state.busy.lock().map_err(|_| fail())?;
    if *busy {
        return Err("Đang xử lý cập nhật khác.".into());
    }
    *busy = true;
    Ok(Busy(&state.busy))
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn public_key() -> Result<VerifyingKey> {
    let value = PUBLIC_KEY.trim();
    if value.len() != 64 {
        return Err(fail());
    }
    let mut bytes = [0u8; 32];
    for (i, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&value[i * 2..i * 2 + 2], 16).map_err(|_| fail())?;
    }
    VerifyingKey::from_bytes(&bytes).map_err(|_| fail())
}
fn decode(bytes: &[u8]) -> Result<Release> {
    decode_with_key(bytes, &public_key()?)
}
fn decode_with_key(bytes: &[u8], key: &VerifyingKey) -> Result<Release> {
    let envelope: Envelope = serde_json::from_slice(bytes).map_err(|_| fail())?;
    let payload = STANDARD.decode(envelope.payload).map_err(|_| fail())?;
    let signature =
        Signature::from_slice(&STANDARD.decode(envelope.signature).map_err(|_| fail())?)
            .map_err(|_| fail())?;
    key.verify_strict(&payload, &signature)
        .map_err(|_| "Chữ ký bản cập nhật không hợp lệ; không cài đặt.".to_string())?;
    let release: Release = serde_json::from_slice(&payload).map_err(|_| fail())?;
    validate(&release)?;
    Ok(release)
}
fn validate(release: &Release) -> Result<()> {
    let version = semver::Version::parse(&release.version).map_err(|_| fail())?;
    if !version.pre.is_empty()
        || !version.build.is_empty()
        || release.version != version.to_string()
    {
        return Err(fail());
    }
    let date = &release.released_at;
    if date.len() != 10
        || !date.bytes().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                c == b'-'
            } else {
                c.is_ascii_digit()
            }
        })
    {
        return Err(fail());
    }
    for (platform, name) in [
        ("windows-x86_64", "MiniShareMega.exe"),
        ("android-aarch64", "MiniShareMega.apk"),
    ] {
        let asset = release.assets.get(platform).ok_or_else(fail)?;
        let expected = format!(
            "https://github.com/tux1cm/MiniShareMega/releases/download/v{}/{name}",
            release.version
        );
        if asset.url != expected
            || asset.size == 0
            || asset.size > 300 * 1024 * 1024
            || asset.sha256.len() != 64
            || !asset.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err(fail());
        }
    }
    Ok(())
}
fn platform() -> &'static str {
    if cfg!(target_os = "android") {
        "android-aarch64"
    } else {
        "windows-x86_64"
    }
}
fn client() -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(600))
        .user_agent("MiniShareMega-updater")
        .build()
        .map_err(|_| fail())
}
async fn fetch(url: &str, limit: u64) -> Result<Vec<u8>> {
    let mut response = client()?
        .get(url)
        .send()
        .await
        .map_err(|_| fail())?
        .error_for_status()
        .map_err(|_| fail())?;
    if response.content_length().is_some_and(|n| n > limit) {
        return Err(fail());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| fail())? {
        if bytes.len() as u64 + chunk.len() as u64 > limit {
            return Err(fail());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}
#[derive(Serialize)]
pub struct Info {
    version: &'static str,
    released_at: String,
}
#[tauri::command]
pub fn update_info() -> Result<Info> {
    let info: serde_json::Value =
        serde_json::from_str(include_str!("../../web/public/version.json")).map_err(|_| fail())?;
    Ok(Info {
        version: env!("CARGO_PKG_VERSION"),
        released_at: info["released_at"].as_str().unwrap_or("").into(),
    })
}
#[tauri::command]
pub async fn update_check(state: State<'_, Updates>) -> Result<Option<Release>> {
    let _busy = enter(&state)?;
    let release = decode(&fetch(FEED, 64 * 1024).await?)?;
    let newer = semver::Version::parse(&release.version).map_err(|_| fail())?
        > semver::Version::parse(env!("CARGO_PKG_VERSION")).map_err(|_| fail())?;
    *state.candidate.lock().map_err(|_| fail())? = if newer { Some(release.clone()) } else { None };
    Ok(if newer { Some(release) } else { None })
}
#[tauri::command]
pub async fn update_download(app: tauri::AppHandle, state: State<'_, Updates>) -> Result<String> {
    let _busy = enter(&state)?;
    let release = state
        .candidate
        .lock()
        .map_err(|_| fail())?
        .clone()
        .ok_or("Kiểm tra bản mới trước.")?;
    let asset = release.assets.get(platform()).ok_or_else(fail)?.clone();
    let bytes = fetch(&asset.url, asset.size).await?;
    if bytes.len() as u64 != asset.size
        || hex(&Sha256::digest(&bytes)) != asset.sha256.to_lowercase()
    {
        return Err("Bộ cài không khớp chữ ký/hash; không cài đặt.".into());
    }
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|_| fail())?
        .join("updates");
    std::fs::create_dir_all(&dir).map_err(|_| fail())?;
    let path = dir.join(if cfg!(target_os = "android") {
        "MiniShareMega.apk"
    } else {
        "MiniShareMega.exe"
    });
    std::fs::write(&path, bytes).map_err(|_| fail())?;
    let version = release.version.clone();
    *state.staged.lock().map_err(|_| fail())? = Some(Staged {
        path,
        release,
        asset,
    });
    Ok(version)
}
#[tauri::command]
pub async fn update_install(app: tauri::AppHandle, state: State<'_, Updates>) -> Result<String> {
    let _busy = enter(&state)?;
    let staged = state
        .staged
        .lock()
        .map_err(|_| fail())?
        .clone()
        .ok_or("Tải bản cập nhật trước.")?;
    let bytes = std::fs::read(&staged.path).map_err(|_| fail())?;
    if bytes.len() as u64 != staged.asset.size
        || hex(&Sha256::digest(bytes)) != staged.asset.sha256.to_lowercase()
    {
        return Err(fail());
    }
    if semver::Version::parse(&staged.release.version).map_err(|_| fail())?
        <= semver::Version::parse(env!("CARGO_PKG_VERSION")).map_err(|_| fail())?
    {
        return Err(fail());
    }
    #[cfg(target_os = "android")]
    {
        let result =
            tauri_plugin_mini_transfer::install_update(app, staged.path.to_string_lossy().into())
                .await?;
        return Ok(result);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let target = std::env::current_exe().map_err(|_| fail())?;
        let dir = staged.path.parent().ok_or_else(fail)?;
        let script = dir.join("install-update.ps1");
        std::fs::write(&script, include_str!("update-windows.ps1")).map_err(|_| fail())?;
        let ready = dir.join("helper.ready");
        if ready.exists() {
            std::fs::remove_file(&ready).map_err(|_| fail())?;
        }
        let powershell = PathBuf::from(std::env::var_os("SystemRoot").ok_or_else(fail)?)
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let mut helper = std::process::Command::new(powershell)
            .creation_flags(0x08000000)
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(script)
            .arg("-ParentPid")
            .arg(std::process::id().to_string())
            .arg("-Source")
            .arg(&staged.path)
            .arg("-Target")
            .arg(target)
            .arg("-ExpectedHash")
            .arg(&staged.asset.sha256)
            .arg("-Ready")
            .arg(&ready)
            .spawn()
            .map_err(|_| fail())?;
        let mut found = false;
        for _ in 0..100 {
            if ready.exists() {
                found = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        if !found {
            let _ = helper.kill();
            let _ = helper.wait();
            return Err("Không khởi động được trình cập nhật; chưa đóng ứng dụng.".into());
        }
        app.exit(0);
        Ok("Đang khởi động lại để cập nhật.".into())
    }
    #[cfg(not(any(windows, target_os = "android")))]
    {
        let _ = app;
        Err("Nền tảng chưa hỗ trợ tự cập nhật.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn published_release_matches_pinned_key() {
        let release = decode(include_bytes!("../tests/fixtures/update.json")).unwrap();
        assert_eq!(release.version, "0.2.0");
    }
    fn release() -> Release {
        let mut assets = HashMap::new();
        for (platform, name) in [
            ("windows-x86_64", "MiniShareMega.exe"),
            ("android-aarch64", "MiniShareMega.apk"),
        ] {
            assets.insert(
                platform.into(),
                Asset {
                    url: format!(
                        "https://github.com/tux1cm/MiniShareMega/releases/download/v0.2.2/{name}"
                    ),
                    size: 10,
                    sha256: "a".repeat(64),
                },
            );
        }
        Release {
            version: "0.2.2".into(),
            released_at: "2026-12-11".into(),
            assets,
        }
    }
    #[test]
    fn rejects_wrong_origin_and_oversize() {
        let mut r = release();
        assert!(validate(&r).is_ok());
        r.assets.get_mut("windows-x86_64").unwrap().url = "https://evil.example/a.exe".into();
        assert!(validate(&r).is_err());
        r = release();
        r.assets.get_mut("android-aarch64").unwrap().size = u64::MAX;
        assert!(validate(&r).is_err());
    }
    #[test]
    fn rejects_unsigned_manifest() {
        let payload = STANDARD.encode(serde_json::to_vec(&release()).unwrap());
        let bytes = serde_json::to_vec(
            &serde_json::json!({"payload":payload,"signature":STANDARD.encode([0u8;64])}),
        )
        .unwrap();
        assert!(decode(&bytes).is_err());
    }
    #[test]
    fn accepts_signed_manifest_and_rejects_tampering() {
        use ed25519_dalek::{Signer, SigningKey};
        let signer = SigningKey::from_bytes(&[7u8; 32]);
        let payload = serde_json::to_vec(&release()).unwrap();
        let signature = signer.sign(&payload);
        let bytes=serde_json::to_vec(&serde_json::json!({"payload":STANDARD.encode(&payload),"signature":STANDARD.encode(signature.to_bytes())})).unwrap();
        assert!(decode_with_key(&bytes, &signer.verifying_key()).is_ok());
        let mut tampered = payload.clone();
        tampered[1] ^= 1;
        let bytes=serde_json::to_vec(&serde_json::json!({"payload":STANDARD.encode(tampered),"signature":STANDARD.encode(signature.to_bytes())})).unwrap();
        assert!(decode_with_key(&bytes, &signer.verifying_key()).is_err());
        assert!(public_key().is_ok());
    }
}
