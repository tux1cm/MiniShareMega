import {API_BASE} from './config.js';
import {MegaProvider,displayError,safeError} from './storage.js';
import {PrivateCache} from './cache.js';
import {orderRecovered} from './recovery.js';
import {initUpdates} from './updates.js';
import {initBiometrics} from './biometrics.js';
import {formatTimestamp} from './time.js';
import {MAX_FILE_BYTES} from './limits.js';
import {initSharing} from './sharing.js';
import {initQuickUnlock} from './quick-unlock.js';

const $=id=>document.getElementById(id),$$=selector=>[...document.querySelectorAll(selector)];
const SESSION='minishare.mega.web-session';
const LOGOUT_PENDING='minishare.mega.logout-pending';
function logoutPending(){
  try{return localStorage.getItem(LOGOUT_PENDING)==='1';}catch{return true;}
}
function blockDeviceLogin(){
  localStorage.setItem(LOGOUT_PENDING,'1');
  $('biometric-login').hidden=true;
}
let native=Boolean(window.__TAURI__?.core?.invoke);
let mobile=false;
const invoke=(command,args={})=>window.__TAURI__.core.invoke(command,args);
const mobileCall=(op,payload={})=>invoke('plugin:mini-transfer|call',{op,payload});
async function foreground(start){
  if(!mobile)return;
  try{await mobileCall(start?'start':'stop');}
  catch{if(start)toast('Chưa bật được thông báo truyền nền. Giữ ứng dụng mở khi truyền.',true);}
}
const state={token:'',api:localStorage.getItem('minishare.mega.api')||API_BASE,epoch:0,files:[],messages:[],
  cursor:0,before:null,more:false,folder:null,page:'files',provider:null,cache:null,journal:[],queue:[],
   transferring:false,stop:false,quota:null,loaded:false,refreshing:false,refreshTask:null,recovering:false,retrying:false,
   previewUrl:null,selected:new Set(),selecting:false};
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=name=>`<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const size=n=>n>=1073741824?(n/1073741824).toFixed(1)+' GB':n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?(n/1024).toFixed(1)+' KB':n+' B';
const date=formatTimestamp;
const isReady=f=>f.status==='ready';
const fileById=id=>state.files.find(f=>f.id===id);
function badge(f){
  const ext=f.name.split('.').pop().toLowerCase();
  const type=f.is_folder?'DIR':({pdf:'PDF',xlsx:'XLS',xls:'XLS',csv:'XLS',doc:'DOC',docx:'DOC',zip:'ZIP','7z':'ZIP',rar:'ZIP',
    txt:'TXT',md:'TXT',png:'IMG',jpg:'IMG',jpeg:'IMG',webp:'IMG',mp4:'VID',webm:'VID',mov:'VID'})[ext]||'FILE';
  return `<span class="file-badge ${type.toLowerCase()}">${f.is_folder?icon('files'):type}</span>`;
}
function toast(text,bad=false){
  const item=document.createElement('div');item.className='toast '+(bad?'bad':'good');
  const span=document.createElement('span');span.textContent=text;item.append(span);$('toast-stack').append(item);
  setTimeout(()=>item.remove(),bad?9000:5000);
}
function errorText(error){
  if(error?.safeMessage)return error.safeMessage;
  const code=error?.apiCode;
  const messages={wrong_password:'Mật khẩu không đúng.',wait_15_minutes:'Thử sai quá nhiều lần. Chờ 15 phút.',
    setup_required:'Chủ ứng dụng chưa cấu hình hệ thống.',id_conflict:'UUID đã tồn tại với dữ liệu khác.',
    binding_mismatch:'Sai tài khoản/thư mục MEGA.',folder_not_empty:'Thư mục còn file; chuyển hoặc xóa từng file trước.',
    folder_cycle:'Không thể chuyển thư mục vào chính nó hoặc thư mục con.',file_not_ready:'File chưa sẵn sàng hoặc đang xóa.',
    metadata_unavailable:'Backend/database chưa sẵn sàng. Giữ tác vụ để thử lại.',invalid_name:'Tên không hợp lệ.',
    invalid_parent:'Thư mục đích không hợp lệ.',session_expired:'Phiên hết hạn. Nhập lại mật khẩu MyShare.'};
  return messages[code]||displayError(error);
}
async function api(path,{method='GET',body,token=state.token,signal}={}){
  const epoch=state.epoch,base=state.api;
  const headers={};if(token)headers.Authorization=`Bearer ${token}`;if(body!==undefined)headers['Content-Type']='application/json';
  let r;
  try{r=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),
    credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
    signal:AbortSignal.any([signal,AbortSignal.timeout(30000)].filter(Boolean))});}
  catch{throw safeError('Không kết nối được backend. Kiểm tra mạng/địa chỉ backend; chưa xác nhận thao tác thành công.');}
  const value=await r.json().catch(()=>({}));
  if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi.');
  if(!r.ok){
    if(r.status===401&&token&&token===state.token){await lock(false);}
    throw Object.assign(new Error('API_FAILURE'),{apiCode:value.error});
  }
  return value;
}
function showPage(page){
  closeMenus();
  state.page=page;
  $$('.page').forEach(el=>{el.hidden=el.id!==`page-${page}`;el.classList.toggle('active',!el.hidden);});
  $$('[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===page));
  if(page==='chat')$('chat-scroll').scrollTop=$('chat-scroll').scrollHeight;
}
async function saveJournal(){if(state.cache)await state.cache.save({journal:state.journal});renderTasks();}
function renderTasks(){
  const pending=state.journal.filter(t=>!['done','cancelled'].includes(t.status));
  $('task-summary').textContent=pending.length?`${pending.length} tác vụ cần xử lý. File chưa hoàn tất vẫn được giữ để đối soát.`:'Không có tác vụ đang chờ.';
  $('pending-tasks').replaceChildren();
  for(const task of pending){
    const p=document.createElement('p');p.textContent=`${task.name} — ${task.status}`;
    const queued=state.queue.some(q=>q.task.id===task.id),active=state.activeUpload===task.id;
    if(task.operation==='delete'&&!queued&&!active){const button=document.createElement('button');button.className='button danger-outline';button.textContent='Tiếp tục xóa';
      button.onclick=()=>retryTasks().catch(e=>toast(errorText(e),true));p.append(' ',button);}
    else if((task.is_folder||task.node_handle)&&!queued&&!active){
      const button=document.createElement('button');button.className='button subtle';
      button.textContent=task.is_folder&&!task.node_handle?'Tiếp tục tạo thư mục':'Tiếp tục';
      button.onclick=()=>retryTasks().catch(e=>toast(errorText(e),true));p.append(' ',button);}
    else if(task.operation!=='text'&&!queued&&!active){const button=document.createElement('button');button.className='button subtle';button.textContent='Chọn lại file nguồn';
      button.onclick=()=>{$('file-picker').dataset.epoch=state.epoch;$('file-picker').dataset.retry=task.id;$('file-picker').click();};p.append(' ',button);}
    if(queued||active){const button=document.createElement('button');button.className='button danger-outline';button.textContent='Hủy tệp';
      button.onclick=()=>cancelUpload(task.id).catch(e=>toast(errorText(e),true));p.append(' ',button);}
    $('pending-tasks').append(p);
  }
}
async function cancelUpload(id){
  if(state.activeUpload===id){state.provider?.cancel();return;}
  const item=state.queue.find(q=>q.task.id===id);
  if(!item)return;
  state.queue=state.queue.filter(q=>q.task.id!==id);item.task.status='cancelled';
  if(item.task.shared_id){await state.sharing?.forget(item.task.shared_id);delete item.task.shared_id;}
  await saveJournal();
}
function renderFiles(){
  const query=$('file-search').value.trim().toLocaleLowerCase('vi');
  const list=state.files.filter(f=>query?f.name.toLocaleLowerCase('vi').includes(query):f.parent_id===state.folder);
  list.sort((a,b)=>Number(b.is_folder)-Number(a.is_folder)||b.created_at-a.created_at||a.name.localeCompare(b.name));
  const binaries=state.files.filter(f=>!f.is_folder),ready=binaries.filter(isReady);
  $('stat-total').textContent=binaries.length;$('stat-ready').textContent=ready.length;
  $('stat-size').textContent=state.quota?`${size(state.quota.used)} / ${size(state.quota.total)}`:size(ready.reduce((n,f)=>n+f.size,0));
  $('storage-summary-value').textContent=state.quota?`${size(state.quota.used)} / ${size(state.quota.total)}`:
    `${size(ready.reduce((n,f)=>n+f.size,0))} trong MyShare`;
  $('file-summary').textContent=`${list.length} mục`;$('file-empty').hidden=list.length>0;
  $('file-empty').querySelector('p').textContent=query?'Thử một tên khác hoặc xóa từ khóa tìm kiếm.':'Thêm tệp đầu tiên để dùng chung trên các thiết bị.';
  $('file-empty').querySelector('h3').textContent=query?'Không tìm thấy tệp':'Kho tệp của bạn';
  $('file-footer').textContent=`${ready.length} tệp sẵn sàng`;
  $('file-rows').innerHTML=list.map((f,index)=>`<tr><td><div class="file-main"><span class="file-order" aria-label="Thứ tự ${index+1}">${String(index+1).padStart(2,'0')}</span>${badge(f)}<div class="file-info">
    <button class="file-name" data-action="${f.is_folder?'open':state.selecting&&isReady(f)?'select':'menu'}" data-id="${f.id}" title="${esc(f.name)}">${esc(f.name)}</button>
    <small class="file-detail" title="Thời gian Việt Nam · GMT+7">${f.is_folder?'Thư mục':`<span class="file-size">${size(f.size)}</span>`} · ${date(f.updated_at)}</small>
    ${!isReady(f)?'<small class="file-pending">Chưa sẵn sàng · cần đối soát</small>':''}</div></div></td>
    <td>${f.is_folder?'—':size(f.size)}</td><td>${date(f.updated_at)}</td><td><div class="file-actions">
    <button class="icon-button more-button" data-action="menu" data-id="${f.id}" aria-label="Tùy chọn cho ${esc(f.name)}" aria-haspopup="menu" aria-expanded="false">⋮</button>
    </div></td><td class="file-select-cell">
    ${state.selecting&&!f.is_folder&&isReady(f)?`<label class="file-select-label"><input type="checkbox" class="file-select" data-select="${f.id}" aria-label="Chọn ${esc(f.name)}" ${state.selected.has(f.id)?'checked':''}></label>`:''}</td></tr>`).join('');
  updateSelectedActions();
  const crumbs=[{id:null,name:'Tất cả tệp'}];let f=fileById(state.folder),seen=new Set(),chain=[];
  while(f&&!seen.has(f.id)){seen.add(f.id);chain.unshift({id:f.id,name:f.name});f=fileById(f.parent_id);}crumbs.push(...chain);
  $('breadcrumbs').hidden=chain.length===0;
  $('breadcrumbs').replaceChildren(...crumbs.map(c=>{const b=document.createElement('button');b.className='button subtle';b.textContent=c.name;
    b.onclick=()=>openFolder(c.id);return b;}));
  renderAttach();
}
function updateSelectedActions(){
  const count=state.files.filter(f=>state.selected.has(f.id)&&!f.is_folder&&isReady(f)).length;
  for(const id of ['download-selected','delete-selected'])$(id).disabled=count===0;
  $('selection-count').textContent=count?`Đã chọn ${count} tệp`:'Chưa chọn tệp';
  $('selection-bar').hidden=!state.selecting;
  $('selection-toggle').hidden=state.selecting;
  $('selection-toggle').disabled=!state.files.some(f=>!f.is_folder&&isReady(f));
}
function setDeleteStatus(text){const label=$('selection-count');if(label)label.textContent=text;}
function setSelecting(enabled,render=true){
  state.selecting=enabled;
  if(!enabled)state.selected.clear();
  $('page-files').classList.toggle('selecting',enabled);
  if(render)renderFiles();else updateSelectedActions();
}
function openFolder(id){
  // Bulk actions apply to the folder that is currently visible. Leaving the
  // selection active while browsing elsewhere risked deleting unseen files.
  if(state.selecting)setSelecting(false,false);
  state.folder=id;renderFiles();
}
function closeFileMenu(restoreFocus=false){
  $('file-menu').hidden=true;
  if(state.menuAnchor){
    state.menuAnchor.setAttribute('aria-expanded','false');
    if(restoreFocus&&state.menuAnchor.isConnected)state.menuAnchor.focus();
  }
  state.menuAnchor=null;
}
function closeMenus(){
  closeFileMenu();
  $('add-menu').hidden=true;$('add-menu-trigger').setAttribute('aria-expanded','false');
}
function openFileMenu(file,anchor){
  closeMenus();state.menuAnchor=anchor;
  const actions=file.is_folder?[['open','Mở thư mục','files']]:
    [['preview','Xem trước','eye'],['download','Tải xuống','download'],['attach','Đính kèm Chat','paperclip'],['select','Chọn tệp','check']];
  if(mobile&&!file.is_folder)actions.splice(2,0,['share','Chia sẻ sang ứng dụng khác','upload']);
  actions.push(['rename','Đổi tên','file'],['move','Di chuyển','files'],['delete','Xóa tệp','trash']);
  const menu=$('file-menu');
  menu.innerHTML=actions.map(([action,label,glyph])=>`<button role="menuitem" class="${action==='delete'?'delete':''}" data-action="${action}" data-id="${file.id}" ${['preview','download','share','attach','select'].includes(action)&&!isReady(file)?'disabled':''}>${icon(glyph)}${label}</button>`).join('');
  menu.hidden=false;anchor.setAttribute('aria-expanded','true');
  const rect=anchor.getBoundingClientRect();
  menu.style.left=Math.max(8,Math.min(rect.right-menu.offsetWidth,window.innerWidth-menu.offsetWidth-8))+'px';
  menu.style.top=Math.max(8,Math.min(rect.bottom+6,window.innerHeight-menu.offsetHeight-8))+'px';
  menu.querySelector('button:not(:disabled)')?.focus();
}
function fileAction(action,file,anchor){
  if(action==='menu'){openFileMenu(file,anchor);return;}
  closeMenus();
  if(action==='open'){openFolder(file.id);return;}
  if(action==='select'){
    if(file.is_folder||!isReady(file))return;
    state.selected.has(file.id)?state.selected.delete(file.id):state.selected.add(file.id);
    setSelecting(true);return;
  }
  if(action==='download'){download(file);return;}
  const fn={preview,share:shareFile,attach:()=>attach(file.id),delete:removeFile,rename,move}[action];
  if(fn)Promise.resolve(fn(file)).catch(e=>toast(errorText(e),true));
}
function settingsTab(tab,focus=false){
  $$('[data-settings-tab]').forEach(button=>{
    const active=button.dataset.settingsTab===tab;
    button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;
    if(active&&focus)button.focus();
  });
  $$('.settings-group').forEach(group=>{group.hidden=group.id!==`settings-${tab}`;});
}
function renderChat(){
  $('chat-empty').hidden=state.messages.length>0;
  $('chat-count').hidden=!state.messages.length;$('chat-count').textContent=state.messages.length>99?'99+':state.messages.length;
  $('chat-messages').innerHTML=state.messages.map(m=>{
    const file=m.file_id?fileById(m.file_id):null;
    if(m.file_id)return `<div class="message-bubble attach-bubble"><div class="attach-heading"><span>${icon('paperclip')} Tệp đính kèm</span>
      <button class="message-icon" data-chat="copy" data-id="${m.id}" title="Sao chép tên">${icon('copy')}</button></div>
      <div class="attach-content">${badge(file||{name:'file',is_folder:false})}<div class="attach-details"><strong>${esc(file?.name||'File không còn khả dụng')}</strong><small>${file?size(file.size):''}</small></div>
      <button class="icon-button cyan" data-chat="download" data-id="${m.id}" title="Tải xuống" ${!file||!isReady(file)?'disabled':''}>${icon('download')}</button></div>
      <div class="attach-button-row"><button class="attach-danger" data-chat="delete-message" data-id="${m.id}">Xóa tin</button>
      <button class="attach-danger" data-chat="delete-file" data-id="${m.id}" ${!file?'disabled':''}>Xóa tệp</button></div><div class="message-time">${date(m.created_at)}</div></div>`;
    return `<div class="message-bubble"><div class="message-row"><div class="message-body">${esc(m.text)}</div><div class="message-actions">
      <button class="message-icon" data-chat="copy" data-id="${m.id}" title="Sao chép">${icon('copy')}</button>
      <button class="message-icon" data-chat="delete-message" data-id="${m.id}" title="Xóa tin">${icon('close')}</button></div></div>
      <div class="message-time">${date(m.created_at)}</div></div>`;
  }).join('');
  let older=$('older-messages');
  if(!older){older=document.createElement('button');older.id='older-messages';older.className='button subtle';older.textContent='Tải tin cũ hơn';
    older.onclick=()=>loadOlder().catch(e=>toast(errorText(e),true));$('chat-scroll').prepend(older);}
  older.hidden=!state.more;
}
function renderAttach(){
  const q=$('attach-search').value.trim().toLocaleLowerCase('vi');
  $('attach-list').innerHTML=state.files.filter(f=>!f.is_folder&&isReady(f)&&f.name.toLocaleLowerCase('vi').includes(q))
    .map(f=>`<button class="attach-choice" data-attach="${f.id}">${badge(f)}<span class="attach-choice-info"><strong>${esc(f.name)}</strong><small>${size(f.size)} · Có sẵn trên MEGA</small></span>${icon('paperclip')}</button>`).join('');
}
function applyChange(change){
  const {kind,id,data}=change;
  if(kind==='file.upsert'){const index=state.files.findIndex(f=>f.id===id);if(index<0)state.files.push(data);else state.files[index]=data;
    if(data.status!=='ready')state.selected.delete(id);}
  if(kind==='file.delete'){state.files=state.files.filter(f=>f.id!==id);state.messages=state.messages.filter(m=>m.file_id!==id);state.selected.delete(id);}
  if(kind==='message.upsert'){const index=state.messages.findIndex(m=>m.id===id);if(index<0)state.messages.push(data);else state.messages[index]=data;}
  if(kind==='message.delete')state.messages=state.messages.filter(m=>m.id!==id);
}
function refresh(initial=false){
  if(!state.token)return Promise.resolve();
  // Callers that ask for a refresh while one is running must wait for that same
  // request instead of returning early and then acting on a stale catalog.
  if(state.refreshTask)return state.refreshTask;
  const epoch=state.epoch;
  state.refreshing=true;
  const task=(async()=>{
    if(initial||!state.loaded){
      const snapshot=await api('/v1/snapshot');const history=await api('/v1/messages?limit=50');
      if(epoch!==state.epoch)return;
      state.files=snapshot.files;state.messages=history.messages.reverse();state.cursor=snapshot.cursor;
      state.before=history.next_cursor;state.more=history.has_more;state.loaded=true;
    }
    let more=true;
    while(more){
      const delta=await api(`/v1/changes?after=${state.cursor}&limit=100`);
      if(epoch!==state.epoch)return;
      for(const change of delta.changes)applyChange(change);
      state.cursor=delta.cursor;more=delta.has_more;
    }
    renderFiles();renderChat();
    if(!initial){
      // A file can be marked deleting by another tab whose confirmation failed.
      // Surface it as a retryable journal task instead of leaving it stranded.
      const adopted=await adoptDeletingTasks().catch(()=>0);
      if(adopted)toast(`${adopted} tệp xóa dở dang; bấm “Tiếp tục xóa” trong tác vụ chờ để hoàn tất.`,true);
    }
  })();
  state.refreshTask=task;
  const clear=()=>{if(state.refreshTask===task){state.refreshTask=null;state.refreshing=false;}};
  task.then(clear,clear);
  return task;
}
async function loadOlder(){
  if(!state.more)return;const oldHeight=$('chat-scroll').scrollHeight;
  const page=await api(`/v1/messages?limit=50&before=${state.before}`),known=new Set(state.messages.map(m=>m.id));
  state.messages=[...page.messages.reverse().filter(m=>!known.has(m.id)),...state.messages];
  state.before=page.next_cursor;state.more=page.has_more;renderChat();
  $('chat-scroll').scrollTop=$('chat-scroll').scrollHeight-oldHeight;
}
async function adoptDeletingTasks(){
  let added=0;
  for(const file of state.files.filter(f=>f.status==='deleting')){
    if(state.journal.some(t=>t.operation==='delete'&&t.id===file.id&&!['done','cancelled'].includes(t.status)))continue;
    state.journal.push({operation:'delete',id:file.id,node_handle:file.node_handle,name:file.name,
      account_id:file.account_id,root_handle:file.root_handle,status:'pending_delete'});
    added++;
  }
  if(added)await saveJournal();
  return added;
}
async function reconcileRecovery(){
  if(state.recovering||state.transferring||!state.provider)return;
  state.recovering=true;
  const epoch=state.epoch,provider=state.provider;
  let imported=0,backupFailed=0,conflicts=0;
  try{
    // The current backend remains authoritative for names and virtual folders.
    // Backfill only this product's ready catalog, never either old project.
    for(const file of state.files.filter(isReady)){
      if(epoch!==state.epoch)return;
      try{await provider.backupRecord(file);}catch{backupFailed++;}
    }
    if(epoch!==state.epoch)return;
    const found=provider.recoveryRecords();
    const ordered=orderRecovered(found.records,state.files);
    conflicts+=ordered.skipped+found.invalid;
    for(const record of ordered.records){
      if(epoch!==state.epoch)return;
      try{await api('/v1/files/commit',{method:'POST',body:record});imported++;}
      catch(error){
        // Never bypass backend tombstones, deletion intents or UUID conflicts.
        if(['deleted_id','id_conflict','binding_mismatch','invalid_parent','file_not_ready','state_conflict'].includes(error.apiCode))conflicts++;
        else throw error;
      }
    }
    if(imported){await refresh();toast(`Đã tự nhận ${imported} tệp/thư mục MyShare từ MEGA.`);}
    if(found.legacy)toast(`${found.legacy} file từ bản thử cũ chưa có metadata khôi phục. Mở bản local đã cập nhật một lần để bổ sung; không cần upload lại.`,true);
    if(backupFailed||conflicts)toast(`Metadata khôi phục chưa hoàn tất: ${backupFailed} bản chưa lưu, ${conflicts} mục xung đột/không hợp lệ. Không tự ghi đè.`,true);
  }finally{if(epoch===state.epoch)state.recovering=false;}
}
async function unlock(token){
  state.token=token;const epoch=++state.epoch;
  state.refreshing=false;state.refreshTask=null;state.retrying=false;
  const {mega}=await api('/v1/storage/session');
  state.cache=new PrivateCache(`${state.api}|${mega.user}|${mega.root_handle}`);
  const cached=await state.cache.load();if(epoch!==state.epoch)return;
  state.journal=cached?.journal||[];
  const provider=new MegaProvider();state.provider=provider;
  // Chat/catalog may load while MEGA reconnects; storage failure does not silently destroy metadata.
  await refresh(true);
  if(epoch!==state.epoch)return;
  const adopted=await adoptDeletingTasks();
  if(epoch!==state.epoch)return;
  let storageError=false;
  try{await provider.connect(mega);const quota=await provider.quota();if(epoch===state.epoch)state.quota=quota;}
  catch{storageError=true;toast('Đã mở MyShare; kết nối MEGA chưa sẵn sàng. Chat vẫn dùng được.',true);}
  if(epoch!==state.epoch){provider.clear();return;}
  if(!storageError)await reconcileRecovery().catch(()=>toast('Đã mở MyShare; chưa đối soát xong metadata trên MEGA. Bấm Làm mới để thử lại.',true));
  if(epoch!==state.epoch){provider.clear();return;}
  sessionStorage.setItem(SESSION,token);
  $('auth-modal').hidden=true;$('app-shell').hidden=false;$('app-shell').inert=false;$('mobile-nav').hidden=false;
  $('status-dot').classList.add('online');$('connection-label').textContent='Đã mở khóa';
  $('mobile-status').textContent='Đã kết nối';
  $('mega-info').textContent=storageError?'MEGA chưa kết nối. Kiểm tra mạng hoặc liên kết lại.':'Đã liên kết MEGA; không cần đăng nhập MEGA khi sử dụng hằng ngày.';
  renderFiles();renderChat();renderTasks();showPage(state.page);
  if(adopted)toast(`${adopted} tệp xóa dở dang; bấm “Tiếp tục xóa” trong tác vụ chờ để hoàn tất.`,true);
  if(state.quickUnlock)await state.quickUnlock.refresh().catch(()=>{});
  state.sharing?.receive();
  if(native){
    $('auth-title').textContent='Desktop';$('choose-download-folder').hidden=false;
    $('desktop-window-card').hidden=false;$('desktop-note-card').hidden=false;
    const settings=await invoke('desktop_settings');
    $('download-folder').textContent=settings.download_dir;
    $('close-to-tray').checked=settings.close_to_tray!==false;
    $('settings-note').value=settings.note||'';$('note-status').textContent='';
  }
}
async function lock(revoke=true){
  const token=state.token,backend=state.api;
  if(state.transferring)void foreground(false);
  ++state.epoch;state.stop=true;state.provider?.clear();state.provider=null;state.token='';
  state.sharing?.clear();
  state.files=[];state.messages=[];state.journal=[];state.cache=null;state.loaded=false;state.queue=[];
  state.quota=null;state.cursor=0;state.folder=null;state.selected.clear();state.recovering=false;
  state.refreshing=false;state.refreshTask=null;state.retrying=false;state.activeUpload=null;state.transferring=false;
  sessionStorage.removeItem(SESSION);
  closePreview();for(const id of ['attach-modal','confirm-modal'])$(id).hidden=true;
  state.cancelConfirmation?.();
  state.resetSelection?.();
  $('app-shell').hidden=true;$('app-shell').inert=true;$('mobile-nav').hidden=true;
  $('auth-modal').hidden=false;$('auth-password').value='';$('file-rows').replaceChildren();$('chat-messages').replaceChildren();
  $('progress-box').hidden=true;renderTasks();
  // Hide content and cancel transfers immediately, even when the backend is offline.
  if(revoke){
    $('auth-submit').disabled=true;state.loggingOut=true;
    try{
      let failed=false;
      if(state.clearDeviceAccess){
        try{await state.clearDeviceAccess(token,backend);}catch{failed=true;}
      }
      if(token)await api('/v1/auth/logout',{method:'POST',body:{},token}).catch(error=>{
        if(error.apiCode!=='session_expired')failed=true;
      });
      if(failed){
        $('auth-error').textContent='Đã khóa nhưng chưa xác nhận xóa thông tin đăng nhập hoặc thu hồi phiên. Đăng nhập bằng mật khẩu và kiểm tra mục Thiết bị.';
        $('auth-error').hidden=false;
      }
      return !failed;
    }finally{state.loggingOut=false;$('auth-submit').disabled=false;}
  }
}
$('auth-form').onsubmit=async event=>{
  event.preventDefault();if(state.loggingOut)return;
  const password=$('auth-password').value;$('auth-password').value='';
  $('auth-submit').disabled=true;$('auth-error').hidden=true;
  try{
    const result=await api('/v1/web/login',{method:'POST',body:{password},token:''});
    await unlock(result.access_token);
    // Remembering this device is now an explicit Settings opt-in.
  }catch(error){$('auth-error').textContent=errorText(error);$('auth-error').hidden=false;}
  finally{$('auth-submit').disabled=false;}
};
function transferProgress(name,p){
  $('progress-box').hidden=false;$('progress-title').textContent=`${p.phase}: ${name}`;
  const percent=p.total?Math.min(99,100*p.bytes/p.total):0;
  $('progress-percent').textContent=`${percent.toFixed(0)}%${p.speed?' · '+size(p.speed)+'/s':''}`;
  $('progress-bar').style.width=percent+'%';
}
async function commitTask(task){
  const epoch=state.epoch;
  if(task.account_id!==state.provider.account||task.root_handle!==state.provider.rootHandle)throw safeError('Tác vụ khác account/root; không xử lý.');
  const record={id:task.id,account_id:task.account_id,root_handle:task.root_handle,node_handle:task.node_handle,
    name:task.name,size:task.size,mime:task.mime,sha256:task.sha256,parent_id:task.parent_id,is_folder:Boolean(task.is_folder)};
  await state.provider.backupRecord(record);
  if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi.');
  await api('/v1/files/commit',{method:'POST',body:record});
  if(task.attach)await api('/v1/messages',{method:'POST',body:{id:task.message_id,text:null,file_id:task.id}});
  task.status='done';await saveJournal();
  if(epoch!==state.epoch)return;
  if(task.shared_id)await state.sharing?.forget(task.shared_id);
  if(native&&task.source_id)await invoke('source_forget',{id:task.source_id}).catch(()=>{});
}
async function runUploads(){
  if(state.transferring)return;state.transferring=true;state.stop=false;const epoch=state.epoch,provider=state.provider;
  await foreground(true);
  try{
    while(state.queue.length&&!state.stop){
      if(epoch!==state.epoch)return;
      const {file,task}=state.queue.shift();
      state.activeUpload=task.id;
      try{
        if(!state.provider||epoch!==state.epoch)break;
        task.status='uploading';await saveJournal();
        if(epoch!==state.epoch)return;
        const result=await provider.upload(file,task,p=>{if(epoch===state.epoch)transferProgress(task.name,p);},
          async()=>{if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi.');await saveJournal();});
        if(epoch!==state.epoch)return;
        // Save completed node before network metadata commit. Never upload twice on metadata failure.
        task.node_handle=result.handle;task.sha256=result.sha256;task.status='pending_metadata';await saveJournal();
        if(epoch!==state.epoch)break;
        transferProgress(task.name,{phase:'Đang xác nhận metadata',bytes:task.size,total:task.size,speed:0});
        await commitTask(task);if(epoch!==state.epoch)return;
        toast(`Đã tải lên: ${task.name}`);await refresh();
      }catch(error){
        if(epoch!==state.epoch)return;
        if(task.shared_id){await state.sharing?.forget(task.shared_id);delete task.shared_id;}
        task.status=task.node_handle?'pending_metadata':'needs_source_or_reconciliation';
        if(epoch===state.epoch)await saveJournal().catch(()=>{});
        if(epoch===state.epoch)toast(errorText(error),true);
      }finally{if(epoch===state.epoch)state.activeUpload=null;}
    }
    if(epoch!==state.epoch)return;
    await refresh();if(epoch!==state.epoch)return;
    const quota=await provider.quota().catch(()=>state.quota);
    if(epoch===state.epoch){state.quota=quota;renderFiles();}
  }finally{
    if(epoch===state.epoch)await foreground(false);
    if(epoch===state.epoch){state.transferring=false;$('progress-box').hidden=true;renderTasks();}
  }
}
async function enqueue(files,attach=false,retryId=null){
  if(state.updating)throw safeError('Đang cập nhật MyShare. Chờ hoàn tất trước khi thêm tệp.');
  if(!state.token)throw safeError('Mở khóa MyShare trước.');
  const epoch=state.epoch,accepted=[],shared=[];
  for(const file of files){
    if(!file.size){toast('Bỏ qua file rỗng hoặc không đọc được.',true);continue;}
    if(file.size>MAX_FILE_BYTES){toast(`Tệp vượt giới hạn 5 GB: ${file.name}. Không thêm vào hàng đợi.`,true);continue;}
    accepted.push(file);
  }
  if(!accepted.length)return;
  if(state.journal.filter(t=>!['done','cancelled'].includes(t.status)).length+accepted.length>96)throw safeError('Hàng chờ tối đa 96 file. Xử lý tác vụ đang chờ trước.');
  for(const file of accepted){
    const old=retryId?state.journal.find(t=>t.id===retryId):null;
    if(old&&(old.size!==file.size||old.name!==file.name))throw safeError('Chọn lại đúng file nguồn ban đầu.');
    if(state.queue.some(q=>q.task.id===old?.id))continue;
    const task=old||{id:crypto.randomUUID(),account_id:state.provider.account,root_handle:state.provider.rootHandle,
      parent_handle:state.provider.rootHandle,parent_id:state.folder,name:file.name,size:file.size,mime:file.type||'application/octet-stream',
      attach,message_id:crypto.randomUUID(),status:'queued',source_id:file.source_id,shared_id:file.shared_id};
    if(file.shared_id){task.shared_id=file.shared_id;shared.push(file.shared_id);}
    if(!old)state.journal.push(task);state.queue.push({file,task});retryId=null;
  }
  await saveJournal();if(epoch!==state.epoch)return [];
  runUploads().catch(e=>{if(epoch===state.epoch)toast(errorText(e),true);});
  return shared;
}
async function chooseFiles(attach=false){
  const epoch=state.epoch;
  if(native){
    const sources=await invoke('source_pick');
    if(epoch!==state.epoch){
      for(const {id} of sources)await invoke('source_forget',{id}).catch(()=>{});
      return;
    }
    const files=sources.map(nativeSource);
    await enqueue(files,attach);
  }else{$('file-picker').dataset.epoch=epoch;$('file-picker').dataset.attach=attach?'1':'0';$('file-picker').click();}
}
function mimeForName(name){
  return ({pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',
    txt:'text/plain',md:'text/plain',json:'application/json',csv:'text/csv',mp4:'video/mp4',webm:'video/webm',mp3:'audio/mpeg',
    ogg:'audio/ogg',wav:'audio/wav'})[name.split('.').pop().toLowerCase()]||'application/octet-stream';
}
function nativeSource(source){
  return {name:source.name,size:source.size,type:source.mime||mimeForName(source.name),source_id:source.id,
    slice:(a,b)=>({arrayBuffer:async()=>{
      const bytes=await invoke('source_read',{id:source.id,offset:a,length:Math.min(b,source.size)-a});
      return Uint8Array.from(bytes).buffer;
    }})};
}
async function retryTasks(){
  if(state.retrying)throw safeError('Đang tiếp tục tác vụ; chờ hoàn tất.');
  if(state.transferring)throw safeError('Chờ tác vụ hiện tại.');
  if(!state.provider)throw safeError('MEGA chưa kết nối; chưa thể tiếp tục tác vụ.');
  state.retrying=true;state.transferring=true;
  const epoch=state.epoch,provider=state.provider;
  try{
    await provider.refresh();
    if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi.');
    for(const task of state.journal.filter(t=>!['done','cancelled'].includes(t.status))){
      if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi.');
      if(task.operation==='text'){
        await api('/v1/messages',{method:'POST',body:{id:task.id,text:task.text,file_id:null}});
        task.status='done';await saveJournal();continue;
      }
      if(task.account_id!==state.provider.account||task.root_handle!==state.provider.rootHandle)continue;
      if(task.operation==='delete'){
        if(!task.node_handle)throw safeError('Tác vụ xóa thiếu node MEGA; cần đối soát thủ công.');
        // A durable local task may predate a failed delete-intent request.
        // Revalidate backend state before touching remote bytes (notably folders).
        try{await api(`/v1/files/${task.id}/delete-intent`,{method:'POST',body:{}});}
        catch(error){
          if(error.apiCode==='not_found'){task.status='done';await saveJournal();continue;}
          throw error;
        }
        if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi.');
        await provider.remove(task.node_handle);
        if(epoch!==state.epoch)return;
        await api(`/v1/files/${task.id}/delete-confirm`,{method:'POST',body:{node_handle:task.node_handle}});
        task.status='done';await saveJournal();continue;
      }
      if(task.is_folder&&!task.node_handle){
        task.node_handle=(await state.provider.createFolder(task.id,state.provider.rootHandle)).nodeId;
        if(epoch!==state.epoch)return;
        task.status='pending_metadata';await saveJournal();
      }
      if(task.node_handle){
        if(epoch!==state.epoch)return;
        if(!await provider.exists(task.node_handle))throw safeError('File remote đã mất; không commit.');
        if(epoch!==state.epoch)return;
        await commitTask(task);
      }else if(native&&task.source_id){
        const source=await invoke('source_info',{id:task.source_id}).catch(()=>null);
        if(epoch!==state.epoch)return;
        if(source)state.queue.push({file:nativeSource(source),task});
      }
    }
    if(epoch===state.epoch)await refresh();
  }finally{
    if(epoch===state.epoch){
      state.retrying=false;state.transferring=false;
      if(state.queue.length)runUploads().catch(e=>toast(errorText(e),true));
    }
  }
}
async function makeSink(file,picker,epoch){
  if(native){
    const {id}=await invoke('save_begin',{name:file.name});
    return {write:async chunk=>{for(let off=0;off<chunk.length;off+=262144)await invoke('save_write',{id,bytes:Array.from(chunk.subarray(off,off+262144))});},
      close:async()=>{const out=await invoke('save_finish',{id});if(epoch===state.epoch)toast('Đã lưu '+out.name);},abort:()=>invoke('save_abort',{id})};
  }
  if(mobile){
    const {id}=await mobileCall('begin',{name:file.name,mime:file.mime||mimeForName(file.name)});
    return {write:async chunk=>{
      for(let offset=0;offset<chunk.length;offset+=262144){
        const bytes=chunk.subarray(offset,offset+262144);let raw='';
        for(let n=0;n<bytes.length;n+=32768)raw+=String.fromCharCode(...bytes.subarray(n,n+32768));
        await mobileCall('write',{id,data:btoa(raw)});
      }
    },close:async()=>{await mobileCall('finish',{id});if(epoch===state.epoch)toast('Đã lưu vào Downloads/MyShare');},
    abort:()=>mobileCall('abort',{id})};
  }
  if(picker){const handle=await picker;if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi.');
    const writable=await handle.createWritable();return {write:c=>writable.write(c),close:()=>writable.close(),abort:()=>writable.abort()};}
  const parts=[];let n=0;
  return {write:async c=>{n+=c.length;if(n>64*1048576)throw safeError('File vượt trần Blob 64 MiB. Chọn nơi lưu trực tiếp.');parts.push(c);},
    close:async()=>{const url=URL.createObjectURL(new Blob(parts,{type:file.mime})),a=document.createElement('a');a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);},
    abort:async()=>{parts.length=0;}};
}
async function downloadOne(file,picker,epoch,provider){
  if(epoch!==state.epoch)return;
  const sink=await makeSink(file,picker,epoch);
  if(epoch!==state.epoch){await sink.abort().catch(()=>{});return;}
  await provider.download(file,sink,p=>{if(epoch===state.epoch)transferProgress(file.name,p);});
  if(epoch===state.epoch)toast('Đã tải và kiểm SHA-256: '+file.name);
}
async function finishTransfer(epoch,background=true){
  if(epoch!==state.epoch)return;
  if(background)await foreground(false);
  if(epoch!==state.epoch)return;
  state.transferring=false;$('progress-box').hidden=true;
  if(state.queue.length)runUploads().catch(e=>{if(epoch===state.epoch)toast(errorText(e),true);});
}
function download(file){
  if(state.transferring){toast('Chờ tác vụ hiện tại.',true);return;}
  let picker=null;
  if(!native&&!mobile&&file.size>64*1048576){
    if(!window.showSaveFilePicker){toast('Trình duyệt chưa hỗ trợ tải file lớn trực tiếp ra đĩa. Dùng Desktop hoặc Chrome/Edge.',true);return;}
    picker=window.showSaveFilePicker({suggestedName:file.name});picker.catch(()=>{});
  }
  const epoch=state.epoch,provider=state.provider;
  state.transferring=true;
  (async()=>{
    await foreground(true);
    await downloadOne(file,picker,epoch,provider);
  })().catch(e=>{if(epoch===state.epoch)toast(errorText(e),true);}).finally(()=>finishTransfer(epoch));
}
async function shareFile(file){
  if(!mobile||!state.sharing)throw safeError('Chia sẻ tệp hiện dành cho Android.');
  if(!state.token||!isReady(file)||file.is_folder)throw safeError('Mở khóa và chọn tệp đã sẵn sàng.');
  if(state.transferring||state.queue.length||state.updating)throw safeError('Chờ hàng đợi truyền tệp hoàn tất trước khi chia sẻ.');
  state.transferring=true;const epoch=state.epoch,provider=state.provider;
  let sink;
  try{
    await foreground(true);
    if(epoch!==state.epoch)return;
    toast('Đang tải và kiểm tra tệp trước khi mở bảng chia sẻ…');
    try{sink=await state.sharing.sink(file);}
    catch{throw safeError('Không tạo được tệp chia sẻ tạm. Kiểm tra dung lượng trống trên điện thoại rồi thử lại.');}
    if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi.');
    // MegaProvider only closes the sink after verifying the whole-file digest.
    await provider.download(file,sink,p=>{if(epoch===state.epoch)transferProgress(file.name,p);});
  }catch(error){await sink?.abort().catch(()=>{});if(epoch===state.epoch)throw error;}
  finally{
    if(epoch===state.epoch)await foreground(false);
    if(epoch===state.epoch){
      state.transferring=false;$('progress-box').hidden=true;
      if(state.queue.length)runUploads().catch(e=>toast(errorText(e),true));
    }
  }
}
async function downloadSelected(){
  if(state.transferring)throw safeError('Chờ tác vụ hiện tại.');
  const files=state.files.filter(f=>state.selected.has(f.id)&&!f.is_folder&&isReady(f));
  if(!files.length)throw safeError('Đánh dấu file cần tải trong cột thao tác.');
  if(!native&&!mobile&&files.some(f=>f.size>64*1048576))throw safeError('Web: tải từng file lớn để chọn nơi lưu. Desktop/Android hỗ trợ hàng đợi nhiều file.');
  const epoch=state.epoch,provider=state.provider;
  state.transferring=true;state.stop=false;
  await foreground(true);
  try{
    for(const file of files){
      if(state.stop||epoch!==state.epoch)break;
      await downloadOne(file,null,epoch,provider);
    }
  }finally{await finishTransfer(epoch);}
}
function closePreview(){if(state.previewUrl)URL.revokeObjectURL(state.previewUrl);state.previewUrl=null;$('preview-body').replaceChildren();$('preview-modal').hidden=true;}
async function preview(file){
  if(state.transferring)throw safeError('Chờ tác vụ truyền hiện tại.');
  if(file.size>36*1048576)throw safeError('File lớn: tải về để xem. Chưa bật streaming media/seek an toàn cho MEGA.');
  const ext=file.name.split('.').pop().toLowerCase();
  if(!['txt','md','json','csv','log','png','jpg','jpeg','webp','gif','pdf','mp4','webm','mp3','ogg','wav'].includes(ext))
    throw safeError('Định dạng này chưa có trình xem MEGA an toàn. Hãy tải về.');
  closePreview();state.transferring=true;const epoch=state.epoch;const chunks=[];
  try{
    await state.provider.download(file,{write:async c=>chunks.push(c),close:async()=>{},abort:async()=>{chunks.length=0;}},
      p=>{if(epoch===state.epoch)transferProgress(file.name,p);});
    if(epoch!==state.epoch)return;
    const blob=new Blob(chunks,{type:file.mime});
    $('preview-name').textContent=file.name;$('preview-type').textContent=size(file.size);
    if(['txt','md','json','csv','log'].includes(ext)){const pre=document.createElement('pre');pre.className='preview-text';pre.textContent=await blob.text();if(epoch!==state.epoch)return;$('preview-body').append(pre);}
    else{
      state.previewUrl=URL.createObjectURL(blob);
      const el=document.createElement(ext==='pdf'?'iframe':['png','jpg','jpeg','webp','gif'].includes(ext)?'img':['mp4','webm'].includes(ext)?'video':'audio');
      el.className=ext==='pdf'?'preview-pdf':el.tagName==='IMG'?'preview-image':'preview-media';el.src=state.previewUrl;
      if(el.tagName==='IFRAME')el.setAttribute('sandbox','');
      if(['VIDEO','AUDIO'].includes(el.tagName))el.controls=true;$('preview-body').append(el);
    }
    $('preview-download').onclick=()=>download(file);$('preview-modal').hidden=false;
  }finally{await finishTransfer(epoch,false);}
}
async function sendText(){
  const text=$('message-input').value.trim();if(!text)return;
  $('send-message').disabled=true;
  try{
    let task=state.journal.find(t=>t.operation==='text'&&t.status!=='done'&&t.text===text);
    if(!task){task={id:crypto.randomUUID(),operation:'text',text,status:'pending',name:'Tin nhắn'};state.journal.push(task);await saveJournal();}
    await api('/v1/messages',{method:'POST',body:{id:task.id,text,file_id:null}});
    task.status='done';await saveJournal();$('message-input').value='';await refresh();
    $('chat-scroll').scrollTop=$('chat-scroll').scrollHeight;
  }catch(e){toast(errorText(e),true);}finally{$('send-message').disabled=false;}
}
async function attach(id){
  await api('/v1/messages',{method:'POST',body:{id:crypto.randomUUID(),text:null,file_id:id}});
  $('attach-modal').hidden=true;await refresh();showPage('chat');
}
async function removeFile(file){
  const epoch=state.epoch;
  if(state.transferring)throw safeError('Chờ tác vụ truyền hiện tại trước khi xóa.');
  if(!await confirmDelete(`Xóa vĩnh viễn "${file.name}" trên MEGA và mọi tin đính kèm tham chiếu file này?`))return;
  if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi.');
  if(state.transferring)throw safeError('Chờ tác vụ truyền hiện tại trước khi xóa.');
  state.transferring=true;
  try{
    await removeOne(file);
    if(epoch!==state.epoch)return;
    toast('Đã xóa file và tham chiếu Chat.');
    await refresh().catch(()=>{});
  }finally{await finishTransfer(epoch,false);}
}
function confirmDelete(text,{title='Xác nhận xóa',label='Xóa',danger=true,glyph='trash'}={}){
  if(state.cancelConfirmation)return Promise.resolve(false);
  $('confirm-title').textContent=title;
  $('confirm-yes').textContent=label;$('confirm-yes').className='button '+(danger?'danger':'primary');
  $('confirm-icon-use').setAttribute('href',`#i-${glyph}`);
  $('confirm-text').textContent=text;$('confirm-modal').hidden=false;
  $('confirm-cancel').focus();
  return new Promise(resolve=>{
    const done=value=>{$('confirm-modal').hidden=true;state.cancelConfirmation=null;resolve(value);};
    state.cancelConfirmation=()=>done(false);
    $('confirm-cancel').onclick=()=>done(false);$('confirm-yes').onclick=()=>done(true);
    $('confirm-modal').onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();done(false);}};
  });
}
async function removeOne(file){
  const provider=state.provider,epoch=state.epoch;
  // Write the durable intent before the destructive metadata change so a crash
  // or offline tab can always resume the deletion instead of stranding the file.
  let task=state.journal.find(t=>t.operation==='delete'&&t.id===file.id&&t.status!=='done');
  if(!task){task={operation:'delete',id:file.id,node_handle:file.node_handle,name:file.name,
    account_id:file.account_id,root_handle:file.root_handle,status:'pending_delete'};state.journal.push(task);}
  await saveJournal();
  if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi.');
  await api(`/v1/files/${file.id}/delete-intent`,{method:'POST',body:{}});
  if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi; chưa tiếp tục xóa.');
  await provider.remove(file.node_handle);
  if(epoch!==state.epoch)throw safeError('Phiên đã thay đổi.');
  await api(`/v1/files/${file.id}/delete-confirm`,{method:'POST',body:{node_handle:file.node_handle}});
  task.status='done';state.selected.delete(file.id);
  state.files=state.files.filter(f=>f.id!==file.id);
  state.messages=state.messages.filter(m=>m.file_id!==file.id);
  await saveJournal();if(epoch===state.epoch){renderFiles();renderChat();}
}
async function deleteSelected(){
  if(state.transferring||state.queue.length)throw safeError('Chờ hàng đợi truyền tệp hoàn tất trước khi xóa.');
  const files=state.files.filter(f=>state.selected.has(f.id)&&!f.is_folder&&isReady(f)),epoch=state.epoch;
  if(!files.length)throw safeError('Chọn tệp cần xóa trước.');
  if(!await confirmDelete(`Xóa vĩnh viễn ${files.length} tệp đã chọn trên MEGA và các tin đính kèm liên quan? Không thể hoàn tác.`))return;
  if(epoch!==state.epoch||state.transferring||state.queue.length)throw safeError('Phiên hoặc tác vụ đã thay đổi. Chọn lại tệp cần xóa.');
  state.transferring=true;let deleted=0,failed=0;
  try{
    for(const [index,file] of files.entries()){
      if(epoch!==state.epoch)break;
      setDeleteStatus(`Đang xóa ${index+1}/${files.length}: ${file.name}`);
      try{await removeOne(file);deleted++;}catch{failed++;}
    }
    if(epoch===state.epoch){
      setDeleteStatus('Đang cập nhật danh sách…');
      // One catalog refresh for the whole batch. Per-file app refresh made bulk
      // delete feel frozen and was unnecessary after each confirmed deletion.
      await refresh().catch(()=>{});
      if(epoch!==state.epoch)return;
      toast(`Đã xóa ${deleted}/${files.length} tệp.${failed?` ${failed} tệp chưa xóa được; có thể đối soát / thử lại.`:''}`,failed>0);
    }
  }finally{if(epoch===state.epoch){state.transferring=false;updateSelectedActions();if(state.queue.length)runUploads().catch(e=>toast(errorText(e),true));}}
}
async function createFolder(){
  const epoch=state.epoch;
  const name=prompt('Tên thư mục mới:');if(!name?.trim())return;
  const task={id:crypto.randomUUID(),account_id:state.provider.account,root_handle:state.provider.rootHandle,
    parent_handle:state.provider.rootHandle,parent_id:state.folder,name:name.trim(),size:0,mime:'inode/directory',
    sha256:null,is_folder:true,status:'creating_folder'};
  state.journal.push(task);await saveJournal();
  if(epoch!==state.epoch)return;
  const node=await state.provider.createFolder(task.id,state.provider.rootHandle);
  if(epoch!==state.epoch)return;
  task.node_handle=node.nodeId;task.status='pending_metadata';await saveJournal();
  if(epoch===state.epoch)await commitTask(task);
  if(epoch===state.epoch)await refresh();
}
async function rename(file){
  const name=prompt('Tên mới:',file.name);if(!name?.trim()||name===file.name)return;
  await api(`/v1/files/${file.id}/update`,{method:'POST',body:{name:name.trim()}});await refresh();
  await state.provider.backupRecord(fileById(file.id));
}
async function move(file){
  const folders=state.files.filter(f=>f.is_folder&&isReady(f)&&f.id!==file.id);
  const choices=['0: Tệp của tôi',...folders.map((f,i)=>`${i+1}: ${f.name}`)].join('\n');
  const input=prompt('Chọn số thư mục đích:\n'+choices,'0');if(input===null)return;
  const n=Number(input);if(!Number.isInteger(n)||n<0||n>folders.length)throw safeError('Lựa chọn không hợp lệ.');
  await api(`/v1/files/${file.id}/update`,{method:'POST',body:{move_parent:true,parent_id:n===0?null:folders[n-1].id}});
  await refresh();
  await state.provider.backupRecord(fileById(file.id));
}
async function listDevices(){
  const {devices}=await api('/v1/devices');$('device-list').replaceChildren();
  for(const device of devices){
    const p=document.createElement('p');p.textContent=device.label+' ';
    const b=document.createElement('button');b.className='button danger-outline';b.textContent='Thu hồi';
    b.onclick=async()=>{if(confirm('Thu hồi quyền mở tự động của thiết bị này?')){
      try{await api('/v1/devices/'+device.id,{method:'DELETE'});await listDevices();}catch(e){toast(errorText(e),true);}
    }};p.append(b);$('device-list').append(p);
  }
}
$$('[data-page]').forEach(b=>b.onclick=()=>showPage(b.dataset.page));
$('file-search').oninput=()=>{if(state.selecting)setSelecting(false,false);renderFiles();};
$('attach-search').oninput=renderAttach;
for(const id of ['refresh-files','refresh-chat'])$(id).onclick=async()=>{
  try{
    await refresh();
    if(state.provider&&!state.transferring){await state.provider.refresh();await reconcileRecovery();}
    toast('Đã làm mới metadata.');
  }catch(e){toast(errorText(e),true);}
};
for(const id of ['upload-button','empty-upload'])$(id).onclick=()=>{closeMenus();chooseFiles().catch(e=>toast(errorText(e),true));};
$('new-folder').onclick=()=>{closeMenus();createFolder().catch(e=>toast(errorText(e),true));};
$('chat-attach').onclick=()=>{renderAttach();$('attach-modal').hidden=false;};
for(const id of ['close-attach','attach-cancel'])$(id).onclick=()=>{$('attach-modal').hidden=true;};
$('attach-upload').onclick=()=>{$('attach-modal').hidden=true;chooseFiles(true).catch(e=>toast(errorText(e),true));};
$('attach-list').onclick=e=>{const b=e.target.closest('[data-attach]');if(b)attach(b.dataset.attach).catch(err=>toast(errorText(err),true));};
$('file-picker').onchange=e=>{
  const epoch=Number(e.target.dataset.epoch);
  const files=[...e.target.files],retryId=e.target.dataset.retry||null,attachAfter=e.target.dataset.attach==='1';
  e.target.value='';delete e.target.dataset.retry;delete e.target.dataset.attach;
  if(epoch!==state.epoch)return;
  enqueue(files,attachAfter,retryId).catch(err=>toast(errorText(err),true));
};
$('file-rows').onclick=e=>{
  const b=e.target.closest('[data-action]');if(!b)return;const f=fileById(b.dataset.id);if(!f)return;
  fileAction(b.dataset.action,f,b);
};
$('file-rows').onchange=e=>{const id=e.target.dataset.select;if(id){if(e.target.checked)state.selected.add(id);else state.selected.delete(id);updateSelectedActions();}};
$('file-menu').onclick=e=>{const b=e.target.closest('[data-action]'),f=b&&fileById(b.dataset.id);if(f)fileAction(b.dataset.action,f,b);};
$('file-menu').onkeydown=e=>{
  const buttons=[...$('file-menu').querySelectorAll('button:not(:disabled)')],index=buttons.indexOf(document.activeElement);
  if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
    e.preventDefault();
    const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
    buttons[next]?.focus();
  }
};
$('chat-messages').onclick=e=>{
  const b=e.target.closest('[data-chat]');if(!b)return;const m=state.messages.find(m=>m.id===b.dataset.id);if(!m)return;
  const file=fileById(m.file_id);
  if(b.dataset.chat==='download'&&file){download(file);return;}
  (async()=>{
    if(b.dataset.chat==='copy'){await navigator.clipboard.writeText(m.text??file?.name??'');toast('Đã sao chép.');}
    if(b.dataset.chat==='delete-message'&&confirm('Chỉ xóa tin nhắn này? File gốc được giữ nguyên.')){
      await api('/v1/messages/'+m.id,{method:'DELETE'});await refresh();
    }
    if(b.dataset.chat==='delete-file'&&file)await removeFile(file);
  })().catch(err=>toast(errorText(err),true));
};
$('send-message').onclick=sendText;
$('message-input').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendText();}};
$('preview-close').onclick=closePreview;$('disconnect').onclick=()=>lock().catch(e=>toast(errorText(e),true));
$('close-to-tray').onchange=async event=>{
  const enabled=event.target.checked;
  try{await invoke('set_close_to_tray',{enabled});toast(enabled?'Đã bật thu xuống khay khi đóng.':'Đã tắt; bấm X sẽ thoát MyShare.');}
  catch(error){event.target.checked=!enabled;toast(errorText(error),true);}
};
$('save-note').onclick=async()=>{
  $('save-note').disabled=true;
  try{const settings=await invoke('set_settings_note',{note:$('settings-note').value});$('settings-note').value=settings.note;$('note-status').textContent='Đã lưu trên máy này.';}
  catch(error){toast(errorText(error),true);}
  finally{$('save-note').disabled=false;}
};
$('relink-mega').onclick=()=>{location.assign('./relink.html');};
$('retry-tasks').onclick=()=>retryTasks().catch(e=>toast(errorText(e),true));
$('refresh-devices').onclick=()=>listDevices().catch(e=>toast(errorText(e),true));
$('choose-download-folder').onclick=async()=>{try{const settings=await invoke('choose_download_dir');$('download-folder').textContent=settings.download_dir;}catch{toast('Không thay đổi thư mục tải.',true);}};
const cancel=document.createElement('button');cancel.className='button danger-outline';cancel.textContent='Hủy';
cancel.onclick=()=>{if(state.activeUpload){state.provider?.cancel();return;}state.stop=true;state.provider?.cancel();};$('progress-box').append(cancel);
$('download-selected').onclick=()=>downloadSelected().catch(e=>toast(errorText(e),true));
$('delete-selected').onclick=()=>deleteSelected().catch(e=>toast(errorText(e),true));
$('selection-toggle').onclick=()=>setSelecting(true);
$('cancel-selection').onclick=()=>setSelecting(false);
state.resetSelection=()=>{closeMenus();setSelecting(false,false);};
$('add-menu-trigger').onclick=()=>{
  const open=$('add-menu').hidden;closeMenus();$('add-menu').hidden=!open;$('add-menu-trigger').setAttribute('aria-expanded',String(open));
};
$('header-refresh').onclick=()=>$('refresh-files').click();
$('header-lock').onclick=()=>$('disconnect').click();
$('theme-choice').value=window.MiniShareTheme?.choice||'system';
$('theme-choice').onchange=e=>window.MiniShareTheme?.set(e.target.value);
$$('[data-settings-tab]').forEach(button=>button.onclick=()=>settingsTab(button.dataset.settingsTab));
document.querySelector('.settings-tabs').onkeydown=e=>{
  if(!['ArrowRight','ArrowLeft','Home','End'].includes(e.key))return;
  e.preventDefault();const tabs=$$('[data-settings-tab]'),index=tabs.indexOf(document.activeElement);
  const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(index+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
  settingsTab(tabs[next].dataset.settingsTab,true);
};
document.addEventListener('click',e=>{
  if(!e.target.closest('.add-controls')){$('add-menu').hidden=true;$('add-menu-trigger').setAttribute('aria-expanded','false');}
  if(!e.target.closest('#file-menu,[data-action="menu"]'))closeFileMenu();
});
window.addEventListener('scroll',()=>closeFileMenu(),true);
window.addEventListener('resize',()=>closeMenus());
window.addEventListener('keydown',e=>{
  if(e.ctrlKey&&e.key.toLowerCase()==='k'){e.preventDefault();$('file-search').focus();}
  if(e.key==='Escape'&&!e.defaultPrevented){
    if(!$('file-menu').hidden){closeFileMenu(true);return;}
    closeMenus();closePreview();if(state.selecting)setSelecting(false);
  }
});
let depth=0;
window.addEventListener('dragover',e=>{if(state.token&&e.dataTransfer?.types.includes('Files')){e.preventDefault();$('drop-overlay').hidden=false;}});
window.addEventListener('dragenter',()=>{depth++;});
window.addEventListener('dragleave',()=>{if(--depth<=0){depth=0;$('drop-overlay').hidden=true;}});
window.addEventListener('drop',e=>{e.preventDefault();depth=0;$('drop-overlay').hidden=true;if(state.token&&e.dataTransfer.files.length)
  enqueue([...e.dataTransfer.files],state.page==='chat').catch(err=>toast(errorText(err),true));});
window.addEventListener('paste',e=>{if(!state.token)return;const files=[...e.clipboardData.items].filter(i=>i.kind==='file').map(i=>i.getAsFile()).filter(Boolean);
  if(files.length){e.preventDefault();enqueue(files,state.page==='chat').catch(err=>toast(errorText(err),true));}});
window.addEventListener('beforeunload',e=>{if(state.transferring){e.preventDefault();e.returnValue='';}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.token&&!state.transferring)refresh().catch(()=>{});});

async function migrateLegacyDevice(credential){
  // Move an existing loopback Desktop credential to the shared API only after the
  // same token proves it belongs to the same catalog. SQLite-only or unrelated
  // backends fail this check and stay untouched.
  if(!native||!credential?.token||!credential.backend||credential.backend===API_BASE)return credential;
  let legacy;try{legacy=new URL(credential.backend);}catch{return credential;}
  if(!['localhost','127.0.0.1','[::1]'].includes(legacy.hostname))return credential;
  try{
    const response=await fetch(API_BASE+'/v1/snapshot',{headers:{Authorization:`Bearer ${credential.token}`},
      credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(!response.ok)return credential;
    await invoke('set_backend',{backend:API_BASE});
    await invoke('save_device',{backend:API_BASE,token:credential.token});
    return {...credential,backend:API_BASE};
  }catch{return credential;}
}
async function start(){
  if(native){
    const platform=await invoke('client_platform').catch(()=>'desktop');
    native=platform==='desktop';mobile=platform==='mobile';
    if(native)$('auth-title').textContent='Desktop';
  }
  if(native||mobile){
    sessionStorage.removeItem(SESSION);
    // Persist before the first async cleanup. A crash or a failed key-store
    // deletion must not restore device login on the next launch.
    state.clearDeviceAccess=async(token,backend)=>{
      const enrolling=state.biometrics?.enrolling||state.quickUnlock?.enrolling;
      let marked=true;
      try{blockDeviceLogin();}catch{marked=false;}
      const cleanup=[state.quickUnlock?state.quickUnlock.clear(token):
        mobile?mobileCall('deviceForget'):invoke('forget_device',{backend})];
      if(mobile)cleanup.push(state.clearBiometric?state.clearBiometric(token):mobileCall('biometricForget'));
      const results=await Promise.allSettled(cleanup);
      const device=mobile?await mobileCall('deviceStatus'):await invoke('load_device');
      const biometric=mobile&&await mobileCall('biometricStatus');
      if(!marked||device.enabled||device.token||biometric?.enabled||enrolling||
        results.some(result=>result.status==='rejected'))throw new Error('Device cleanup incomplete');
      localStorage.removeItem(LOGOUT_PENDING);
    };
    if(logoutPending()){
      $('auth-error').textContent='Lần đăng xuất trước chưa hoàn tất. Nhập mật khẩu rồi đăng xuất lại để xóa thông tin đăng nhập cũ.';
      $('auth-error').hidden=false;
    }
    state.quickUnlock=await initQuickUnlock({
      blocked:logoutPending,disable:()=>lock(true),
      load:()=>mobile?mobileCall('deviceLoad'):invoke('load_device'),
      save:credential=>mobile?mobileCall('deviceSave',credential):invoke('save_device',credential),
      forget:()=>mobile?mobileCall('deviceForget'):invoke('forget_device',{backend:state.api}),
      status:async()=>mobile?await mobileCall('deviceStatus'):{enabled:Boolean((await invoke('load_device')).token)},
      api,backend:()=>state.api,session:()=>state.token,unlock,lock,
      useDevice:token=>{
        state.token=token;
        if(mobile)sessionStorage.setItem(SESSION,token);else sessionStorage.removeItem(SESSION);
      },
      isBusy:()=>state.transferring||state.queue.length>0||state.updating,
      confirm:text=>confirmDelete(text,{title:'Tự mở không xác thực',label:'Bật tự mở',glyph:'lock'}),notify:toast,
      biometricEnabled:async()=>{
        if(!mobile)return false;
        const status=await mobileCall('biometricStatus');
        return state.biometrics?.working||Boolean(status.enabled);
      }
    }).catch(()=>null);
  }
  if(mobile){
    document.body.classList.add('native-mobile');
    state.sharing=initSharing({call:mobileCall,ready:()=>Boolean(state.token&&state.provider?.account&&!state.updating&&!state.cancelConfirmation),
      epoch:()=>state.epoch,confirm:text=>confirmDelete(text,{title:'Nhận tệp chia sẻ',label:'Thêm vào hàng đợi',danger:false,glyph:'upload'}),
      enqueue:files=>enqueue(files,false),notify:toast,
      onError:()=>toast('Chưa nhận được tệp chia sẻ. Kiểm tra quyền truy cập hoặc lưu tệp vào máy rồi thử lại.',true)});
    window.addEventListener('minishare-share',()=>state.sharing.receive());
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)state.sharing.receive();});
    $('download-folder').textContent='Downloads / MyShare';
    sessionStorage.removeItem(SESSION);
    const biometrics=await initBiometrics({call:mobileCall,api,backend:()=>state.api,session:()=>state.token,unlock,lock,
      blocked:logoutPending,
      canEnable:()=>!state.quickUnlock?.enabled&&!state.quickUnlock?.working,
      isBusy:()=>state.transferring||state.queue.length>0,notify:toast}).catch(()=>null);
    state.clearBiometric=biometrics?.clear;
    state.biometrics=biometrics;
    if(await state.quickUnlock?.autoLogin())return;
    await biometrics?.autoLogin();
    if(state.token)return;
  }
  if(native){
    let credential=await invoke('load_device').catch(()=>null);
    if(credential&&!logoutPending())credential=await migrateLegacyDevice(credential);
    if(credential?.backend){state.api=credential.backend;localStorage.setItem('minishare.mega.api',state.api);}
    if(credential?.token&&!logoutPending()){
      if(state.quickUnlock){if(await state.quickUnlock.autoLogin())return;}
      else{try{await unlock(credential.token);return;}catch{await lock(false);}}
    }
  }
  try{
    const setup=await api('/v1/setup/status',{token:''});$('setup-hint').hidden=setup.configured;
    const saved=sessionStorage.getItem(SESSION);
    if(saved){try{await unlock(saved);}catch{await lock(false);}}
  }catch(e){$('auth-error').textContent=errorText(e);$('auth-error').hidden=false;}
}
start();
initUpdates({invoke,native:Boolean(window.__TAURI__?.core?.invoke),
  isBusy:()=>state.transferring||state.queue.length>0,
  setBusy:value=>{state.updating=value;state.transferring=value;},notify:toast}).catch(()=>{});
if('serviceWorker' in navigator&&!native&&location.hostname!=='tauri.localhost')navigator.serviceWorker.register('./sw.js').catch(()=>{});
