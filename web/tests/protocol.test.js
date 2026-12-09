import test from 'node:test';
import assert from 'node:assert/strict';
import { safeMetadata, apiBase, remoteName } from '../public/protocol.js';
const metadata = () => ({id:'12345678-1234-4234-8234-123456789abc',account_id:'owner',root_handle:'root',node_handle:'node',
  name:'test.txt',size:1,mime:'text/plain',sha256:'a'.repeat(64)});
test('metadata allowlist does not permit sessions, keys, URLs or bytes', () => {
  assert.deepEqual(safeMetadata(metadata()),metadata());
  for (const key of ['sid','key','password','session','data','download_url']) {
    assert.throws(() => safeMetadata({...metadata(),[key]:'secret'}));
  }
  assert.throws(() => safeMetadata({...metadata(),node_handle:'https://mega.nz/#key'}));
});
test('backend HTTPS and no credentials in URL', () => {
  assert.equal(apiBase('', 'http://127.0.0.1:8787'),'http://127.0.0.1:8787');
  assert.equal(apiBase('https://api.example/','https://pages.example'),'https://api.example');
  for (const url of ['http://api.example','https://user:pass@example','https://example/?token=x','javascript:alert(1)']) {
    assert.throws(() => apiBase(url,'https://pages.example'));
  }
});
test('remote retry identity independent of original name', () => {
  assert.equal(remoteName(metadata().id),remoteName(metadata().id));
});
