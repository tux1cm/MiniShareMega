import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {initBiometrics} from '../public/biometrics.js';

test('Bulk delete confirms once, continues after failure, and does nothing on cancel or busy queue',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const source=app.slice(app.indexOf('async function deleteSelected(){'),app.indexOf('async function createFolder(){'));
  const files=['a','b','c'].map(id=>({id,is_folder:false}));
  const state={files,selected:new Set(['a','b','c']),epoch:1,transferring:false,queue:[]};
  let confirmed=true,confirmations=0,refreshes=0;
  const removed=[];
  const context=vm.createContext({state,isReady:()=>true,safeError:message=>new Error(message),
    confirmDelete:async()=>{confirmations++;return confirmed;},
    removeOne:async file=>{removed.push(file.id);if(file.id==='b')throw new Error('Synthetic failure');},
    setDeleteStatus:()=>{},refresh:async()=>{refreshes++;},
    toast:()=>{},updateSelectedActions:()=>{},runUploads:async()=>{},errorText:e=>e.message});
  vm.runInContext(source,context);
  confirmed=false;await context.deleteSelected();assert.deepEqual(removed,[]);
  state.queue=[{}];await assert.rejects(context.deleteSelected());assert.equal(confirmations,1);
  state.queue=[];confirmed=true;await context.deleteSelected();
  assert.deepEqual(removed,['a','b','c']);assert.equal(confirmations,2);assert.equal(state.transferring,false);
  assert.equal(refreshes,1);
});
test('removeOne journals before the remote intent, then clears local state without another refresh',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const source=app.slice(app.indexOf('async function removeOne('),app.indexOf('async function deleteSelected('));
  const file={id:'a',node_handle:'node-a',name:'a.txt',account_id:'acc',root_handle:'root'};
  const events=[];
  const state={epoch:1,journal:[],files:[file,{id:'b'}],messages:[{id:'m1',file_id:'a'},{id:'m2',file_id:'b'}],
    selected:new Set(['a']),provider:{remove:async handle=>events.push('remove:'+handle)}};
  const context=vm.createContext({state,safeError:message=>new Error(message),
    saveJournal:async()=>events.push('save'),
    api:async path=>events.push(path.endsWith('/delete-intent')?'intent':'confirm'),
    renderFiles:()=>events.push('render-files'),renderChat:()=>events.push('render-chat')});
  vm.runInContext(source,context);
  await context.removeOne(file);
  assert.equal(events[0],'save');
  assert.equal(events[1],'intent');
  assert.equal(events[2],'remove:node-a');
  assert.equal(events[3],'confirm');
  assert.deepEqual(events.slice(-2),['render-files','render-chat']);
  assert.equal(state.journal.length,1);
  assert.equal(state.journal[0].status,'done');
  assert.deepEqual(state.files.map(f=>f.id),['b']);
  assert.deepEqual(state.messages.map(m=>m.id),['m2']);
  assert.equal(state.selected.size,0);
});
test('Concurrent refresh calls wait for the same catalog request instead of returning early',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const source=app.slice(app.indexOf('function refresh(initial=false){'),app.indexOf('async function loadOlder(){'));
  const calls=[];let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const state={token:'test',epoch:1,loaded:true,cursor:1,files:[],messages:[],refreshTask:null,refreshing:false,journal:[],selected:new Set()};
  const context=vm.createContext({state,
    api:async path=>{calls.push(path);await gate;return {changes:[],cursor:2,has_more:false};},
    applyChange:()=>{},renderFiles:()=>{},renderChat:()=>{},adoptDeletingTasks:async()=>0,toast:()=>{}});
  vm.runInContext(source,context);
  const first=context.refresh(),second=context.refresh();
  await Promise.resolve();
  assert.equal(calls.length,1);
  release();await Promise.all([first,second]);
  assert.equal(state.refreshing,false);
  assert.equal(state.refreshTask,null);
});
test('Stranded deleting files become retryable tasks once and cancelled tasks do not block adoption',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const source=app.slice(app.indexOf('async function adoptDeletingTasks(){'),app.indexOf('async function reconcileRecovery(){'));
  let saves=0;
  const state={files:[{id:'a',status:'deleting',node_handle:'na',name:'a',account_id:'acc',root_handle:'root'},
      {id:'b',status:'deleting',node_handle:'nb',name:'b',account_id:'acc',root_handle:'root'}],
    journal:[{operation:'delete',id:'b',status:'cancelled'}]};
  const context=vm.createContext({state,saveJournal:async()=>{saves++;}});
  vm.runInContext(source,context);
  assert.equal(await context.adoptDeletingTasks(),2);
  assert.equal(await context.adoptDeletingTasks(),0);
  assert.equal(saves,1);
  assert.equal(state.journal.filter(t=>t.status==='pending_delete').length,2);
});
test('Retry tasks refuses a second click while the first is still running',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const source=app.slice(app.indexOf('async function retryTasks(){'),app.indexOf('async function makeSink('));
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const state={transferring:false,retrying:false,journal:[],queue:[],provider:{refresh:async()=>gate}};
  const context=vm.createContext({state,safeError:message=>new Error(message),
    refresh:async()=>{},runUploads:async()=>{},api:async()=>{},saveJournal:async()=>{},commitTask:async()=>{}});
  vm.runInContext(source,context);
  const first=context.retryTasks();
  await Promise.resolve();
  await assert.rejects(context.retryTasks(),/Đang tiếp tục tác vụ/);
  release();await first;
  assert.equal(state.retrying,false);
});
test('Delete retry locks transfers and requires a backend intent before deleting remote bytes',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const source=app.slice(app.indexOf('async function retryTasks(){'),app.indexOf('async function makeSink('));
  const events=[];let rejectIntent=true;
  const task={id:'a',operation:'delete',node_handle:'na',account_id:'acc',root_handle:'root',status:'pending_delete'};
  const state={epoch:1,transferring:false,retrying:false,journal:[task],queue:[],
    provider:{account:'acc',rootHandle:'root',refresh:async()=>{},
      remove:async()=>{assert.equal(state.transferring,true);events.push('remote');}}};
  const context=vm.createContext({state,safeError:message=>new Error(message),
    api:async path=>{
      events.push(path.endsWith('delete-intent')?'intent':'confirm');
      if(rejectIntent)throw new Error('offline');
    },saveJournal:async()=>{},refresh:async()=>{},runUploads:async()=>{}});
  vm.runInContext(source,context);
  await assert.rejects(context.retryTasks(),/offline/);
  assert.deepEqual(events,['intent']);assert.equal(state.transferring,false);
  rejectIntent=false;events.length=0;
  await context.retryTasks();
  assert.deepEqual(events,['intent','remote','confirm']);
  assert.equal(task.status,'done');assert.equal(state.transferring,false);
});
test('Mobile has compact layout, separate checkbox cell, and no browser help',async()=>{
  const css=await readFile(new URL('../public/style.css',import.meta.url),'utf8');
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  assert.match(css,/#auth-title,\.auth-browser-help\{display:none\}/);
  assert.match(css,/\.selecting \.file-table td\.file-select-cell\{display:block;position:absolute;left:12px;bottom:4px/);
  assert.ok(html.indexOf('id="file-search"')<html.indexOf('id="add-menu-trigger"'));
  assert.match(html,/id="delete-selected"/);
  assert.match(app,/state\.cancelConfirmation\?\.\(\)/);
});
test('Enabled biometric login prompts automatically once on startup, with no button click',async()=>{
  const previous=globalThis.document,{get}=dom();globalThis.document={getElementById:get};
  let prompts=0,unlocked='';
  try{
    const controller=await initBiometrics({call:async op=>{
      if(op==='biometricStatus')return {supported:true,enabled:true};
      if(op==='biometricUnlock'){prompts++;return {backend:'https://api.example',token:'test'};}
      throw new Error('Unexpected operation');
    },api:async()=>{},backend:()=> 'https://api.example',session:()=>'',unlock:async token=>{unlocked=token;},
      lock:async()=>{},isBusy:()=>false,notify:()=>{}});
    await controller.autoLogin();await controller.autoLogin();
    assert.equal(prompts,1);assert.equal(unlocked,'test');
  }finally{globalThis.document=previous;}
});
function dom(){
  const elements=new Map();
  const get=id=>{if(!elements.has(id))elements.set(id,{hidden:false,disabled:false,textContent:''});return elements.get(id);};
  return {get,elements};
}
test('Cancelled biometric enrollment revokes the newly issued device token',async()=>{
  const previous=globalThis.document,{get}=dom();globalThis.document={getElementById:get};
  const revoked=[];
  try{
    await initBiometrics({call:async op=>{
      if(op==='biometricStatus')return {supported:true,enabled:false};
      if(op==='biometricSave')throw new Error('Cancelled');
      throw new Error('Unexpected operation');
    },api:async(route,options)=>{
      if(route==='/v1/auth/enroll')return {device_token:'test-device-token'};
      if(route==='/v1/auth/logout'){revoked.push(options.token);return {};}
      throw new Error('Unexpected API');
    },backend:()=> 'https://api.example',session:()=> 'web-session',
    unlock:async()=>{},lock:async()=>{},isBusy:()=>false,notify:()=>{}});
    await get('enable-biometric').onclick();
    assert.deepEqual(revoked,['test-device-token']);
  }finally{globalThis.document=previous;}
});
test('Biometric tokens from a different backend never unlock the app',async()=>{
  const previous=globalThis.document,{get}=dom();globalThis.document={getElementById:get};
  let unlocked=false,locked=false;
  try{
    await initBiometrics({call:async op=>op==='biometricStatus'?{supported:true,enabled:true}:
      {backend:'https://wrong.example',token:'test'},api:async()=>{},backend:()=> 'https://api.example',
      session:()=>'',unlock:async()=>{unlocked=true;},lock:async revoke=>{assert.equal(revoke,false);locked=true;},
      isBusy:()=>false,notify:()=>{}});
    await get('biometric-login').onclick();
    assert.equal(unlocked,false);assert.equal(locked,true);
  }finally{globalThis.document=previous;}
});
test('Signing out during biometric enrollment clears the key and revokes the issued token',async()=>{
  const previous=globalThis.document,{get}=dom();globalThis.document={getElementById:get};
  let session='original',forgot=false,revoked=false;
  try{
    await initBiometrics({call:async op=>{
      if(op==='biometricStatus')return {supported:true,enabled:false};
      if(op==='biometricSave'){session='';return {enabled:true};}
      if(op==='biometricForget'){forgot=true;return {};}
      throw new Error('Unexpected native operation');
    },api:async(route)=>{
      if(route==='/v1/auth/enroll')return {device_token:'test-device-token'};
      if(route==='/v1/auth/logout'){revoked=true;return {};}
      throw new Error('Unexpected API');
    },backend:()=> 'https://api.example',session:()=>session,
      unlock:async()=>{},lock:async()=>{},isBusy:()=>false,notify:()=>{}});
    await get('enable-biometric').onclick();
    assert.equal(forgot,true);assert.equal(revoked,true);
  }finally{globalThis.document=previous;}
});
test('Native biometrics require authenticated Keystore crypto; no password storage',async()=>{
  const native=await readFile(new URL('../../desktop/mobile-transfer/android/src/main/java/com/minishare/transfer/BiometricLogin.kt',import.meta.url),'utf8');
  assert.match(native,/setUserAuthenticationRequired\(true\)/);
  assert.match(native,/setInvalidatedByBiometricEnrollment\(true\)/);
  assert.match(native,/BiometricPrompt\.CryptoObject\(cipher\)/);
  assert.match(native,/result\.cryptoObject\?\.cipher/);
  assert.match(native,/AES\/GCM\/NoPadding/);
  const js=await readFile(new URL('../public/biometrics.js',import.meta.url),'utf8');
  assert.doesNotMatch(js,/localStorage|sessionStorage|auth-password/);
});
