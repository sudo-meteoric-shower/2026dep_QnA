import assert from 'node:assert/strict';
import test from 'node:test';
import {buildCustomNetwork, extendBookNetwork, networkSlice} from '../course-network.mjs';

test('a neighborhood retains cross-links between its displayed nodes',()=>{
  const g=buildCustomNetwork({book:'课本',chapters:[{id:'intro',title:'第一章'}],
    materials:[{id:'text',title:'教材',chapterId:'intro'}]});
  const semantic={from:'import:course',to:'text',group:'reference',label:'引用'};
  g.edges.push(semantic);g.adjacent.get(semantic.from).push(semantic);g.adjacent.get(semantic.to).push(semantic);
  const mesh=networkSlice(g,'import:course');
  assert.equal(mesh.layers.flat().length,3);
  assert.equal(mesh.edges.length,3);
  assert.ok(mesh.edges.some(edge=>edge.from==='intro'&&edge.to==='text'));
});

test('chapters from local notes enrich the matching built-in chapter without replacing the base',()=>{
  const original=buildCustomNetwork({book:'课本',chapters:[{id:'chapter:6',title:'第六章'}]});
  const root=original.nodes.get('import:course');
  original.nodes.delete(root.id);
  original.nodes.set('book',{...root,id:'book'});
  original.adjacent.set('book',[]);
  const adding={book:'课本',chapters:[{id:'chapter-6',title:'第六章',pdfChapter:6}],
    notes:[{id:'note',title:'复习提示',body:'整理握手',parentId:'chapter-6'}]};
  const merged=extendBookNetwork(original,adding);
  assert.equal(original.nodes.has('note'),false);
  assert.ok(merged.edges.some(edge=>edge.from==='chapter:6'&&edge.to==='note'));
});
