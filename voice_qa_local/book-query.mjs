import {selectEvidence} from "./book-search.mjs";

// 《计算机网络教程》第 2 版中核对过的用词，末列为 PDF 物理页。
export const networkTerms = [
  ["BGP", "边界网关协议", 228],
  ["CRC", "循环冗余码", 96],
  ["DHCP", "动态主机配置协议", 199],
  ["DNS", "域名服务", 302],
  ["FTP", "文件传送", 320],
  ["HDLC", "高级数据链路控制", 115],
  ["HTTP", "超文本传送协议", 323],
  ["IP", "网际协议", 184],
  ["MPLS", "多协议标签交换", 426],
  ["NAPT", "基于端口的网络地址转换", 206],
  ["NAT", "网络地址转换", 205],
  ["OSPF", "开放最短路径优先", 216],
  ["QoS", "服务质量", 408],
  ["RIP", "路由信息协议", 223],
  ["RTCP", "实时传输控制协议", 296],
  ["SMTP", "简单邮件传送协议", 311],
  ["SNMP", "简单网络管理协议", 397],
  ["TCP", "传输控制协议", 269],
  ["TTL", "生命期", 305],
  ["UDP", "用户数据报协议", 291],
  ["VLAN", "虚拟局域网", 181],
  ["ARP", "地址解析协议", 197],
];

const acronymPattern = /[A-Za-z][A-Za-z0-9]*(?:[/.-][A-Za-z0-9]+)*/g;
const byNameLength = [...networkTerms].sort((a,b) => b[1].length - a[1].length);
const definitionPattern = /^(?:(?:什么是|何谓|解释一下|解释|介绍一下|介绍|定义|是什么|是啥|是什么意思|什么意思|啥意思|有何作用|有什么用|有什么作用|有什么功能)|(?:的)?(?:中文)?(?:含义|定义|全称|主要作用|作用|主要功能|功能|主要用途|用途)(?:是什么|是啥)?|(?:是什么|是啥)(?:协议|技术|概念))$/u;
const comparisonPattern = /区别|差别|差异|异同|差在|对比|比较|一样吗|分别(?:是什么|在哪|属于|有什么|负责|用来)/u;

function parseTerms(text) {
  const normalized = text.normalize("NFKC");
  const codes = new Set((normalized.match(acronymPattern) || []).map(code => code.toUpperCase()));
  let fullNames = normalized.replace(/\s+/g, "");
  for (const [code, name] of byNameLength) {
    if (!fullNames.includes(name)) continue;
    codes.add(code.toUpperCase());
    fullNames = fullNames.replaceAll(name, " ");
  }
  return networkTerms.filter(([code]) => codes.has(code.toUpperCase()));
}

export function queryPlan(question) {
  const matches = parseTerms(question);
  const core = question.normalize("NFKC").toLowerCase()
    .replace(/[\s?？!！。()（）]/g, "").replace(/^请问(?:一下)?|^请/, "");
  if (matches.length === 1) {
    const [code, name] = matches[0];
    const intent = core.replaceAll(code.toLowerCase(), "").replaceAll(name, "");
    if (definitionPattern.test(intent)) return {terms:matches, comparison:false};
  }
  if (matches.length === 2 && question.length <= 72 && comparisonPattern.test(core)) {
    return {terms:matches, comparison:true};
  }
  return null;
}

function asQuery([code, name]) {
  return code + " " + name;
}

export async function retrieve(book, question, vector, encode) {
  const mixed = book.mode.endsWith("-mixed");
  const rank = (text, embedding=vector, limit=3) => selectEvidence(book.chunks, book.index, text, embedding, mixed, limit);
  const plan = mixed && queryPlan(question);
  if (!plan) return rank(question);
  if (!plan.comparison) {
    return rank(asQuery(plan.terms[0]) + " 定义 主要作用");
  }

  const results = [];
  for (const term of plan.terms) {
    const text = asQuery(term) + " 定义 主要作用";
    const list = rank(text, await encode(text), 8);
    const first = list.find(item => parseTerms(item.k.text).includes(term));
    if (first && !results.some(item => item.k.text === first.k.text)) results.push(first);
  }
  const common = rank(plan.terms.map(asQuery).join(" "));
  for (const item of common) {
    if (results.length === 3) break;
    if (!results.some(prior => prior.k.text === item.k.text)) results.push(item);
  }
  return results;
}
