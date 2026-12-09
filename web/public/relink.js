import {Storage} from './vendor/mega.js';
import {serializeGrant} from './storage.js';
import {API_BASE} from './config.js';
import {loadDriveTree} from './mega-tree.js';
const $=id=>document.getElementById(id);
let api=localStorage.getItem('minishare.mega.api')||API_BASE,token=sessionStorage.getItem('minishare.mega.web-session');
if(window.__TAURI__?.core?.invoke){
  const credential=await window.__TAURI__.core.invoke('load_device').catch(()=>null);
  if(credential?.token){token=credential.token;api=credential.backend;}
}
const response=await fetch(api+'/v1/storage/session',{headers:{Authorization:`Bearer ${token||''}`},credentials:'omit',cache:'no-store'});
const binding=response.ok?(await response.json()).mega:null;
$('submit').disabled=!binding;
$('status').textContent=binding?'Chỉ chấp nhận cùng tài khoản và folder đã cấu hình.':'Cần mở khóa MiniShare trước.';
$('form').onsubmit=async event=>{
  event.preventDefault();if(!binding)return;
  const email=$('email').value.trim(),password=$('password').value,mfa=$('mfa').value.trim();
  $('password').value='';$('mfa').value='';$('submit').disabled=true;let storage;
  try{
    storage=new Storage({email,password,secondFactorCode:mfa||undefined,keepalive:false,userAgent:null,
      fetch:(url,init={})=>{
        if(new URL(url).protocol!=='https:')throw new Error('HTTPS_REQUIRED');
        return fetch(url,{...init,credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(180000)});
      }});
    storage.on('error',()=>{});await storage.ready;
    await loadDriveTree(storage);
    if(storage.user!==binding.user||!storage.files[binding.root_handle]?.directory)throw new Error('WRONG_BINDING');
    const r=await fetch(api+'/v1/storage/relink',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
      body:JSON.stringify(serializeGrant(storage,binding.root_handle)),credentials:'omit',cache:'no-store'});
    if(!r.ok)throw new Error('SAVE_FAILED');
    storage.api.close();storage=null;location.assign('./');
  }catch{$('status').textContent='Chưa liên kết lại được. Kiểm tra đúng tài khoản, 2FA và mạng. Không thay đổi dữ liệu.';}
  finally{if(storage){try{await storage.close();}catch{}}$('submit').disabled=false;}
};
