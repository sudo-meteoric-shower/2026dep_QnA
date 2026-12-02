import test from 'node:test';
import assert from 'node:assert/strict';
import {speechTermSuggestions} from '../../voice_qa_local/speech-terms.mjs';

test('只为邻近的教材缩写提出有上下文的候选，保留原文与位置',()=>{
  const text='请解释 TCC 报文段怎样提供可靠传输？';
  assert.deepEqual(speechTermSuggestions(text),[{from:'TCC',replace:'TCP',name:'传输控制协议',start:4}]);
  assert.equal(text.slice(4,7),'TCC');
  assert.deepEqual(speechTermSuggestions('TCC 是谁？'),[]);
});
test('同一音近候选有歧义时不猜，合法缩写与型号不改',()=>{
  for(const text of ['IPP 和 IP 的网络层地址','T6 和 FC 的关联是什么？','CRC 校验和 TCP 报文段','192.168.0.1/24 和 IPv6、HTTP/2','访问 https://example.net/TCC 了解报文段']) assert.deepEqual(speechTermSuggestions(text),[],text);
});
test('跨不同知识点用实体证据而非整句替换',()=>{
  const terms=speechTermSuggestions('域名缓存里 TLL 的生命期是多少？');
  assert.equal(terms[0].replace,'TTL');
});
