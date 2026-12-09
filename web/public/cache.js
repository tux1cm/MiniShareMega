const DB='MiniShareMegaEncryptedCacheV1';
async function open(){
  return new Promise((resolve,reject)=>{
    const r=indexedDB.open(DB,1);
    r.onupgradeneeded=()=>{r.result.createObjectStore('keys');r.result.createObjectStore('records');};
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(new Error('CACHE_UNAVAILABLE'));
  });
}
function get(db,store,key){
  return new Promise((resolve,reject)=>{
    const r=db.transaction(store).objectStore(store).get(key);
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(new Error('CACHE_UNAVAILABLE'));
  });
}
function put(db,store,key,value){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,'readwrite');tx.objectStore(store).put(value,key);
    tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(new Error('CACHE_UNAVAILABLE'));
  });
}
const identity=t=>`${t.operation||'upload'}:${t.id}`;
export class PrivateCache{
  #previous=new Map();
  #chain=Promise.resolve();
  constructor(namespace){this.namespace=namespace;}
  async #key(db){
    const candidate=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    // One read/write transaction prevents two first-use tabs replacing each other's key.
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('keys','readwrite'),store=tx.objectStore('keys');
      const r=store.get(this.namespace);let key;
      r.onsuccess=()=>{key=r.result||candidate;if(!r.result)store.put(key,this.namespace);};
      tx.oncomplete=()=>resolve(key);tx.onerror=tx.onabort=()=>reject(new Error('CACHE_UNAVAILABLE'));
    });
  }
  async #read(db,key){
    const record=await get(db,'records',this.namespace);if(!record)return null;
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:new TextEncoder().encode(this.namespace)},key,record.data);
    return JSON.parse(new TextDecoder().decode(plain));
  }
  async load(){
    await this.#chain;
    const db=await open();
    try{
      const value=await this.#read(db,await this.#key(db));
      this.#previous=new Map((value?.journal||[]).map(t=>[identity(t),JSON.stringify(t)]));
      return value;
    }finally{db.close();}
  }
  save(value){
    // Capture the caller's state now, not after another async mutation.
    const snapshot=structuredClone(value);
    const run=async()=>{
      if(!navigator.locks)throw new Error('CACHE_REQUIRES_WEB_LOCKS');
      return navigator.locks.request(`minishare-cache:${this.namespace}`,async()=>{
        const db=await open();
        try{
          const key=await this.#key(db),current=await this.#read(db,key);
          const merged=new Map((current?.journal||[]).map(t=>[identity(t),t]));
          for(const task of snapshot.journal||[]){
            const id=identity(task),encoded=JSON.stringify(task);
            if(this.#previous.get(id)!==encoded)merged.set(id,task);
          }
          const iv=crypto.getRandomValues(new Uint8Array(12));
          const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(this.namespace)},key,
            new TextEncoder().encode(JSON.stringify({...snapshot,journal:[...merged.values()]})));
          await put(db,'records',this.namespace,{iv,data});
          this.#previous=new Map((snapshot.journal||[]).map(t=>[identity(t),JSON.stringify(t)]));
        }finally{db.close();}
      });
    };
    const result=this.#chain.catch(()=>{}).then(run);
    this.#chain=result;
    return result;
  }
}
