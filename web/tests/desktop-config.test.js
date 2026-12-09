import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
test('Desktop CSP permits both SQLite and Neon loopback backends without wildcards',async()=>{
  const config=JSON.parse(await readFile(new URL('../../desktop/tauri.conf.json',import.meta.url),'utf8'));
  const connect=config.app.security.csp.split(';').map(part=>part.trim()).find(part=>part.startsWith('connect-src '));
  const origins=new Set(connect.split(/\s+/).slice(1));
  for(const port of [8788,8789]){
    assert.ok(origins.has(`http://localhost:${port}`));
    assert.ok(origins.has(`http://127.0.0.1:${port}`));
  }
  assert.equal(origins.has('*'),false);
});
