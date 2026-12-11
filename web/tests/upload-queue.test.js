import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';

test('File picker accepts multiple files and queues every selected file',async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  const picker=html.match(/<input id="file-picker"[^>]*>/)?.[0];
  assert.ok(picker,'file picker exists');
  assert.match(picker,/\bmultiple\b/);

  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  assert.match(app,/const files=\[\.\.\.e\.target\.files\]/);
  assert.match(app,/for\(const file of files\)\{/);
  assert.match(app,/state\.queue\.push\(\{file,task\}\)/);
  assert.match(app,/while\(state\.queue\.length&&!state\.stop\)/);
  assert.match(app,/state\.queue\.shift\(\)/);
});

test('Adding files while uploading waits; cancelling a queued file leaves the active upload alone',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const runner=app.slice(app.indexOf('async function runUploads(){'),app.indexOf('async function chooseFiles('));
  const cancel=app.slice(app.indexOf('async function cancelUpload('),app.indexOf('function renderFiles('));
  const started=[];
  let release,finish,cancels=0;
  const gate=new Promise(resolve=>{release=resolve;});
  const done=new Promise(resolve=>{finish=resolve;});
  const state={token:'test',epoch:0,journal:[],queue:[],folder:null,transferring:false,
    provider:{account:'test',rootHandle:'root',quota:async()=>null,cancel:()=>{cancels++;},
      upload:async file=>{
        started.push(file.name);
        if(file.name==='a.txt')await gate;
        return {handle:file.name,sha256:'test'};
      }}};
  const context=vm.createContext({state,crypto:{randomUUID},safeError:message=>new Error(message),
    MAX_FILE_BYTES:5*1024**3,
    foreground:async start=>{if(!start)finish();},saveJournal:async()=>{},refresh:async()=>{},
    commitTask:async task=>{task.status='done';},transferProgress:()=>{},toast:()=>{},
    errorText:error=>error.message,renderTasks:()=>{},$:()=>({hidden:false})});
  vm.runInContext(runner+cancel,context);
  const files=names=>names.map(name=>({name,size:10,type:'text/plain'}));
  await context.enqueue(files(['a.txt']));
  await Promise.resolve();
  await context.enqueue(files(['b.txt','c.txt']));
  assert.deepEqual(started,['a.txt']);
  const b=state.journal.find(task=>task.name==='b.txt');
  await context.cancelUpload(b.id);
  assert.equal(b.status,'cancelled');
  assert.equal(cancels,0);
  assert.equal(state.stop,false);
  release();
  await done;
  await Promise.resolve();
  assert.deepEqual(started,['a.txt','c.txt']);
});

test('Three selected files upload sequentially and a failed file does not block the rest',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const source=app.slice(app.indexOf('async function runUploads(){'),app.indexOf('async function chooseFiles('));
  const started=[],completed=[];
  let active=0,maxActive=0,finish;
  const done=new Promise(resolve=>{finish=resolve;});
  const state={token:'test',epoch:0,journal:[],queue:[],folder:null,transferring:false,
    provider:{account:'test',rootHandle:'root',quota:async()=>null,upload:async file=>{
      started.push(file.name);active++;maxActive=Math.max(maxActive,active);
      await Promise.resolve();active--;
      if(file.name==='b.txt')throw new Error('Synthetic failure');
      completed.push(file.name);return {handle:file.name,sha256:'test'};
    }}};
  const box={hidden:false};
  const context=vm.createContext({state,crypto:{randomUUID},safeError:message=>new Error(message),
    MAX_FILE_BYTES:5*1024**3,
    foreground:async start=>{if(!start)finish();},saveJournal:async()=>{},refresh:async()=>{},
    commitTask:async task=>{task.status='done';},transferProgress:()=>{},toast:()=>{},
    errorText:error=>error.message,renderTasks:()=>{},$:()=>box});
  vm.runInContext(source,context);
  await context.enqueue(['a.txt','b.txt','c.txt'].map(name=>({name,size:10,type:'text/plain'})));
  await done;
  // Allow the upload runner's finally block to complete.
  await Promise.resolve();
  assert.deepEqual(started,['a.txt','b.txt','c.txt']);
  assert.deepEqual(completed,['a.txt','c.txt']);
  assert.equal(maxActive,1);
  assert.equal(state.queue.length,0);
  assert.deepEqual(state.journal.map(task=>task.status),['done','needs_source_or_reconciliation','done']);
});

test('Files over 5 GiB are warned and blocked before entering the upload queue',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const source=app.slice(app.indexOf('async function enqueue('),app.indexOf('async function chooseFiles('));
  const toasts=[],saves=[];
  const state={token:'test',journal:[],queue:[],folder:null,provider:{account:'test',rootHandle:'root'}};
  const context=vm.createContext({state,crypto:{randomUUID},safeError:message=>new Error(message),
    MAX_FILE_BYTES:5*1024**3,size:n=>`${(n/1024**3).toFixed(1)} GB`,
    toast:(text,bad)=>toasts.push({text,bad}),saveJournal:async()=>saves.push('save'),runUploads:async()=>{}});
  vm.runInContext(source,context);
  const tooBig={name:'quá-lớn.bin',size:5*1024**3+1,type:''};
  const exactlyLimit={name:'đúng-5gb.bin',size:5*1024**3,type:''};
  await context.enqueue([tooBig,exactlyLimit]);
  assert.deepEqual(state.queue.map(item=>item.file.name),['đúng-5gb.bin']);
  assert.deepEqual(state.journal.map(task=>task.name),['đúng-5gb.bin']);
  assert.equal(saves.length,1);
  assert.equal(toasts.length,1);
  assert.match(toasts[0].text,/vượt giới hạn 5 GB/);
  assert.equal(toasts[0].bad,true);
  await context.enqueue([tooBig]);
  assert.equal(saves.length,1);
  assert.equal(state.queue.length,1);
  assert.equal(toasts.length,2);
});
