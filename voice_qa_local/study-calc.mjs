// Narrow, local study calculations. Inputs come only from the question;
// retrieval text can justify a rule, but never supplies calculation operands.
const subnetQueries = [
  'IP 子网掩码 按位与 子网地址 网络号 主机号',
  '子网广播地址 主机位全 0 全 1 可供主机使用的地址范围',
];
const delayQueries = [
  '延迟 transmission delay 传输延迟 数据量 除以 网络数据传输速率',
  '传播延迟 propagation delay 信道长度 除以 信号传播速率',
];
const ttlQueries = ['DNS 资源记录 TTL 缓存生命期 单位 秒', '域名缓存 生命期过后 删除 重新取得 域名解析信息'];
const transmission = /(?:发送|传输)(?:时延|延迟)/u;
const propagation = /传播(?:时延|延迟)/u;
const asking = /算|求|写出|列出|给出|告诉|确定|分别|是什么|是哪些|是多少|何时|几[个毫秒]|多少|怎么|如何|可用/u;
const rangeTopic = /(?:子?网(?:络)?地址|广播地址|(?:可用|主机可用)(?:的)?(?:主机|IP)?(?:地址|范围|数量|个数)|(?:主机|地址)(?:范围|数量|数目|数|个数)|多少(?:台|个)?(?:主机|地址)|至少|最多)/iu;
const sameTopic = /(?:同一(?:个)?(?:IP)?(?:子网|网段)|同(?:子网|网段)|(?:子网|网段)(?:是否|是不是)相同)/iu;
const subnetExtras = /\b(?:ARP|MAC|DNS|TTL|TCP|UDP|VLAN)\b|网关|路由|划分.{0,12}(?:子网|网段)|(?:子网|网段).{0,8}(?:划分|借位)|点(?:到|对)点|RFC|(?:还|另外|同时)(?:要|请|需|能否)|(?:哪些|什么)(?:用途|区别)|比较|对比/iu;
const ipSource = String.raw`(?<![A-Za-z0-9.:/%_+-])(?:\d{1,3}[ \t]*\.[ \t]*){3}\d{1,3}(?![\d.:_%])`;
const cidrSource = `${ipSource}[ \\t]*/[ \\t]*\\d{1,2}(?![A-Za-z0-9./:%_+-])`;
const getMatches = (source, text) => [...text.matchAll(new RegExp(source, 'gu'))];
const normalize = text => text.normalize('NFKC').replace(/[−–]/gu, '-').trim();
const compact = text => normalize(text).replace(/\s+/gu, '');
const clauses = text => typeof text === 'string' ? normalize(text)
  .split(/(?<=[。！？!?；;])/u).filter(c => !/[?？]\s*$/u.test(c)).map(compact) : [];
const rule = (parts, named, how) => parts.some(part => named.test(part) && how.test(part));

function networkGrounded(text) {
  const parts = clauses(text);
  return parts.some((part, i) =>
    /(?:网络地址|子网(?:的)?地址|网络(?:号|部分))/u.test(part + (parts[i + 1] ?? '')) &&
    /IP(?:v4)?地址.{0,18}(?:掩码.{0,12}(?:按位与|与运算)|(?:&|∧|AND)(?:子网|网络)?掩码)/iu.test(part) &&
    !/(?:不是|不能|并非|不(?:是|能)通过).{0,20}(?:按位与|与运算|&|∧|AND)/iu.test(part));
}
function rangeGrounded(text) {
  const parts = clauses(text);
  const hostAllOne = /主机(?:号|位|部分|字段)*(?:置|设|为|全为|都是|全部|填|写|均为|部分|位|号){0,6}(?:全?1|全一)/u;
  const endpoints = parts.some(part => /广播地址/u.test(part) && hostAllOne.test(part) && !/不是|并非|不能/u.test(part));
  const available = parts.some(part =>
    /(?:主机号|主机位|主机部分).{0,40}全[0零].{0,10}全[1一].{0,80}(?:使用|分配|可用)|(?:供主机使用|可用主机|主机可用).{0,60}(?:个地址|可分配|首尾|不(?:含|包括)|-2)|(?:去掉|除去|排除|扣除|不含|不包括).{0,18}(?:网络地址|子网地址).{0,12}广播地址/u.test(part));
  return networkGrounded(text) && endpoints && available;
}
function delayGrounded(text) {
  const parts = clauses(text).filter(part => !/(?:不是|并非|不能|不等于).{0,22}(?:除以|\/)/u.test(part));
  return rule(parts, transmission, /(?:[数位]据量|数据(?:长度|大小)|帧长|分组(?:的)?(?:长度|大小)|报文长度|比特数).{0,12}(?:除以|÷|\/).{0,8}(?:传输速率|发送速率|链路速率|(?:数据)?速率|带宽)|(?:发送|传输)(?:时延|延迟)(?:为|是|=)L\/R\b/iu) &&
    rule(parts, propagation, /(?:信道|链路|线路|传播)(?:的)?(?:长度|距离).{0,12}(?:除以|÷|\/).{0,8}(?:(?:信号)?传播(?:速度|速率)|波速)|传播(?:时延|延迟)(?:为|是|=)d\/(?:v|s)\b/u);
}
function ttlGrounded(text) {
  return clauses(text).some(part => /(?:DNS|域名)/iu.test(part) && /TTL|生存时间|缓存生命期/iu.test(part) &&
    /缓存.{0,28}(?:生命期|有效期|生存时间)|(?:生命期|有效期|生存时间).{0,15}缓存/u.test(part) &&
    /(?:\(秒\)|以秒|单位(?:是|为)?[:：]?秒)/u.test(part) && !/(?:不是|并非|不以)秒/u.test(part));
}
const plan = (answer, hint, queries, grounded) => ({answer, hint, queries: [...queries], grounded});
const ipText = n => [24, 16, 8, 0].map(shift => (n >>> shift) & 255).join('.');
function readCidr(match) {
  const [ip, slash] = match[0].replace(/\s+/gu, '').split('/');
  const octets = ip.split('.');
  if (octets.some(octet => (octet.length > 1 && octet[0] === '0') || Number(octet) > 255) ||
      Number(octets[0]) === 0 || Number(octets[0]) === 127 || Number(octets[0]) >= 224 ||
      !/^(?:[1-9]|[12][0-9]|30)$/u.test(slash)) return null;
  const prefix = Number(slash), host = 32 - prefix, size = 2 ** host;
  const value = octets.reduce((n, octet) => n * 256 + Number(octet), 0);
  const first = Math.floor(value / size) * size;
  return {ip, prefix, host, size, first, last: first + size - 1};
}
function subnetFor(question) {
  if (!rangeTopic.test(question) && !sameTopic.test(question)) return null;
  const inputs = getMatches(cidrSource, question);
  const extra = question.replace(new RegExp(cidrSource, 'gu'), '').replace(/IPv4/gi, 'IP');
  if (getMatches(ipSource, question).length !== inputs.length || /\d/u.test(extra)) return null;
  const blocks = inputs.map(readCidr);
  if (blocks.some(block => !block)) return null;
  if (sameTopic.test(question) && blocks.length === 2 && blocks[0].prefix === blocks[1].prefix) {
    const checks = blocks.map(({ip, prefix, first}) => `${ip}/${prefix} 的网络地址是 ${ipText(first)}/${prefix}`).join('；');
    return plan(null, `用题给掩码逐个比较网络地址：${checks}。这仅为子网计算；下一跳及 ARP 要按题设和教材判断，不猜测未给出的网关地址。`, subnetQueries, networkGrounded);
  }
  if (blocks.length !== 1 || sameTopic.test(question) || !asking.test(extra) || subnetExtras.test(extra)) return null;
  const {ip, prefix, host, size, first, last} = blocks[0];
  const answer = `- 网络地址：${ipText(first)}\n- 广播地址：${ipText(last)}\n- 可用主机地址：${ipText(first + 1)}–${ipText(last - 1)}，共 ${size - 2} 个。\n\n` +
    `计算：/${prefix} 留 ${host} 个主机位，地址块大小为 2^${host} = ${size}。将 ${ip} 的主机位全置 0 得到网络地址，全置 1 得到广播地址；去掉这两个地址就是可用范围。`;
  return plan(answer, '按题给 IPv4 和前缀计算，保留四段完整地址；主机位全 0、全 1 的两个地址不计作可用主机。', subnetQueries, rangeGrounded);
}

const numberSource = String.raw`(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+|\s*(?:[×xX*乘]\s*10\s*)(?:\^\s*[+-]?\d+|的\s*[+-]?\d+\s*次方))?`;
// Order matters: try compound units before their single-unit prefixes.
const rateUnit = String.raw`(?:(?:[kKMGT]?(?:[Bb]it|[Bb]ytes?|[bB])\s*/\s*s|[kKMGT]?[bB]ps)|(?:[千兆吉太]?(?:比特|字节|位)\s*(?:/\s*秒|每秒)))`;
const speedUnit = String.raw`(?:km|m|千米|公里|米)\s*(?:/\s*(?:s|秒)|每秒)`;
const distanceUnit = String.raw`(?:km|m|千米|公里|米)`;
const sizeUnit = String.raw`(?:[Bb]ytes?|bits?|[bB]|字节|比特|位)`;
const quantitySource = String.raw`(?<![A-Za-z0-9_.+\-×*])((?:[+-]\s*)?${numberSource})\s*(${rateUnit}|${speedUnit}|${distanceUnit}|${sizeUnit})(?![A-Za-z0-9_.%/])`;
const roleLabels = {
  size: /(?:帧长(?:度)?|帧大小|帧的长度|(?:分组|报文|数据包)(?:长(?:度)?|大小)|数据量|比特数)/u,
  rate: /(?:(?:网络|链路)(?:数据|传输)?速率|(?:发送|传输|数据)(?:速度|速率)|速率|带宽)/u,
  distance: /(?:(?:链路|信道|线路|传播)(?:长(?:度)?|距离)|全长|长度)/u,
  speed: /(?:(?:信号)?传播(?:速度|速率)|波速)/u,
};
function roleBefore(text) {
  return ['speed', 'size', 'distance', 'rate'].find(kind =>
    new RegExp(`${roleLabels[kind].source}(?:\\s*的)?\\s*(?:是|为|[:=]|等于)?\\s*$`, 'u').test(text));
}
function roleAfter(text) {
  return ['speed', 'size', 'distance', 'rate'].find(kind =>
    new RegExp(`^\\s*(?:的\\s*)?${roleLabels[kind].source}`, 'u').test(text));
}
const symbolByRole = {size: 'L', rate: 'R', distance: 'd', speed: 'v'};
function roleMatches(question, match, expected) {
  const before = roleBefore(question.slice(Math.max(0, match.index - 28), match.index));
  // Require “的” for postfix labels: what follows the number may start another clause.
  const afterText = question.slice(match.index + match[0].length, match.index + match[0].length + 30);
  const after = /^\s*的/u.test(afterText) && roleAfter(afterText);
  return (!before || before === expected) && (!after || after === expected);
}
const metric = {k: 1000n, K: 1000n, M: 1000000n, G: 1000000000n, T: 1000000000000n,
  千: 1000n, 兆: 1000000n, 吉: 1000000000n, 太: 1000000000000n};
function unitInfo(unit) {
  const key = unit.replace(/\s+/gu, '');
  if (/^(?:km|m|千米|公里|米)(?:(?:\/(?:s|秒)|每秒))?$/u.test(key)) {
    return [/(?:\/|每秒)/u.test(key) ? 'speed' : 'distance', /^(?:km|千米|公里)/u.test(key) ? 1000n : 1n];
  }
  const perSecond = /(?:\/|ps$|每秒)/u.test(key);
  const base = key.replace(/(?:\/(?:s|秒)|ps|每秒)$/u, '');
  const factor = metric[base[0]] ?? 1n;
  const unitBase = metric[base[0]] ? base.slice(1) : base;
  return [perSecond ? 'rate' : 'size', factor * (/^(?:B|[Bb]ytes?|字节)$/u.test(unitBase) ? 8n : 1n)];
}
function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }
function ratio(n, d) { const divisor = gcd(n, d); return [n / divisor, d / divisor]; }
const TIMES_THOUSAND = [1000n, 1n];
const divide = ([a, b], [c, d]) => ratio(a * d, b * c);
const multiply = ([a, b], [c, d]) => ratio(a * c, b * d);
const add = ([a, b], [c, d]) => ratio(a * d + b * c, b * d);
function readNumber(source, scale) {
  if (/^[+-]/u.test(source)) return null;
  const value = source.replace(/\s+/gu, '').replace(/[×xX*乘]10(?:\^|的)/u, 'e').replace('次方', '');
  const [mantissa, exponentText = '0'] = value.toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = whole + fraction, exponent = Number(exponentText);
  if (digits.length > 15 || !Number.isInteger(exponent) || Math.abs(exponent) > 15) return null;
  const n = BigInt(digits), e = exponent - fraction.length;
  if (n === 0n) return null;
  return e < 0 ? ratio(n * scale, 10n ** BigInt(-e)) : ratio(n * scale * 10n ** BigInt(e), 1n);
}
function exact([n, d]) {
  let remaining = d;
  while (remaining % 2n === 0n) remaining /= 2n;
  while (remaining % 5n === 0n) remaining /= 5n;
  if (remaining !== 1n) return `${n}/${d}`;
  let result = (n / d).toString();
  n %= d;
  if (n) result += '.';
  while (n) { n *= 10n; result += n / d; n %= d; }
  return result;
}
function normalizeQuantities(question) {
  // NFKC alone would collapse 10⁸ to 108, losing the exponent marker.
  return normalize(question.replace(/([1１][0０])([⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)/gu,
    (_, base, e) => `${base}^${e.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]/gu, digit => '0123456789-+'['⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺'.indexOf(digit)])}`));
}
const delayExtras = /往返|\bRTT\b|多跳|逐跳|重传|存储转发|[二两双三四五六七八九十多]\s*(?:条|段)[^。！？?；;]{0,75}(?:链路|信道)|交换机|路由器|第(?:1|一)(?:个)?\s*(?:位|比特)|(?:还|另外|同时)(?:要|请|需|能否)/iu;
function includedOverhead(text) {
  const overhead = /排队|处理(?:时延|延迟)/u;
  return text.split(/[。！？?；;]/u).some(sentence => {
    if (!overhead.test(sentence)) return false;
    // Drop an explicit exclusion without removing a subsequent, separate request.
    const terms = '(?:排队|处理)(?:时延|延迟)?';
    const ignore = new RegExp(`(?:不计(?:入|算)?|忽略|不考虑|不包含|无需考虑|不用考虑|无须考虑)\\s*${terms}(?:\\s*(?:[、和与及]|以及)\\s*${terms})*|${terms}(?:\\s*(?:[、和与及]|以及)\\s*${terms})*\\s*(?:均|都|可)?\\s*(?:忽略|不计)`, 'gu');
    return overhead.test(sentence.replace(ignore, ''));
  });
}
function delayFor(question) {
  if (!transmission.test(question) || !propagation.test(question) || !asking.test(question) ||
      delayExtras.test(question) || includedOverhead(question)) return null;
  const inputs = getMatches(quantitySource, question);
  const remainder = question.replace(new RegExp(quantitySource, 'gu'), '').replace(/(?:第)?(?:1|一)位/gu, '一位');
  if (/\d|(?:需要|根据)上(?:面|文)|^(?:那|那么)(?:如果|当)/u.test(remainder)) return null;
  if (!inputs.length) {
    if (!/公式|算式|表达式|符号|关系/u.test(question)) return null;
    // Symbolic answers are limited to general formulas or the documented SI symbols.
    if (/\b(?!(?:L|R|d|v|bit|bits|m|s)\b)[A-Za-z]+\b|字节|千米|公里|米每秒/u.test(question)) return null;
    for (const symbol of question.matchAll(/\b([LRdv])\b/gu)) {
      const kind = Object.keys(symbolByRole).find(role => symbolByRole[role] === symbol[0]);
      if (!roleMatches(question, symbol, kind)) return null;
    }
    return plan('单条链路上，记 L 为帧长（bit）、R 为发送速率（bit/s）、d 为链路长度（m）、v 为传播速度（m/s）。\n\n' +
      '- 发送时延：L/R。\n- 传播时延：d/v。\n- 只计这两项，从开始发送到最后一位到达的时间是 L/R + d/v（秒）。',
    '分别写出数据量/发送速率、链路长度/传播速度；只有单条链路且只计这两项时，才把两项相加作为最后一位的到达时间。', delayQueries, delayGrounded);
  }
  if (inputs.length !== 4) return null;
  const values = new Map();
  for (const match of inputs) {
    const [, input, unit] = match;
    const [kind, scale] = unitInfo(unit);
    const value = readNumber(input, scale);
    if (!value || values.has(kind) || !roleMatches(question, match, kind)) return null;
    values.set(kind, value);
  }
  const size = values.get('size'), rate = values.get('rate'), distance = values.get('distance'), speed = values.get('speed');
  if (!size || !rate || !distance || !speed || size[1] !== 1n) return null;
  const sending = multiply(divide(size, rate), TIMES_THOUSAND);
  const travelling = multiply(divide(distance, speed), TIMES_THOUSAND);
  const total = add(sending, travelling);
  const sendingText = exact(sending), travellingText = exact(travelling);
  const seconds = (quantity, unit) => `${quantity.includes('/') ? `(${quantity})` : quantity} ${unit}`;
  const answer = `- 发送时延：帧长 ÷ 发送速率 = ${seconds(exact(size), 'bit')} ÷ ${seconds(exact(rate), 'bit/s')} = ${sendingText} ms。\n` +
    `- 传播时延：链路长度 ÷ 传播速度 = ${seconds(exact(distance), 'm')} ÷ ${seconds(exact(speed), 'm/s')} = ${travellingText} ms。\n` +
    `- 只计这两项，最后一位从开始发送起在 ${exact(total)} ms 后到达（${sendingText} + ${travellingText} = ${exact(total)}，单位均为 ms）。`;
  return plan(answer, '仅用题里的帧长、发送速率、链路长度和传播速度，先统一到 bit、bit/s、m、m/s，再分别相除并核对两项之和。', delayQueries, delayGrounded);
}

const ackQueries = ['TCP 累加确认 累计确认 下一个期望接收的字节 顺序号', 'TCP 确认号字段 之前的数据已可靠收到 下一个期望接收的字节'];
function ackGrounded(text) {
  return clauses(text).some(part =>
    !/(?:不是|并非|不表示|不等于|不指出).{0,16}下(?:一|1)个/u.test(part) &&
    /(?:确认(?:号|字段)?|\bACK\b).{0,48}(?:表示|指出|等于|设为|就是|为|是|=).{0,12}(?:下(?:一|1)个期望(?:接收|收到|接受)?的?字节|期望(?:接收|收到|接受)?的?下(?:一|1)个字节).{0,8}(?:顺序号|序列号|序号|编号)/iu.test(part));
}
const byteRangeSource = String.raw`(?<![A-Za-z0-9.+\-])(\d{1,10})\s*(?:~|〜|—|-|到|至)\s*(\d{1,10})(?![A-Za-z0-9.\-])`;
const notReceived = /还没(?:收到|到(?:达)?)|(?:尚未|还未|没有|未)(?:收到|接收|到达|到齐)|没收到|丢失|缺失|未到/u;
const received = /(?:先|又|已(?:经)?|随后|接着|后来|实际|乱序|提前).{0,6}(?:收到|到(?:达)?|接收)|收到(?:了|在先)|(?:到达|到)了/u;
const contiguous = /(?:连续|按序|顺序|有序|依次).{0,14}(?:接收|收到|到达)|(?:收到|已接收).{0,14}(?:连续|按序|顺序|有序)|(?:已|已被)连续确认/u;
function ackFor(question) {
  if (!/\bTCP\b/iu.test(question) || !/(?:累计|累积|累加)确认/u.test(question) ||
      !/(?:\bACK\b|确认号).{0,12}(?:多少|是什么|取什么|填什么|[哪几])|(?:回|发|给|哪|什么|求|算|确定).{0,7}(?:\bACK\b|确认号)/iu.test(question) ||
      /\b(?:SACK|DSACK|SYN|FIN|NAK|ISN)\b|选择(?:性)?确认|回绕|绕回|回卷|溢出|取模|半开|不含端点|不包括端点|独立流|双向|重传|窗口/u.test(question)) return null;
  const ranges = [];
  for (const part of question.split(/[，,。！？?；;、：:\n]|(?=然后|接着|随后|而且|但是|然而)/u)) {
    const nums = getMatches(byteRangeSource, part);
    if (!nums.length) continue;
    if (nums.length !== 1 || /[+-]\s*$/u.test(part.slice(0, nums[0].index))) return null;
    const [, firstText, lastText] = nums[0];
    const first = Number(firstText), last = Number(lastText);
    if (first > last || last >= 2 ** 32 || /^0\d/u.test(firstText) || /^0\d/u.test(lastText)) return null;
    const context = part.replace(nums[0][0], '');
    if (/(?:可能|也许|本应|应当|应该|预期|预计|尚不清楚|不确定).{0,10}(?:收到|到达|接收)/u.test(context)) return null;
    const state = notReceived.test(context) ? 'missing' : contiguous.test(context) ? 'contiguous' : received.test(context) ? 'later' : null;
    if (!state || ranges.some(range => range.state === state)) return null;
    ranges.push({state, first, last});
  }
  const base = ranges.find(range => range.state === 'contiguous');
  const later = ranges.find(range => range.state === 'later');
  const missing = ranges.find(range => range.state === 'missing');
  if (!base || !later || base.last + 1 >= later.first || later.last - base.first >= 2 ** 31 || later.last + 1 >= 2 ** 32) return null;
  if (missing && (missing.first !== base.last + 1 || missing.last !== later.first - 1)) return null;
  const rest = question.replace(new RegExp(byteRangeSource, 'gu'), '');
  const alternative = /(?:为[何什]么?|怎么)(?:不是|不(?:回|发|填|给)(?:复|送)?)(?:\s*(?:ACK|确认号))?\s*(\d{1,10})\s*(?:呢)?[?？。]?\s*$/iu.exec(rest);
  if (/\d/u.test(alternative ? rest.slice(0, alternative.index) : rest) || (alternative && Number(alternative[1]) !== later.last + 1)) return null;
  const next = base.last + 1;
  const answer = `应回 ACK ${next}。累计确认号是下一个期望按序收到的字节号；已连续收到 ${base.first}–${base.last}，所以 ${base.last} + 1 = ${next}。` +
    `虽然 ${later.first}–${later.last} 先到，但在 ${next}–${later.first - 1} 仍有缺口，不能跨过它累计确认到 ${later.last + 1}。`;
  return plan(answer, '累计确认号只看连续已收到数据的末尾，下一个期望字节是该末尾的序号加一；先到的后续数据不能填补前面的缺口。', ackQueries, ackGrounded);
}

function ttlFor(question) {
  if (!/\bTTL\b/iu.test(question) || !/\bDNS\b|域名|递归解析/u.test(question)) return null;
  const ttl = /\bTTL\b[^，。；!?？]{0,16}?(?:还剩|剩余(?:为|是)?|为|是|[:=])\s*(\d+(?:\.\d+)?\s*(?:毫秒|秒(?:钟)?|分钟|小时|天|ms\b|s\b))/iu.exec(question);
  if (!ttl || /^(?:\s*(?:或(?:者)?|还是|至|到|[-~～])\s*\d|\s*\d)/u.test(question.slice(ttl.index + ttl[0].length))) return null;
  return plan(null, `题给 TTL 时长是 ${ttl[1]}，保留题给数字与单位，不用教材示例值替换；区分旧缓存到期与后续查询。`, ttlQueries, ttlGrounded);
}

/** Return a local calculation or scoped model hint, or null if outside the supported shapes. */
export function calculationFor(question) {
  if (typeof question !== 'string' || question.length > 1600) return null;
  const normalized = normalizeQuantities(question);
  return subnetFor(normalized) ?? delayFor(normalized) ?? ackFor(normalized) ?? ttlFor(normalized);
}
