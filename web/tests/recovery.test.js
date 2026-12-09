import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveryMetadata,recordFromNode,orderRecovered,RECOVERY_ATTRIBUTE} from '../public/recovery.js';
import {Storage} from '../public/vendor/mega.js';
const id='550e8400-e29b-41d4-a716-446655440000';
const folderId='550e8400-e29b-41d4-a716-446655440001';
const record=()=>({id,account_id:'owner',root_handle:'root',node_handle:'node',
  name:'archive.zip',size:123,mime:'application/zip',sha256:'a'.repeat(64),parent_id:null,is_folder:false});
const node=()=>({nodeId:'node',directory:false,size:123,attributes:{[RECOVERY_ATTRIBUTE]:recoveryMetadata(record())}});
const binding={account_id:'owner',root_handle:'root'};
test('recovery attributes contain only whitelisted metadata, never grant credentials or Chat',()=>{
  const value=recoveryMetadata({...record(),sid:'secret',key:'secret',password:'secret',text:'private',options:{email:'private'}});
  assert.equal(value.version,1);
  assert.equal(JSON.stringify(value).includes('secret'),false);
  assert.deepEqual(recordFromNode(node(),binding),record());
});
test('restoration rejects cross-account, cross-root, wrong size or wrong node type',()=>{
  assert.equal(recordFromNode(node(),{...binding,account_id:'other'}),null);
  assert.equal(recordFromNode(node(),{...binding,root_handle:'other'}),null);
  assert.equal(recordFromNode({...node(),size:124},binding),null);
  assert.equal(recordFromNode({...node(),directory:true},binding),null);
});
test('invalid names, hashes, cycles and unknown versions cannot become catalog records',()=>{
  for(const change of [{name:'../bad'},{sha256:'bad'},{size:0},{parent_id:id},{is_folder:undefined}])
    assert.throws(()=>recoveryMetadata({...record(),...change}));
  const next=node();next.attributes[RECOVERY_ATTRIBUTE].version=2;
  assert.equal(recordFromNode(next,binding),null);
});
test('unfinished uploads are not automatically published even when all metadata fields exist',()=>{
  const pending=node();pending.attributes[RECOVERY_ATTRIBUTE].verified=false;
  assert.equal(recordFromNode(pending,binding),null);
});
test('restore orders virtual folders before children and never duplicates known nodes',()=>{
  const parent={...record(),id:folderId,node_handle:'folder',is_folder:true,size:0,sha256:null};
  const child={...record(),parent_id:folderId};
  assert.deepEqual(orderRecovered([child,parent]).records,[parent,child]);
  assert.equal(orderRecovered([child,parent],[parent]).records.length,1);
  assert.equal(orderRecovered([record()],[record()]).records.length,0);
});
test('ambiguous UUIDs, missing/cyclic parents and file-as-parent are skipped',()=>{
  const duplicate={...record(),node_handle:'another'};
  assert.equal(orderRecovered([record(),duplicate]).records.length,0);
  assert.equal(orderRecovered([{...record(),parent_id:folderId}]).skipped,1);
  const child={...record(),id:folderId,node_handle:'child',parent_id:id};
  assert.equal(orderRecovered([record(),child]).records.length,1);
});
test('pinned MEGAJS encrypts custom recovery attributes before the API call',async()=>{
  const storage=Storage.fromJSON({key:'AAAAAAAAAAAAAAAAAAAAAA',sid:'synthetic',user:'owner',
    options:{keepalive:false,userAgent:null}});
  await storage.ready;storage.mounts=[];
  const folder=storage._importFile({h:'folder01',t:1});
  folder.key=storage.key;folder.attributes={n:'synthetic-folder'};
  let sent;
  storage.api.request=(command,callback)=>{
    sent=command;queueMicrotask(()=>callback(null,0));return Promise.resolve(0);
  };
  const metadata=recoveryMetadata({...record(),id:folderId,name:'Original private folder',size:0,sha256:null,is_folder:true});
  await folder.setAttributes({[RECOVERY_ATTRIBUTE]:metadata});
  assert.deepEqual(Object.keys(sent).sort(),['a','at','n']);
  assert.equal(sent.a,'a');
  assert.equal(JSON.stringify(sent).includes('Original private folder'),false);
  assert.equal(Buffer.from(sent.at,'base64url').length%16,0);
  assert.deepEqual(folder.attributes[RECOVERY_ATTRIBUTE],metadata);
  storage.api.close();
});
