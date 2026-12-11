import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {retention} from '../../scripts/release.mjs';
import {initUpdates} from '../public/updates.js';

test('Retention keeps latest three stable versions, excludes drafts and unrelated releases',()=>{
  const releases=['0.2.0','0.2.1','0.2.2','0.2.3','0.2.10'].map((v,i)=>({id:i,tag_name:`v${v}`,draft:false,prerelease:false}));
  releases.push({id:90,tag_name:'other'}, {id:91,tag_name:'v9.0.0',draft:true},{id:92,tag_name:'v8.0.0',prerelease:true});
  assert.deepEqual(retention(releases).map(r=>r.tag_name),['v0.2.1','v0.2.0']);
  assert.deepEqual(retention(releases.slice(0,3)),[]);
});
test('Native version and frontend version stay in sync',async()=>{
  const version=JSON.parse(await readFile(new URL('../public/version.json',import.meta.url)));
  const config=JSON.parse(await readFile(new URL('../../desktop/tauri.conf.json',import.meta.url)));
  const cargo=await readFile(new URL('../../desktop/Cargo.toml',import.meta.url),'utf8');
  assert.equal(version.version,config.version);
  assert.ok(cargo.includes(`version = "${version.version}"`));
  assert.match(version.released_at,/^\d{4}-\d{2}-\d{2}$/);
});
test('Updater refuses to install while a transfer/queue is active; permission retry does not redownload',async()=>{
  const elements=new Map();
  const get=id=>{if(!elements.has(id))elements.set(id,{hidden:false,disabled:false,textContent:''});return elements.get(id);};
  const previous=globalThis.document;
  globalThis.document={getElementById:get};
  let busy=true,downloads=0,installs=0,notice='';
  try{
    await initUpdates({native:true,notify:text=>{notice=text;},isBusy:()=>busy,setBusy:()=>{},
      invoke:async command=>{
        if(command==='update_info')return {version:'0.2.1',released_at:'2026-12-11'};
        if(command==='update_check')return {version:'0.2.2',released_at:'2026-12-12'};
        if(command==='update_download'){downloads++;return '0.2.2';}
        if(command==='update_install'){installs++;return installs===1?'permission':'installer';}
        throw new Error('Unexpected command');
      }});
    await get('install-update').onclick();
    assert.equal(downloads,0);assert.match(notice,/Chờ truyền/);
    busy=false;
    await get('install-update').onclick();
    assert.equal(downloads,1);assert.equal(installs,1);
    assert.match(get('update-status').textContent,/Cho phép/);
    await get('install-update').onclick();
    assert.equal(downloads,1);assert.equal(installs,2);
  }finally{globalThis.document=previous;}
});
