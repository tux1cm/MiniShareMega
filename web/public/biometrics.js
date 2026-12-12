// Android authenticates/decrypts in Keystore. JS never persists biometric tokens.
export async function initBiometrics({call,api,backend,session,unlock,lock,isBusy,notify,canEnable=()=>true,blocked=()=>false}){
  const $=id=>document.getElementById(id);
  let working=false,enrolling=false;
  async function refresh(){
    const status=await call('biometricStatus');
    $('biometric-card').hidden=false;
    $('enable-biometric').hidden=Boolean(status.enabled);
    $('enable-biometric').disabled=!status.supported;
    $('disable-biometric').hidden=!status.enabled;
    $('biometric-login').hidden=blocked()||!status.enabled||!status.supported;
    $('biometric-status').textContent=status.enabled
      ?'Đã bật. Tự hiện xác thực khi khởi động ứng dụng; vẫn có thể dùng mật khẩu.'
      :status.supported?'Bật sau khi đăng nhập bằng mật khẩu. Chỉ lưu token thiết bị đã mã hóa, không lưu mật khẩu.'
      :'Thiết bị chưa có sinh trắc học đủ an toàn hoặc chưa đăng ký vân tay/khuôn mặt. Bạn vẫn dùng mật khẩu bình thường.';
    return status;
  }
  async function clear(token){
    const status=await call('biometricStatus').catch(()=>null);
    let failed=!status;
    await call('biometricForget').catch(()=>{failed=true;});
    if(status?.device_id)await api(`/v1/devices/${status.device_id}`,{method:'DELETE',token});
    if((await refresh()).enabled||failed)throw new Error('Biometric cleanup incomplete');
  }
  $('enable-biometric').onclick=async()=>{
    if(working)return;
    if(blocked()){notify('Đăng xuất lại để hoàn tất xóa thông tin đăng nhập cũ.',true);return;}
    if(!canEnable()){notify('Tắt tự mở không xác thực trước khi bật sinh trắc học.',true);return;}
    if(isBusy()){notify('Chờ tác vụ hiện tại hoàn tất.',true);return;}
    working=true;enrolling=true;$('enable-biometric').disabled=true;
    let issued='';const originalSession=session();
    try{
      const credential=await api('/v1/auth/enroll',{method:'POST',body:{label:'MyShare Android · Sinh trắc học'}});
      issued=credential.device_token;
      if(session()!==originalSession)throw new Error('Session changed');
      await call('biometricSave',{backend:backend(),token:issued});
      if(session()!==originalSession){await call('biometricForget');throw new Error('Session changed');}
      issued='';await refresh();notify('Đã bật đăng nhập sinh trắc học.');
    }catch{
      // Cancelled native enrollment must not leave an unused device credential.
      if(issued)await api('/v1/auth/logout',{method:'POST',body:{},token:issued}).catch(()=>{});
      notify('Chưa bật sinh trắc học. Hãy đăng nhập bằng mật khẩu và xác nhận vân tay/khuôn mặt; hủy xác thực sẽ không bật.',true);
    }finally{issued='';working=false;enrolling=false;$('enable-biometric').disabled=false;}
  };
  $('biometric-login').onclick=async()=>{
    if(working||blocked())return;
    working=true;$('biometric-login').disabled=true;$('auth-submit').disabled=true;
    try{
      const credential=await call('biometricUnlock');
      if(blocked()){credential.token='';return;}
      if(credential.backend!==backend())throw new Error('Backend mismatch');
      try{await unlock(credential.token);}
      finally{credential.token='';}
    }catch{
      await lock(false);
      $('auth-error').textContent='Chưa mở khóa được bằng sinh trắc học. Thử lại hoặc dùng mật khẩu MyShare.';
      $('auth-error').hidden=false;
    }finally{working=false;$('biometric-login').disabled=false;$('auth-submit').disabled=false;}
  };
  $('disable-biometric').onclick=async()=>{
    if(working)return;
    if(isBusy()){notify('Chờ tác vụ hiện tại hoàn tất.',true);return;}
    working=true;
    // lock() clears runtime access, revokes this device and deletes local ciphertext/key.
    try{if(await lock(true)!==false)notify('Đã tắt sinh trắc học trên thiết bị này.');}
    catch{notify('Đã khóa ứng dụng. Kiểm tra mạng để thu hồi thiết bị nếu cần.',true);}
    finally{working=false;}
  };
  const initial=await refresh();
  let autoAttempted=false;
  return {clear,get working(){return working;},get enrolling(){return enrolling;},autoLogin:async()=>{
    if(autoAttempted)return;
    autoAttempted=true;
    if(initial.enabled&&initial.supported)await $('biometric-login').onclick();
  }};
}
