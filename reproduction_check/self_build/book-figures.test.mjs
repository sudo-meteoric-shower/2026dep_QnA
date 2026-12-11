import test from 'node:test';
import assert from 'node:assert/strict';
import {findFigures,pureMiss,wantsFigure,prepareFigureGraph,relatedFigure} from '../../voice_qa_local/book-figures.mjs';

const entry={number:'5.14',title:'ARP 分组的格式'};
test('按图号或图题检索；重复图号和无指代的图不猜',()=>{
  for(const q of ['图５．１４说明什么？','ARP分组格式图中有哪些地址？']){
    assert.ok(wantsFigure(q));
    assert.deepEqual(findFigures([entry],q),[entry]);
  }
  assert.deepEqual(findFigures([entry,{...entry}],'图5.14'),[]);
  assert.deepEqual(findFigures([entry],'图中画了什么？'),[]);
  assert.equal(wantsFigure('ARP 如何工作？'),false);
});
test('只有整句缺证才撤下引用并直接回答',()=>{
  for(const s of ['资料中未提及。','根据提供的资料， 资料中未说明。','教材没有给出此字段的长度。'])assert.ok(pureMiss(s));
  for(const s of ['IP 是网络层协议。','资料中未提及具体端口，但给出了协议类型。','资料中未提及。该字段通常为零。'])assert.equal(pureMiss(s),false);
});

test('图谱校验索引版本，区分正文引用、概念反查和同页巧合',()=>{
  const meta={version:'v',sourceSha:'s',chunkSha:'c'};
  const recv={number:'6.16',concepts:['tcp','接收窗口'],referencedBy:[71],samePage:[70],labels:'缓冲区'};
  const congestion={...recv,number:'6.18',concepts:['tcp','拥塞窗口'],referencedBy:[81],samePage:[80]};
  const data={schema:1,...meta,figures:[recv,congestion],concepts:{tcp:['tcp','传输控制协议'],接收窗口:['接收窗口'],拥塞窗口:['拥塞窗口']}};
  assert.equal(prepareFigureGraph(data,{...meta,chunkSha:'old'}),null);
  const graph=prepareFigureGraph(data,meta);
  assert.equal(relatedFigure(graph,'TCP 接收窗口是做什么的？',[71]),recv);
  assert.equal(relatedFigure(graph,'传输控制协议的拥塞窗口如何变化？',[1]),congestion);
  assert.equal(relatedFigure(graph,'我今天使用 TCP 吗？',[70]),null);
  assert.equal(relatedFigure(graph,'图99.99中的 TCP 接收窗口？',[71]),null);
  assert.equal(relatedFigure(graph,'TCP 接收窗口？',[]),null);
  for(const q of ['TCP 接收窗口和拥塞窗口有什么不同？','TCP 的接收窗口与拥塞窗口有何区别？','拥塞窗口与接收窗口的区别？']){
    assert.equal(relatedFigure(graph,q,[81]),null);
  }
  const both={...congestion,number:'pair',concepts:['接收窗口','拥塞窗口']};
  const paired=prepareFigureGraph({...data,figures:[...data.figures,both]},meta);
  assert.equal(relatedFigure(paired,'接收窗口与拥塞窗口有何区别？',[81]),both);
});

test('all-miss replies with echoed sub-questions trigger fallback, partial answers retain sources',()=>{
  const question='CRC 能做什么？接收端发现错误怎么办？';
  assert.ok(pureMiss('CRC 能做什么？资料中未提及。接收端发现错误怎么办？教材没有说明。',question));
  assert.ok(pureMiss('资料中未提及。教材没有说明。'));
  assert.equal(pureMiss('CRC 能做什么？它用于检测传输错误。接收端发现错误怎么办？资料中未提及。',question),false);
});
