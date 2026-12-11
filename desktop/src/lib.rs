mod updates;
use minishare_mega::crypto::{Crypto, token_hash};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::PathBuf,
    sync::Mutex,
};
use tauri::{Manager, State};
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
// Public API endpoint. This is routing information, never a credential.
const PRODUCTION_BACKEND: &str =
    "https://br-cool-cloud-bihcb3r4-miniapi.compute.c-5.ap-southeast-1.aws.neon.tech";
fn default_true() -> bool {
    true
}
#[derive(Clone, Serialize, Deserialize)]
struct Settings {
    backend: String,
    download_dir: String,
    #[serde(default = "default_true")]
    close_to_tray: bool,
    #[serde(default)]
    note: String,
}
#[derive(Clone, Serialize, Deserialize)]
struct Source {
    id: String,
    path: PathBuf,
    name: String,
    size: u64,
    modified: u64,
}
#[derive(Serialize)]
struct SourceInfo {
    id: String,
    name: String,
    size: u64,
}
struct Partial {
    file: File,
    temp: PathBuf,
    destination: PathBuf,
}
struct Desktop {
    home: PathBuf,
    settings: Mutex<Settings>,
    sources: Mutex<HashMap<String, Source>>,
    downloads: Mutex<HashMap<String, Partial>>,
    crypto: Crypto,
}
#[tauri::command]
fn client_platform() -> &'static str {
    if cfg!(mobile) { "mobile" } else { "desktop" }
}
fn err(_: impl std::fmt::Debug) -> String {
    "Không hoàn tất thao tác Desktop. Kiểm tra quyền file/cấu hình.".into()
}
fn normalize_backend(value: &str) -> Result<String> {
    let url = url::Url::parse(value).map_err(err)?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if (!local && url.scheme() != "https")
        || !["https", "http"].contains(&url.scheme())
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Backend cần HTTPS; không đặt thông tin bí mật trong URL.".into());
    }
    Ok(url.as_str().trim_end_matches('/').into())
}
#[cfg(windows)]
fn credential(backend: &str) -> Result<keyring::Entry> {
    keyring::Entry::new("MiniShareMega/DesktopDevice/v1", &token_hash(backend)).map_err(err)
}
fn save_settings(d: &Desktop) -> Result<Settings> {
    let s = d.settings.lock().map_err(err)?.clone();
    std::fs::write(
        d.home.join("settings.json"),
        serde_json::to_vec(&s).map_err(err)?,
    )
    .map_err(err)?;
    Ok(s)
}
fn save_sources(d: &Desktop) -> Result<()> {
    let s = d.sources.lock().map_err(err)?;
    let encrypted = d.crypto.seal("desktop.sources", &*s).map_err(err)?;
    // The file contains only authenticated ciphertext. An incomplete write is detected,
    // not silently treated as an empty queue on restart.
    let tmp = d.home.join("sources.new");
    std::fs::write(&tmp, encrypted).map_err(err)?;
    std::fs::rename(tmp, d.home.join("sources.enc")).map_err(err)?;
    Ok(())
}
#[tauri::command]
fn desktop_settings(d: State<Desktop>) -> Result<Settings> {
    Ok(d.settings.lock().map_err(err)?.clone())
}
#[derive(Serialize)]
struct Credential {
    backend: String,
    token: Option<String>,
}
#[tauri::command]
fn load_device(d: State<Desktop>) -> Result<Credential> {
    let backend = d.settings.lock().map_err(err)?.backend.clone();
    #[cfg(windows)]
    let token = match credential(&backend)?.get_password() {
        Ok(s) => Some(s),
        Err(keyring::Error::NoEntry) => None,
        Err(e) => return Err(err(e)),
    };
    #[cfg(not(windows))]
    let token = None;
    Ok(Credential { backend, token })
}
#[tauri::command]
fn save_device(backend: String, token: String) -> Result<()> {
    let backend = normalize_backend(&backend)?;
    if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Device token không hợp lệ".into());
    }
    #[cfg(windows)]
    credential(&backend)?.set_password(&token).map_err(err)?;
    #[cfg(not(windows))]
    return Err("Nền tảng này chưa bật ghi nhớ Desktop".into());
    #[cfg(windows)]
    Ok(())
}
#[tauri::command]
fn forget_device(backend: String) -> Result<()> {
    #[cfg(windows)]
    match credential(&normalize_backend(&backend)?)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(e) => return Err(err(e)),
    }
    #[cfg(not(windows))]
    let _ = backend;
    Ok(())
}
#[tauri::command]
fn set_backend(d: State<Desktop>, backend: String) -> Result<()> {
    d.settings.lock().map_err(err)?.backend = normalize_backend(&backend)?;
    save_settings(&d)?;
    Ok(())
}
#[tauri::command]
fn set_close_to_tray(d: State<Desktop>, enabled: bool) -> Result<Settings> {
    d.settings.lock().map_err(err)?.close_to_tray = enabled;
    save_settings(&d)
}
#[tauri::command]
fn set_settings_note(d: State<Desktop>, note: String) -> Result<Settings> {
    if note.chars().count() > 4000 {
        return Err("Ghi chú tối đa 4000 ký tự.".into());
    }
    d.settings.lock().map_err(err)?.note = note;
    save_settings(&d)
}
#[cfg(not(mobile))]
#[tauri::command]
async fn choose_download_dir(app: tauri::AppHandle) -> Result<Settings> {
    let folder = tauri::async_runtime::spawn_blocking(|| rfd::FileDialog::new().pick_folder())
        .await
        .map_err(err)?;
    let d = app.state::<Desktop>();
    if let Some(folder) = folder {
        d.settings.lock().map_err(err)?.download_dir = folder.to_string_lossy().into();
    }
    save_settings(&d)
}
#[cfg(mobile)]
#[tauri::command]
async fn choose_download_dir(app: tauri::AppHandle) -> Result<Settings> {
    let d = app.state::<Desktop>();
    Ok(d.settings.lock().map_err(err)?.clone())
}
fn info(source: &Source) -> SourceInfo {
    SourceInfo {
        id: source.id.clone(),
        name: source.name.clone(),
        size: source.size,
    }
}
#[cfg(not(mobile))]
#[tauri::command]
async fn source_pick(app: tauri::AppHandle) -> Result<Vec<SourceInfo>> {
    let paths = tauri::async_runtime::spawn_blocking(|| rfd::FileDialog::new().pick_files())
        .await
        .map_err(err)?
        .unwrap_or_default();
    if paths.len() > 96 {
        return Err("Tối đa 96 file mỗi lượt".into());
    }
    let d = app.state::<Desktop>();
    let mut picked = vec![];
    {
        let mut sources = d.sources.lock().map_err(err)?;
        for path in paths {
            let meta = std::fs::metadata(&path).map_err(err)?;
            if !meta.is_file() {
                continue;
            }
            let modified = u64::try_from(
                meta.modified()
                    .map_err(err)?
                    .duration_since(std::time::UNIX_EPOCH)
                    .map_err(err)?
                    .as_nanos(),
            )
            .map_err(err)?;
            let s = Source {
                id: Uuid::new_v4().to_string(),
                name: path
                    .file_name()
                    .ok_or("Tên file không hợp lệ")?
                    .to_string_lossy()
                    .into(),
                size: meta.len(),
                modified,
                path,
            };
            picked.push(info(&s));
            sources.insert(s.id.clone(), s);
        }
    }
    save_sources(&d)?;
    Ok(picked)
}
#[cfg(mobile)]
#[tauri::command]
async fn source_pick(_app: tauri::AppHandle) -> Result<Vec<SourceInfo>> {
    Err("Chọn tệp trên thiết bị di động dùng hộp thoại của hệ thống.".into())
}
fn validate_source(d: &Desktop, id: &str) -> Result<Source> {
    let source = d
        .sources
        .lock()
        .map_err(err)?
        .get(id)
        .cloned()
        .ok_or("Không có quyền nguồn file này")?;
    let meta = std::fs::metadata(&source.path).map_err(err)?;
    let modified = u64::try_from(
        meta.modified()
            .map_err(err)?
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(err)?
            .as_nanos(),
    )
    .map_err(err)?;
    if source.size != meta.len() || source.modified != modified {
        return Err("Nguồn file đã thay đổi. Chọn lại đúng file.".into());
    }
    Ok(source)
}
#[tauri::command]
fn source_info(d: State<Desktop>, id: String) -> Result<SourceInfo> {
    Ok(info(&validate_source(&d, &id)?))
}
#[tauri::command]
fn source_read(d: State<Desktop>, id: String, offset: u64, length: u64) -> Result<Vec<u8>> {
    if length > 1048576 {
        return Err("Chunk vượt 1 MiB".into());
    }
    let source = validate_source(&d, &id)?;
    if offset
        .checked_add(length)
        .is_none_or(|end| end > source.size)
    {
        return Err("Chunk không hợp lệ".into());
    }
    let mut file = File::open(source.path).map_err(err)?;
    file.seek(SeekFrom::Start(offset)).map_err(err)?;
    let mut data = vec![0; length as usize];
    file.read_exact(&mut data).map_err(err)?;
    Ok(data)
}
#[tauri::command]
fn source_forget(d: State<Desktop>, id: String) -> Result<()> {
    d.sources.lock().map_err(err)?.remove(&id);
    save_sources(&d)
}
fn safe_name(name: &str) -> String {
    let name: String = name
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let name = name.trim_end_matches([' ', '.']);
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit());
    if name.is_empty() {
        "download".into()
    } else if reserved {
        format!("_{name}")
    } else {
        name.into()
    }
}
#[derive(Serialize)]
struct Started {
    id: String,
}
#[tauri::command]
fn save_begin(d: State<Desktop>, name: String) -> Result<Started> {
    let directory = PathBuf::from(&d.settings.lock().map_err(err)?.download_dir);
    if !directory.is_dir() {
        return Err("Thư mục download không tồn tại".into());
    }
    let name = safe_name(&name);
    let path = PathBuf::from(&name);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path
        .extension()
        .map(|s| format!(".{}", s.to_string_lossy()))
        .unwrap_or_default();
    let mut destination = directory.join(&name);
    let mut counter = 0;
    while destination.exists() {
        counter += 1;
        destination = directory.join(format!("{stem} ({counter}){ext}"));
        if counter > 10000 {
            return Err("Không tìm được tên file trống".into());
        }
    }
    let id = Uuid::new_v4().to_string();
    let temp = directory.join(format!(".minishare-{id}.part"));
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(err)?;
    d.downloads.lock().map_err(err)?.insert(
        id.clone(),
        Partial {
            file,
            temp,
            destination,
        },
    );
    Ok(Started { id })
}
#[tauri::command]
fn save_write(d: State<Desktop>, id: String, bytes: Vec<u8>) -> Result<()> {
    if bytes.len() > 262144 {
        return Err("Chunk vượt 256 KiB".into());
    }
    d.downloads
        .lock()
        .map_err(err)?
        .get_mut(&id)
        .ok_or("Download không còn hoạt động")?
        .file
        .write_all(&bytes)
        .map_err(err)
}
#[derive(Serialize)]
struct Saved {
    name: String,
}
#[tauri::command]
fn save_finish(d: State<Desktop>, id: String) -> Result<Saved> {
    let partial = d
        .downloads
        .lock()
        .map_err(err)?
        .remove(&id)
        .ok_or("Download không tồn tại")?;
    partial.file.sync_all().map_err(err)?;
    drop(partial.file);
    // MoveFileEx WITHOUT REPLACE_EXISTING supports NTFS/exFAT and fails if another
    // process creates the destination. Never overwrite the user's existing file.
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let from: Vec<u16> = partial
            .temp
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        let to: Vec<u16> = partial
            .destination
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        let ok = unsafe {
            windows_sys::Win32::Storage::FileSystem::MoveFileExW(
                from.as_ptr(),
                to.as_ptr(),
                windows_sys::Win32::Storage::FileSystem::MOVEFILE_WRITE_THROUGH,
            )
        };
        if ok == 0 {
            let _ = std::fs::remove_file(&partial.temp);
            return Err("Không công bố được file; không ghi đè đích đã có.".into());
        }
    }
    #[cfg(not(windows))]
    {
        if let Err(error) = std::fs::hard_link(&partial.temp, &partial.destination) {
            let _ = std::fs::remove_file(&partial.temp);
            return Err(err(error));
        }
        std::fs::remove_file(&partial.temp).map_err(err)?;
    }
    Ok(Saved {
        name: partial
            .destination
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into(),
    })
}
#[tauri::command]
fn save_abort(d: State<Desktop>, id: String) -> Result<()> {
    if let Some(p) = d.downloads.lock().map_err(err)?.remove(&id) {
        drop(p.file);
        std::fs::remove_file(p.temp).map_err(err)?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(not(mobile))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.show();
            let _ = w.set_focus();
        }
    }));
    builder
        .plugin(tauri_plugin_mini_transfer::init())
        .setup(|app| {
            app.manage(updates::Updates::default());
            #[cfg(mobile)]
            {
                // Android is a password-gated client of the shared remote backend.
                // Never start a private database/server or persist MEGA keys on the phone.
                let _ = app;
                Ok(())
            }
            #[cfg(not(mobile))]
            {
                let home = app.path().app_data_dir()?;
                std::fs::create_dir_all(&home)?;
                let settings_path = home.join("settings.json");
                let settings = if settings_path.exists() {
                    serde_json::from_slice(&std::fs::read(settings_path)?)?
                } else {
                    let download = app.path().download_dir()?;
                    Settings {
                        backend: PRODUCTION_BACKEND.into(),
                        download_dir: download.to_string_lossy().into(),
                        close_to_tray: true,
                        note: String::new(),
                    }
                };
                let crypto = Crypto::load(&token_hash(&format!("desktop:{}", home.display())))
                    .map_err(std::io::Error::other)?;
                let sources_path = home.join("sources.enc");
                let sources = if sources_path.exists() {
                    crypto
                        .open("desktop.sources", &std::fs::read_to_string(sources_path)?)
                        .map_err(std::io::Error::other)?
                } else {
                    HashMap::new()
                };
                let backend = settings.backend.clone();
                app.manage(Desktop {
                    home: home.clone(),
                    settings: Mutex::new(settings),
                    sources: Mutex::new(sources),
                    downloads: Mutex::new(HashMap::new()),
                    crypto,
                });
                #[cfg(not(mobile))]
                {
                    use tauri::{
                        menu::{Menu, MenuItem},
                        tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
                    };
                    let show = MenuItem::with_id(app, "show", "Mở MiniShare", true, None::<&str>)?;
                    let exit =
                        MenuItem::with_id(app, "exit", "Thoát hoàn toàn", true, None::<&str>)?;
                    let menu = Menu::with_items(app, &[&show, &exit])?;
                    let mut tray = TrayIconBuilder::new()
                        .tooltip("MiniShare")
                        .menu(&menu)
                        .on_menu_event(|app, event| match event.id().as_ref() {
                            "show" => {
                                if let Some(w) = app.get_webview_window("main") {
                                    let _ = w.show();
                                    let _ = w.set_focus();
                                }
                            }
                            "exit" => app.exit(0),
                            _ => {}
                        })
                        .on_tray_icon_event(|tray, event| {
                            if matches!(
                                event,
                                TrayIconEvent::Click {
                                    button: MouseButton::Left,
                                    button_state: MouseButtonState::Up,
                                    ..
                                }
                            ) {
                                if let Some(w) = tray.app_handle().get_webview_window("main") {
                                    let _ = w.show();
                                    let _ = w.set_focus();
                                }
                            }
                        });
                    if let Some(icon) = app.default_window_icon() {
                        tray = tray.icon(icon.clone());
                    }
                    tray.build(app)?;
                    // Only start the bundled loopback backend if no service owns its port.
                    if backend == "http://localhost:8788" {
                        tauri::async_runtime::spawn(async move {
                            let Ok(listener) =
                                tokio::net::TcpListener::bind("127.0.0.1:8788").await
                            else {
                                return;
                            };
                            if let Ok(state) = minishare_mega::server::App::open(8788).await {
                                let _ = axum_serve(listener, state).await;
                            }
                        });
                    }
                }
                Ok(())
            }
        })
        .invoke_handler(tauri::generate_handler![
            updates::update_info,
            updates::update_check,
            updates::update_download,
            updates::update_install,
            client_platform,
            desktop_settings,
            load_device,
            save_device,
            forget_device,
            set_backend,
            set_close_to_tray,
            set_settings_note,
            choose_download_dir,
            source_pick,
            source_info,
            source_read,
            source_forget,
            save_begin,
            save_write,
            save_finish,
            save_abort
        ])
        .on_window_event(|window, event| {
            #[cfg(not(mobile))]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let close_to_tray = window
                    .app_handle()
                    .state::<Desktop>()
                    .settings
                    .lock()
                    .map(|settings| settings.close_to_tray)
                    .unwrap_or(true);
                if close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    window.app_handle().exit(0);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("MiniShare Desktop initialization failed");
}

async fn axum_serve(
    listener: tokio::net::TcpListener,
    state: minishare_mega::App,
) -> std::io::Result<()> {
    // Kept in a helper to make local server lifecycle independent of a WebView window.
    minishare_mega::server::serve(listener, state).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filenames_and_backend_urls() {
        assert_eq!(safe_name("../CON.txt"), ".._CON.txt");
        assert_eq!(safe_name("CON.txt"), "_CON.txt");
        assert!(normalize_backend("http://public.example").is_err());
        assert!(normalize_backend("https://user:pass@example.com").is_err());
        assert_eq!(
            normalize_backend("https://api.example/").unwrap(),
            "https://api.example"
        );
        assert_eq!(
            normalize_backend(PRODUCTION_BACKEND).unwrap(),
            PRODUCTION_BACKEND
        );
    }
    #[test]
    fn settings_defaults_keep_tray_behavior_and_empty_note() {
        let settings: Settings = serde_json::from_str(
            r#"{"backend":"https://api.example","download_dir":"C:\\Downloads"}"#,
        )
        .unwrap();
        assert!(settings.close_to_tray);
        assert!(settings.note.is_empty());
    }
}
