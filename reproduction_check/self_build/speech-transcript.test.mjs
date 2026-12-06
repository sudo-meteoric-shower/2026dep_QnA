import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanSpeechTranscript} from '../../voice_qa_local/speech-transcript.mjs';

import {joinSpelledTerms} from '../../voice_qa_local/speech-terms.mjs';
import {queryPlan} from '../../voice_qa_local/book-query.mjs';

test('口述和键入的分写缩写进入同一教材定义检索',()=>{
  for(const input of ['T C P是什么','Ｔ　Ｃ　Ｐ是什么','t c p是什么']){
    assert.equal(cleanSpeechTranscript(input),'TCP是什么');
    assert.deepEqual(queryPlan(joinSpelledTerms(input)),queryPlan('TCP是什么'));
  }
  assert.equal(joinSpelledTerms('T C P 和 I P，D N S 的 T T L'),'TCP 和 IP，DNS 的 TTL');
  assert.equal(joinSpelledTerms('T C P/I P'),'TCP/IP');
  for(const text of ['air P 与 mike','X T C P','普通 A B C','TCP 和 MPTCP','wordT C P','T C Protocol','I prefer TCP','10.0.0.1/24'])
    assert.equal(joinSpelledTerms(text),text);
});

test('混合繁简与台湾常用词在送检索前离线转成简体',()=>{
  assert.equal(cleanSpeechTranscript('TcP和IPP的關聯是什麼?'),'TcP和IPP的关联是什么?');
  assert.equal(cleanSpeechTranscript('請解釋網路架構與資料傳輸。'),'请解释网络架构与数据传输。');
});
test('保留协议缩写、IPv4/CIDR、IPv6 与大小写，不猜测识别成 IPP 的词',()=>{
  const q='HTTP/2、HTTPS、TCP/IP、IPP、2001:db8::1 和 192.168.10.70/26。';
  assert.equal(cleanSpeechTranscript(q),q);
});
test('只删除实际网址和已知字幕残片，不误删以 HTTP 开头的协议名',()=>{
  assert.equal(cleanSpeechTranscript('HTTP 和 HTTPS 有什麼區別？https://example.com/test'),'HTTP 和 HTTPS 有什么区别？');
  assert.equal(cleanSpeechTranscript('<|0.00|>謝謝觀看'),'');
  assert.equal(cleanSpeechTranscript('（字幕：字幕：字幕）'),'');
  assert.equal(cleanSpeechTranscript('語音辨識和字幕有什麼關係？'),'语音辨识和字幕有什么关系？');
});
test('折叠相邻重复句，不改写未分句的重复数字',()=>{
  assert.equal(cleanSpeechTranscript('TCP 是什麼？TCP 是什麼？'),'TCP 是什么？');
  assert.equal(cleanSpeechTranscript('故障編號是 121212。'),'故障编号是 121212。');
});
