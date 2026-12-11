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

const nextStepPattern=/^(?<stage>.{0,28}?)(?:接下来|下一步|然后|之后|以后|后面)(?:呢|是什么|怎么办|该?(?:怎么|如何)做|应该做什么|做什么|干什么|怎么用|有什么用|该怎么办)?$/u;
const nextStepParts=q=>q.normalize("NFKC").replace(/\s+/g,"").replace(/[?？。！!]+$/u,"")
  .replace(/^(?:请问|那(?:么)?)/u,"").match(nextStepPattern)?.groups;

function sharesTopic(stage, previous) {
  const normalized=previous.normalize("NFKC").replace(/\s+/g,"").toLowerCase();
  if (!stage || /^(?:这|那|这一步|到这里)$/u.test(stage)) return true;
  const topic=stage.replace(/^(?:已(?:经)?|如果|先|在)?(?:获取|获得|得到|拿到|求出|算出|确认|完成|做完|读完|知道|发现)/u,"");
  if (topic.length<2) return false;
  const terms=topic.toLowerCase().match(/\p{Script=Han}{2,}|[a-z][a-z0-9]+/gu)||[];
  const priorCodes=new Set(normalized.match(/[a-z][a-z0-9]+/gu)||[]);
  return terms.some(term=>{
    if (/^[a-z]/u.test(term)) return priorCodes.has(term);
    const chars=Array.from(term);
    return chars.slice(0,-1).some((c,i)=>normalized.includes(c+chars[i+1]));
  });
}

const handshakeTopic=text=>/三次握手|TCP.{0,12}(?:建连|建立连接|连接建立)/iu.test(text);
function handshakeStep(text) {
  if (/两军|拜占庭|四次挥手|连接释放|断开连接|DNS|DHCP|TLS|HTTP|付款|订单/iu.test(text)) return false;
  const step=/(?:最后|前[两二2]|第[一二三123])(?:一)?(?:次|步|个|条|轮)/u;
  return step.test(text) && /确认|握手|报文|ACK|SYN/iu.test(text);
}

export function followUpContext(question, previous) {
  const q=String(question).trim();
  if (!previous || previous.length>260 || q.length>170) return "";
  const reference=/上一(?:题|问|轮)|刚才(?:的|那个|说的)|前面(?:的|那个|说的)|上面那个/u;
  const elliptical=/^(?:那(?:么|如果|要是|换成|改成)?|如果|要是|所以).{0,16}(?:它|这个|那个|这种|还剩|同样|换成|改成)/u;
  const next=nextStepParts(q);
  return (handshakeTopic(previous) && handshakeStep(q)) || reference.test(q) || elliptical.test(q) || (next && sharesTopic(next.stage,previous)) ? previous : "";
}

export function mechanismGuidance(question) {
  const process = /(?:如何|怎么|怎样)(?:调整|调节|变化|工作|运行|运作|完成|建立|协作|配合)|(?:工作原理|工作过程|运行机制|经历哪些阶段)/u;
  if (!process.test(question)) return "";
  return "只输出一个短段落，共不超过三句，写完即停。按顺序概括通常的步骤、切换条件和触发异常时的处理；每阶段只写一个动作。只答基本过程。同一段只讲基本算法的触发条件，省略特定版本的扩展处理，不举例、不列数列、不再重复解释。";
}

const scopeDns=/(?:DNS|域名解析)/i;
const cacheDns=/TTL|缓存|旧(?:地址|记录)|新地址/i;

export function studyPlan(question, context="") {
  const lookup=(query,...checks)=>({query,match:text=>checks.every(pattern=>pattern.test(text))});
  const q=question.normalize("NFKC");
  const topic=context ? `${context}\n${q}` : q;
  const next=nextStepParts(q);
  if (handshakeTopic(topic) && handshakeStep(q)) {
    const reason=/为什么|为何|何必|作用|说明|必要|省略|还需要/u.test(q);
    return {guide:reason ? "直接从第一步开始，只写三句，不另写总括句。分别以客户端、服务端、客户端为主语说明每步报文。ACK 只能让接收它的一方知道哪次发送已被收到，不能防止丢包。区分发出自己的初始序号与收到对方对它的确认。解释第三步的必要性时，只说明服务端需要哪份回执；不要把第二步写成双方均已得到回执。不要推测序号数值。" :
      "只答问到的那个报文，由谁发送、谁接收、是什么标志。用一句话。没有问确认号数值或其他阶段就不要附加。",
      lookups:[lookup("TCP 连接建立 客户方首先发送 服务方选择初始顺序号 SYN 和 ACK 确认号 确认对方的初始顺序号",/客户方首先/,/服务方/,/确认对方的初始顺序号/),
        lookup("最后客户方发送 确认对方的初始顺序号 服务方在收到这个确认之后 连接建立",/最后客户方/,/服务方在收到这个确认/)]};
  }
  if (mechanismGuidance(q) && /TCP/i.test(q) && /三次握手|建立连接|连接建立|建连/u.test(q)) {
    return {guide:"用三句按先后顺序说明正常建连时每次由谁发送、携带什么标志。资料未提到的细节省略。",lookups:[
      lookup("TCP 连接建立 三次握手 SYN 标志 客户方 服务方 确认 初始顺序号",/SYN/i,/ACK/i,/客户方|服务方/),
      lookup("客户方最后 确认 ACK 段 服务方 收到 建立连接",/ACK/i,/最后|这个确认/)]};
  }
  if (mechanismGuidance(q) && /选择重传/u.test(q)) {
    return {guide:"按发送方与接收方分别写一句，明确谁重发、谁暂存、何时按序交付。不要复述示例中的帧号。",lookups:[
      lookup("选择重传 接收方 缓冲区 暂存 未按正确顺序接收 帧",/选择重传/,/接收方/,/缓冲区/),
      lookup("选择重传 反向确认 要求发送方 重新传送 出错帧",/选择重传/,/反向确认|重新传送/)]};
  }
  if (next && /子网(?:地址|掩码)|网络(?:地址|号)|网段/u.test(topic)) {
    return {guide:"从已经得到网络地址这一步继续，不重算、不抄样例。若用途未确定，用两句话分开：判断目的地址是否本网时把本接口的掩码分别和本机、目的 IP 按位与，再比较网络号；地址规划时从主机位求广播地址和可用范围。只讲证据支持的用途。",
      lookups:[lookup("IP 子网广播地址 主机部分全 1 可供主机使用的地址 网络地址 按位与",/广播地址/,/主机.{0,9}全\s*1/,/可供主机使用|可用主机/),
        lookup("IP 子网 网络号 直接连接 链路 缺省路由器 转发",/直接连接|直接相连/,/路由器|转发/)]};
  }
  if (scopeDns.test(topic) && cacheDns.test(topic) && (/\d+\s*秒|刚改|保证|还剩|旧\s*(?:IP|记录|地址)|当前.*多少|TTL.{0,8}(?:作用|意义|用途)/i.test(q) || context)) {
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
    const zero=/接收(?:方)?窗口(?:大小)?\s*(?:等于|降到|降为|变为|为|是|=)\s*[零0]|零窗口/u.test(q);
    return {guide:zero ? "最多三句。先讲题设的接收窗口及缓冲原因，再讲拥塞窗口的网络侧限制。" :
      "最多三句，分别说明每种窗口由谁维护、反映谁的限制，以及两者如何共同约束发送。有大小关系时指出哪个限制发送。准确区分上限和严格小于，保留题设给定的条件，不假设窗口数值。",
      lookups:[zero ? lookup("TCP 接收窗口大小可以为 0 没有空闲的缓冲区 发送实体",/接收窗口/,/没有空闲的缓冲区|窗口为\s*[0零].{0,16}继续发送/) :
        lookup("TCP 发送窗口 接收窗口和拥塞窗口中的较小值 最小值",/拥塞窗口/,/接收窗口/,/较小|最小|取小|不能超过/),
        lookup("TCP 拥塞窗口 发送 速率 拥塞控制",/拥塞窗口/,/发送窗口|限制|减小|增加/)]};
  }
  if (/TCP/i.test(q) && /UDP/i.test(q) && /选|语音|转账|不保证/u.test(q)) {
    return {guide:"一段两三句：先给各自选择和依据，再写 UDP 不保证送达或有序。区别可靠交付和底层丢包，不能说 TCP 从不重传或 UDP 一定低延迟。不抄引文。",
      lookups:[lookup("UDP 无连接 不可靠的运输协议 丢失 失序 端到端 数据报",/\bUDP\b/i,/无连接/,/丢失|失序|不可靠/)]};
  }
  if (/\bCSMA\s*[/-]\s*CD\b/i.test(q) && /空闲|监听|侦听|碰撞|冲突/u.test(q) && /为什么|为何|哪里错|不可能|检测到|怎么办|之后/u.test(q)) {
    return {guide:"用两句：先根据题目里两端都听到空闲的条件，说明信号尚未传播到另一端为何仍可碰撞；再说明检测后做什么。只说规则与原因，不加无关参数。",
      lookups:[lookup("CSMA 信号 传播时间 多个节点 同时开始传输 冲突危险区",/传播(?:延迟|时延|时间)/,/冲突危险区|同时开始传输/),
        lookup("CSMA CD 监听到冲突 停止传输 指数后退 再次传输",/停止传输/,/退避|后退/,/冲突/)]};
  }
  if (/差错|出错|错误|检错|校验失败/u.test(q) &&
      /接收(?:端|方)|数据链路层|(?:错|坏)帧/u.test(q) &&
      /怎么|如何|怎样|怎么办|处理|重传|重发|丢弃/u.test(q)) {
    return {guide:"分清发现差错和处理差错。描述普通检错后的处理时，区分丢弃或拒收出错数据与协议支持时的反馈、重传；如果证据说的是纠错码，再说明其条件。",
      lookups:[lookup("数据链路层 差错控制 检查出错误 反馈重发 发送方保留已发送的帧 接收方提供应答",
        /差错控制|检查出错误/u,/反馈重发|自动请求重发/u,/帧/u)]};
  }
  if (/CRC/i.test(q) && /余数|漏检/u.test(q) && /绝对|证明|一定|非零/u.test(q)) {
    return {guide:"直接回答能否证明，分别用一句说明零和非零的含义，加一句说明例外。不抄公式或引文。",lookups:[]};
  }
  if (/IP(?:v4)?\s*地址.{0,30}(?:查询|查找|得到|找出|获取|解析).{0,16}(?:MAC\s*地址|硬件地址)/i.test(q) && !/网关|跨网|不同网/u.test(q)) {
    return {guide:"按题设说明局域网内的查询和应答，以检索到的教材说明为依据。",lookups:[
      lookup("ARP 地址解析协议 IP 地址 查找 目的硬件地址 广播请求 响应",/ARP/i,/广播/,/硬件地址|MAC/i)]};
  }
  if (/ARP/i.test(q) && /请求/u.test(q) && /响应|怎么回/u.test(q)) {
    return {guide:"用一小段写 A 查、B 回、A 发及广播/单播的理由。注意区分响应发给谁与响应携带谁的 MAC。先答动作和理由，不重复题面、不写标题或编号字段。",lookups:[]};
  }
  if (/子网/u.test(q) && /(?:ARP|MAC|网关)/i.test(q)) {
    return {guide:"先给两端的子网和一个判断步骤，再分别写下一跳MAC对应谁、IP目的地址是谁。简短，不抄题。",lookups:[]};
  }
  if (context && next) {
    return {guide:"从已完成的步骤往下答，不重新解释该步骤。如果下一步取决于用途或条件，简短说明相应分支，只用教材可以支持的内容。",lookups:[]};
  }
  if (/如果|假设|已知|给定|只要|即使|若|前提|条件下/u.test(q) && /是否|能否|能不能|还能|为什么|为何|判断|哪里(?:错|不对)|多少|会怎样|会发生|怎么(?:算|做)|应(?:该)?(?:选|回|用)|下一步/u.test(q)) {
    return {guide:"两三句先答结论，再说明关键题设如何套用有关教材规则。列关键的一步或一个算式，不抄例题数据；缺哪个前提就指出，不猜。",lookups:[]};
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
