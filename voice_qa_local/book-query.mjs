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
const definitionPattern = /^(?:(?:什么是|何谓|解释一下|解释|介绍一下|介绍|定义|是什么|是啥|是什么意思|什么意思|啥意思|有何作用|有什么用|有什么作用|有什么功能|能做什么|可以做什么|用来做什么)|(?:的)?(?:中文)?(?:含义|定义|全称|主要作用|作用|主要功能|功能|主要用途|用途)(?:是什么|是啥)?|(?:是什么|是啥)(?:协议|技术|概念))$/u;
const comparisonPattern = /区别|差别|差异|异同|差在|对比|比较|一样吗|分别(?:是什么|在哪|属于|有什么|负责|用来)/u;
const relationshipPattern = /关系|联系(?!人|方式|地址)|关联|配合|协作|协同|依靠|依赖|依托|借助|基于|相互作用|谁靠谁|靠(?:的是|不靠)?(?:\{\d\}|谁|什么)|通过\{\d\}|(?:对|为)\{\d\}(?:起|有|提供)|(?:如何|怎么|怎样).{0,18}(?:为\{\d\}提供|封装|承载|交付|交给|使用|利用)/u;
// A slash is normally part of the architecture name; split it only with an explicit pair marker.
const explicitSlashPair = /([a-z][a-z0-9]*)\s*\/\s*([a-z][a-z0-9]*)(?=\s*[,:(]?\s*(?:(?:这|那)?[两二2俩](?:个|种|项)?(?:协议|术语|概念|技术|者)|之间))/giu;

const scopePattern = /^\{(\d)\}(?:中的?|里的?|内的?|的|[\p{Script=Han}]{1,8}的)\{(\d)\}(?:字段)?(?<intent>[^,，]+?)(?:[,，]?(?:使用|用|以)?什么单位)?$/u;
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

export function answerGuidance(question, options) {
  if (nameOnlyPattern.test(question)) return "如果资料给出了全称，只给所问的全称；不补充背景。";
  if (comparisonPattern.test(question) && question.length<=72) {
    return "用一至两句按同一维度写清双方各自的核心职责或机制；资料明确有层级差别时写明。除非问题要求，否则不列参数、例子或背景。";
  }
  const plan=queryPlan(question,options);
  if (plan?.relationship) {
    if (/(?:怎么|如何|怎样).{0,24}(?:发到|送到|发往|传到|发送|传送|送达|到达|交给)/u.test(question)) {
      return "用两三句回答两者如何配合或依赖：谁把什么交给谁、各自完成什么。只说所问的两者，不抄图号、例子或旁支协议。仅并列提及不能证明有关系。";
    }
    return "先回答两者如何配合或依赖，再用资料支持的职责补充说明。写清动作由哪一方完成；没有相互作用的依据就不把并列提及当作关系。";
  }
  const text=normalize(question);
  if (plan || genericSubject(text)) {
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

function markTerms(core, matches) {
  return matches.map((term,i)=>({term,i})).sort((a,b)=>b.term[1].length-a.term[1].length)
    .reduce((text,{term:[code,name],i})=>text.replace(new RegExp(`${escape(name)}|(?<![a-z0-9])${escape(code.toLowerCase())}(?![a-z0-9])`,"gu"),`{${i}}`), core);
}

export function queryPlan(question, {relationships=false}={}) {
  const matches = parseTerms(question);
  const core = normalize(question).toLowerCase().replace(/[?？!！。()（）]/g, "")
    .replace(/[,，]?(?:只|仅)(?:说|答|给)(?:出)?(?:中文)?全称$/u, "");
  if (matches.length === 1) {
    const [code, name] = matches[0];
    const intent = core.replaceAll(code.toLowerCase(), "").replaceAll(name, "");
    const facets = normalize(question).toLowerCase().split(/[?？。！!，,；;]+/u).filter(Boolean);
    const hasDefinitionDetails = facets.length > 1
      && definitionPattern.test(facets[0].replaceAll(code.toLowerCase(), "").replaceAll(name, ""))
      && facets.slice(1).every(part => /^(?:它|其|该协议)?(?:属于哪一?层|在哪一?层|(?:主要)?做什么|(?:主要)?负责什么|有什么作用)$/u.test(part));
    if (definitionPattern.test(intent) || hasDefinitionDetails) return {terms:matches, comparison:false};
  }
  if (matches.length === 2 && question.length <= 72) {
    if (comparisonPattern.test(core)) return {terms:matches, comparison:true};
    const scoped = markTerms(core,matches).match(scopePattern);
    if (scoped && scoped[1]!==scoped[2] && (definitionPattern.test(scoped.groups.intent) || /^(?:表示什么|指什么)$/u.test(scoped.groups.intent))) return {terms:[matches[Number(scoped[2])]],scope:matches[Number(scoped[1])],comparison:false};
  }
  if (relationships && question.length <= 72 && !comparisonPattern.test(core)) {
    const separated = question.normalize("NFKC").replace(explicitSlashPair,"$1 和 $2");
    const pair = separated === question ? matches : parseTerms(separated);
    if (pair.length === 2 && relationshipPattern.test(markTerms(normalize(separated).toLowerCase(),pair))) {
      return {terms:pair, comparison:false, relationship:true};
    }
  }
  return null;
}

function asQuery([code, name]) {
  return code + " " + name;
}

const maxLinkGap = 80;
const encapsulates = /(?:封装(?:在|到|进|于|成|为|了)?|装入|嵌入)(?:了|在|到|内部的|底层的)*$/u;
const handoff = /(?:交(?:由|给|付给?)|传(?:递)?给|送给|转交给?|递交给|承载|携带|调用)(?:了|给|在|到|内部的|底层的|上层的|上面的|下面的|下层的)*$/u;
const dependency = /(?:依靠|依赖|依托|借助|基于|运行在|建立在|使用|利用|实现的)(?:了|底层的|上层的|下层的)?$/u;
const provides = /^(?:协议|层|模块)?(?:直接)?(?:提供|传送|转发|传递|运送|封装|交付|负责)/u;
const joint = /^(?:协议|层|模块)?(?:和|与|及|跟|同)$/u;
const cooperation = /^(?:协议|层|模块)?(?:之间)?(?:(?:两者|二者)?(?:相互配合|互相协作|相互依赖|相互独立|共同完成|协同工作)|(?:是|构成|存在)(?:上下层|依赖|封装|互补)(?:的)?关系)/u;

function linkStrength(bridge, tail) {
  const clause = !/[,、:]/u.test(bridge);
  if (clause) {
    if (encapsulates.test(bridge)) return 11;
    if (handoff.test(bridge)) return 10;
    if (dependency.test(bridge)) return 9;
    if (/(?:查找|寻找|查询|解析|映射|获取)(?:目标|目的|对应的)?$/u.test(bridge) && /^(?:地址|标识|端口|名称|记录)/u.test(tail)) return 9;
    if (/(?:在|位于|运行于)$/u.test(bridge) && /^(?:协议|层)?(?:的)?(?:之?[上下](?:运行|传输|工作)?|中传输)/u.test(tail)) return 9;
    if (/(?:由|把|将)$/u.test(bridge) && /^(?:协议|层|模块|报文段|报文|分组)?(?:来)?(?:提供|发往|转发|封装|交付|负责)/u.test(tail)) return 9;
    if (joint.test(bridge) && cooperation.test(tail)) return 8;
  }
  // E.g. "协议 (别名)，它为另一协议提供……". Do not inherit a comma clause with a new subject.
  if ((clause && /[为给向]$/u.test(bridge) || /,(?:它|该(?:层|协议)|其)[为给向]$/u.test(bridge)) && provides.test(tail)) return 9;
  if (/不(?:可靠|保证).{0,35},(?:因此|所以|因而|从而)$/u.test(bridge) && /重传|确认|顺序号|可靠/u.test(tail)) return 6;
  return 0;
}

function relationshipEvidence(chunks, pair, ranked) {
  const code = ([name]) => [...name].map(escape).join("\\s*");
  const [left,right] = pair.map(code);
  const boundary = pattern=>`(?<![a-z0-9_-])(?:${pattern})(?![a-z0-9_-])`;
  const suite = new RegExp(boundary(`${left}\\s*/\\s*${right}|${right}\\s*/\\s*${left}`),"giu");
  const names = pair.map(term=>term[1]);
  const aliases = new RegExp([0,1].sort((a,b)=>names[b].length-names[a].length).map(i=>
    `(?<term${i}>${escape(names[i])}|${boundary(code(pair[i]))})`).join("|"),"giu");
  const longerNames = new Set(pair.flatMap(term=>focus(term)[3]).filter(name=>!names.includes(name)));
  const mask = text=>" ".repeat(text.length);
  const prior = new Map();
  for (const item of ranked) if (!prior.has(item.k)) prior.set(item.k,{item,i:prior.size});
  const candidates=[];
  for (const k of chunks) {
    let text=k.text.normalize("NFKC").replace(suite,mask);
    for (const other of longerNames) text=text.replaceAll(other,mask(other.length));
    let strength=0;
    for (const sentence of text.split(/(?<=[。;!?\n])/u)) {
      if (sentence.trimEnd().endsWith("?")) continue;
      const mentions=[...sentence.matchAll(aliases)];
      for (const [i,before] of mentions.entries()) {
        const start=before.index+before[0].length;
        for (let j=i+1;j<mentions.length;j++) {
          const after=mentions[j];
          if (after.index-start>maxLinkGap) break;
          if (Boolean(before.groups.term0) === Boolean(after.groups.term0)) continue;
          const bridge=sentence.slice(start,after.index).replace(/\s+/gu,"");
          const end=after.index+after[0].length;
          const tail=sentence.slice(end,end+55).replace(/\s+/gu,"").split(/[,;。]/u,1)[0];
          strength=Math.max(strength,linkStrength(bridge,tail));
        }
      }
    }
    if (strength) candidates.push({k,strength});
  }
  candidates.sort((a,b)=>b.strength-a.strength || (prior.get(a.k)?.i ?? prior.size)-(prior.get(b.k)?.i ?? prior.size));
  return candidates.map(({k})=>prior.get(k)?.item || {k,score:null});
}

export async function retrieve(book, question, vector, encode, options={}) {
  const mixed = book.mode.endsWith("-mixed");
  const rank = (text, embedding=vector, limit=3) => selectEvidence(book.chunks, book.index, text, embedding, mixed, limit);
  const relation = options.relationships && queryPlan(options.relationshipQuestion ?? question,options);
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
  const parts = question.trim().split(/[？?]+/u).map(part=>part.trim()).filter(Boolean);
  if (structured && (options.relationshipQuestion ?? question) === question &&
      parts.length === 2 && parts.every(part=>part.length >= 6) && !plan && !relation) {
    const lists = [];
    for (const part of parts) {
      lists.push(await retrieve(book,part,await encode(part),encode,{...options,relationshipQuestion:part}));
    }
    return finish([],lists.flatMap(list=>list.slice(0,1)),rank(question,vector,3),...lists);
  }
  if (relation?.relationship) {
    // Reuse the original embedding: lexical expansion and the direct-link scan need no extra model call.
    const original = rank(question,vector,12);
    const paired = rank(relation.terms.map(asQuery).join(" "),vector,20);
    const links = relationshipEvidence(book.chunks,relation.terms,[...paired,...original]);
    const results = links.slice(0,1);
    for (const term of relation.terms) {
      const candidates = focusedCandidates(book.chunks,[rank(expanded(term),vector,12),paired,original],focus(term));
      const substantive = candidates.filter(item=>item.facets.has("role") || item.facets.has("category"));
      results.push(...complementary(substantive,1,results));
    }
    return finish(results,links,paired,original);
  }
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
