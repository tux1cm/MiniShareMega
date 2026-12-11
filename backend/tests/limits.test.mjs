import test from 'node:test';
import assert from 'node:assert/strict';
import {fileRecord,MAX_FILE_BYTES} from '../model.mjs';

function file(changes={}){
  return {id:'00000000-0000-4000-8000-000000000001',account_id:'account',root_handle:'root',
    node_handle:'node',name:'archive.zip',size:1024,mime:'application/zip',
    sha256:'a'.repeat(64),parent_id:null,is_folder:false,...changes};
}

test('Backend metadata accepts exactly 5 GiB and rejects anything larger',()=>{
  assert.equal(MAX_FILE_BYTES,5*1024**3);
  assert.equal(fileRecord(file({size:MAX_FILE_BYTES})).size,MAX_FILE_BYTES);
  assert.throws(()=>fileRecord(file({size:MAX_FILE_BYTES+1})),/invalid_file/);
});
