import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanStudyAnswer,followUpContext,mechanismGuidance,studyPlan,supplementEvidence} from '../../voice_qa_local/study-answer.mjs';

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

test('续问接受口语省略与同主题阶段，拒绝不同主题的新问题',()=>{
  const previous='子网掩码作用时怎么计算？';
  assert.equal(followUpContext('获取子网地址之后呢？',previous),previous);
  assert.equal(followUpContext('那下一步是什么？',previous),previous);
  assert.equal(followUpContext('然后呢？',previous),previous);
  assert.equal(followUpContext('收到发票之后怎么办？',previous),'');
  assert.equal(followUpContext('获取子网地址之后呢？',''), '');
  const plan=studyPlan('获取子网地址之后呢？',previous);
  assert.match(plan.guide,/不重算/);
  assert.match(plan.guide,/比较网络号/);
  assert.ok(plan.lookups[0].match('子网广播地址用于表示因主机部分全 1 。可供主机使用的地址为其余地址。'));
});

test('条件推导要求应用教材规则，而不是要求模型扩写答案',()=>{
  const general=studyPlan('给定这个条件，为什么结论不成立？');
  assert.match(general.guide,/题设.*教材规则/);
  assert.match(general.guide,/缺哪个前提/);
  const collisions=studyPlan('假设靠 CSMA/CD 监听到空闲就发送，为什么还会碰撞？检测到碰撞后怎么办？');
  assert.equal(collisions.lookups.length,2);
  assert.ok(collisions.lookups[0].match('传播延迟时间内多个节点同时开始传输才会发生冲突。'));
  assert.ok(collisions.lookups[1].match('若检测到冲突则停止传输，按指数后退后再次发送。'));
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

test('过程提问选取阶段与参与方证据，普通定义保持原有检索',()=>{
  assert.ok(mechanismGuidance('TCP 拥塞窗口怎样调整？'));
  assert.equal(mechanismGuidance('TCP 是什么？'),'');
  assert.equal(studyPlan('TCP 是什么？').lookups.length,0);
  assert.ok(studyPlan('TCP 建立连接要经历哪些阶段？').lookups.some(row=>row.match('客户方发出 SYN，服务方用 SYN 和 ACK 确认。')));
  assert.ok(studyPlan('选择重传协议如何运行？').lookups.some(row=>row.match('选择重传的接收方将帧暂存缓冲区。')));
});

test('双窗口根据题设区分零值和大小关系，地址解析区分查找方向',()=>{
  const small=studyPlan('拥塞窗口很大，接收窗口很小，哪个限制发送？');
  const zero=studyPlan('接收窗口为 0，拥塞窗口很大，可以发送吗？');
  assert.notEqual(small.lookups[0].query,zero.lookups[0].query);
  assert.ok(studyPlan('已知 IPv4 地址，怎样查找目标硬件地址？').lookups.length);
  assert.equal(studyPlan('已知 MAC 地址，怎样查询 IP 地址？').lookups.length,0);
});

test('建连之后的步骤追问继承握手主题，并区分显式换题',()=>{
  const parent='TCP 的三次握手是怎么完成的？';
  for(const q of ['为什么需要最后一次的确认？前两次已经说明了什么','第三个报文是谁发给谁的？']){
    assert.equal(followUpContext(q,parent),parent);
    assert.equal(studyPlan(q,parent).lookups.length,2);
    assert.equal(followUpContext(q,'IP 如何转发？'),'');
  }
  assert.equal(followUpContext('TLS 握手的最后一次确认是什么？',parent),'');
  assert.equal(followUpContext('为什么订单需要最后一次确认？',parent),'');
});
