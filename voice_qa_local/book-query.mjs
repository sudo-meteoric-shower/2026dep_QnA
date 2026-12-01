import {selectEvidence} from "./book-search.mjs";
import {complementary, focusedCandidates} from "./book-evidence.mjs";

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

const scopePattern = /^\{(\d)\}(?:中的?|里的?|内的?|的|[\p{Script=Han}]{1,8}的)\{(\d)\}(?:字段)?(?:是什么|是啥|什么意思|是什么意思|表示什么|指什么|有什么用)(?:[,，]?(?:使用|用|以)?什么单位)?$/u;
const nameOnlyPattern = /(?:^[^?？!！。；;]*?全称(?:是什么|是啥)?[?？!！。]*$|(?:只|仅)(?:说|答|给)(?:出)?(?:中文)?全称)/u;
const definitionSuffix = /^(?<subject>[\p{L}\p{N}][\p{L}\p{N}\/·-]{1,15}?)(?:是什么|是啥|是什么意思|有何作用|有什么用|的主要(?:作用|用途|功能)是什么)$/u;
const definitionPrefix = /^(?:什么是|何谓|解释一下)(?<subject>[\p{L}\p{N}][\p{L}\p{N}\/·-]{1,15})$/u;
const normalize = question => question.normalize("NFKC").replace(/\s+/g, "")
  .replace(/^请问(?:一下)?|^请/u, "").replace(/[?？!！。]+$/u, "");
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function genericSubject(text) {
  const subject=(text.match(definitionPrefix) || text.match(definitionSuffix))?.groups.subject;
  return subject && !/(?:编号|序列号|登记号|代码|数值|日期|总数|密码|名称|单位)$/u.test(subject) ? subject : null;
}

function focus(term) {
  const [code,name] = term;
  return [code,name,term[2],byNameLength.filter(([,other])=>other!==name && other.includes(name)).map(([,other])=>other)];
}

export function answerGuidance(question) {
  if (nameOnlyPattern.test(question)) return "如果资料给出了全称，只给所问的全称；不补充背景。";
  if (comparisonPattern.test(question) && question.length<=72) {
    return "用一至两句按同一维度写清双方各自的核心职责或机制；资料明确有层级差别时写明。除非问题要求，否则不列参数、例子或背景。";
  }
  const text=normalize(question);
  if (queryPlan(question) || genericSubject(text)) {
    return "用一至两句回答：先说它是什么（有明确层级就写明），再说它处理什么、做什么。分清各对象的职责，不把其他对象的动作归给所问对象。不列背景或例子。";
  }
  return "";
}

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
  const core = normalize(question).toLowerCase().replace(/[?？!！。()（）]/g, "")
    .replace(/[,，]?(?:只|仅)(?:说|答|给)(?:出)?(?:中文)?全称$/u, "");
  if (matches.length === 1) {
    const [code, name] = matches[0];
    const intent = core.replaceAll(code.toLowerCase(), "").replaceAll(name, "");
    if (definitionPattern.test(intent)) return {terms:matches, comparison:false};
  }
  if (matches.length === 2 && question.length <= 72) {
    if (comparisonPattern.test(core)) return {terms:matches, comparison:true};
    const marked = matches.map((term,i)=>({term,i})).sort((a,b)=>b.term[1].length-a.term[1].length)
      .reduce((text,{term:[code,name],i})=>text.replace(new RegExp(`${escape(name)}|(?<![a-z0-9])${escape(code.toLowerCase())}(?![a-z0-9])`,"gu"),`{${i}}`), core);
    const scoped = marked.match(scopePattern);
    if (scoped && scoped[1]!==scoped[2]) return {terms:[matches[Number(scoped[2])]],scope:matches[Number(scoped[1])],comparison:false};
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
  const structured = book.mode === "structured-mixed";
  const expanded = (term,scope) => [scope && asQuery(scope),asQuery(term),"定义 主要作用"].filter(Boolean).join(" ");
  const finish = (results, ...fallbacks) => {
    for (const list of fallbacks) for (const item of list) {
      if (results.length === 3) return results;
      if (!results.some(prior => prior.k.text === item.k.text)) results.push(item);
    }
    return results;
  };
  if (!plan) {
    const text = normalize(question);
    const subject = structured && genericSubject(text);
    if (!subject) return rank(question);
    const original = rank(question,vector,12);
    const isCode = /^[a-z][a-z0-9]{1,11}$/i.test(subject);
    const candidates = focusedCandidates(book.chunks,[original],[isCode ? subject.toUpperCase() : "",isCode ? "" : subject]);
    return finish(complementary(candidates.filter(item=>item.facets.has("role"))),original);
  }
  if (!plan.comparison) {
    const text = expanded(plan.terms[0],plan.scope);
    if (!structured) return rank(text);
    const original = rank(question,vector,12);
    const lexical = rank(text,vector,12);
    const semantic = rank(text,await encode(text),20);
    const nameOnly=nameOnlyPattern.test(question);
    const candidates = focusedCandidates(book.chunks,[semantic,lexical,original],focus(plan.terms[0]),{
      scope:plan.scope && focus(plan.scope),nameOnly,
    });
    const substantive=candidates.filter(item=>nameOnly || item.facets.has("role"));
    return finish(complementary(substantive,3),lexical,original);
  }

  const results = [], supplements = [];
  for (const term of plan.terms) {
    const text = expanded(term);
    const list = rank(text,await encode(text),structured ? 12 : 8);
    const candidates = structured ? focusedCandidates(book.chunks,[list],focus(term)) : [];
    const [first] = complementary(candidates,1,results);
    const best = first || list.find(item => parseTerms(item.k.text).includes(term) && !results.some(r=>r.k.text===item.k.text));
    if (best) results.push(best);
    supplements.push(...candidates);
  }
  const extra = complementary(supplements,1,results);
  return finish(results,extra,rank(plan.terms.map(asQuery).join(" ")));
}
