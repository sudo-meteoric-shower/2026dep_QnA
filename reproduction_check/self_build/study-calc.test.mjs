import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {calculationFor} from '../../voice_qa_local/study-calc.mjs';

const asked = Object.fromEntries(JSON.parse(readFileSync(new URL('./learning_scenarios.json', import.meta.url), 'utf8'))
  .map(({id, question}) => [id, question]));
const subnetRule = '主机部分为全 1，因此广播地址为 202．120．224．191。' +
  '该子网可供主机使用的地址为 202．120．224．129 至 202．120．224．190，总共为 62 个地址。' +
  '如何知道子网的地址呢？这是通过 IP 地址和子网掩码的按位与运算来完成的。' +
  '如图所示，202．120．224．160 与子网掩码 255．255．255．192 的按位与运算截取网络部分，获得子网地址。';
const sendRule = '传输延迟是因为网络数据传输速率的限制而需花费的时间，由要传输的数据量除以网络数据传输速率而得到。';
const propRule = '传播延迟是信号在信道中传播一定的距离需花费的时间，由信道长度除以信号传播速率而得到。';
const ttlRule = 'Time-to—live( TTL) 指示这个域名在后述的 DNS 解析服务器中被缓存时的生命期 （秒），这个值设为 60 （1 分钟）。';

function matchAnswer(question, patterns) {
  const calc = calculationFor(question);
  assert.ok(calc?.answer, question);
  assert.ok(calc.hint && calc.queries.every(q => typeof q === 'string' && q));
  assert.equal(typeof calc.grounded, 'function');
  for (const pattern of patterns) assert.match(calc.answer, pattern);
  return calc;
}

test('课本试题 /26：完整四段地址、范围、数量与位运算过程，不拷贝教材示例', () => {
  const calc = matchAnswer(asked['learn-02'], [
    /网络地址：192\.168\.10\.64/, /广播地址：192\.168\.10\.127/,
    /192\.168\.10\.65–192\.168\.10\.126，共 62 个/, /2\^6 = 64/,
  ]);
  assert.equal(calc.grounded(subnetRule), true);
  assert.equal(calc.grounded('第 193 页：网络地址，广播地址，可用主机地址范围，子网掩码。'), false);
  assert.equal(calc.grounded('网络地址 = IP 地址 & 子网掩码。'), false);
  assert.equal(calc.grounded(asked['learn-02']), false);
  assert.doesNotMatch(calc.answer, /202\.120/);
});

test('/27 变式、中文全角与非尾段分界不混入固定输入', () => {
  matchAnswer('请算出 １０．９．８．２０３／２７ 的网络地址、广播地址、可用主机范围和数量。', [
    /10\.9\.8\.192/, /10\.9\.8\.223/, /10\.9\.8\.193–10\.9\.8\.222，共 30 个/,
  ]);
  matchAnswer('给出 172.23.19.12/21 的可用主机范围。', [
    /172\.23\.16\.0/, /172\.23\.23\.255/, /172\.23\.16\.1–172\.23\.23\.254，共 2046 个/,
  ]);
  matchAnswer('求 192.0.2.255/30 的网络地址、广播地址。', [
    /192\.0\.2\.252/, /192\.0\.2\.255/, /192\.0\.2\.253–192\.0\.2\.254，共 2 个/,
  ]);
});

test('同掩码比较只提示两端网络地址，不推断 ARP 下一跳', () => {
  const calc = calculationFor(asked['learn-06']);
  assert.equal(calc?.answer, null);
  assert.match(calc.hint, /192\.168\.10\.34\/27 的网络地址是 192\.168\.10\.32\/27/);
  assert.match(calc.hint, /192\.168\.10\.70\/27 的网络地址是 192\.168\.10\.64\/27/);
  assert.equal(calc.grounded('子网地址等于 IP 地址与子网掩码按位与的结果。'), true);
  assert.equal(calc.grounded('ARP 负责把 IP 地址解析成 MAC 地址，然后发送。'), false);
  assert.equal(calculationFor('192.168.10.34/27 与 192.168.10.70/26 在同一个子网吗？'), null);
});

test('信息不完整、额外地址/掩码、格式错误或特殊前缀不套用普通子网规则', () => {
  const invalid = [
    '求 192.168.10.1 的网络地址和广播地址。',
    '求 192.168.10.1/31 的网络地址和广播地址。',
    '求 192.168.10.1/32 的网络地址和广播地址。',
    '求 192.168.10.1/0 的网络地址和广播地址。',
    '求 224.168.10.1/27 的网络地址和广播地址。',
    '求 192.168.10.1/126 的网络地址和广播地址。',
    '求 192.168.10.256/26 的网络地址和广播地址。',
    '求 192.168.010.1/26 的网络地址和广播地址。',
    '求 192.168.10.1/26/27 的网络地址和广播地址。',
    '求 192.168.10.1/26 的网络地址和广播地址，掩码是 /27。',
    '已知地址 192.168.10.1/26 或 192.168.10.65，求网络地址。',
    '求 192.168.10.1/26 的网络、广播地址，解释 ARP 用途。',
  ];
  for (const q of invalid) assert.equal(calculationFor(q), null, q);
});

test('课本时延试题：两种时延分别换算，末位 11.2ms，不接受关键词或单项公式', () => {
  const calc = matchAnswer(asked['learn-04'], [
    /12000 bit ÷ 10000000 bit\/s = 1\.2 ms/,
    /2000000 m ÷ 200000000 m\/s = 10 ms/,
    /11\.2 ms 后到达/, /1\.2 \+ 10 = 11\.2/,
  ]);
  assert.doesNotMatch(calc.answer, /12\.2|15000/);
  assert.equal(calc.grounded([sendRule, propRule].join('\n')), true);
  assert.equal(calc.grounded(sendRule), false);
  assert.equal(calc.grounded(propRule), false);
  assert.equal(calc.grounded(`${sendRule}传播延迟是信道长度除以数据传输速率。`), false);
  assert.equal(calc.grounded(`${sendRule}传播延迟不是信道长度除以传播速度。`), false);
  assert.equal(calc.grounded('发送时延、传播时延、数据量和信号传播速率。'), false);
  assert.equal(calc.grounded(asked['learn-04']), false);
});

test('新题中的 SI 单位、字节每秒、科学计数法和 Unicode 指数计算一致', () => {
  const variant = '一条链路长 1800 公里，信号传播速度是 3×10⁸ 米每秒，链路速率为 2 MB/s，帧长 1000 字节。忽略排队和处理时延，求发送时延、传播时延以及最后一位到达时间。';
  matchAnswer(variant, [/8000 bit ÷ 16000000 bit\/s = 0\.5 ms/, /1800000 m ÷ 300000000 m\/s = 6 ms/, /0\.5 \+ 6 = 6\.5/]);
  matchAnswer(variant.replace('3×10⁸', '3e8'), [/0\.5 \+ 6 = 6\.5/]);
  matchAnswer(variant.replace('3×10⁸', '3乘10的8次方'), [/0\.5 \+ 6 = 6\.5/]);
});

test('非终止小数用约分后的精确分数；总和不使用已四舍五入的分项', () => {
  const q = '一条链路长 1 m，传播速度 3 km/s，帧长 1 bit，发送速率 3 kbit/s。求发送时延与传播时延及其合计。';
  matchAnswer(q, [/发送时延：.* = 1\/3 ms/, /传播时延：.* = 1\/3 ms/, /2\/3 ms/, /1\/3 \+ 1\/3 = 2\/3/]);
});

test('单链路无数字公式题可定向给出两个公式，仍需检索依据', () => {
  const calc = matchAnswer('若帧长 L、速率 R、链路长度 d、传播速度 v，不计排队和处理，求发送时延和传播时延及合计的公式。',
    [/L\/R/, /d\/v/, /L\/R \+ d\/v/]);
  assert.equal(calc.grounded(sendRule + propRule), true);
  assert.equal(calc.grounded('发送时延是 L/R。传播时延是 d/v。'), true);
  assert.equal(calc.grounded(null), false);
});

test('漏项、矛盾值、零或负数、附加时延、首位到达和多链路请求不直接算', () => {
  const sample = asked['learn-04'];
  const invalid = [
    sample.replace('10 Mbit/s、', ''),
    sample.replace('10 Mbit/s', '10 Mbit/s 或 20 Mbit/s'),
    '帧长 1 bit，链路长 1 km，传输速率 3000 m/s，传播速度 3000 bit/s，求发送时延和传播时延。',
    '帧长 d、速率 R、链路长度 L、传播速度 v，求发送时延和传播时延的公式。',
    sample.replace('2×10^8', '0'),
    sample.replace('1500 字节', '- 1500 字节'),
    sample.replace('1500 字节', '0.01 字节'),
    sample.replace('2×10^8', '1e10000'),
    sample.replace('不计排队和处理', '计入排队和处理时延'),
    sample.replace('最后一位', '第一个比特'),
    sample.replace('一条', '两条'),
    sample.replace('最后一位何时到达', '往返时间是多少'),
  ];
  for (const q of invalid) assert.equal(calculationFor(q), null, q);
});

test('TCP 累计 ACK 对试题和变式使用前段末尾加一，不能跨越缺口', () => {
  const calc = matchAnswer(asked['learn-03'], [/应回 ACK 1500/, /1499 \+ 1 = 1500/, /1500–1999/, /不能跨过它累计确认到 2500/]);
  assert.equal(calc.grounded('TCP 确认号字段是对其之前的数据已可靠收到的确认，也用于表示下一个期望接收的字节的顺序号。'), true);
  assert.equal(calc.grounded('确认是累加的，也就是确认指出了下一个期望接收的字节的顺序号，在此之前的字节则确认正确收到。'), true);
  assert.equal(calc.grounded('ACK 标志表明确认号字段有效。'), false);
  assert.equal(calc.grounded('确认号不表示下一个期望接收的字节的序号。'), false);
  assert.equal(calc.grounded(asked['learn-03']), false);
  matchAnswer('TCP 只使用累计确认。接收方已按序收到 500–799，800–899 丢失，900–999 已经到达。确认号应该是多少？',
    [/应回 ACK 800/, /799 \+ 1 = 800/, /800–899/]);
  matchAnswer('TCP 累计确认：接收端连续收到 4100 至 4299，随后乱序到达的是 4500 至 4599，应该回 ACK 多少？',
    [/应回 ACK 4300/, /4300–4499/]);
});

test('TCP 乱序计算拒绝不清楚的连续区间、额外机制、回绕或矛盾缺口', () => {
  const sample = asked['learn-03'];
  const invalid = [
    sample.replace('已经连续收到', '已经收到'),
    sample.replace('先收到', '本应收到'),
    sample.replace('累计确认', '累计确认与 SACK'),
    sample.replace('累计确认', '累计确认，考虑序号回绕'),
    sample.replace('累计确认', '累计确认（FIN 已接收）'),
    sample.replace('1500～1999', '1501～1999'),
    sample.replace('1500～1999', '1500～2000'),
    sample.replace('2000～2499', '1490～2499'),
    sample.replace('2000～2499', '4294967292～1'),
    sample.replace('2000～2499', '4294967292～4294967296'),
    sample.replace('为什么不是 2500', '为什么不是 2600'),
  ];
  for (const q of invalid) assert.equal(calculationFor(q), null, q);
});

test('DNS TTL 只保留题中时长作为提示，不借用教材样例值或猜测跟问', () => {
  for (const [id, seconds] of [['learn-07', 240], ['learn-09', 30]]) {
    const calc = calculationFor(asked[id]);
    assert.equal(calc?.answer, null);
    assert.match(calc.hint, new RegExp(`${seconds} 秒`));
    assert.doesNotMatch(calc.hint, /60/);
    assert.equal(calc.grounded(ttlRule), true);
    assert.equal(calc.grounded('IP 首部的 TTL 会在每一跳减 1。'), false);
    assert.equal(calc.grounded('DNS TTL 表示缓存生命期。'), false);
  }
  for (const id of ['learn-01', 'learn-05', 'learn-08', 'learn-10', 'learn-11', 'learn-12']) {
    assert.equal(calculationFor(asked[id]), null, id);
  }
  assert.equal(calculationFor(null), null);
  assert.equal(calculationFor({question: asked['learn-02']}), null);
});
