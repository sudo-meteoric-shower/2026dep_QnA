import test from 'node:test';
import assert from 'node:assert/strict';
import {mountArkPetStudyInteraction} from '../ark-pet-interaction.mjs';

class Node extends EventTarget {
  children = [];
  scrollHeight = 500;
  scrollTop = 0;
  value = '';
  setAttribute() {}
  focus() { this.focused = true; }
  replaceChildren(...items) {
    for (const item of this.children) item.parentNode = null;
    this.children = items;
    for (const item of items) item.parentNode = this;
  }
  after(node) {
    node.remove();
    const siblings = this.parentNode.children;
    siblings.splice(siblings.indexOf(this) + 1, 0, node);
    node.parentNode = this.parentNode;
  }
  get nextElementSibling() {
    const children = this.parentNode?.children ?? [];
    return children[children.indexOf(this) + 1];
  }
  remove() {
    if (!this.parentNode) return;
    const nodes = this.parentNode.children;
    nodes.splice(nodes.indexOf(this), 1);
    this.parentNode = null;
  }
  click() { this.dispatchEvent(new Event('click')); }
}

function mount() {
  const drawer=new Node(), composer=new Node(), chat=new Node(), settings=new Node(), anchor=new Node();
  chat.replaceChildren(anchor);
  const elements={arkPetStudyDrawer:drawer, questionInput:composer, chatBox:chat, arkPetPanel:settings};
  const doc=Object.assign(new EventTarget(),{getElementById:id=>elements[id], createElement:()=>new Node()});
  const ui=mountArkPetStudyInteraction(doc,{Event});
  const publish=detail=>doc.dispatchEvent(new CustomEvent('ark-pet-study',{detail}));
  const complete=(extra={})=>publish({phase:'answer',hasAnswer:true,question:'什么是 TCP 三次握手？',citationCount:2,anchor,...extra});
  return {doc, drawer, composer, chat, settings, anchor, ui, publish, complete};
}

test('new chat offers an icebreaker; action fills but does not submit',()=>{
  const {drawer, composer, settings, ui}=mount();
  let inputs=0, submits=0;
  composer.addEventListener('input',()=>inputs++);
  composer.addEventListener('submit',()=>submits++);
  ui.setVisible(true);
  settings.open=true;
  drawer.children[2].children[0].click();
  assert.match(composer.value,/复习/);
  assert.equal(inputs,1);
  assert.equal(submits,0);
  assert.equal(settings.open,false);
  assert.equal(composer.focused,true);
});

test('completed answer gets contextual actions and real citation count; existing draft stays unchanged',()=>{
  const {composer,chat,ui,complete}=mount();
  ui.setVisible(true);complete();
  const turn=chat.children[1].children[1];
  assert.match(turn.children[1].textContent,/2 条教材引用/);
  const [summary,example,quiz]=turn.children[2].children;
  assert.equal(summary.textContent,'抓住要点');
  assert.equal(example.textContent,'看个例子');
  composer.value='保留我还在写的问题';
  quiz.click();
  assert.equal(composer.value,'保留我还在写的问题');
  assert.match(turn.children[3].textContent,/没有覆盖/);
  composer.value='';quiz.click();
  assert.match(composer.value,/TCP 三次握手/);
  assert.match(composer.value,/不给提示或答案/);
  example.click();
  assert.match(composer.value,/举一个简短的假设例子/);
  summary.click();
  assert.match(composer.value,/用两句话概括要点/);
  composer.value += ' 给我一个反例';
  composer.dispatchEvent(new Event('input'));
  example.click();
  assert.match(composer.value,/给我一个反例/);
});

test('app can veto filling while a voice draft or profile edit is active',()=>{
  const {doc, drawer, composer, ui}=mount();
  doc.addEventListener('ark-pet-draft',event=>event.preventDefault());
  ui.setVisible(true);
  drawer.children[2].children[0].click();
  assert.equal(composer.value,'');
  assert.match(drawer.children[3].textContent,/档案切换/);
});

test('pending, failed, reset and hidden states remove old suggestions',()=>{
  const {anchor, chat, drawer, ui, publish, complete}=mount();
  ui.setVisible(true);
  complete({citationCount:0});
  assert.equal(chat.children.length,2);
  assert.doesNotMatch(chat.children[1].children[1].children[1].textContent,/教材引用/);
  publish({phase:'pending'});
  assert.equal(chat.children.length,1);
  assert.equal(drawer.children[2].children.length,0);
  publish({phase:'error'});
  assert.equal(drawer.children[2].children.length,0);
  complete(); ui.setVisible(false);
  assert.deepEqual(chat.children,[anchor]);
  assert.equal(drawer.hidden,true);
  publish({});ui.setVisible(true);
  assert.equal(drawer.children[2].children.length,1);
  assert.deepEqual(chat.children,[anchor]);
});

test('subnet self-test opens practice without touching the chat draft', () => {
  const {doc, composer, chat, ui, complete} = mount();
  let calls = 0;
  doc.addEventListener('ark-pet-subnet-practice', event => {
    calls++;
    event.preventDefault();
  });
  ui.setVisible(true);
  complete({question: '怎么根据子网掩码计算广播地址？'});
  composer.value = '还在写的问题';
  chat.children[1].children[1].children[2].children[2].click();
  assert.equal(calls, 1);
  assert.equal(composer.value, '还在写的问题');
});

test('after idle delay in an empty chat, the sprite slot and three actions appear once',()=>{
  const welcome=new Node(), drawer=new Node(), composer=new Node(), chat=new Node(), settings=new Node();
  chat.replaceChildren(welcome);
  const elements={arkPetStudyDrawer:drawer, questionInput:composer, chatBox:chat, arkPetPanel:settings,emptyHint:welcome};
  const doc=Object.assign(new EventTarget(),{getElementById:id=>elements[id],createElement:()=>new Node(),querySelector:()=>null});
  let time=0, timer, cleared=0, anchor;
  const ui=mountArkPetStudyInteraction(doc,{
    Event,
    setTimeout(callback,delay) { assert.equal(delay,10000); timer={callback,when:time+delay}; return 1; },
    clearTimeout(id) { if(id){ timer=null;cleared++; } }
  },next=>{anchor=next;});
  ui.setVisible(true);
  time=9500;
  doc.dispatchEvent(new Event('pointermove'));
  assert.equal(cleared,1);
  assert.equal(timer.when,19500);
  assert.deepEqual(chat.children,[welcome]);
  const fire=timer.callback;
  timer=null;
  fire();
  const [slot,turn]=chat.children[1].children;
  assert.equal(anchor,slot);
  assert.match(turn.children[1].textContent,/接下来想做什么/);
  assert.equal(turn.children[2].children.length,3);
  doc.dispatchEvent(new Event('pointermove'));
  assert.equal(timer,null);
  ui.setVisible(false);
  assert.equal(anchor,null);
  assert.deepEqual(chat.children,[welcome]);
});

test('only an answer event with a page location creates the original-text link',()=>{
  const {chat,ui,complete}=mount();
  ui.setVisible(true);
  const originalHref='./book-page.html?book='+'a'.repeat(64)+'&cite=275';
  complete({originalHref});
  const controls=()=>chat.children[1].children[1].children[2].children;
  assert.equal(controls().at(-1).textContent,'查看教材原文');
  assert.equal(controls().at(-1).href,originalHref);
  complete({citationCount:0});
  assert.equal(controls().length,3);
});
