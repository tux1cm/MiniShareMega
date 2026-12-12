import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {initQuickUnlock} from '../public/quick-unlock.js';
import {initBiometrics} from '../public/biometrics.js';

const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const section=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
const safeError=message=>new Error(message);

test('Late upload completion cannot commit, stop foreground or dequeue another session',async()=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers(),events=[];
  const state={epoch:1,queue:[{file:{},task:{id:'old'}}],provider:{
    upload:async(file,task,progress,checkpoint)=>{
      started.resolve();await gate.promise;progress({});
      await assert.rejects(checkpoint(),/Phiên/);
      return {handle:'old'};
    }
  }};
  const context=vm.createContext({state,safeError,foreground:async start=>events.push(start),
    saveJournal:async()=>events.push('save'),transferProgress:()=>events.push('progress'),
    commitTask:async()=>events.push('commit')});
  vm.runInContext(section('async function runUploads()', 'async function enqueue('),context);
  const run=context.runUploads();await started.promise;
  Object.assign(state,{epoch:3,activeUpload:'new',provider:{},queue:[{task:{id:'next'}}]});
  gate.resolve();await run;
  assert.deepEqual(events,[true,'save']);
  assert.equal(state.activeUpload,'new');assert.equal(state.transferring,true);
  assert.equal(state.queue[0].task.id,'next');
});

test('Late save picker aborts its own sink and leaves the new transfer running',async()=>{
  const gate=Promise.withResolvers(),events=[];
  const state={epoch:1,transferring:true,queue:[{}]};
  const context=vm.createContext({state,makeSink:()=>gate.promise,foreground:()=>events.push('stop')});
  vm.runInContext(section('async function downloadOne(', 'function download(file)'),context);
  const run=context.downloadOne({},null,1,{download:()=>events.push('download')});
  state.epoch=3;gate.resolve({abort:async()=>events.push('abort')});
  await run;await context.finishTransfer(1);
  assert.deepEqual(events,['abort']);assert.equal(state.transferring,true);
});

test('Logout during MEGA deletion never confirms an old node with the new token',async()=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers(),paths=[];
  const state={epoch:1,journal:[],provider:{remove:()=>{started.resolve();return gate.promise;}}};
  const context=vm.createContext({state,safeError,saveJournal:async()=>{},api:async path=>paths.push(path)});
  vm.runInContext(section('async function removeOne(', 'async function deleteSelected('),context);
  const run=context.removeOne({id:'old',node_handle:'old-node'});await started.promise;
  state.epoch=3;gate.resolve();await assert.rejects(run,/Phiên/);
  assert.deepEqual(paths,['/v1/files/old/delete-intent']);
});

test('Failed credential cleanup warns, blocks both login paths across restart and permits verified retry',async t=>{
  const elements=new Map(),storage=new Map(),events=[];
  const $=id=>{
    if(!elements.has(id))elements.set(id,{hidden:true,replaceChildren(){}});
    return elements.get(id);
  };
  const previous=globalThis.document;
  globalThis.document={getElementById:$};t.after(()=>{globalThis.document=previous;});
  let stored=true,fail=true;
  const state={epoch:1,token:'device',selected:new Set()};
  const localStorage={setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k),removeItem:k=>storage.delete(k)};
  const context=vm.createContext({state,$,localStorage,mobile:false,native:true,SESSION:'session',
    sessionStorage:{removeItem(){}},api:async path=>events.push(path),closePreview(){},renderTasks(){},
    invoke:async op=>{assert.equal(op,'load_device');return {token:stored?'device':null};}});
  const flags=section('const LOGOUT_PENDING=', 'let native=');
  vm.runInContext(flags+section('async function lock(revoke=true)', "$('auth-form').onsubmit=")+
    section('state.clearDeviceAccess=async', '    if(logoutPending())'),context);
  const options={status:async()=>({enabled:stored}),load:async()=>({token:'device',backend:'mock'}),
    backend:()=> 'mock',session:()=>state.token,unlock:async()=>events.push('unlock'),
    forget:async()=>{if(fail)throw Error('locked');stored=false;},blocked:context.logoutPending};
  state.quickUnlock=await initQuickUnlock(options);
  assert.equal(await context.lock(),false);
  assert.equal($('auth-error').hidden,false);assert.equal(state.token,'');
  const fresh=vm.createContext({localStorage});vm.runInContext(flags,fresh);
  assert.equal(fresh.logoutPending(),true);
  const next=await initQuickUnlock({...options,blocked:fresh.logoutPending});
  assert.equal(await next.autoLogin(),false);
  const biometric=await initBiometrics({blocked:fresh.logoutPending,call:async op=>{
    events.push(op);return {enabled:true,supported:true};
  }});
  await biometric.autoLogin();await $('biometric-login').onclick();
  assert.deepEqual(events,['/v1/auth/logout','biometricStatus']);
  fail=false;state.token='device';
  assert.equal(await context.lock(),true);assert.equal(fresh.logoutPending(),false);
});
