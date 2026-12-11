import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {MAX_FILE_BYTES} from '../public/limits.js';
import {recoveryMetadata} from '../public/recovery.js';

test('The 5 GiB per-file policy is shared by Web, backend and Rust', async () => {
  assert.equal(MAX_FILE_BYTES, 5 * 1024 ** 3);
  const backend = await readFile(new URL('../../backend/model.mjs', import.meta.url), 'utf8');
  const rust = await readFile(new URL('../../src/model.rs', import.meta.url), 'utf8');
  assert.match(backend, /MAX_FILE_BYTES\s*=\s*5\s*\*\s*1024\s*\*\*\s*3/);
  assert.match(rust, /MAX_FILE_BYTES:\s*i64\s*=\s*5\s*\*\s*1024\s*\*\s*1024\s*\*\s*1024/);
});

test('Recovery metadata accepts exactly 5 GiB and rejects anything larger', () => {
  const base = {id: '00000000-0000-4000-8000-000000000001', account_id: 'account', root_handle: 'root',
    name: 'archive.zip', size: 1024, mime: 'application/zip', sha256: 'a'.repeat(64), parent_id: null, is_folder: false};
  assert.equal(recoveryMetadata({...base, size: MAX_FILE_BYTES}).size, MAX_FILE_BYTES);
  assert.throws(() => recoveryMetadata({...base, size: MAX_FILE_BYTES + 1}), /INVALID_RECOVERY_METADATA/);
});
