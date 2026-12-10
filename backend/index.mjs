import {SafeError,fail,hashPassword,verifyPassword} from './crypto.mjs';
import {openDb} from './db.mjs';
import {shape,megaGrant,uuid,page} from './model.mjs';

const nativeOrigins=['http://tauri.localhost','https://tauri.localhost','tauri://localhost'];
const bodyLimit=16*1024;
async function jsonBody(request){
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')fail('metadata_json_only',415);
  const declared=Number(request.headers.get('content-length')||0);
  if(declared>bodyLimit)fail('body_too_large',413);
  const reader=request.body?.getReader();
  if(!reader)fail('invalid_body');
  const chunks=[];let length=0;
  try{
    while(true){
      const {value,done}=await reader.read();if(done)break;
      length+=value.byteLength;
      if(length>bodyLimit){await reader.cancel().catch(()=>{});fail('body_too_large',413);}
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
  }catch(error){if(error instanceof SafeError)throw error;fail('invalid_body');}
  finally{reader.releaseLock();}
}
export function createHandler({getDb,origins=[],allowSetup=false,production=false}){
  const allowed=new Set([...nativeOrigins,...origins.filter(Boolean)]);
  return async function(request){
    const origin=request.headers.get('origin');
    const headers={'content-type':'application/json; charset=utf-8','cache-control':'no-store',
      'x-content-type-options':'nosniff','referrer-policy':'no-referrer','vary':'Origin'};
    if(origin&&allowed.has(origin)){
      headers['access-control-allow-origin']=origin;
      headers['access-control-allow-methods']='GET, POST, DELETE, OPTIONS';
      headers['access-control-allow-headers']='Authorization, Content-Type';
    }
    const reply=(value,status=200)=>new Response(JSON.stringify(value),{status,headers});
    try{
      if(origin&&!allowed.has(origin))fail('origin_not_allowed',403);
      if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
      const url=new URL(request.url),path=url.pathname,method=request.method;
      const route=path.match(/^\/v1\/(files|messages|devices)\/([^/]+)(?:\/(update|delete-intent|delete-confirm))?$/);
      const publicPaths=['/v1/health','/v1/setup/status','/v1/setup','/v1/web/login'];
      const privatePaths=['/v1/auth/logout','/v1/auth/enroll','/v1/devices','/v1/storage/session',
        '/v1/storage/relink','/v1/snapshot','/v1/files','/v1/files/commit','/v1/changes','/v1/messages'];
      if(!publicPaths.includes(path)&&!privatePaths.includes(path)&&!route)fail('not_found',404);
      // File bytes/public-link proxies do not exist, even for authenticated users.
      if(route&&((route[1]!=='files'&&route[3])||!['POST','DELETE'].includes(method)))fail('not_found',404);
      const db=await getDb();
      if(method==='GET'&&path==='/v1/health')
        return reply({app:'MiniShare Neon Functions + MEGA',version:'0.3.0',mode:'neon-postgres',file_proxy:false,
          production_ready:production&&origins.length>0&&!allowSetup&&Boolean(await db.vault())});
      if(method==='GET'&&path==='/v1/setup/status')return reply({configured:Boolean(await db.vault()),mode:'neon-postgres'});
      if(method==='POST'&&path==='/v1/setup'){
        if(!allowSetup)fail('local_setup_only',403);
        const body=shape(await jsonBody(request),['password','mega'],['password','mega']);
        await db.setup({password:await hashPassword(body.password),mega:megaGrant(body.mega)});
        return reply({access_token:await db.issue('web','Initial setup'),expires_in:43200});
      }
      if(method==='POST'&&path==='/v1/web/login'){
        const body=shape(await jsonBody(request),['password'],['password']);
        if(typeof body.password!=='string')fail('invalid_body');
        await db.loginAttempt();
        const vault=await db.vault();if(!vault)fail('setup_required',503);
        if(!await verifyPassword(body.password,vault.password))fail('wrong_password',401);
        await db.clearAttempts();
        return reply({access_token:await db.issue('web','Web / Mobile'),expires_in:43200});
      }
      const authorization=request.headers.get('authorization');
      const identity=authorization?.startsWith('Bearer ')?await db.identity(authorization.slice(7)):null;
      if(!identity)fail(authorization?'session_expired':'locked',401);
      if(method==='POST'&&path==='/v1/auth/logout'){await db.revoke(identity.hash);return reply({ok:true});}
      if(method==='POST'&&path==='/v1/auth/enroll'){
        if(identity.role!=='web')fail('password_session_required',403);
        const body=shape(await jsonBody(request),['label'],['label']);
        if(typeof body.label!=='string'||!body.label.trim()||[...body.label].length>80)fail('invalid_label');
        return reply({device_token:await db.issue('device',body.label)});
      }
      if(method==='GET'&&path==='/v1/devices')return reply({devices:await db.devices()});
      if(method==='GET'&&path==='/v1/storage/session'){
        const vault=await db.vault();if(!vault)fail('setup_required',503);
        return reply({mega:vault.mega});
      }
      if(method==='POST'&&path==='/v1/storage/relink'){
        await db.relink(megaGrant(await jsonBody(request)));return reply({ok:true});
      }
      if(method==='GET'&&path==='/v1/snapshot')return reply(await db.snapshot());
      if(method==='GET'&&path==='/v1/files')return reply({files:await db.files()});
      if(method==='GET'&&path==='/v1/changes'){const p=page(url);return reply(await db.changes(p.after,p.limit));}
      if(method==='GET'&&path==='/v1/messages'){const p=page(url);return reply(await db.messages(p.before,p.limit));}
      if(method==='POST'&&path==='/v1/files/commit')return reply({file:await db.commit(await jsonBody(request))});
      if(method==='POST'&&path==='/v1/messages')return reply({message:await db.message(await jsonBody(request))});
      if(route){
        const [,kind,rawId,action]=route;
        if(kind==='devices'&&method==='DELETE'&&!action){
          if(!/^[0-9a-f]{64}$/.test(rawId))fail('invalid_id');
          await db.revoke(rawId);return reply({ok:true});
        }
        if(!uuid(rawId))fail('invalid_id');
        const id=rawId.toLowerCase();
        if(kind==='messages'&&method==='DELETE'&&!action){await db.removeMessage(id);return reply({ok:true,file_untouched:true});}
        if(kind==='files'&&method==='POST'&&action==='update'){
          const body=shape(await jsonBody(request),['name','parent_id','move_parent']);
          if(body.move_parent!==undefined&&typeof body.move_parent!=='boolean')fail('invalid_body');
          return reply({file:await db.changeFile(id,{name:body.name,parent:body.parent_id??null,move:body.move_parent===true})});
        }
        if(kind==='files'&&method==='POST'&&action==='delete-intent'){
          shape(await jsonBody(request),[]);
          return reply({file:await db.changeFile(id,{remove:true})});
        }
        if(kind==='files'&&method==='POST'&&action==='delete-confirm'){
          const body=shape(await jsonBody(request),['node_handle'],['node_handle']);
          if(typeof body.node_handle!=='string')fail('invalid_body');
          await db.changeFile(id,{receipt:body.node_handle});return reply({ok:true,confirmation:'authenticated_client_receipt'});
        }
      }
      fail('not_found',404);
    }catch(error){
      // No raw pg/crypto/fetch errors, URLs, credentials or payloads in responses/logs.
      return reply({error:error instanceof SafeError?error.code:'metadata_unavailable'},error instanceof SafeError?error.status:503);
    }
  };
}
let database;
async function getDb(){
  if(!database)database=openDb().catch(error=>{database=null;throw error;});
  return database;
}
const handler=createHandler({getDb,production:true,
  origins:(process.env.MINISHARE_ALLOWED_ORIGINS||'').split(',').map(value=>value.trim())});
export default handler;
