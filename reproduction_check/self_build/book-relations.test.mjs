import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {answerGuidance,queryPlan,retrieve} from '../../voice_qa_local/book-query.mjs';
import {lexicalIndex,selectEvidence} from '../../voice_qa_local/book-search.mjs';

const optIn={relationships:true};
const pair=question=>queryPlan(question,optIn)?.terms.map(([code])=>code).sort();
const neverEncode=()=>assert.fail('relationship retrieval must reuse the question embedding');
const relationQuestion='TCP和IP的关系是？';
function fixture(others=[]) {
  const texts=[
    'TCP / IP 是一个协议体系。它为应用提供多种服务。',
    'TCP、IP、UDP 是书中列出的术语。',
    'TCP 依赖回执确认，IP 提供网络分组转发。',
    'RTCP 封装在 IP 分组中；实时传输控制协议也用于会话反馈。',
    '传输控制协议（TCP）用于在运输层提供面向连接的端到端可靠字节流服务。',
    '网际协议（IP）用于在网络层寻址及转发分组。',
    ...others,
  ];
  const chunks=texts.map((text,id)=>({id,text,embedding:[id<4 ? 1 : 0],pdf:[id+1,id+1],chapter:id+1,source:`测试文档第 ${id+1} 页`}));
  return {chunks,index:lexicalIndex(chunks),mode:'structured-mixed'};
}

test('recognizes relation, cooperation, and dependency variants only when opted in',()=>{
  for(const question of [
    relationQuestion,'IP 与 TCP 之间有什么联系？','网际协议和传输控制协议如何配合？',
    'TCP 是不是靠 IP 来传输的？','TCP 靠的是 IP 吗？','TCP 和 IP 谁靠谁？','TCP 通过 IP 传输吗？',
    'TCP／IP 这两个协议怎么配合？','TCP/IP，这俩协议如何配合？','TCP/IP 之间有什么联系？',
  ]) {
    assert.deepEqual(pair(question),['IP','TCP'],question);
    assert.equal(queryPlan(question,optIn)?.relationship,true,question);
    assert.equal(queryPlan(question),null,question);
  }
  assert.deepEqual(pair('DNS 和 UDP 有什么关系？'),['DNS','UDP']);
  assert.match(answerGuidance(relationQuestion,optIn),/如何配合或依赖/);
  assert.equal(answerGuidance(relationQuestion),'');
});

test('preserves architecture questions, definitions, scopes, and comparisons',()=>{
  for (const question of ['TCP/IP是什么？','什么是 TCP/IP？','TCP / IP 协议簇是什么？',
    'TCP/IP 架构的作用是什么？','TCP 和 IP 的可靠性是什么？','HTTP 的联系方式是什么？']) {
    assert.deepEqual(queryPlan(question,optIn),queryPlan(question),question);
    assert.notEqual(queryPlan(question,optIn)?.relationship,true);
  }
  for (const question of ['IP是什么？','DNS 的 TTL 是什么？','TCP 和 IP 有什么区别？','TCP 和 IP 有什么联系和区别？']) {
    assert.deepEqual(queryPlan(question,optIn),queryPlan(question),question);
    assert.deepEqual(answerGuidance(question,optIn),answerGuidance(question),question);
  }
  assert.equal(queryPlan('TCP 和 IP 有什么区别？',optIn)?.comparison,true);
});

test('preserves default ranking and comparison encoder calls when opted in',async()=>{
  const book=fixture();
  for (const mode of ['fixed-dense','structured-mixed']) {
    assert.deepEqual(await retrieve({...book,mode},relationQuestion,[1],neverEncode),
      selectEvidence(book.chunks,book.index,relationQuestion,[1],mode.endsWith('-mixed')));
  }
  const comparison='TCP 和 IP 有什么区别？';
  const calls=[];
  const encode=async text=>{calls.push(text);return [1];};
  const baseline=await retrieve(book,comparison,[1],encode);
  const before=calls.splice(0);
  assert.deepEqual(await retrieve(book,comparison,[1],encode,optIn),baseline);
  assert.deepEqual(calls,before);
  assert.equal(calls.length,2);
});

test('ranks a direct handoff above high-scoring lists and standalone roles, retaining original citations',async()=>{
  const book=fixture(['一般 T C P 报文段封装在 I P 分组中。','请简述 TCP 如何封装在 IP 分组中？']);
  const contextualText=relationQuestion+'\n相关主题：UDP';
  const result=await retrieve(book,contextualText,[1],neverEncode,{...optIn,relationshipQuestion:relationQuestion});
  assert.deepEqual(result.map(({k})=>k.id),[6,5,4]);
  assert.strictEqual(result[0].k,book.chunks[6]);
  assert.equal(result[0].k.source,'测试文档第 7 页');
  assert.equal((await retrieve({...book,mode:'fixed-dense'},relationQuestion,[1],neverEncode,optIn))[0].k.id,6);
});

test('does not treat slash labels, longer terms, or unrelated adjacent clauses as a relationship',async()=>{
  const book=fixture(['TCP/IP 为 HTTP 提供服务，IP 负责寻址。','TCP 使用端口，由网管分配号码；IP 负责转发。']);
  const result=await retrieve(book,relationQuestion,[1],neverEncode,optIn);
  assert.deepEqual(result.slice(0,2).map(({k})=>k.id),[5,4]);
  assert.equal(new Set(result.map(({k})=>k.text)).size,result.length);
});

test('handles two full names when one contains the other',async()=>{
  const book=fixture([
    '实时传输控制协议负责监测传输质量。',
    '实时传输控制协议依靠传输控制协议发送控制信息。',
  ]);
  const result=await retrieve(book,'实时传输控制协议和传输控制协议如何配合？',[1],neverEncode,optIn);
  assert.strictEqual(result[0].k,book.chunks[7]);
});

test('finds the actual textbook encapsulation passage with no model calls',async(t)=>{
  const dir=new URL('../../voice_qa_local/book-index/',import.meta.url);
  if(!existsSync(new URL('manifest.json',dir))){ t.skip('教材索引只在本机，不随仓库发布'); return; }
  const json=name=>JSON.parse(readFileSync(new URL(name,dir),'utf8'));
  const manifest=json('manifest.json');
  const chunks=json(`${manifest.version}/structured-chunks.json`).map(k=>({...k,embedding:[0]}));
  const index=json(`${manifest.version}/structured-lexical.json`);
  const result=await retrieve({chunks,index,mode:'structured-mixed'},relationQuestion,[0],neverEncode,optIn);
  assert.equal(result.length,3);
  assert.deepEqual(result[0].k.pdf,[271,271]);
  assert.match(result[0].k.text,/TCP\s+报文段封装在\s+IP\s+分组中/);
  assert.ok(result.some(({k})=>/传输控制协议.+可靠字节流/u.test(k.text)));
  assert.ok(result.some(({k})=>/网际协议/u.test(k.text)));
});

test('explicit compound questions reserve evidence for each sub-question',async()=>{
  const book=fixture([
    '循环冗余码（CRC）是一种检错码，用于检测数据传输中的差错。',
    '接收端检测到错误后，数据链路层可以丢弃错误帧，并根据协议请求重传。',
  ]);
  const calls=[];
  const text='CRC 能做什么？接收端检测到错误后，数据链路层可以怎么处理？';
  const result=await retrieve(book,text,[0],async query=>{calls.push(query);return [0];},optIn);
  assert.equal(calls[0],'CRC 能做什么');
  assert.ok(calls.some(query=>query.includes('循环冗余码')));
  assert.ok(calls.some(query=>query.startsWith('接收端检测到错误')));
  assert.deepEqual(result.slice(0,2).map(({k})=>k.id),[6,7]);
  assert.equal(result.length,3);
});
