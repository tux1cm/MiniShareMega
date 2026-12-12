use tauri::{Runtime,plugin::{Builder,TauriPlugin}};
#[cfg(target_os="android")]
use tauri::Manager;
use serde_json::Value;

#[cfg(target_os="android")]
struct Mobile<R:Runtime>(tauri::plugin::PluginHandle<R>);
#[cfg(target_os="android")]
pub async fn install_update<R:Runtime>(app:tauri::AppHandle<R>,path:String)->Result<String,String>{
    let handle=app.state::<Mobile<R>>().0.clone();
    tauri::async_runtime::spawn_blocking(move||handle.run_mobile_plugin::<Value>("installUpdate",serde_json::json!({"path":path})))
        .await.map_err(|_|"Không mở được trình cài Android".to_string())?
        .map(|value|value["status"].as_str().unwrap_or("installer").to_string())
        .map_err(|_|"Không cài được APK. Kiểm tra quyền cài đặt và chữ ký ứng dụng.".to_string())
}
#[tauri::command]
async fn call<R:Runtime>(app:tauri::AppHandle<R>,op:String,payload:Value)->Result<Value,String>{
    if !["begin","write","finish","abort","start","stop","biometricStatus","biometricSave","biometricUnlock","biometricForget",
        "incomingTake","incomingRead","incomingForget","shareClear","shareBegin","shareWrite","shareFinish","shareAbort",
        "deviceStatus","deviceSave","deviceLoad","deviceForget"].contains(&op.as_str()){
        return Err("Unsupported transfer operation".into())
    }
    #[cfg(target_os="android")]
    {
        let handle=app.state::<Mobile<R>>().0.clone();
        tauri::async_runtime::spawn_blocking(move||handle.run_mobile_plugin(&op,payload))
            .await.map_err(|_|"Mobile transfer worker failed".to_string())?
            .map_err(|_|"Mobile file operation failed".to_string())
    }
    #[cfg(not(target_os="android"))]
    {let _=(app,payload);Err("Android only".into())}
}
pub fn init<R:Runtime>()->TauriPlugin<R>{
    Builder::new("mini-transfer")
        .invoke_handler(tauri::generate_handler![call])
        .setup(|app,api|{
            #[cfg(target_os="android")]
            {
                let handle=api.register_android_plugin("com.minishare.transfer","MiniTransferPlugin")?;
                app.manage(Mobile(handle));
            }
            #[cfg(not(target_os="android"))]
            let _=(app,api);
            Ok(())
        }).build()
}
