import test from 'node:test';
import assert from 'node:assert/strict';
import {complementary,focusedCandidates} from '../../voice_qa_local/book-evidence.mjs';
import {answerGuidance,queryPlan,retrieve} from '../../voice_qa_local/book-query.mjs';
import {lexicalIndex,selectEvidence} from '../../voice_qa_local/book-search.mjs';

function chunk(id,text,page=12,chapter=2) {
  return {id,text,pdf:[page,page],chapter,source:`测试文档第 ${page} 页`,embedding:[1,0]};
}
const rank=(...chunks)=>chunks.map(k=>({k,score:.5}));

test('识别限定语义的定义、双术语比较和短全称请求',()=>{
  assert.equal(queryPlan('DNS 的 TTL 是什么？').terms[0][0],'TTL');
  for(const [question,scope] of [['DNS 缓存里的 TTL 有什么作用？','DNS'],['IP 首部里的 TTL 有什么作用？','IP']]){
    const plan=queryPlan(question);
    assert.equal(plan.scope[0],scope);
    assert.equal(plan.terms[0][0],'TTL');
  }
  assert.equal(queryPlan('IP 是什么？它属于哪一层，主要做什么？').terms[0][0],'IP');
  assert.equal(queryPlan('IP 是什么？现在的地址是多少？'),null);
  assert.equal(queryPlan('DNS 资源记录的 TTL 字段表示什么，使用什么单位？').scope[0],'DNS');
  assert.equal(queryPlan('实时传输控制协议是什么？').terms[0][0],'RTCP');
  assert.equal(queryPlan('TCP 和 IP 有什么区别？').comparison,true);
  assert.equal(queryPlan('SNMP 的中文全称是什么？只说全称。').terms[0][0],'SNMP');
  assert.match(answerGuidance('SNMP 的中文全称是什么？只说全称。'),/只给所问的全称/);
  assert.match(answerGuidance('分组交换是什么？'),/处理什么/);
  assert.equal(queryPlan('这本教材有没有给出本机当前的 TCP 连接总数？'),null);
});

test('仅把同章且同页、内容相关的相邻片段作为补证',()=>{
  const chunks=[
    chunk(0,'AX 用于控制其他流程。',11),
    chunk(1,'BX 资源记录分为多个字段。'),
    chunk(2,'AX 字段指示条目被缓存的生命期（秒）。'),
    chunk(3,'AX 用于计数。',12,3),
  ];
  const options={scope:['BX','范围乙']};
  const result=complementary(focusedCandidates(chunks,[rank(chunks[1])],['AX','概念甲'],options));
  assert.deepEqual(result.map(({k,score})=>[k.id,score]),[[2,null]]);
});

test('跨一页补证须直接说明术语，跨章节或更远的片段不会进入',()=>{
  const chunks=[
    chunk(0,'AX 在业务中有多个字段。'),
    chunk(1,'AX 字段是一个编号。'),
    chunk(2,'AX 采用专门的缓存机制以避免重复发起请求。',13),
    chunk(3,'AX 示意图中有设备和节点。',13),
    chunk(4,'AX 负责其他工作。',14),
    chunk(5,'AX 负责隐式反馈。',13,3),
  ];
  const result=focusedCandidates(chunks,[rank(chunks[0])],['AX','术语甲']);
  assert.ok(result.some(({k})=>k===chunks[2]));
  assert.ok(result.every(({k})=>!chunks.slice(3).includes(k)));
});

test('排除其它缩写或更长的别名，保持原文及引用',()=>{
  const chunks=[
    chunk(0,'实时传输控制协议（RTCP）用于会话反馈。',8),
    chunk(1,'传输控制协议（TCP）提供端到端可靠字节流。',12),
    chunk(2,'XTCP 用于控制。',18),
  ];
  const result=complementary(focusedCandidates(chunks,[rank(...chunks)],['TCP','传输控制协议',null,['实时传输控制协议']]));
  assert.equal(result.length,1);
  assert.strictEqual(result[0].k,chunks[1]);
});

test('已知缩写扩展词法及语义查询，未识别的普通问题使用原检索',async()=>{
  const chunks=[
    chunk(0,'网际协议 IP 是网络层协议，提供分组转发和寻址。',1),
    chunk(1,'这是无关的设备编号。',2),
    chunk(2,'TCP/IP 的名称。',3),
  ];
  const index=lexicalIndex(chunks), book={chunks,index,mode:'structured-mixed'};
  const encoded=[];
  const encode=async text=>{encoded.push(text);return [1,0];};
  const definition=await retrieve(book,'IP 是什么？',[1,0],encode);
  assert.strictEqual(definition[0].k,chunks[0]);
  assert.equal(encoded.length,1);
  assert.match(encoded[0],/网际协议/);
  const question='设备的编号是多少？';
  const actual=await retrieve(book,question,[1,0],encode);
  assert.deepEqual(actual,selectEvidence(chunks,index,question,[1,0],true));
  assert.equal(encoded.length,1);
});
