import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {initQuickUnlock} from '../public/quick-unlock.js';

function dom(){
  const elements=new Map();
  return {getElementById:id=>{if(!elements.has(id))elements.set(id,{});return elements.get(id);}};
}
async function fixture(overrides={},run){
  const previous=globalThis.document,document=dom();globalThis.document=document;
  let stored=null,session='session';const events=[];
  const options={
    load:async()=>stored,save:async value=>{stored={...value};events.push('save');},
    forget:async()=>{stored=null;events.push('forget');},status:async()=>({enabled:Boolean(stored)}),
    api:async(path,options)=>{
      events.push(path);if(path.endsWith('/enroll'))return {device_token:'device-token'};
      assert.equal(options.token,'device-token');return {};
    },backend:()=> 'https://api.example',session:()=>session,unlock:async()=>events.push('unlock'),
    lock:async()=>{session='';events.push('lock');},isBusy:()=>false,confirm:async()=>true,
    notify:()=>{},biometricEnabled:async()=>false,...overrides
  };
  try{
    const controller=await initQuickUnlock(options);
    await run({controller,document,events,get stored(){return stored;},setSession:value=>{session=value;}});
  }finally{globalThis.document=previous;}
}
test('Automatic login is off by default and enrollment is explicit, confirmed opt-in',async()=>{
  await fixture({},async({controller,document,events})=>{
    assert.equal(await controller.autoLogin(),false);assert.deepEqual(events,[]);
    await document.getElementById('enable-quick-unlock').onclick();
    assert.equal(controller.enabled,true);
    assert.deepEqual(events,['/v1/auth/enroll','save']);
    assert.equal(await controller.autoLogin(),true);assert.equal(events.at(-1),'unlock');
  });
});
test('Cancel, busy transfer and active biometrics cannot enable automatic login',async()=>{
  for(const overrides of [{confirm:async()=>false},{isBusy:()=>true},{biometricEnabled:async()=>true}]){
    await fixture(overrides,async({document,events,controller})=>{
      await document.getElementById('enable-quick-unlock').onclick();
      assert.deepEqual(events,[]);assert.equal(controller.enabled,false);
    });
  }
});
test('Disable clears local token, revokes the device and locks the UI',async()=>{
  await fixture({},async({document,events,controller})=>{
    await document.getElementById('enable-quick-unlock').onclick();events.length=0;
    await document.getElementById('disable-quick-unlock').onclick();
    assert.deepEqual(events,['forget','/v1/auth/logout','lock']);assert.equal(controller.enabled,false);
  });
});
test('A saved token for another backend is never submitted or used to unlock',async()=>{
  let unlocked=false,forgot=false;
  await fixture({status:async()=>({enabled:true}),load:async()=>({backend:'https://other.example',token:'private'}),
    forget:async()=>{forgot=true;},unlock:async()=>{unlocked=true;},
    api:async()=>{throw new Error('Token must not be transmitted');}},async({controller})=>{
    assert.equal(await controller.autoLogin(),false);assert.equal(unlocked,false);assert.equal(forgot,true);
  });
});
test('Enrollment session changes revoke the issued token instead of remembering another session',async()=>{
  let current='original',saved=false;const revoked=[];
  await fixture({session:()=>current,api:async(path,options)=>{
    if(path.endsWith('/enroll')){current='different';return {device_token:'unused'};}
    revoked.push(options.token);
  },save:async()=>{saved=true;}},async({document})=>{
    await document.getElementById('enable-quick-unlock').onclick();
    assert.equal(saved,false);assert.deepEqual(revoked,['unused']);
  });
});
test('Android convenience token is Keystore-encrypted and legacy app identity remains intact',async()=>{
  const source=await readFile(new URL('../../desktop/mobile-transfer/android/src/main/java/com/minishare/transfer/DeviceLogin.kt',import.meta.url),'utf8');
  const config=JSON.parse(await readFile(new URL('../../desktop/tauri.conf.json',import.meta.url),'utf8'));
  assert.match(source,/AndroidKeyStore/);assert.match(source,/AES\/GCM\/NoPadding/);
  assert.match(source,/setUserAuthenticationRequired\(false\)/);
  assert.doesNotMatch(source,/putString\("token"/);
  assert.equal(config.identifier,'com.minishare.mega');assert.equal(config.productName,'MyShare');
});
