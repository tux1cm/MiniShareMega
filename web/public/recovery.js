// This object lives INSIDE MEGA's encrypted node attributes, not in a public
// link or sidecar file. Never include sessions, keys, passwords or Chat.
import {MAX_FILE_BYTES} from './limits.js';
export const RECOVERY_ATTRIBUTE='minishare_v1';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const handle=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(value);
export function recoveryMetadata(record){
  const {id,account_id,root_handle,name,size,mime,sha256,parent_id,is_folder}=record||{};
  if(!uuid.test(id)||!handle(account_id)||!handle(root_handle)||
    typeof name!=='string'||!name.trim()||[...name].length>200||/[\u0000-\u001f\u007f/\\]/.test(name)||
    !Number.isSafeInteger(size)||typeof mime!=='string'||mime.length>100||/[\u0000-\u001f\u007f]/.test(mime)||
    typeof is_folder!=='boolean'||(parent_id!==null&&!uuid.test(parent_id))||parent_id===id||
    (is_folder?(size!==0||sha256!==null):(size<=0||size>MAX_FILE_BYTES||typeof sha256!=='string'||!/^[0-9a-f]{64}$/.test(sha256))))
    throw new Error('INVALID_RECOVERY_METADATA');
  return {version:1,verified:true,id,account_id,root_handle,name,size,mime,sha256,parent_id,is_folder};
}
export function recordFromNode(node,binding){
  const saved=node?.attributes?.[RECOVERY_ATTRIBUTE];
  if(!saved||saved.version!==1||saved.verified!==true)return null;
  try{
    const metadata=recoveryMetadata(saved);
    if(metadata.account_id!==binding.account_id||metadata.root_handle!==binding.root_handle||
      metadata.is_folder!==Boolean(node.directory)||(!node.directory&&metadata.size!==node.size)||
      !handle(node.nodeId))return null;
    const {version,verified,...record}=metadata;
    return {...record,node_handle:node.nodeId};
  }catch{return null;}
}
export function orderRecovered(records,known=[]){
  const ids=new Set(known.map(record=>record.id)),nodes=new Set(known.map(record=>record.node_handle));
  const parents=new Set(known.filter(record=>record.is_folder&&record.status!=='deleting').map(record=>record.id));
  const pending=records.filter(record=>!ids.has(record.id)&&!nodes.has(record.node_handle));
  // Duplicate UUIDs are never resolved by arbitrary selection.
  const counts=new Map();
  for(const record of pending)counts.set(record.id,(counts.get(record.id)||0)+1);
  const result=[];let progress=true;
  while(progress){
    progress=false;
    for(let i=0;i<pending.length;i++){
      const record=pending[i];
      if(!record||counts.get(record.id)!==1)continue;
      if(record.parent_id===null||parents.has(record.parent_id)){
        result.push(record);ids.add(record.id);pending[i]=null;progress=true;
        if(record.is_folder)parents.add(record.id);
      }
    }
  }
  return {records:result,skipped:pending.filter(Boolean).length};
}
