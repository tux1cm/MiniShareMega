import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {publicBackend,buildPages} from '../build-pages.mjs';

test('Pages backend must be public HTTPS without embedded secrets',()=>{
  assert.equal(publicBackend('https://api.example.com/'),'https://api.example.com');
  for(const url of ['http://localhost:8789','https://localhost','https://127.0.0.1',
    'https://user:password@api.example.com','https://api.example.com?token=x','https://api.example.com/#key'])
    assert.throws(()=>publicBackend(url));
});
test('Pages packages complete recovery module graph but not setup, probes, credentials or native files',async()=>{
  const output=await mkdtemp(path.join(os.tmpdir(),'minishare-pages-test-'));
  try{
    await buildPages('https://api.example.com',output);
    const files=await readdir(output);
    for(const name of ['mega-tree.js','recovery.js','storage.js','config.js','.nojekyll'])assert.ok(files.includes(name));
    for(const name of ['setup.html','setup.js','probe.html','probe.js','.env','connect-neon.ps1'])assert.ok(!files.includes(name));
    assert.match(await readFile(path.join(output,'config.js'),'utf8'),/https:\/\/api\.example\.com/);
    assert.match(await readFile(path.join(output,'index.html'),'utf8'),/http-equiv="Content-Security-Policy"/);
    const manifest=JSON.parse(await readFile(path.join(output,'manifest.webmanifest'),'utf8'));
    assert.equal(manifest.scope,'./');
  }finally{await rm(output,{recursive:true,force:true});}
});
test('Settings hide backend routing and keep Desktop notes out of the public bundle',async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  assert.match(html,/id="desktop-window-card"/);
  assert.match(html,/id="close-to-tray"/);
  assert.match(html,/id="desktop-note-card"/);
  assert.match(html,/<textarea id="settings-note"[^>]*><\/textarea>/);
  for(const removed of ['id="settings-api"','id="backend-mode"','id="set-backend"','id="login-backend"'])assert.equal(html.includes(removed),false);
});
test('Pages refuses unexpected leftover output files instead of publishing them',async()=>{
  const output=await mkdtemp(path.join(os.tmpdir(),'minishare-pages-test-'));
  try{
    await writeFile(path.join(output,'private.txt'),'synthetic');
    await assert.rejects(buildPages('https://api.example.com',output),/Unexpected file/);
  }finally{await rm(output,{recursive:true,force:true});}
});
