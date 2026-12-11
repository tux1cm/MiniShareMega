import {fail,now} from './crypto.mjs';
export const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export const handle=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(value);
export const validName=value=>typeof value==='string'&&value.trim().length>0&&[...value].length<=200&&!/[\p{Cc}/\\]/u.test(value);
export function shape(value,allowed,required=[]){
  if(!value||typeof value!=='object'||Array.isArray(value)||
    Object.keys(value).some(key=>!allowed.includes(key))||required.some(key=>!(key in value)))fail('invalid_body');
  return value;
}
export function megaGrant(value){
  shape(value,['key','sid','user','root_handle'],['key','sid','user','root_handle']);
  if(typeof value.key!=='string'||!/^[A-Za-z0-9_-]+$/.test(value.key)||Buffer.from(value.key,'base64url').length!==16||
    typeof value.sid!=='string'||value.sid.length<32||value.sid.length>256||!/^[A-Za-z0-9_-]+$/.test(value.sid)||
    !handle(value.user)||!handle(value.root_handle))fail('invalid_mega_session');
  return value;
}
// Keep in sync with web/public/limits.js and src/model.rs.
export const MAX_FILE_BYTES=5*1024**3;
export function fileRecord(value){
  const keys=['id','account_id','root_handle','node_handle','name','size','mime','sha256','parent_id','is_folder','status','created_at','updated_at'];
  shape(value,keys,keys.slice(0,10));
  const file={...value,id:typeof value.id==='string'?value.id.toLowerCase():value.id,
    parent_id:typeof value.parent_id==='string'?value.parent_id.toLowerCase():value.parent_id,
    status:value.status??'ready',created_at:value.created_at??now(),updated_at:value.updated_at??now()};
  if(!uuid(file.id)||!handle(file.account_id)||!handle(file.root_handle)||!handle(file.node_handle)||!validName(file.name)||
    !Number.isSafeInteger(file.size)||typeof file.mime!=='string'||Buffer.byteLength(file.mime)>100||/\p{Cc}/u.test(file.mime)||
    (file.parent_id!==null&&!uuid(file.parent_id))||typeof file.is_folder!=='boolean'||file.status!=='ready'||
    (file.is_folder?(file.size!==0||file.sha256!==null):
      (file.size<=0||file.size>MAX_FILE_BYTES||typeof file.sha256!=='string'||!/^[0-9a-f]{64}$/.test(file.sha256))))fail('invalid_file');
  return file;
}
export function sameUpload(a,b){
  return ['id','account_id','root_handle','node_handle','name','size','mime','sha256','parent_id','is_folder','status'].every(key=>a[key]===b[key]);
}
export function newMessage(value){
  shape(value,['id','text','file_id'],['id']);
  const message={id:typeof value.id==='string'?value.id.toLowerCase():value.id,text:value.text??null,
    file_id:typeof value.file_id==='string'?value.file_id.toLowerCase():value.file_id??null};
  if(!uuid(message.id)||!((typeof message.text==='string'&&message.text.trim()&&[...message.text].length<=2047&&message.file_id===null)||
    (message.text===null&&uuid(message.file_id))))fail('invalid_message');
  return message;
}
export function page(url){
  const parse=(key,fallback)=>{
    const raw=url.searchParams.get(key);
    if(raw===null)return fallback;
    if(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw)))fail('invalid_page');
    return Number(raw);
  };
  const limit=parse('limit',50);
  if(limit<1||limit>100)fail('invalid_page');
  return {limit,after:parse('after',0),before:parse('before',Number.MAX_SAFE_INTEGER)};
}
