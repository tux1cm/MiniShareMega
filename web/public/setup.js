import {Storage} from './vendor/mega.js';
import {serializeGrant,safeError} from './storage.js';
import {API_BASE} from './config.js';
import {chooseDriveFolder} from './setup-folders.js';
import {loadDriveTree} from './mega-tree.js';
const $=id=>document.getElementById(id);
const api=localStorage.getItem('minishare.mega.api')||API_BASE;
const status=await fetch(api+'/v1/setup/status',{credentials:'omit',cache:'no-store'}).then(r=>r.json()).catch(()=>null);
if(!status){$('status').textContent='Không kết nối được backend Rust.';$('submit').disabled=true;}
else if(status.configured){$('status').textContent='Đã cấu hình. Dùng màn hình mật khẩu MiniShare; không ghi đè cấu hình cũ.';$('submit').disabled=true;}
else $('status').textContent=`Backend ${status.mode}. Chưa dùng Neon nếu đang ở local-sqlite.`;
$('setup-form').addEventListener('submit',async event=>{
  event.preventDefault();
  const appPassword=$('app-password').value;
  if([...appPassword].length<6){$('status').textContent='Mật khẩu MiniShare ít nhất 6 ký tự.';return;}
  const password=$('mega-password').value,email=$('email').value.trim(),mfa=$('mfa').value.trim();
  $('mega-password').value='';$('mfa').value='';$('app-password').value='';$('submit').disabled=true;
  let storage,stage='login';
  try {
    $('status').textContent='Đang liên kết MEGA…';
    storage=new Storage({email,password,secondFactorCode:mfa||undefined,keepalive:false,userAgent:null,
      fetch:(url,init={})=>{
        if(new URL(url).protocol!=='https:')throw new Error('HTTPS_REQUIRED');
        return fetch(url,{...init,credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(180000)});
      }});
    storage.on('error',()=>{});await storage.ready;
    stage='folder';
    $('status').textContent='Đã đăng nhập MEGA. Đang tải cây thư mục…';
    await loadDriveTree(storage);
    let root=$('root').value.trim();
    if(!root) {
      if(!confirm('Tạo một thư mục MiniShare mới trong MEGA? Không nhập hoặc thay đổi file cũ.'))return;
      root=(await storage.root.mkdir('MiniShare-'+crypto.randomUUID())).nodeId;
    }
    if(!storage.files[root]){
      // Refresh once in case the folder was just created in the MEGA website.
      await storage.reload();
      if(!storage.files[root]){
        root=await chooseDriveFolder(storage,document);
        if(!root){$('status').textContent='Đã hủy chọn thư mục; chưa lưu cấu hình hoặc thay đổi file.';return;}
        $('root').value=root;
      }
    }
    const node=storage.files[root];let ancestor=node;
    const seen=new Set();
    while(ancestor&&ancestor!==storage.root&&!seen.has(ancestor.nodeId)){seen.add(ancestor.nodeId);ancestor=ancestor.parent;}
    if(!node){
      const wrongCase=Object.keys(storage.files).some(id=>id.toLowerCase()===root.toLowerCase());
      throw safeError(wrongCase
        ?'Đăng nhập MEGA thành công nhưng mã thư mục sai chữ hoa/thường. Chép chính xác mã sau /fm/ trên URL thư mục.'
        :'Đăng nhập MEGA thành công nhưng không tìm thấy thư mục này trong tài khoản. Kiểm tra đúng tài khoản và chép lại mã sau /fm/ trên URL thư mục.');
    }
    if(!node.directory)throw safeError('Mã đã nhập là file, không phải thư mục. Hãy chọn thư mục riêng cho MiniShare.');
    if(node===storage.root||ancestor!==storage.root)throw safeError('Hãy chọn thư mục riêng trong Cloud Drive, không chọn thư mục gốc, thùng rác hoặc thư mục được chia sẻ.');
    stage='save';
    $('status').textContent='Đang lưu cấu hình bảo mật vào backend…';
    const response=await fetch(api+'/v1/setup',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({password:appPassword,mega:serializeGrant(storage,root)}),credentials:'omit',cache:'no-store'});
    if(!response.ok){$('status').textContent=`Chưa lưu được cấu hình (HTTP ${response.status}). Không gửi mật khẩu vào chat.`;return;}
    const result=await response.json();
    sessionStorage.setItem('minishare.mega.web-session',result.access_token);
    storage.api.close();storage=null;
    location.assign('./');
   }catch(error) {
    const code=typeof error?.message==='string'?error.message.match(/^(E[A-Z]+) \(-\d+\):/)?.[1]:null;
    const known={
      EMFAREQUIRED:'MEGA yêu cầu mã 2FA cho tài khoản này.',
      ENOENT:'MEGA không chấp nhận email/mật khẩu. Kiểm tra lại thông tin tài khoản.',
      ERATELIMIT:'MEGA đang giới hạn số lần thử. Chờ một lúc rồi thử lại.',
      EBLOCKED:'MEGA báo tài khoản bị chặn. Kiểm tra trực tiếp trên MEGA.',
      EOVERQUOTA:'MEGA báo vượt hạn mức tài khoản.',
    };
    $('status').textContent=error?.safeMessage||known[code]||(stage==='login'
      ?'Chưa đăng nhập được MEGA. Kiểm tra kết nối mạng; chưa xác định nguyên nhân cụ thể.'
      :stage==='folder'?'Đã đăng nhập MEGA nhưng chưa kiểm tra/tạo được thư mục.'
      :'Đã đăng nhập và kiểm tra thư mục; chưa lưu được cấu hình. Kiểm tra backend/mạng rồi thử lại.');
  }finally{
    if(storage){try{await storage.close();}catch{/* No secret logging */}}
    $('submit').disabled=false;
  }
});
