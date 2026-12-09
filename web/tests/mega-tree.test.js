import test from 'node:test';
import assert from 'node:assert/strict';
import {Storage} from '../public/vendor/mega.js';
import {loadDriveTree} from '../public/mega-tree.js';

async function fixture(responses){
  const storage=new Storage({autologin:false,autoload:false,keepalive:false,userAgent:null});
  await storage.ready;
  storage.mounts=[];
  for(const record of [{h:'drive000',t:2},{h:'inbox000',t:3},{h:'trash000',t:4}])storage._importFile(record);
  const calls=[];
  storage.api.request=async command=>{
    calls.push(command);
    assert.deepEqual(Object.keys(command).sort(),['a','inc','n','r']);
    assert.equal(command.a,'f');assert.equal(command.inc,1);assert.equal(command.r,1);
    return {f:command.n.flatMap(id=>responses[id]||[])};
  };
  return {storage,calls};
}
test('real MEGAJS with only 3 system roots discovers existing folders and nested files',async()=>{
  const {storage,calls}=await fixture({
    drive000:[{h:'drive000',t:2},{h:'folder01',t:1,p:'drive000'},{h:'folder02',t:1,p:'drive000'}],
    folder01:[{h:'file0001',t:0,p:'folder01'}],
    folder02:[],
  });
  assert.equal(Object.keys(storage.files).length,3);
  await loadDriveTree(storage);
  assert.equal(Object.keys(storage.files).length,6);
  assert.equal(storage.files.folder01.parent,storage.root);
  assert.equal(storage.files.file0001.parent,storage.files.folder01);
  assert.equal(storage.root.children.length,2);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].n.sort(),['folder01','folder02']);
  storage.api.close();
});
test('tree loader repairs parent links even when children arrive before parents',async()=>{
  const {storage}=await fixture({
    drive000:[{h:'child001',t:1,p:'parent01'},{h:'parent01',t:1,p:'drive000'}],
  });
  await loadDriveTree(storage);
  assert.equal(storage.files.child001.parent,storage.files.parent01);
  assert.equal(storage.files.parent01.children[0],storage.files.child001);
  await loadDriveTree(storage);
  assert.equal(storage.files.parent01.children.length,1);
  storage.api.close();
});
test('malformed listing fails instead of presenting a missing user folder',async()=>{
  const {storage}=await fixture({});
  storage.api.request=async()=>({});
  await assert.rejects(loadDriveTree(storage),/MEGA_TREE_UNAVAILABLE/);
  storage.api.close();
});
