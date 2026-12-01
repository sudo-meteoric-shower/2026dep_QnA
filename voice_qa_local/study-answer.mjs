// 本机学习问答的短答清洗、追问和教材补证；不改变课程原版 WASM 链路。
export function cleanStudyAnswer(raw, finishReason) {
  let text=String(raw ?? "")
    .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "")
    .replace(/<\/?think>|<\|[^<>\n]*?\|>|\/no_think|\/think/g, "")
    .replace(/\r\n?/g,"\n")
    .replace(/^[ \t]*```[^\n]*$/gm, "")
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/\*\*/g, "").replace(/`([^`\n]+)`/g,"$1").trim();
  const lines=text.split("\n");
  // 只折叠完全相同且连续的正文行。句内的点、数字、等号和单位始终原样保留。
  text=lines.filter((line,i)=>!i || !line.trim() || line.trim()!==lines[i-1].trim())
    .join("\n").replace(/\n{3,}/g,"\n\n").trim();
  if (text && finishReason==="length") text+="\n（本次回答未写完）";
  return text;
}

export function followUpContext(question, previous) {
  const q=String(question).trim();
  if (!previous || previous.length>260 || q.length>170) return "";
  const reference=/上一(?:题|问|轮)|刚才(?:的|那个|说的)|前面(?:的|那个|说的)|上面那个/u;
  const elliptical=/^(?:那(?:么|如果|要是|换成|改成)?|如果|要是|所以).{0,16}(?:它|这个|那个|这种|还剩|同样|换成|改成)/u;
  return reference.test(q) || elliptical.test(q) ? previous : "";
}

const scopeDns=/(?:DNS|域名解析)/i;
const cacheDns=/TTL|缓存|旧(?:地址|记录)|新地址/i;

export function studyPlan(question, context="") {
  const lookup=(query,...checks)=>({query,match:text=>checks.every(pattern=>pattern.test(text))});
  const q=question.normalize("NFKC");
  const topic=context ? `${context}\n${q}` : q;
  if (scopeDns.test(topic) && cacheDns.test(topic) && (/\d+\s*秒|刚改|保证|还剩|旧\s*(?:IP|记录|地址)|当前.*多少/i.test(q) || context)) {
    const partial=/当前.*多少|当前.*几条|没有给/u.test(q);
    return {guide:partial ? "分开说明缓存原理和无法从教材得知的实时值；不猜具体数量。" :
      "用一小段、最多三句：先答现象或结论，再分清到期前可用旧缓存、到期后需等新查询（不是主动推送）。不分标题，不重复或换算秒数。",
      lookups:[lookup("DNS 缓存 生命期 过后 删除 缓存记录",/缓存/,/生命期过后|缓存记录删除/),
        lookup("DNS 收到解析请求 本地不能解析 缓存 递归查询",/解析请求/,/不能解析|不能命中|递归查找/)]};
  }
  if (/确认号|累计确认|\bACK\b/i.test(q) && /TCP|乱序|字节/i.test(q) && /乱序|累计|先收到|期望/u.test(q)) {
    return {guide:"先给应回的 ACK，再指出连续接收的边界和缺口。累计确认号不等于是否能接收或缓存后续字节。",
      lookups:[lookup("TCP 报文段 确认号 确认是累加的 下一个期望接收的字节",/确认/,/期望接收的字节|之前的数据已可靠收到/)]};
  }
  if (/接收(?:方)?窗口/u.test(q) && /拥塞窗口|网络.*拥塞/u.test(q)) {
    return {guide:"最多三句。零窗口先讲能否继续发新应用数据及接收缓冲的原因；拥塞窗口再讲网络侧限制。只讨论正常发新数据，不展开探测报文。",
      lookups:[lookup("TCP 接收窗口大小可以为 0 没有空闲的缓冲区 发送实体",/接收窗口/,/没有空闲的缓冲区|窗口为\s*[0零].{0,16}继续发送/),
        lookup("TCP 拥塞窗口 发送 速率 拥塞控制",/拥塞窗口/,/发送窗口|限制|减小|增加/)]};
  }
  if (/TCP/i.test(q) && /UDP/i.test(q) && /选|语音|转账|不保证/u.test(q)) {
    return {guide:"一段两三句：先给各自选择和依据，再写 UDP 不保证送达或有序。区别可靠交付和底层丢包，不能说 TCP 从不重传或 UDP 一定低延迟。不抄引文。",
      lookups:[lookup("UDP 无连接 不可靠的运输协议 丢失 失序 端到端 数据报",/\bUDP\b/i,/无连接/,/丢失|失序|不可靠/)]};
  }
  if (/CRC/i.test(q) && /余数|漏检/u.test(q) && /绝对|证明|一定|非零/u.test(q)) {
    return {guide:"直接回答能否证明，分别用一句说明零和非零的含义，加一句说明例外。不抄公式或引文。",lookups:[]};
  }
  if (/ARP/i.test(q) && /请求/u.test(q) && /响应|怎么回/u.test(q)) {
    return {guide:"用一小段写 A 查、B 回、A 发及广播/单播的理由。注意区分响应发给谁与响应携带谁的 MAC。先答动作和理由，不重复题面、不写标题或编号字段。",lookups:[]};
  }
  if (/子网/u.test(q) && /(?:ARP|MAC|网关)/i.test(q)) {
    return {guide:"先给两端的子网和一个判断步骤，再分别写下一跳MAC对应谁、IP目的地址是谁。简短，不抄题。",lookups:[]};
  }
  return {guide:"",lookups:[]};
}

export async function supplementEvidence(ranked, lookups, rank) {
  if (!lookups.length) return ranked;
  const out=[];
  const add=row=>{if(row && !out.some(other=>other.k.text===row.k.text)) out.push(row);};
  for (const {query,match} of lookups.slice(0,2)) {
    const rows=await rank(query);
    const satisfies=row=>row.k.pdf && (!match || match(row.k.text));
    const preferred=rows.find(row=>satisfies(row) && !out.some(other=>other.k.text===row.k.text));
    add(preferred);
  }
  for (const row of ranked) {
    if (out.length===3) break;
    add(row);
  }
  return out;
}
