// Read-only folder selection. No public links, mutations or catalog imports.
export function driveFolders(storage){
  const root=storage.root;
  if(!root)return [];
  const result=[];
  for(const node of Object.values(storage.files)){
    if(!node.directory||node.nodeId===root.nodeId)continue;
    const parts=[],seen=new Set();let current=node;
    while(current&&current.nodeId!==root.nodeId&&!seen.has(current.nodeId)){
      seen.add(current.nodeId);parts.unshift(current.name||'(Không tên)');current=current.parent;
    }
    if(current?.nodeId===root.nodeId)result.push({id:node.nodeId,label:parts.join(' / ')});
  }
  return result.sort((a,b)=>a.label.localeCompare(b.label,'vi'));
}

export async function chooseDriveFolder(storage,document){
  const folders=driveFolders(storage);
  if(!folders.length)throw Object.assign(new Error('NO_DRIVE_FOLDERS'),{
    safeMessage:'Đã đăng nhập MEGA nhưng danh sách tải về không có thư mục con trong Cloud Drive. Chưa thay đổi dữ liệu. Kiểm tra tài khoản đăng nhập hoặc thử lại sau.'
  });
  const $=id=>document.getElementById(id),select=$('folder-select');
  select.replaceChildren();
  const placeholder=document.createElement('option');
  placeholder.value='';placeholder.textContent='— Chọn thư mục bạn muốn dùng —';select.append(placeholder);
  for(const folder of folders){
    const option=document.createElement('option');option.value=folder.id;option.textContent=folder.label;select.append(option);
  }
  $('folder-confirm').disabled=true;
  select.onchange=()=>{$('folder-confirm').disabled=!select.value;};
  $('folder-picker').hidden=false;
  $('status').textContent='Đã đăng nhập MEGA. Không tìm thấy mã đã nhập; chọn đúng thư mục từ danh sách bên dưới. Chưa tạo hoặc sửa file nào.';
  try{
    return await new Promise(resolve=>{
      $('folder-confirm').onclick=()=>{
        if(folders.some(folder=>folder.id===select.value))resolve(select.value);
      };
      $('folder-cancel').onclick=()=>resolve(null);
    });
  }finally{
    $('folder-picker').hidden=true;select.onchange=null;
    $('folder-confirm').onclick=null;$('folder-cancel').onclick=null;
    select.replaceChildren();
  }
}
