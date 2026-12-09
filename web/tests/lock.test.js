import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('lock hides private UI and clears runtime access before waiting for logout',async()=>{
  const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const body=source.split('async function lock(revoke=true){')[1].split("\n$('auth-form').onsubmit=")[0].trimEnd();
  assert.ok(body.endsWith('}'));
  const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
  const elements=new Map();
  const $=id=>{
    if(!elements.has(id))elements.set(id,{hidden:false,inert:false,value:'private',replaceChildren(){}});
    return elements.get(id);
  };
  let cleared=false,removed=false,completeLogout;
  const state={token:'test-token',api:'https://test.invalid',epoch:0,provider:{clear(){cleared=true;}},
    selected:new Set(['test']),files:[{}],messages:[{}],journal:[{}]};
  const logout=new Promise(resolve=>{completeLogout=resolve;});
  let submitted;
  const api=(_path,options)=>{submitted=options;return logout;};
  const lock=new AsyncFunction('state','$','api','native','invoke','sessionStorage','SESSION',
    'closePreview','renderTasks',`return async function(revoke=true){${body.slice(0,-1)}}`);
  const run=await lock(state,$,api,false,()=>{}, {removeItem(){removed=true;}},'test',()=>{},()=>{});
  const pending=run();
  assert.equal($('app-shell').hidden,true);
  assert.equal($('app-shell').inert,true);
  assert.equal($('auth-modal').hidden,false);
  assert.equal(state.token,'');
  assert.deepEqual(state.files,[]);
  assert.equal(state.provider,null);
  assert.equal(cleared,true);
  assert.equal(removed,true);
  assert.equal(submitted.token,'test-token');
  assert.equal($('auth-submit').disabled,true);
  completeLogout();
  await pending;
  assert.equal($('auth-submit').disabled,false);
});
