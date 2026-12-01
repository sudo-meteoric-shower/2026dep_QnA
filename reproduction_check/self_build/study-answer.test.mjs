import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanStudyAnswer,followUpContext,studyPlan,supplementEvidence} from '../../voice_qa_local/study-answer.mjs';

test('地址、掩码、小数、等式与步骤不按英文句点去重',()=>{
  const raw='网络：192.168.10.64；广播：192.168.10.127；范围：192.168.10.65–192.168.10.126。\n1. 掩码：255.255.255.192。\n2. 时延：1.2 ms + 10 ms = 11.2 ms。\n3. 逐项核验。\n4. 完成。';
  assert.equal(cleanStudyAnswer(raw,'stop'),raw);
});

test('清除思考标记，截断显式提示而不把残句吞掉',()=>{
  assert.equal(cleanStudyAnswer('<think>不显示</think>**累计 ACK 1500**','length'),'累计 ACK 1500\n（本次回答未写完）');
  assert.equal(cleanStudyAnswer('**结果**\n结果\n`1.2 ms`','stop'),'结果\n1.2 ms');
  assert.equal(cleanStudyAnswer('<think>未结束','length'),'');
});

test('只有省略或显式关联的追问带上上一题，独立提问不串话',()=>{
  const parent='DNS 记录改了，为什么还会看到旧地址？';
  assert.equal(followUpContext('那如果它还剩 30 秒，能保证看到新地址吗？',parent),parent);
  assert.equal(followUpContext('什么是 TCP？',parent),'');
  assert.equal(followUpContext('如果 DNS 缓存独立工作，会主动失效吗？',parent),'');
  const plan=studyPlan('那如果它还剩 30 秒，能保证看到新地址吗？',parent);
  assert.ok(plan.lookups[0].match('DNS 缓存在生命期过后将该缓存记录删除。'));
});

test('校验直接机制证据而非相似习题，并限制最后最多三条',async()=>{
  const plan=studyPlan('TCP 乱序先收到后续字节，在累计确认下 ACK 是多少？');
  assert.equal(plan.lookups.length,1);
  const row=(text,pdf=[4,4])=>({k:{text,pdf},score:1});
  const exercise=row('累计确认和 ACK 有什么用？');
  const direct=row('确认是累加的，确认指出了下一个期望接收的字节。');
  const tmp=row('确认号是下一个期望接收的字节。',null);
  const prior=[exercise,row('题目原先检到的文章'),row('第三条原证据')];
  assert.deepEqual(await supplementEvidence(prior,plan.lookups,async()=>[exercise,tmp,direct]),[direct,...prior.slice(0,2)]);
  assert.deepEqual(await supplementEvidence(prior,plan.lookups,async()=>[exercise,tmp]),prior);
});
