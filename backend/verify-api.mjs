// Operator acceptance only. Creates one short-lived verification identity, compares
// the HTTP API with this database in memory, then revokes the identity. Never prints
// a grant, token, filename, Chat body, key or connection string.
import {isDeepStrictEqual} from 'node:util';
import {openDb} from './db.mjs';
import {tokenHash} from './crypto.mjs';
let db,token;
const genericFailure=()=>{throw new Error('API verification failed');};
try{
  db=await openDb();token=await db.issue('web','Temporary backend compatibility check');
  const target=(process.env.MINISHARE_VERIFY_URL||'http://localhost:8790').replace(/\/$/,'');
  const cloud=Boolean(process.env.MINISHARE_VERIFY_URL);
  if(cloud){
    const url=new URL(target);
    if(url.protocol!=='https:'||!url.hostname.endsWith('.neon.tech')||url.username||url.password||url.search||url.hash)genericFailure();
  }
  const request=async(path,base=target,init={})=>{
    const response=await fetch(base+path,{...init,headers:{Origin:'http://tauri.localhost',...(init.headers||{})},
      signal:AbortSignal.timeout(20000)});
    if(!response.ok)genericFailure();
    return response.json();
  };
  const authorized={Authorization:`Bearer ${token}`};
  const expectedSnapshot=await db.snapshot();
  const expectedGrant={mega:(await db.vault()).mega};
  const expectedMessages=(await db.messages(Number.MAX_SAFE_INTEGER,1)).messages;
  const [snapshot,grantA,chatA]=await Promise.all([
    request('/v1/snapshot',target,{headers:authorized}),
    request('/v1/storage/session',target,{headers:authorized}),
    request('/v1/messages?limit=1',target,{headers:authorized})
  ]);
  if(!isDeepStrictEqual(snapshot,expectedSnapshot)||!isDeepStrictEqual(grantA,expectedGrant)||
    !isDeepStrictEqual(chatA.messages,expectedMessages))genericFailure();
  if(!cloud){
    const rust='http://localhost:8789';
    const [rustSnapshot,rustGrant,rustMessages]=await Promise.all([
      request('/v1/snapshot',rust,{headers:authorized}),
      request('/v1/storage/session',rust,{headers:authorized}),
      request('/v1/messages?limit=1',rust,{headers:authorized})
    ]);
    if(!isDeepStrictEqual(snapshot,rustSnapshot)||!isDeepStrictEqual(grantA,rustGrant)||
      !isDeepStrictEqual(chatA.messages,rustMessages.messages))genericFailure();
  }
  const denied=await fetch(target+'/v1/files/synthetic/content',{signal:AbortSignal.timeout(10000)});
  if(denied.status!==404)genericFailure();
  const cors=async(origin,requestedHeaders='authorization')=>{
    const response=await fetch(target+'/v1/snapshot',{method:'OPTIONS',
      headers:{Origin:origin,'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':requestedHeaders},
      signal:AbortSignal.timeout(10000)});
    return response.status===204&&response.headers.get('access-control-allow-origin')===origin;
  };
  if(!await cors('https://tux1cm.github.io')||!await cors('http://tauri.localhost','authorization,content-type'))genericFailure();
  const blocked=await fetch(target+'/v1/snapshot',{headers:{Origin:'https://example.invalid'},
    signal:AbortSignal.timeout(10000)});
  if(blocked.status!==403)genericFailure();
  await db.revoke(tokenHash(token));
  const revoked=await fetch(target+'/v1/snapshot',{headers:{...authorized,Origin:'http://tauri.localhost'},signal:AbortSignal.timeout(10000)});
  if(revoked.status!==401)genericFailure();
  console.log(JSON.stringify({node_http:true,cloud,database_equivalent:true,files:snapshot.files.length,
    existing_rust_api_equivalent:!cloud,device_origin_cors:true,pages_origin_cors:true,
    blocked_origin_rejected:true,no_file_proxy:true,temporary_identity_revoked:true}));
}catch{
  console.error('API compatibility check failed; sensitive details withheld.');
  process.exitCode=1;
}finally{
  if(db&&token)await db.revoke(tokenHash(token)).catch(()=>{});
  await db?.pool.end();
}
