import test from 'node:test';
import assert from 'node:assert/strict';
import {driveFolders,chooseDriveFolder} from '../public/setup-folders.js';

function fixture(){
  const root={nodeId:'drive',directory:true,name:'Cloud Drive'};
  const folder={nodeId:'folder',directory:true,name:'MiniShare',parent:root};
  const nested={nodeId:'nested',directory:true,name:'Child',parent:folder};
  const trash={nodeId:'trash',directory:true,name:'Trash'};
  const trashed={nodeId:'trashed',directory:true,name:'Old',parent:trash};
  const cycle={nodeId:'cycle',directory:true,name:'Cycle'};cycle.parent=cycle;
  const file={nodeId:'file',directory:false,name:'test.txt',parent:folder};
  return {root,files:{root,folder,nested,trash,trashed,cycle,file}};
}
test('folder list excludes drive root, files, trash and cycles',()=>{
  assert.deepEqual(driveFolders(fixture()),[
    {id:'folder',label:'MiniShare'},{id:'nested',label:'MiniShare / Child'}
  ]);
});
test('picker never auto-selects and requires explicit confirmation',async()=>{
  const nodes=new Map();
  for(const id of ['folder-picker','folder-select','folder-confirm','folder-cancel','status'])
    nodes.set(id,{value:'',hidden:true,children:[],append(node){this.children.push(node);},replaceChildren(){this.children=[];}});
  const document={getElementById:id=>nodes.get(id),createElement:()=>({})};
  const promise=chooseDriveFolder(fixture(),document);
  assert.equal(nodes.get('folder-confirm').disabled,true);
  assert.equal(nodes.get('folder-picker').hidden,false);
  nodes.get('folder-select').value='folder';nodes.get('folder-select').onchange();
  assert.equal(nodes.get('folder-confirm').disabled,false);
  nodes.get('folder-confirm').onclick();
  assert.equal(await promise,'folder');
  assert.equal(nodes.get('folder-picker').hidden,true);
  assert.equal(nodes.get('folder-select').children.length,0);
});
test('empty folder listing produces a safe error without creating anything',async()=>{
  await assert.rejects(chooseDriveFolder({root:{nodeId:'drive'},files:{}},{}),
    error=>Boolean(error.safeMessage?.includes('không có thư mục con')));
});
