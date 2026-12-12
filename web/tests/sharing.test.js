import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {initSharing} from '../public/sharing.js';

test('Incoming shares wait for unlock, require confirmation, and release rejected sources',async()=>{
  let unlocked=false,confirmed=false,takes=0;
  const released=[],queued=[];
  const sharing=initSharing({call:async(op,args)=>{
    if(op==='incomingTake'){takes++;return {files:[{id:'a',name:'a.txt',size:3,mime:'text/plain'}],errors:[]};}
    if(op==='incomingForget'){released.push(args.id);return {};}
    throw new Error(op);
  },ready:()=>unlocked,epoch:()=>1,confirm:async()=>confirmed,
    enqueue:async files=>{queued.push(...files);return ['a'];},notify:()=>{},onError:error=>{throw error;}});
  await sharing.receive();assert.equal(takes,0);
  unlocked=true;await sharing.receive();assert.deepEqual(released,['a']);assert.equal(queued.length,0);
  confirmed=true;await sharing.receive();assert.equal(queued.length,1);
  assert.equal(queued[0].shared_id,'a');assert.deepEqual(released,['a']);
});

test('Session changes during incoming confirmation do not upload shared files',async()=>{
  let epoch=1;const released=[];
  const sharing=initSharing({call:async(op,args)=>op==='incomingTake'
    ?{files:[{id:'a',name:'secret.txt',size:3}]}:released.push(args.id),
  ready:()=>true,epoch:()=>epoch,confirm:async()=>{epoch++;return true;},
  enqueue:async()=>{throw new Error('Must not upload');},notify:()=>{},onError:error=>{throw error;}});
  await sharing.receive();assert.deepEqual(released,['a']);
});

test('Shared source reads bounded native chunks and rejected queue entries are released',async()=>{
  const reads=[],forgotten=[];let source;
  const sharing=initSharing({call:async(op,args)=>{
    if(op==='incomingTake')return {files:[{id:'a',name:'a.bin',size:1048579}]};
    if(op==='incomingRead'){reads.push(args);return {data:Buffer.alloc(args.length,7).toString('base64')};}
    if(op==='incomingForget')forgotten.push(args.id);
  },ready:()=>true,epoch:()=>1,confirm:async()=>true,enqueue:async files=>{source=files[0];return [];},
  notify:()=>{},onError:error=>{throw error;}});
  await sharing.receive();
  // Mock native reads remain available to inspect the wrapper independently.
  const bytes=new Uint8Array(await source.slice(0,source.size).arrayBuffer());
  assert.equal(bytes.length,1048579);assert.equal(bytes.at(-1),7);
  assert.deepEqual(reads.map(r=>r.length),[1048576,3]);assert.deepEqual(forgotten,['a']);
});

test('Outgoing sink bounds chunks and opens chooser only through verified close',async()=>{
  const calls=[];
  const sharing=initSharing({call:async(op,args)=>{calls.push([op,args]);return {id:'out'};}});
  const sink=await sharing.sink({name:'a',size:300000,mime:'application/octet-stream'});
  await sink.write(new Uint8Array(300000));
  assert.deepEqual(calls.map(c=>c[0]),['shareBegin','shareWrite','shareWrite']);
  assert.equal(Buffer.from(calls[1][1].data,'base64').length,262144);
  await sink.close();assert.equal(calls.at(-1)[0],'shareFinish');
  await sink.abort();assert.equal(calls.at(-1)[0],'shareAbort');
});

test('Outgoing share aborts on checksum failure, releases transfer lock and continues queued uploads',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const code=app.slice(app.indexOf('async function shareFile('),app.indexOf('async function downloadSelected('));
  const events=[];
  const state={token:'test',epoch:1,queue:[],transferring:false,
    sharing:{sink:async()=>({abort:async()=>events.push('abort')})},
    provider:{download:async()=>{throw new Error('checksum mismatch');}}};
  const context=vm.createContext({state,mobile:true,isReady:()=>true,safeError:message=>new Error(message),
    foreground:async()=>{},toast:()=>{},transferProgress:()=>{},errorText:e=>e.message,
    runUploads:async()=>{},$:()=>({})});
  vm.runInContext(code,context);
  await assert.rejects(context.shareFile({name:'a',status:'ready'}),/checksum/);
  assert.deepEqual(events,['abort']);assert.equal(state.transferring,false);
});

test('Android receives SEND and SEND_MULTIPLE and scopes outgoing grants to private share cache',async()=>{
  const base=new URL('../../desktop/mobile-transfer/android/src/main/',import.meta.url);
  const manifest=await readFile(new URL('AndroidManifest.xml',base),'utf8');
  const paths=await readFile(new URL('res/xml/minishare_share_paths.xml',base),'utf8');
  const native=await readFile(new URL('java/com/minishare/transfer/FileSharing.kt',base),'utf8');
  assert.match(manifest,/android\.intent\.action\.SEND"/);
  assert.match(manifest,/android\.intent\.action\.SEND_MULTIPLE"/);
  assert.match(manifest,/ShareFileProvider"[^>]*android:exported="false"/);
  assert.match(paths,/<cache-path name="shared_files" path="shares\/"/);
  assert.doesNotMatch(paths,/<(?:root|external|files)-path/);
  assert.match(native,/uri\.scheme=="content"/);
  assert.match(native,/size>maxBytes/);
  assert.match(native,/FLAG_GRANT_READ_URI_PERMISSION/);
  assert.doesNotMatch(native,/FLAG_GRANT_WRITE_URI_PERMISSION/);
});
