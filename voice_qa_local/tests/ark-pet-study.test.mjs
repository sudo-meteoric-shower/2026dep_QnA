import test from 'node:test';
import assert from 'node:assert/strict';
import {getArkPetStudy, petDraftIntent, isQuizPrompt} from '../ark-pet-study.mjs';

const optionsFor = (question, citationCount) => getArkPetStudy({question, hasAnswer: true, citationCount});
const draftTopic = ({draft}) => draft.match(/^围绕主题「([^」]+)」，/u)?.[1];

test('offers an offline icebreaker when there is no usable completed question and answer', () => {
  const initial = getArkPetStudy();
  assert.deepEqual(initial.actions.map(action => action.id), ['start']);
  assert.equal(initial.citationCount, null);
  assert.ok(initial.actions[0].draft);
  assert.deepEqual(getArkPetStudy(null), initial);
  assert.deepEqual(getArkPetStudy({question: '前一问的题目', hasAnswer: false, citationCount: 4}), initial);
  assert.deepEqual(getArkPetStudy({question: '前一问的题目', hasAnswer: 'true'}), initial);
  for (const question of ['', '  ？🙂', {}, '那为什么？', '下一步呢？']) {
    assert.deepEqual(optionsFor(question, 4), initial);
  }
});

test('each contextual draft names the topic, regardless of whether retrieval was used', () => {
  const question = 'DNS 缓存里的 TTL 起什么作用？';
  const withoutCitations = optionsFor(question);
  assert.deepEqual(withoutCitations.actions.map(({id, label}) => [id, label]), [
    ['summary', '抓住要点'], ['example', '看个例子'], ['quiz', '试一道自测']
  ]);
  for (const action of withoutCitations.actions) assert.equal(draftTopic(action), question);
  assert.match(withoutCitations.actions[0].draft, /依据不足的地方请说明/u);
  assert.match(withoutCitations.actions[1].draft, /假设例子/u);
  assert.deepEqual(optionsFor(question, 3), {...withoutCitations, citationCount: 3});
});

test('a self-test draft asks for a fresh question only and never copies the last answer', () => {
  const answer = '这段是上一轮回答，不能带到自测里。';
  const {message, actions} = getArkPetStudy({question: '什么是 TCP 流量控制？', hasAnswer: true, answer});
  const quiz = actions.find(({id}) => id === 'quiz');
  assert.match(quiz.draft, /不同于原题.*只给题目，不给提示或答案/u);
  for (const text of [message, ...actions.flatMap(({label, draft}) => [label, draft])]) {
    assert.ok(!text.includes(answer));
  }
});

test('only reports a supplied positive integer citation count', () => {
  for (const unusable of [undefined, null, 0, -1, 2.5, Infinity, NaN, '3', [], Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(optionsFor('什么是 DNS？', unusable).citationCount, null);
  }
  assert.equal(optionsFor('什么是 DNS？', 1).citationCount, 1);
});

test('keeps user text out of labels and strips control characters from the draft topic', () => {
  const {message, actions} = optionsFor(' \0 何时用「窗口」？\r\n 5 < x ≤ 20\t <b>\u202eX</b>\ud800');
  for (const action of actions) {
    assert.equal(draftTopic(action), '何时用“窗口”？ 5 < x ≤ 20 <b>X</b>');
    assert.doesNotMatch(action.label, /[<>]|窗口/u);
  }
  assert.doesNotMatch(message, /[<>]|窗口/u);
});

test('caps the draft topic without splitting Unicode code points or carrying unrelated tail text', () => {
  const input = `IPv6 地址：${'𠮷'.repeat(700)}只在结尾出现的文字`;
  for (const action of optionsFor(input).actions) {
    const topic = draftTopic(action);
    assert.equal(Array.from(topic).length, 72);
    assert.match(topic, /^IPv6 地址：𠮷+…$/u);
    assert.doesNotMatch(action.draft, /结尾|\p{Cs}/u);
  }
});

test('a subsequent follow-up keeps the original topic without nesting drafts', () => {
  const first = optionsFor('什么是 ARP？');
  const second = optionsFor(first.actions[2].draft);
  assert.deepEqual(second, first);
  assert.deepEqual(optionsFor(second.actions[1].draft), first);
});

test('keeps the original query for retrieval and records a separate task', () => {
  for (const topic of ['CRC是什么？','ARP 怎么找到对方的 MAC 地址？']) {
    for (const option of optionsFor(topic).actions) {
      const intent = petDraftIntent(option.draft);
      assert.equal(intent.topic,topic);
      assert.equal(intent.action,option.id);
      assert.ok(intent.task);
      assert.equal(petDraftIntent(option.draft+'我想改成另一题。'),null);
    }
  }
  assert.equal(petDraftIntent('CRC是什么？'),null);
  assert.ok(isQuizPrompt('收到了余数非零的帧，接收端应如何处理？'));
  assert.equal(isQuizPrompt('CRC 用于检测传输差错。'),false);
  assert.equal(isQuizPrompt('答案：CRC 检错。为什么？'),false);
});
