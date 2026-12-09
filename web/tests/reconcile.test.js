import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {orderRecovered} from '../public/recovery.js';
const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const body=source.split('async function reconcileRecovery(){')[1].split('\nasync function unlock(')[0].trimEnd();
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
async function run({known=[],remote=[],reject}={}){
  const backed=[],committed=[],notices=[];
  const state={epoch:1,files:known,recovering:false,transferring:false,provider:{
    async backupRecord(record){backed.push(record);},
    recoveryRecords(){return {records:remote,legacy:0,invalid:0};}
  }};
  const api=async(path,{body:record})=>{
    assert.equal(path,'/v1/files/commit');
    if(reject)throw Object.assign(new Error('safe'),{apiCode:reject});
    committed.push(record);
  };
  let refreshed=false;
  const fn=new AsyncFunction('state','isReady','orderRecovered','api','refresh','toast',
    `return async function(){${body.slice(0,-1)}}`);
  const reconcile=await fn(state,record=>record.status==='ready',orderRecovered,api,
    async()=>{refreshed=true;},text=>notices.push(text));
  await reconcile();
  assert.equal(state.recovering,false);
  return {backed,committed,notices,refreshed};
}
test('empty newly linked catalog automatically accepts recoverable MEGA metadata',async()=>{
  const remote={id:'test-id',node_handle:'node',parent_id:null,is_folder:false};
  const result=await run({remote:[remote]});
  assert.deepEqual(result.committed,[remote]);
  assert.equal(result.refreshed,true);
});
test('existing ready catalog is backed up but not reimported or overwritten',async()=>{
  const file={id:'test-id',node_handle:'node',parent_id:null,is_folder:false,status:'ready'};
  const result=await run({known:[file],remote:[file]});
  assert.deepEqual(result.backed,[file]);
  assert.equal(result.committed.length,0);
});
test('automatic recovery does not bypass deletion tombstones',async()=>{
  const remote={id:'test-id',node_handle:'node',parent_id:null,is_folder:false};
  const result=await run({remote:[remote],reject:'deleted_id'});
  assert.equal(result.committed.length,0);
  assert.equal(result.refreshed,false);
  assert.ok(result.notices.some(text=>text.includes('xung đột')));
});
