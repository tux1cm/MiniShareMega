import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {PrivateCache} from '../public/cache.js';

// Model Web Locks exclusivity; IndexedDB and WebCrypto run real implementations.
const locks=new Map();
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks:{
  request(name,callback){
    const next=(locks.get(name)||Promise.resolve()).catch(()=>{}).then(callback);
    locks.set(name,next);return next;
  }
}}});
const namespace=()=>`cache-test-${crypto.randomUUID()}`;

test('concurrent first-use clients share a key and preserve independent tasks',async()=>{
  const name=namespace(),a=new PrivateCache(name),b=new PrivateCache(name);
  await Promise.all([a.load(),b.load()]);
  await Promise.all([
    a.save({journal:[{id:'a',status:'pending'}]}),
    b.save({journal:[{id:'b',status:'pending'}]})
  ]);
  const result=await new PrivateCache(name).load();
  assert.deepEqual(result.journal.map(t=>t.id).sort(),['a','b']);
});

test('a stale client does not replace an unchanged completed task',async()=>{
  const name=namespace(),a=new PrivateCache(name),b=new PrivateCache(name);
  await a.save({journal:[{id:'a',status:'pending'}]});
  const stale=await b.load();
  await a.save({journal:[{id:'a',status:'done'}]});
  stale.journal.push({id:'b',status:'pending'});
  await b.save(stale);
  assert.equal((await new PrivateCache(name).load()).journal.find(t=>t.id==='a').status,'done');
});

test('save snapshots input and orders writes, even without awaiting the caller',async()=>{
  const name=namespace(),cache=new PrivateCache(name);
  const value={journal:[{id:'a',status:'pending'}]};
  const first=cache.save(value);
  value.journal[0].status='done';
  const second=cache.save(value);
  value.journal[0].status='should-not-persist';
  await Promise.all([first,second]);
  assert.equal((await cache.load()).journal[0].status,'done');
});

test('operation identity keeps upload and delete tasks separate',async()=>{
  const cache=new PrivateCache(namespace());
  await cache.save({journal:[
    {id:'same',operation:'upload',status:'done'},
    {id:'same',operation:'delete',status:'pending_delete'}
  ]});
  assert.equal((await cache.load()).journal.length,2);
});

test('cache records are ciphertext and the stored key is nonextractable',async()=>{
  const name=namespace(),cache=new PrivateCache(name);
  await cache.save({journal:[{id:'sensitive-test-name',status:'pending'}]});
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('MiniShareMegaEncryptedCacheV1',1);
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  const read=store=>new Promise((resolve,reject)=>{
    const req=db.transaction(store).objectStore(store).get(name);
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  try{
    const record=await read('records'),key=await read('keys');
    assert.equal(key.extractable,false);
    assert.equal(record.iv.byteLength,12);
    assert.equal(new TextDecoder().decode(record.data).includes('sensitive-test-name'),false);
  }finally{db.close();}
});
