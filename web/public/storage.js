import { Storage, sha256 } from './vendor/mega.js';
import {loadDriveTree} from './mega-tree.js';
import {RECOVERY_ATTRIBUTE,recoveryMetadata,recordFromNode} from './recovery.js';

export const safeError = message => Object.assign(new Error('STORAGE_FAILURE'), { safeMessage: message });
export function displayError(error) {
  if(error?.safeMessage) return error.safeMessage;
  if(error?.name==='AbortError') return 'Đã hủy. Tác vụ chưa rõ kết quả sẽ được giữ để đối soát, không tự upload trùng.';
  return 'Không hoàn tất kết nối MEGA. Kiểm tra mạng, quota hoặc liên kết lại MEGA trong Cài đặt.';
}
export function serializeGrant(storage, root) {
  const value=storage.toJSON();
  return {key:value.key,sid:value.sid,user:value.user,root_handle:root};
}
function options(fetcher) {return {keepalive:false,userAgent:null,fetch:fetcher};}
export class MegaProvider {
  #grant=null; #storage=null; #task=null; #Storage;
  constructor(StorageClass=Storage){this.#Storage=StorageClass;}
  get account(){return this.#grant?.user;}
  get rootHandle(){return this.#grant?.root_handle;}
  get active(){return Boolean(this.#task);}
  #fetch=(input,init={})=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
    if(url.protocol!=='https:') throw safeError('Từ chối truyền MEGA không dùng HTTPS.');
    return fetch(input,{...init,credentials:'omit',referrerPolicy:'no-referrer',
      signal:AbortSignal.any([init.signal,this.#task?.controller.signal,AbortSignal.timeout(180000)].filter(Boolean))});
  };
  async connect(grant) {
    this.#grant=grant;
    await this.refresh();
  }
  async refresh() {
    if(!this.#grant) throw safeError('Chưa có quyền MEGA.');
    const g=this.#grant;
    const candidate=this.#Storage.fromJSON({key:g.key,sid:g.sid,user:g.user,name:'MiniShare',
      options:options(this.#fetch)});
    candidate.on('error',()=>{});
    await candidate.ready;await candidate.reload();
    await loadDriveTree(candidate);
    if(this.#grant!==g){candidate.api.close();throw safeError('Phiên MEGA đã thay đổi.');}
    if(candidate.user!==g.user) throw safeError('Tài khoản MEGA không khớp.');
    const root=candidate.files[g.root_handle];
    let node=root;const seen=new Set();
    while(node&&node.nodeId!==candidate.root.nodeId&&!seen.has(node.nodeId)){
      seen.add(node.nodeId);node=node.parent;
    }
    if(!root?.directory||root===candidate.root||node!==candidate.root) throw safeError('Thư mục MiniShare không còn hợp lệ.');
    this.#storage?.api.close();this.#storage=candidate;
  }
  clear(){this.cancel();this.#storage?.api.close();this.#storage=null;this.#grant=null;}
  cancel(){if(this.#task){this.#task.controller.abort();this.#task.stream?.destroy();}}
  #node(handle) {
    const node=this.#storage?.files[handle];
    if(!node) throw safeError('Không tìm thấy file trên MEGA. Hãy làm mới hoặc đối soát.');
    let parent=node;const seen=new Set();
    while(parent&&parent.nodeId!==this.rootHandle&&!seen.has(parent.nodeId)){seen.add(parent.nodeId);parent=parent.parent;}
    if(parent?.nodeId!==this.rootHandle) throw safeError('File nằm ngoài thư mục MiniShare.');
    return node;
  }
  async quota() {
    const q=await this.#storage.getAccountInfo();
    // Do NOT display MEGAJS's fallback transfer quota as a guaranteed Free allowance.
    return {used:q.spaceUsed,total:q.spaceTotal};
  }
  async exists(handle){await this.refresh();return Boolean(this.#storage.files[handle])&&Boolean(this.#node(handle));}
  async backupRecord(record){
    const metadata=recoveryMetadata(record),node=this.#node(record.node_handle);
    if(metadata.account_id!==this.account||metadata.root_handle!==this.rootHandle||
      metadata.is_folder!==Boolean(node.directory)||(!node.directory&&metadata.size!==node.size))
      throw safeError('Không khớp file/thư mục MEGA; chưa lưu metadata khôi phục.');
    const existing=node.attributes?.[RECOVERY_ATTRIBUTE];
    if(existing&&(existing.id!==metadata.id||existing.account_id!==metadata.account_id||existing.root_handle!==metadata.root_handle))
      throw safeError('Metadata MEGA thuộc catalog khác; không ghi đè.');
    if(JSON.stringify(existing)===JSON.stringify(metadata))return;
    const before={...node.attributes};
    try{await node.setAttributes({[RECOVERY_ATTRIBUTE]:metadata});}
    catch{node.attributes=before;throw safeError('File đã có trên MEGA nhưng chưa lưu được metadata khôi phục. Giữ tác vụ để thử lại.');}
  }
  recoveryRecords(){
    const records=[];let legacy=0,invalid=0;
    for(const node of Object.values(this.#storage.files)){
      if(node.nodeId===this.rootHandle)continue;
      try{this.#node(node.nodeId);}catch{continue;}
      const record=recordFromNode(node,{account_id:this.account,root_handle:this.rootHandle});
      if(record)records.push(record);
      else if(node.attributes?.[RECOVERY_ATTRIBUTE]&&node.attributes[RECOVERY_ATTRIBUTE].verified!==false)invalid++;
      else if(/^ms-(?:folder-)?[0-9a-f-]{36}$/i.test(node.name||''))legacy++;
    }
    return {records,legacy,invalid};
  }
  async resolveUpload(id,parent,size) {
    await this.refresh();
    const candidates=(this.#node(parent).children||[]).filter(n=>n.name===`ms-${id}`&&!n.directory&&n.size===size);
    if(candidates.length>1) throw safeError('Có nhiều node cùng UUID. Dừng để đối soát, không chọn tùy ý.');
    return candidates[0]||null;
  }
  async upload(file,record,onProgress,checkpoint) {
    if(this.active)throw safeError('Đang có tác vụ truyền khác.');
    const task={controller:new AbortController(),stream:null};this.#task=task;
    const signal=task.controller.signal;
    const cancelled=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));
    cancelled.catch(()=>{});
    const started=performance.now();
    const hash=sha256.create();
    try {
      for(let offset=0;offset<file.size;offset+=1048576){
        signal.throwIfAborted();hash.update(new Uint8Array(await file.slice(offset,offset+1048576).arrayBuffer()));
        onProgress({phase:'Kiểm tra nguồn',bytes:Math.min(file.size,offset+1048576),total:file.size,speed:0});
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      const digest=Array.from(hash.digest(),b=>b.toString(16).padStart(2,'0')).join('');
      if(record.sha256&&record.sha256!==digest)throw safeError('File được chọn lại khác nguồn ban đầu.');
      record.sha256=digest;await checkpoint();
      const previous=await this.resolveUpload(record.id,record.parent_handle,file.size);
      signal.throwIfAborted();
      if(previous) {
        // Verify the WHOLE existing remote file before reusing an uncertain upload.
        await this.#verifyNode(previous,digest,signal,onProgress);
        return {handle:previous.nodeId,sha256:digest,reused:true};
      }
      const parent=this.#node(record.parent_handle);
       const metadata=recoveryMetadata({...record,name:file.name,size:file.size,mime:record.mime||file.type||'application/octet-stream',
         account_id:this.account,root_handle:this.rootHandle,parent_id:record.parent_id??null,is_folder:false,sha256:digest});
       // Do not let recovery publish an upload before source/transfer integrity
       // finishes. commitTask/backupRecord flips verified only after completion.
       const stream=parent.upload({name:`ms-${record.id}`,attributes:{n:`ms-${record.id}`,[RECOVERY_ATTRIBUTE]:{...metadata,verified:false}},size:file.size,forceHttps:true,
        handleRetries:(tries,error,callback)=>{
          if(signal.aborted||tries>3){callback(signal.aborted?new DOMException('Aborted','AbortError'):error);return;}
          setTimeout(()=>callback(signal.aborted?new DOMException('Aborted','AbortError'):undefined),500*2**tries);
        }});
      task.stream=stream;
      const transferredHash=sha256.create();
      const completed=new Promise((resolve,reject)=>{stream.once('complete',resolve);stream.on('error',reject);});
      const done=Promise.race([completed,cancelled]);done.catch(()=>{});
      stream.on('progress',p=>onProgress({phase:'Đang tải lên',bytes:p.bytesUploaded||0,total:file.size,
        speed:(p.bytesUploaded||0)/Math.max(.01,(performance.now()-started)/1000)}));
      for(let offset=0;offset<file.size;offset+=1048576){
        signal.throwIfAborted();const chunk=new Uint8Array(await file.slice(offset,offset+1048576).arrayBuffer());
        transferredHash.update(chunk);
        await Promise.race([new Promise((resolve,reject)=>stream.write(chunk,e=>e?reject(e):resolve())),done.then(()=>{}),cancelled]);
      }
      const actual=Array.from(transferredHash.digest(),b=>b.toString(16).padStart(2,'0')).join('');
      if(actual!==digest){stream.destroy();throw safeError('Nguồn file thay đổi khi truyền. Không công nhận upload này.');}
      stream.end();const node=await done;
      if(node.size!==file.size)throw safeError('Kích thước node MEGA khác nguồn.');
      return {handle:node.nodeId,sha256:digest,reused:false};
    } finally {this.#task=null;}
  }
  async #verifyNode(node,expected,signal,onProgress) {
    const h=sha256.create();let bytes=0;
    const stream=node.download({forceHttps:true,maxConnections:2});this.#task.stream=stream;stream.on('error',()=>{});
    for await(const chunk of stream){signal.throwIfAborted();h.update(chunk);bytes+=chunk.length;
      onProgress({phase:'Đối soát bản MEGA',bytes,total:node.size,speed:0});}
    const digest=Array.from(h.digest(),b=>b.toString(16).padStart(2,'0')).join('');
    if(bytes!==node.size||digest!==expected)throw safeError('Bản MEGA không khớp nguồn; không upload lại hoặc commit tùy ý.');
  }
  async download(file,sink,onProgress) {
    if(this.active)throw safeError('Đang có tác vụ truyền khác.');
    const task={controller:new AbortController(),stream:null};this.#task=task;
    const signal=task.controller.signal;const start=performance.now();let stream;
    try {
      await this.refresh();
      signal.throwIfAborted();
      const node=this.#node(file.node_handle);
      if(node.directory||node.size!==file.size)throw safeError('File MEGA không khớp metadata.');
      stream=node.download({forceHttps:true,maxConnections:2});task.stream=stream;stream.on('error',()=>{});
      const h=sha256.create();let bytes=0;
      for await(const chunk of stream){
        signal.throwIfAborted();bytes+=chunk.length;if(bytes>file.size)throw safeError('Dữ liệu vượt kích thước mong đợi.');
        h.update(chunk);await sink.write(chunk);
        onProgress({phase:'Đang tải xuống',bytes,total:file.size,speed:bytes/Math.max(.01,(performance.now()-start)/1000)});
      }
      const digest=Array.from(h.digest(),b=>b.toString(16).padStart(2,'0')).join('');
      if(bytes!==file.size||digest!==file.sha256)throw safeError('Kiểm tra SHA-256 thất bại; không lưu file lỗi.');
      signal.throwIfAborted();await sink.close();return {sha256:digest,bytes};
    } catch(error) {stream?.destroy();await sink.abort().catch(()=>{});throw error;}
    finally {this.#task=null;}
  }
  async createFolder(id,parent) {
    const name=`ms-folder-${id}`,p=this.#node(parent);
    const old=(p.children||[]).filter(x=>x.directory&&x.name===name);
    if(old.length>1)throw safeError('Thư mục UUID trùng, cần đối soát.');
    return old[0]||(await p.mkdir(name));
  }
  // Display names/virtual parent folders live in Neon. MEGA physical UUID locations
  // are stable, so renaming/moving does not create another distributed transaction.
  async remove(handle) {
    if(!this.#grant)throw safeError('Chưa có quyền MEGA.');
    if(handle===this.rootHandle)throw safeError('Không xóa thư mục gốc MiniShare.');
    if(!this.#storage)await this.refresh();
    let node=this.#storage.files[handle];
    // A cached listing can predate an upload from another device. Absence must
    // be verified once before allowing the backend to discard its catalog row.
    if(!node){await this.refresh();node=this.#storage.files[handle];}
    if(!node)return;
    // Unlike binary files, folder contents may have changed on another device.
    // Always refresh folders before enforcing the non-recursive delete guard.
    if(node.directory){await this.refresh();node=this.#storage.files[handle];if(!node)return;}
    this.#node(handle);
    if(node.directory&&(node.children||[]).length)throw safeError('Thư mục MEGA không rỗng; không xóa đệ quy tự động.');
    try{
      await node.delete(true);
    }catch(error){
      // A stale local tree can happen when another device already deleted it.
      // Only rescan after a failure; successful bulk deletes use the cached tree.
      await this.refresh();
      node=this.#storage.files[handle];
      if(!node)return;
      throw error;
    }
    // MEGA acknowledged the delete. Prune the cached tree instead of fetching the
    // whole drive again after every file; the next normal refresh reconciles it.
    if(this.#storage.files[handle]===node)delete this.#storage.files[handle];
    if(node.parent?.children)node.parent.children=node.parent.children.filter(child=>child.nodeId!==handle);
  }
}
