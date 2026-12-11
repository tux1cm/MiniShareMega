import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {formatTimestamp} from '../public/time.js';

test('File timestamps use 24-hour Vietnam time and roll over the date at GMT+7',()=>{
  assert.equal(formatTimestamp(Date.parse('2026-12-10T18:30:00Z')/1000),'01:30 11/12/2026');
  assert.equal(formatTimestamp(Date.parse('2026-12-11T00:00:00Z')/1000),'07:00 11/12/2026');
  assert.equal(formatTimestamp(Date.parse('2026-12-10T17:00:00Z')/1000),'00:00 11/12/2026');
});
test('Vietnam time remains GMT+7 in summer, without daylight-saving shifts',()=>{
  assert.equal(formatTimestamp(Date.parse('2026-06-01T00:00:00Z')/1000),'07:00 01/06/2026');
});
test('Device timezone does not affect the displayed file time',()=>{
  const url=new URL('../public/time.js',import.meta.url).href;
  for(const TZ of ['UTC','America/Los_Angeles','Asia/Tokyo']){
    const result=spawnSync(process.execPath,['--input-type=module','-e',`import {formatTimestamp} from ${JSON.stringify(url)};console.log(formatTimestamp(Date.parse('2026-12-10T18:30:00Z')/1000));`],{env:{...process.env,TZ},encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stdout.trim(),'01:30 11/12/2026');
  }
});
test('Invalid timestamps do not break file rendering',()=>{
  for(const value of [null,undefined,'',NaN,Infinity,'invalid'])assert.equal(formatTimestamp(value),'—');
});
