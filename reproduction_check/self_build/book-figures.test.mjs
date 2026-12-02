import test from 'node:test';
import assert from 'node:assert/strict';
import {findFigures,pureMiss,wantsFigure} from '../../voice_qa_local/book-figures.mjs';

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
