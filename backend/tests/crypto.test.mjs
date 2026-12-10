import test from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,pbkdf2Sync} from 'node:crypto';
import {Crypto,hashPassword,verifyPassword} from '../crypto.mjs';

test('AES-GCM reads the exact Rust v1 nonce+ciphertext+tag envelope and AAD layout',()=>{
  const key=Buffer.alloc(32,7),nonce=Buffer.alloc(12,3);
  const value={name:'Tiếng Việt.zip',size:123};
  const cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(Buffer.from('file:synthetic'));
  const bytes=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final(),cipher.getAuthTag()]);
  const encoded=`v1.${nonce.toString('base64')}.${bytes.toString('base64')}`;
  const crypto=new Crypto(key);
  assert.deepEqual(crypto.open('file:synthetic',encoded),value);
  assert.throws(()=>crypto.open('vault',encoded),/protected_record_unavailable/);
  assert.throws(()=>new Crypto(Buffer.alloc(32,8)).open('file:synthetic',encoded),/protected_record_unavailable/);
});
test('encrypted records authenticate context and never contain plaintext',()=>{
  const crypto=new Crypto(Buffer.alloc(32,7)),value={text:'private metadata body'};
  const a=crypto.seal('message:1',value),b=crypto.seal('message:1',value);
  assert.notEqual(a,b);assert.equal(a.includes(value.text),false);
  assert.deepEqual(crypto.open('message:1',a),value);
  assert.throws(()=>crypto.open('message:2',a));
  assert.throws(()=>crypto.open('message:1',a+'.extra'));
});
test('PBKDF2 matches Rust SHA-256/600000/base64 parameters, including Unicode',async()=>{
  const password='mật khẩu thử',salt=Buffer.alloc(16,4);
  const expected={salt:salt.toString('base64'),digest:pbkdf2Sync(password,salt,600000,32,'sha256').toString('base64')};
  assert.equal(await verifyPassword(password,expected),true);
  assert.equal(await verifyPassword('incorrect',expected),false);
  await assert.rejects(hashPassword('12345'),/password_min_6/);
  const saved=await hashPassword('123456');
  assert.equal(await verifyPassword('123456',saved),true);
});
