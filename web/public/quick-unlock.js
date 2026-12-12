// Trusted-device opt-in, not anonymous backend access. Never store a password.
export async function initQuickUnlock({load,save,forget,status,api,backend,session,unlock,lock,isBusy,confirm,notify,biometricEnabled,useDevice=()=>{},blocked=()=>false,disable}){
  const $=id=>document.getElementById(id);
  let enabled=false,working=false,enrolling=false;
  async function refresh(){
    enabled=Boolean((await status()).enabled);
    $('quick-unlock-card').hidden=false;
    $('enable-quick-unlock').hidden=enabled;$('disable-quick-unlock').hidden=!enabled;
    $('quick-unlock-status').textContent=enabled
      ?'Đã bật: mở ứng dụng không hỏi mật khẩu hoặc sinh trắc học. Ai cầm thiết bị đều có thể xem và thao tác tệp.'
      :'Đã tắt. Bạn cần mật khẩu hoặc sinh trắc học khi mở lại ứng dụng.';
  }
  async function clear(currentToken){
    let failed=false;
    const credential=await load().catch(()=>{failed=true;return null;});
    // Clear local access even if offline; remote revocation may need Devices.
    await forget().catch(()=>{failed=true;});
    if(credential?.token&&credential.backend===backend()&&credential.token!==currentToken){
      try{await api('/v1/auth/logout',{method:'POST',body:{},token:credential.token});}
      finally{credential.token='';}
    }
    await refresh();
    if(failed||enabled)throw new Error('Device cleanup incomplete');
  }
  $('enable-quick-unlock').onclick=async()=>{
    if(working)return;
    if(blocked()){notify('Đăng xuất lại để hoàn tất xóa thông tin đăng nhập cũ.',true);return;}
    if(isBusy()){notify('Chờ tác vụ hiện tại hoàn tất.',true);return;}
    if(await biometricEnabled().catch(()=>true)){notify('Tắt sinh trắc học trước, đăng nhập lại rồi bật tự mở.',true);return;}
    const original=session(),originalBackend=backend();
    if(!original)return;
    if(!await confirm('Bật tự mở trên thiết bị này? Không hỏi mật khẩu/sinh trắc học. Bất kỳ ai cầm thiết bị đều có thể đọc, tải và xóa tệp.'))return;
    if(session()!==original||backend()!==originalBackend||isBusy()||await biometricEnabled().catch(()=>true))return;
    working=true;enrolling=true;let issued='';
    try{
      const result=await api('/v1/auth/enroll',{method:'POST',body:{label:'MyShare · Tự mở không xác thực cục bộ'}});
      issued=result.device_token;
      if(session()!==original||backend()!==originalBackend)throw new Error('Session changed');
      await save({backend:originalBackend,token:issued});
      if(session()!==original||backend()!==originalBackend){await forget();throw new Error('Session changed');}
      useDevice(issued);
      issued='';await refresh();notify('Đã bật tự mở trên thiết bị này.');
    }catch{
      if(issued)await api('/v1/auth/logout',{method:'POST',body:{},token:issued}).catch(()=>{});
      notify('Chưa bật được tự mở. Không lưu mật khẩu.',true);
    }finally{working=false;enrolling=false;}
  };
  $('disable-quick-unlock').onclick=async()=>{
    if(working)return;
    if(isBusy()){notify('Chờ tác vụ hiện tại hoàn tất.',true);return;}
    working=true;
    try{
      if(disable){if(!await disable())return;}
      else{await clear();await lock(false);}
      notify('Đã tắt tự mở. Đăng nhập bằng mật khẩu để tiếp tục.');
    }
    catch{await lock(false);notify('Đã khóa nhưng chưa xác nhận tắt tự mở/thu hồi quyền. Kiểm tra kho bảo mật và mục Thiết bị.',true);}
    finally{working=false;}
  };
  await refresh();
  return {refresh,clear,get enabled(){return enabled;},get working(){return working;},get enrolling(){return enrolling;},autoLogin:async()=>{
    if(blocked()||!enabled)return false;
    const originalSession=session();
    let credential;
    try{
      credential=await load();
      if(blocked()||session()!==originalSession)return false;
      if(!credential?.token||credential.backend!==backend())throw new Error('Backend mismatch');
      await unlock(credential.token);return true;
    }catch{
      await forget().catch(()=>{});await lock(false);await refresh();
      notify('Tự mở không còn khả dụng. Dùng mật khẩu MyShare.',true);return false;
    }finally{if(credential)credential.token='';}
  }};
}
