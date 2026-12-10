import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {Crypto,hashPassword,tokenHash} from '../crypto.mjs';
import {Db} from '../db.mjs';
import {createHandler} from '../index.mjs';

// Actual PostgreSQL grammar/storage in WASM. The adapter serializes its single
// connection; real multi-connection Neon/replica acceptance remains separate.
class TestPool{
  #tail=Promise.resolve();
  constructor(pg){this.pg=pg;}
  async connect(){
    let unlock;const next=new Promise(resolve=>{unlock=resolve;});
    const previous=this.#tail;this.#tail=next;await previous;
    return {query:(...args)=>this.pg.query(...args),release:unlock};
  }
  async query(...args){const client=await this.connect();try{return await client.query(...args);}finally{client.release();}}
  async end(){await this.#tail;await this.pg.close();}
}
const schema=await readFile(new URL('../../db/schema.sql',import.meta.url),'utf8');
const password=await hashPassword('123456');
const grant={key:'AAAAAAAAAAAAAAAAAAAAAA',sid:'a'.repeat(58),user:'account',root_handle:'root'};
async function fixture(t){
  const pg=new PGlite();await pg.exec(schema);
  const pool=new TestPool(pg),db=new Db(pool,new Crypto(Buffer.alloc(32,7)));
  await db.setup({password,mega:grant});
  t.after(()=>pool.end());
  const token=await db.issue('web','Synthetic test');
  const handler=createHandler({getDb:async()=>db,origins:['https://tux1cm.github.io']});
  const call=async(path,{method='GET',body,auth=token,origin,headers={}}={})=>{
    if(auth)headers.Authorization=`Bearer ${auth}`;
    if(body!==undefined)headers['Content-Type']='application/json';
    if(origin)headers.Origin=origin;
    const response=await handler(new Request('https://api.example'+path,{method,headers,
      body:body===undefined?undefined:JSON.stringify(body)}));
    return {status:response.status,headers:response.headers,value:response.status===204?null:await response.json()};
  };
  return {db,pool,token,handler,call};
}
function file(changes={}){
  return {id:randomUUID(),account_id:'account',root_handle:'root',node_handle:randomUUID().replaceAll('-',''),
    name:'Tiếng Việt.zip',size:1024,mime:'application/zip',sha256:'a'.repeat(64),parent_id:null,is_folder:false,...changes};
}
function folder(changes={}){return file({is_folder:true,size:0,sha256:null,mime:'inode/directory',...changes});}

test('unchanged client API supports login, device enrollment, grant, revoke and exact CORS',async t=>{
  const {call,db}=await fixture(t);
  assert.equal((await call('/v1/storage/session',{auth:null})).status,401);
  assert.equal((await call('/v1/setup/status',{auth:null})).value.configured,true);
  const login=await call('/v1/web/login',{method:'POST',body:{password:'123456'},auth:null});
  assert.equal(login.status,200);assert.equal(login.value.access_token.length,64);
  const enrolled=await call('/v1/auth/enroll',{method:'POST',body:{label:'Rust Desktop'},auth:login.value.access_token});
  assert.equal(enrolled.status,200);
  const device=enrolled.value.device_token;
  assert.equal((await call('/v1/storage/session',{auth:device})).value.mega.user,'account');
  assert.equal((await call('/v1/auth/enroll',{method:'POST',body:{label:'No nested enrollment'},auth:device})).status,403);
  assert.equal((await call('/v1/devices')).value.devices.length,1);
  assert.equal((await call('/v1/devices/'+tokenHash(device),{method:'DELETE'})).status,200);
  assert.equal(await db.identity(device),null);
  const cors=await call('/v1/setup/status',{origin:'http://tauri.localhost',auth:null});
  assert.equal(cors.headers.get('access-control-allow-origin'),'http://tauri.localhost');
  assert.equal((await call('/v1/setup/status',{origin:'https://evil.example',auth:null})).status,403);
  await call('/v1/auth/logout',{method:'POST',auth:login.value.access_token,body:{}});
  assert.equal((await call('/v1/snapshot',{auth:login.value.access_token})).status,401);
});
test('commit is idempotent, encrypted and bound to the linked account/root',async t=>{
  const {db,pool}=await fixture(t),input=file();
  const first=await db.commit(input),second=await db.commit(input);
  assert.deepEqual(first,second);
  await assert.rejects(db.commit({...input,size:5}),/id_conflict/);
  await assert.rejects(db.commit(file({account_id:'other'})),/binding_mismatch/);
  const snapshot=await db.snapshot();
  assert.equal(snapshot.files.length,1);assert.equal(snapshot.cursor,1);
  const stored=(await pool.query('SELECT payload FROM ms_mega_files')).rows[0].payload;
  assert.equal(stored.includes(input.name),false);
  assert.deepEqual((await db.changes(0,100)).changes[0].data,first);
});
test('unique-node conflicts roll back both events and clock',async t=>{
  const {db}=await fixture(t),input=file();await db.commit(input);
  await assert.rejects(db.commit(file({node_handle:input.node_handle})),/id_conflict/);
  assert.equal((await db.snapshot()).cursor,1);
  assert.equal((await db.changes(0,100)).changes.length,1);
});
test('folder move cycles and deletion of nonempty folders are rejected',async t=>{
  const {db}=await fixture(t),parent=await db.commit(folder());
  const child=await db.commit(folder({parent_id:parent.id}));
  await assert.rejects(db.changeFile(parent.id,{parent:child.id,move:true}),/folder_cycle/);
  await assert.rejects(db.changeFile(parent.id,{remove:true}),/folder_not_empty/);
  const renamed=await db.changeFile(child.id,{name:'Tên mới'});
  assert.equal(renamed.name,'Tên mới');
  const moved=await db.changeFile(child.id,{parent:null,move:true});
  assert.equal(moved.parent_id,null);
});
test('message deletion retains file and scrubs old encrypted event payloads',async t=>{
  const {db}=await fixture(t),f=await db.commit(file()),id=randomUUID();
  await db.message({id,text:'private Chat body',file_id:null});
  await db.removeMessage(id);
  assert.equal((await db.files()).length,1);
  const delta=await db.changes(0,100);
  assert.equal(delta.changes.some(change=>change.kind==='message.upsert'),false);
  await assert.rejects(db.message({id,text:'private Chat body',file_id:null}),/deleted_id/);
  await db.message({id:randomUUID(),text:null,file_id:f.id});
});
test('two-phase file deletion blocks attachment and late resurrection, cascades tombstones',async t=>{
  const {db}=await fixture(t),input=file(),f=await db.commit(input),mid=randomUUID();
  await db.message({id:mid,text:null,file_id:f.id});
  await assert.rejects(db.changeFile(f.id,{receipt:f.node_handle}),/state_conflict/);
  await db.changeFile(f.id,{remove:true});
  await assert.rejects(db.message({id:randomUUID(),text:null,file_id:f.id}),/file_not_ready/);
  await db.changeFile(f.id,{receipt:f.node_handle});
  assert.equal((await db.files()).length,0);
  assert.equal((await db.messages(Number.MAX_SAFE_INTEGER,50)).messages.length,0);
  await assert.rejects(db.commit(input),/deleted_id/);
  await assert.rejects(db.commit(file({node_handle:input.node_handle})),/deleted_id/);
  await assert.rejects(db.message({id:mid,text:'late message',file_id:null}),/deleted_id/);
  assert.equal(await db.changeFile(f.id,{receipt:f.node_handle}),null);
});
test('Postgres snapshot/delta cursors remain ordered through concurrent callers',async t=>{
  const {db}=await fixture(t);
  await Promise.all(Array.from({length:8},()=>db.commit(file())));
  const snapshot=await db.snapshot(),first=await db.changes(0,3),second=await db.changes(first.cursor,100);
  assert.equal(snapshot.cursor,8);assert.equal(snapshot.files.length,8);
  assert.deepEqual([...first.changes,...second.changes].map(change=>change.revision),[1,2,3,4,5,6,7,8]);
  assert.equal(first.has_more,true);assert.equal(second.has_more,false);
});
test('HTTP validation rejects proxies, binary bodies, excessive JSON, unknown secrets and public setup',async t=>{
  const {call,handler,token}=await fixture(t);
  assert.equal((await call('/v1/files/synthetic/content',{auth:null})).status,404);
  assert.equal((await call('/v1/setup',{method:'POST',body:{}})).status,403);
  assert.equal((await call('/v1/files/commit',{method:'POST',body:{...file(),sid:'secret'}})).status,400);
  assert.equal((await call('/v1/messages',{method:'POST',body:{id:randomUUID(),text:'x'.repeat(17000)}})).status,413);
  const binary=await handler(new Request('https://api.example/v1/files/commit',
    {method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/octet-stream'},body:'bytes'}));
  assert.equal(binary.status,415);
  assert.equal((await call('/v1/changes?after=-1')).status,400);
  assert.equal((await call('/v1/messages?limit=101')).status,400);
});
test('limiter is persisted in Postgres and shared by backend instances',async t=>{
  const {db,pool}=await fixture(t),other=new Db(pool,db.crypto);
  await Promise.all(Array.from({length:7},(_,i)=>(i%2?other:db).loginAttempt()));
  await assert.rejects(other.loginAttempt(),/wait_15_minutes/);
  await db.clearAttempts();
  await other.loginAttempt();
});
test('unhandled backend errors are redacted',async()=>{
  const handler=createHandler({getDb:async()=>{throw new Error('postgresql://private:password@example/secret');}});
  const response=await handler(new Request('https://api.example/v1/setup/status'));
  assert.equal(response.status,503);
  assert.equal(await response.text(),'{"error":"metadata_unavailable"}');
});
