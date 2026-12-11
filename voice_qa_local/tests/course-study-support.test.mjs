import test from 'node:test';
import assert from 'node:assert/strict';
import {clarifyCalculation, memoryNotesFor} from '../course-study-support.mjs';

test('only asks for missing calculation inputs',()=>{
  assert.match(clarifyCalculation('计算 192.168.10.1 的广播地址'),/掩码/);
  assert.equal(clarifyCalculation('计算 192.168.10.1/24 的广播地址'),'');
  assert.match(clarifyCalculation('速率 2Mb/s，计算发送时延'),/分组长度/);
  assert.equal(clarifyCalculation('速率 2Mb/s，1500 字节，计算发送时延'),'');
  assert.equal(clarifyCalculation('发送时延的公式怎么计算'),'');
});
test('matches only explicit, enabled profile notes, with a small cap',()=>{
  const notes='TCP：简明\nIP：用条目\nTCP确认：加具体例子\n未加冒号的其他笔记';
  const q='TCP确认和IP如何配合？';
  assert.deepEqual(memoryNotesFor(q,{enabled:false,notes}),[]);
  assert.deepEqual(memoryNotesFor(q,{enabled:true,notes}),[
    {topic:'TCP',note:'简明'},{topic:'IP',note:'用条目'}
  ]);
  assert.deepEqual(memoryNotesFor('MPTCP',{enabled:true,notes}),[]);
});
