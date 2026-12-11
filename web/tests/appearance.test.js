import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

test('Theme follows the system by default, persists overrides and ignores invalid choices',async()=>{
  const source=await readFile(new URL('../public/theme.js',import.meta.url),'utf8');
  let changed,saved;
  const query={matches:true,addEventListener:(_event,callback)=>{changed=callback;}};
  const root={dataset:{},style:{}},window={matchMedia:()=>query};
  vm.runInNewContext(source,{window,document:{documentElement:root},localStorage:{getItem:()=>null,setItem:(_key,value)=>{saved=value;}}});
  assert.equal(root.dataset.theme,'dark');
  query.matches=false;changed();assert.equal(root.dataset.theme,'light');
  window.MiniShareTheme.set('dark');assert.equal(saved,'dark');assert.equal(root.dataset.theme,'dark');
  query.matches=false;changed();assert.equal(root.dataset.theme,'dark');
  window.MiniShareTheme.set('invalid');assert.equal(saved,'dark');
  window.MiniShareTheme.set('system');assert.equal(root.dataset.theme,'light');
});
test('Selection is opt-in, hides bulk controls outside the mode, and clears on exit',async()=>{
  const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const code=source.slice(source.indexOf('function updateSelectedActions(){'),source.indexOf('function closeFileMenu('));
  const elements=new Map(),classes=new Set();
  const $=id=>{if(!elements.has(id))elements.set(id,{classList:{toggle:(name,on)=>on?classes.add(name):classes.delete(name)}});return elements.get(id);};
  const state={files:[{id:'a',is_folder:false,status:'ready'}],selected:new Set(),selecting:false};
  const ctx=vm.createContext({state,$,isReady:f=>f.status==='ready',renderFiles:()=>{}});
  vm.runInContext(code,ctx);
  ctx.updateSelectedActions();assert.equal($('selection-bar').hidden,true);
  ctx.setSelecting(true);state.selected.add('a');ctx.updateSelectedActions();
  assert.equal($('selection-bar').hidden,false);assert.equal($('delete-selected').disabled,false);
  assert.equal(classes.has('selecting'),true);
  ctx.setSelecting(false,false);assert.equal(state.selected.size,0);assert.equal($('selection-bar').hidden,true);
});
test('New shell keeps all ids unique and stages appearance before the stylesheet',async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);
  assert.equal(ids.length,new Set(ids).size);
  assert.ok(html.indexOf('./theme.js')<html.indexOf('./style.css'));
  for(const group of ['security','storage','app'])assert.ok(ids.includes('settings-'+group));
});
