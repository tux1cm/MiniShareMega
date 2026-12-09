import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const source=(await readFile(new URL('../public/setup.js',import.meta.url),'utf8'))
  .replace(/^import .*;\r?$/gm,'');
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
async function attempt({handle='abcdefgh',loginError,folder=true,directory=true,saveError=false,choice=null}={}){
  const nodes=new Map();
  for(const id of ['app-password','mega-password','email','mfa','root','status','submit','setup-form'])
    nodes.set(id,{value:'',textContent:'',addEventListener(_,callback){this.callback=callback;}});
  nodes.get('app-password').value='synthetic-password';
  nodes.get('mega-password').value='synthetic-mega-password';
  nodes.get('email').value='test@example.invalid';
  nodes.get('root').value=handle;
  let saves=0,pickerCalls=0,reloads=0;
  class Storage{
    constructor(){
      this.root={nodeId:'drive',directory:true};
      this.files=folder?{abcdefgh:{nodeId:'abcdefgh',directory,parent:this.root}}:{};
      this.ready=loginError?Promise.reject(loginError):Promise.resolve();
      this.api={close(){}};
    }
    on(){}
    async reload(){reloads++;}
    async close(){}
  }
  const fetch=async(_url,options)=>{
    if(!options?.method)return {json:async()=>({configured:false,mode:'local-sqlite'})};
    saves++;
    if(saveError)throw new TypeError('private details must not appear');
    return {ok:true,json:async()=>({access_token:'synthetic'})};
  };
  const session={setItem(){}},location={assign(){}};
  const run=new AsyncFunction('Storage','serializeGrant','safeError','API_BASE','document',
    'fetch','localStorage','sessionStorage','location','chooseDriveFolder','loadDriveTree',source);
  await run(Storage,()=>({}),message=>Object.assign(new Error('SAFE'),{safeMessage:message}),
    'http://localhost:8788',{getElementById:id=>nodes.get(id)},fetch,{getItem(){return null;}},session,location,
    async()=>{pickerCalls++;return choice;},async()=>{});
  await nodes.get('setup-form').callback({preventDefault(){}});
  return {message:nodes.get('status').textContent,saves,pickerCalls,reloads};
}

test('setup refreshes and opens picker when a pasted handle cannot be found',async()=>{
  const result=await attempt({folder:false});
  assert.equal(result.pickerCalls,1);
  assert.equal(result.reloads,1);
  assert.match(result.message,/Đã hủy chọn thư mục/);
  assert.equal(result.saves,0);
});
test('setup does not guess a different handle when case differs',async()=>{
  const result=await attempt({handle:'ABCDEFGH'});
  assert.equal(result.pickerCalls,1);
  assert.equal(result.saves,0);
});
test('setup saves only after the user explicitly selects a valid existing folder',async()=>{
  const result=await attempt({handle:'notfound',choice:'abcdefgh'});
  assert.equal(result.pickerCalls,1);
  assert.equal(result.saves,1);
});
test('setup rejects file handles before saving',async()=>{
  assert.match((await attempt({directory:false})).message,/không phải thư mục/);
});
test('setup labels backend failure separately and never displays raw errors',async()=>{
  const result=await attempt({saveError:true});
  assert.match(result.message,/chưa lưu được cấu hình/);
  assert.doesNotMatch(result.message,/private details/);
});
test('setup only asks for MFA when MEGA actually requires it',async()=>{
  const result=await attempt({loginError:new Error('EMFAREQUIRED (-26): private data')});
  assert.equal(result.message,'MEGA yêu cầu mã 2FA cho tài khoản này.');
  assert.equal(result.saves,0);
});
