export async function initUpdates({invoke,isBusy,setBusy,notify,native}){
  const $=id=>document.getElementById(id),status=$('update-status'),check=$('check-update'),install=$('install-update');
  let candidate=null,downloaded=false,working=false;
  try{
    const info=native?await invoke('update_info'):await (await fetch('./version.json',{cache:'no-store'})).json();
    $('app-version').textContent=`MiniShare ${info.version} · Phát hành ${info.released_at}`;
    const sidebar=$('sidebar-version');if(sidebar)sidebar.textContent=`v${info.version}`;
  }catch{$('app-version').textContent='MiniShare · Chưa đọc được phiên bản';}
  if(!native){status.textContent='Web cập nhật khi tải lại trang sau khi bản mới được deploy.';check.hidden=true;return;}
  async function checkNow(silent=false){
    if(working)return;
    working=true;check.disabled=true;
    try{
      candidate=await invoke('update_check');downloaded=false;
      install.hidden=!candidate;
      if(candidate){
        const panel=$('update-panel');if(panel)panel.open=true;
        status.textContent=`Có bản ${candidate.version} · ${candidate.released_at}. Chỉ cập nhật khi hàng đợi đã hoàn tất.`;
        install.textContent='Tải và cập nhật';
        if(silent)notify(`Có MiniShare ${candidate.version}. Vào Cài đặt → Ứng dụng để cập nhật.`);
      }else status.textContent='Bạn đang dùng bản mới nhất.';
    }catch{status.textContent='Chưa kiểm tra được bản mới. Bạn vẫn dùng bản hiện tại bình thường.';}
    finally{working=false;check.disabled=false;}
  }
  check.onclick=()=>checkNow();
  install.onclick=async()=>{
    if(working||!candidate)return;
    if(isBusy()){notify('Chờ truyền tệp và hàng đợi hoàn tất trước khi cập nhật.',true);return;}
    working=true;setBusy(true);check.disabled=true;install.disabled=true;
    try{
      if(!downloaded){
        status.textContent='Đang tải và xác minh chữ ký/hash bộ cài…';
        await invoke('update_download');downloaded=true;
      }
      status.textContent='Bộ cài đã xác minh. Đang mở trình cập nhật…';
      const result=await invoke('update_install');
      if(result==='permission'){
        status.textContent='Cho phép MiniShare cài ứng dụng, rồi quay lại bấm Cài bản đã tải.';
        install.textContent='Cài bản đã tải';
      }else{
        status.textContent='Xác nhận cập nhật trong hộp thoại Android. Nếu đã hủy, bạn có thể bấm cài lại.';
        install.textContent='Cài bản đã tải';
      }
    }catch{
      status.textContent='Cập nhật chưa hoàn tất; bản hiện tại được giữ nguyên. Kiểm tra mạng/quyền cài đặt rồi thử lại.';
    }finally{working=false;setBusy(false);check.disabled=false;install.disabled=false;}
  };
  await checkNow(true);
}
