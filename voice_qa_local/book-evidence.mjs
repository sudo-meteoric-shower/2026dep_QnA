// 在已召回的教材片段和同页邻块中找直接证据；不写入答案，也不改变原文和引用。
const compact = text => text.normalize("NFKC").replace(/\s+/g, "");
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const role = /(?:主要|核心)(?:作用|功能|职责|用途)|用于|用来|负责|提供|指(?:示|的是)|表示|实现|采用|检测|反馈|(?:相互|之间)交换|(?:地址|分组).{0,12}转发/u;
const leadingPredicate = /^(?:\([^)]{1,90}\))?(?:协议|技术|字段|算法)?(?:的(?:主要|核心|基本)?(?:作用|功能|职责|用途)(?:在于|是|包括)?|是|属于|用于|用来|负责|提供|给出|指示|表示|指的是|采用|实现|通过)/u;
const kind = /(?:\p{Script=Han}{1,8}层|端到端|协议|算法|机制|字段|方式)/u;
const layer = /(?:物理|数据链路|网络|网际|运输|传输|会话|表示|应用)层/u;
const nature = /面向连接|无连接|可靠|尽力而为|(?:不)?(?:保证|支持)|(?:必须|不能|无需)|单位|(?:\(|（)(?:秒|毫秒|比特|字节)(?:\)|）)/u;
const actions = /标识|寻址|转发|封装|校验|检测|映射|缓存|解析|分配|交换|反馈|同步/gu;
const follow = /^(?:[，、\s]*|(?:(?:这个|该|上述|这种|这些|其|它|此)\p{Script=Han}{0,8}))(?:是|也|还|采用|用于|支持|提供|负责|通过|可|允许|具有)/u;

function matcher([code, name, , longerNames=[]]) {
  const ascii = code && new RegExp(`(?:^|[^a-z0-9/_-])(${[...code].map(escape).join("\\s*")})(?![a-z0-9/_-])`, "gi");
  return text => {
    const normalized = text.normalize("NFKC");
    const stripped = longerNames.reduce((value, other) => value.replaceAll(other, spaces(other)), compact(normalized));
    const nameAt=name ? stripped.indexOf(name) : -1;
    const codes=ascii ? [...normalized.matchAll(ascii)] : [];
    const nameTail=nameAt>=0 ? stripped.slice(nameAt+name.length) : "";
    const nearName=nameAt>=0 && layer.test(stripped.slice(Math.max(0,nameAt-16),nameAt+name.length+16));
    return {name:nameAt>=0,code:codes.length>0,layer:nearName || codes.some(m=>
      layer.test(compact(normalized.slice(Math.max(0,m.index-22),m.index+m[0].length+22)))),
      direct:leadingPredicate.test(nameTail)||codes.some(m=>leadingPredicate.test(compact(normalized.slice(m.index+m[0].length))))};
  };
}

const spaces = name => " ".repeat(name.length);
const has = flags => flags.code || flags.name;
function pageGap(a, b) {
  if (a?.chapter == null || a.chapter !== b?.chapter || !a.pdf || !b.pdf) return Infinity;
  return Math.max(0,a.pdf[0]-b.pdf[1],b.pdf[0]-a.pdf[1]);
}

function qualities(text, match, scopeMatch, inheritedScope, continuation, nameOnly) {
  const presence = match(text);
  const inScope = scopeMatch && has(scopeMatch(text));
  if (scopeMatch && !inScope && !inheritedScope) return null;
  if (!has(presence) && !continuation) return null;

  const clauses = text.split(/(?<=[。！？；\n])/u);
  const facets = new Set();
  let alias = false;
  for (const [i, clause] of clauses.entries()) {
    const value = compact(clause);
    if (!value || /[?？]$/.test(value)) continue;
    const mention = match(clause);
    const direct = has(mention) || (i === 0 && continuation && follow.test(value));
    if (!direct) continue;
    if (mention.name) facets.add("identity");
    if (mention.name && mention.code) alias = true;
    if (mention.layer) facets.add("layer");
    if (kind.test(value) && (role.test(value) || /是|属于|称为/u.test(value))) facets.add("category");
    if (role.test(value)) facets.add("role");
    if (mention.direct && role.test(value)) {
      facets.add("directRole");
      for (const [action] of value.matchAll(actions)) facets.add(`action:${action}`);
    }
    if (nature.test(value)) facets.add("nature");
  }
  const questions = (text.match(/[?？]/g) || []).length;
  const strength = nameOnly
    ? Number(presence.name) * 3 + Number(alias) * 2
    : Number(facets.has("role"))*2 + Number(facets.has("directRole"))*2 + Number(facets.has("category")) +
      Number(facets.has("nature")) + Number(presence.name) + Number(alias)*.5;
  if (!has(presence) && (!facets.has("role") || !continuation)) return null;
  return {facets, alias, strength:strength + Number(Boolean(inScope)) - Math.min(3, questions) - Number(!has(presence))};
}

export function focusedCandidates(chunks, lists, focus, {scope, nameOnly=false}={}) {
  const match=matcher(focus), scopeMatch=scope && matcher(scope);
  const pool=new Map();
  function add(item, prior, flags={}) {
    const details=qualities(item.k.text, match, scopeMatch, flags.inheritedScope, flags.continuation, nameOnly);
    if (!details || (flags.requireDirect && !details.facets.has("directRole"))) return;
    const priority=details.strength + prior;
    if (!pool.has(item.k) || pool.get(item.k).priority < priority) {
      pool.set(item.k,{...item,...details,priority});
    }
  }
  function addNeighbors(k,prior) {
    if (nameOnly || chunks[k.id]!==k) return;
    const mainTopic=has(match(k.text));
    const mainScope=scopeMatch && has(scopeMatch(k.text));
    if (!mainTopic && !mainScope) return;
    // 同页相邻段可承接上文；跨一页或隔段时必须直接说明该术语，不继承语境。
    for (const offset of [-1,1,-2,2,-3,3,-4,4]) {
      const next=chunks[k.id+offset], gap=pageGap(k,next);
      const immediate=Math.abs(offset)===1 && gap===0;
      if (gap>1 || (!immediate && (scopeMatch || !mainTopic))) continue;
      add({k:next,score:null}, prior*(immediate ? .45 : .25), {
        inheritedScope:immediate && mainScope,
        continuation:immediate && mainTopic && offset>0 && follow.test(compact(next.text)),
        requireDirect:!immediate,
      });
    }
  }
  for (const [listIndex, list] of lists.entries()) {
    for (const [rank, item] of list.entries()) {
      const prior=(listIndex===0 ? 1.35 : 1) / (1+rank*.18);
      add(item,prior);
      if (rank<4) addNeighbors(item.k,prior);
    }
  }
  // 用同时写出全称和缩写的正文定位主题。只作加权，不把证据锁死在单页。
  const anchor=[...pool.values()].filter(item=>item.alias && item.facets.has("role") && item.k.chapter!=null)
    .sort((a,b)=>b.priority-a.priority)[0];
  if (anchor && !scopeMatch && !nameOnly) {
    addNeighbors(anchor.k,1.35);
    for (const item of pool.values()) if (pageGap(anchor.k,item.k)<=1) item.priority+=2.5;
  }
  return [...pool.values()].filter(item=>item.strength>0).sort((a,b)=>b.priority-a.priority);
}

// 第二段优先补足第一段没有提供的信息；低质量候选交给原排序回退。
export function complementary(candidates, limit=2, exclude=[]) {
  const selected=[];
  const seen=new Set(exclude.map(item=>item.k.text));
  const covered=new Set();
  while (selected.length<limit) {
    const eligible=candidates.filter(item=>!seen.has(item.k.text));
    const priority=item=>item.priority + Math.min(3,[...item.facets].filter(f=>!covered.has(f)).length)*.6 +
      (selected.length && !covered.has("layer") && item.facets.has("layer") ? 2 : 0);
    const next=eligible.reduce((best,item)=>!best || priority(item)>priority(best)?item:best,null);
    if (!next) break;
    selected.push({k:next.k,score:next.score});
    next.facets.forEach(facet=>covered.add(facet));
    seen.add(next.k.text);
  }
  return selected;
}
