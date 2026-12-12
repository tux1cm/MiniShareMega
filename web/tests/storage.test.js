import test from 'node:test';
import assert from 'node:assert/strict';
import {serializeGrant,MegaProvider} from '../public/storage.js';
import {readFile} from 'node:fs/promises';
import {Readable,Writable} from 'node:stream';
import {createHash,randomUUID} from 'node:crypto';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function mockProvider(records=[]){
  let uploads=0;
  class FakeStorage {
    static fromJSON(grant){
      const drive={nodeId:'drive',directory:true,children:[]},root={nodeId:'root',directory:true,children:[],parent:drive};
      drive.children.push(root);
       const storage={user:grant.user,root:drive,ready:Promise.resolve(),api:{close(){},async request(){return {f:[]};}},on(){},
        reload:async()=>{},files:{drive,root},getAccountInfo:async()=>({spaceUsed:10,spaceTotal:20_000_000_000})};
      const make=r=>({nodeId:r.handle,name:r.name,size:r.bytes.length,directory:false,parent:root,attributes:r.attributes||{n:r.name},
        async setAttributes(value){Object.assign(this.attributes,value);},
        download:()=>Readable.from([r.bytes.subarray(0,2),r.bytes.subarray(2)])});
      for(const r of records){const node=make(r);storage.files[node.nodeId]=node;root.children.push(node);}
      root.upload=({name,size,attributes})=>{
        uploads++;const chunks=[];
        const stream=new Writable({
          write(chunk,_,callback){chunks.push(Buffer.from(chunk));callback();},
          final(callback){
            const bytes=Buffer.concat(chunks);assert.equal(bytes.length,size);
            const record={name,handle:'node'+records.length,bytes,attributes};records.push(record);
            const node=make(record);storage.files[node.nodeId]=node;root.children.push(node);
            callback();queueMicrotask(()=>stream.emit('complete',node));
          },
        });return stream;
      };
      return storage;
    }
  }
  return {provider:new MegaProvider(FakeStorage),uploads:()=>uploads};
}
const grant={key:'not-a-real-key',sid:'not-a-real-session',user:'test',root_handle:'root'};

test('grant serialization never copies login password or arbitrary SDK options',()=>{
  const fake={toJSON:()=>({key:'key',sid:'sid',user:'user',name:'private name',options:{password:'SECRET',email:'private@example',secondFactorCode:'123456'}})};
  assert.deepEqual(serializeGrant(fake,'root'),{key:'key',sid:'sid',user:'user',root_handle:'root'});
});
test('no raw errors/MEGA session persist in product UI',async()=>{
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const provider=await readFile(new URL('../public/storage.js',import.meta.url),'utf8');
  assert.doesNotMatch(app,/console\.(log|error|warn)\(/);
  assert.doesNotMatch(provider,/localStorage|sessionStorage|console\.(log|error|warn)\(/);
  assert.doesNotMatch(app,/sessionStorage\.setItem\([^,]+,\s*(mega|grant|state\.provider)/);
  assert.match(app,/state\.provider\.download/);
});
test('lock screen hides/inerts app before any client code runs',async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  assert.match(html,/id="app-shell" hidden inert/);
  assert.match(html,/id="auth-modal">/);
  assert.doesNotMatch(html,/<script[^>]*src="https?:/);
});
test('mock provider streams upload and reuses an already verified UUID, not its original filename',async()=>{
  const records=[],{provider,uploads}=mockProvider(records);await provider.connect(grant);
  const file=new File(['hello integrity'],'my.txt'),record={id:randomUUID(),parent_handle:'root'};
  const result=await provider.upload(file,record,()=>{},async()=>{});
  assert.equal(result.sha256,sha(Buffer.from('hello integrity')));assert.equal(uploads(),1);
  assert.equal(records[0].attributes.minishare_v1.name,'my.txt');
  assert.equal(records[0].attributes.minishare_v1.sha256,result.sha256);
  assert.equal(records[0].attributes.minishare_v1.verified,false);
  assert.equal(provider.recoveryRecords().records.length,0);
  const retry=await provider.upload(file,record,()=>{},async()=>{});
  assert.equal(retry.reused,true);assert.equal(uploads(),1);
});
test('provider backfills a legacy file and recovers its original name without transferring bytes',async()=>{
  const bytes=Buffer.from('old-test'),id=randomUUID();
  const {provider,uploads}=mockProvider([{handle:'file',name:`ms-${id}`,bytes}]);await provider.connect(grant);
  assert.equal(provider.recoveryRecords().legacy,1);
  const record={id,account_id:'test',root_handle:'root',node_handle:'file',name:'original.rar',size:bytes.length,
    mime:'application/octet-stream',sha256:sha(bytes),parent_id:null,is_folder:false};
  await provider.backupRecord(record);
  assert.equal(uploads(),0);
  assert.deepEqual(provider.recoveryRecords().records,[record]);
  assert.equal(provider.recoveryRecords().legacy,0);
});
test('mock download publishes only after whole-file SHA-256 passes',async()=>{
  const bytes=Buffer.from('verified output');
  const {provider}=mockProvider([{handle:'file',name:'ms-file',bytes}]);await provider.connect(grant);
  let closed=false,aborted=false;const chunks=[];
  const sink={write:async c=>chunks.push(c),close:async()=>{closed=true;},abort:async()=>{aborted=true;}};
  await provider.download({node_handle:'file',size:bytes.length,sha256:sha(bytes)},sink,()=>{});
  assert.equal(Buffer.concat(chunks).toString(),'verified output');assert.equal(closed,true);assert.equal(aborted,false);
  closed=false;
  await assert.rejects(provider.download({node_handle:'file',size:bytes.length,sha256:'0'.repeat(64)},sink,()=>{}));
  assert.equal(closed,false);assert.equal(aborted,true);
});
test('mock cancel never publishes a completed download',async()=>{
  const bytes=Buffer.from('cancel me');
  const {provider}=mockProvider([{handle:'file',name:'ms-file',bytes}]);await provider.connect(grant);
  let closed=false,aborted=false;
  const sink={write:async()=>provider.cancel(),close:async()=>{closed=true;},abort:async()=>{aborted=true;}};
  await assert.rejects(provider.download({node_handle:'file',size:bytes.length,sha256:sha(bytes)},sink,()=>{}));
  assert.equal(closed,false);assert.equal(aborted,true);
});
test('provider deletion prunes the cached tree instead of rescanning the whole drive',async()=>{
  let reloads=0,deleted=0;
  class FakeStorage {
    static fromJSON(grant){
      const drive={nodeId:'drive',directory:true,children:[],parent:null};
      const root={nodeId:'root',directory:true,children:[],parent:drive};
      const node={nodeId:'file',name:'ms-file',directory:false,parent:root,attributes:{},
        async delete(permanent){assert.equal(permanent,true);deleted++;}};
      drive.children.push(root);if(!deleted)root.children.push(node);
      return {user:grant.user,root:drive,ready:Promise.resolve(),api:{close(){},async request(){return {f:[]};}},on(){},
        reload:async()=>{reloads++;},files:deleted?{drive,root}:{drive,root,file:node}};
    }
  }
  const provider=new MegaProvider(FakeStorage);await provider.connect(grant);
  assert.equal(reloads,1);
  await provider.remove('file');
  assert.equal(deleted,1);
  assert.equal(reloads,1);
  await provider.remove('file');
  assert.equal(deleted,1);
  assert.equal(reloads,2);
});
test('a missing cached node is checked remotely before deletion is considered complete',async()=>{
  let generations=0,deleted=0;
  class FakeStorage {
    static fromJSON(g){
      const drive={nodeId:'drive',directory:true,children:[]};
      const root={nodeId:'root',directory:true,children:[],parent:drive};
      const file={nodeId:'late-file',directory:false,parent:root,async delete(){deleted++;}};
      const files={drive,root};
      if(++generations>1){files['late-file']=file;root.children.push(file);}
      drive.children.push(root);
      return {user:g.user,root:drive,files,ready:Promise.resolve(),reload:async()=>{},
        on(){},api:{close(){},async request(){return {f:[]};}}};
    }
  }
  const provider=new MegaProvider(FakeStorage);await provider.connect(grant);
  await provider.remove('late-file');
  assert.equal(generations,2);assert.equal(deleted,1);
});
test('an in-flight tree refresh cannot reconnect a cleared provider',async()=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  class FakeStorage {
    static fromJSON(g){
      const drive={nodeId:'drive',directory:true,children:[]};
      const root={nodeId:'root',directory:true,children:[],parent:drive};
      drive.children.push(root);
      return {user:g.user,root:drive,files:{drive,root},ready:gate,reload:async()=>{},
        on(){},api:{close(){},async request(){return {f:[]};}}};
    }
  }
  const provider=new MegaProvider(FakeStorage),pending=provider.connect(grant);
  provider.clear();release();
  await assert.rejects(pending);
  assert.equal(provider.account,undefined);
  await assert.rejects(provider.remove('file'));
});
test('folder deletion rechecks remote children and never deletes the managed root',async()=>{
  let generations=0,deleted=0;
  class FakeStorage {
    static fromJSON(g){
      const drive={nodeId:'drive',directory:true,children:[]};
      const root={nodeId:'root',directory:true,children:[],parent:drive};
      const folder={nodeId:'folder',directory:true,children:[],parent:root,async delete(){deleted++;}};
      if(++generations>1)folder.children.push({nodeId:'new-child'});
      drive.children.push(root);root.children.push(folder);
      return {user:g.user,root:drive,files:{drive,root,folder},ready:Promise.resolve(),reload:async()=>{},
        on(){},api:{close(){},async request(){return {f:[]};}}};
    }
  }
  const provider=new MegaProvider(FakeStorage);await provider.connect(grant);
  await assert.rejects(provider.remove('folder'));
  await assert.rejects(provider.remove('root'));
  assert.equal(generations,2);assert.equal(deleted,0);
});
