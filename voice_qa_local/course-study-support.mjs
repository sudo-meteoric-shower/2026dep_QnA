const ipv4 = String.raw`(?:\d{1,3}\.){3}\d{1,3}`;
const subnet = new RegExp(ipv4,'u');
const mask = new RegExp('(?:/\\s*(?:[0-9]|[12][0-9]|3[0-2])\\b|掩码\\s*(?:为|是|=|:)?\\s*'+ipv4+')','u');

export function clarifyCalculation(question) {
  const text = String(question).normalize('NFKC');
  const calculating = /求|计算|算出|是多少|给出.*值/u.test(text);
  if(!calculating || !/\d/u.test(text))return '';
  if(/网络地址|子网地址|广播地址|可用主机/u.test(text)&&subnet.test(text)&&!mask.test(text))
    return '已给出 IPv4 地址。子网前缀或点分十进制掩码是多少？';
  const transmission = /发送时延|传输时延/u.test(text);
  const propagation = /传播时延/u.test(text);
  if(!transmission&&!propagation)return '';
  const missing=[];
  if(transmission && !/\d\s*(?:[kKMGT]?B(?![a-zA-Z/])|(?:bits?|[bB]ytes?)\b(?!\s*\/)|比特(?!\s*每秒)|字节)/u.test(text)) missing.push('分组长度（比特或字节）');
  if(transmission && !/\d\s*(?:[KMG]?b(?:it)?\/s|[KMG]?bps|兆比特每秒)/iu.test(text))missing.push('链路速率');
  if(propagation && !/\d\s*(?:km|千米|公里|米)(?!\s*(?:\/|每秒))/iu.test(text))missing.push('链路长度');
  if(propagation && !/\d\s*(?:m|km|米|千米|公里)\s*(?:\/\s*s|\/秒|每秒)/iu.test(text))missing.push('传播速率');
  return missing.length ? '还需要'+missing.join('、')+'。这些条件是多少？' : '';
}

export function memoryNotesFor(question, memory) {
  if(!memory?.enabled || typeof memory.notes!=='string')return [];
  const query=String(question).normalize('NFKC').toLowerCase();
  const rows=[];
  const seen=new Set();
  for(const line of memory.notes.split('\n')){
    const match=line.match(/^\s*([^:：]{2,32})[:：]\s*(.{1,160})\s*$/u);
    if(!match)continue;
    const topic=match[1].trim().normalize('NFKC').toLowerCase();
    if(topic.length<2||seen.has(topic))continue;
    const useful=/^[a-z0-9]+$/u.test(topic)
      ? query.split(/[^a-z0-9]+/u).includes(topic) : query.includes(topic);
    if(!useful)continue;
    rows.push({topic:match[1].trim(),note:match[2].trim()});
    seen.add(topic);
    if(rows.length===2)break;
  }
  return rows;
}

const rubrics = [
  {question:'为什么 TCP 三次握手需要最后一次确认？',page:275,
   criteria:['指出服务端在 SYN-ACK 中发送了自己的初始序号。',
     '指出最后的 ACK 来自客户端，并确认服务端的初始序号。',
     '解释收到第三个报文后，服务端才能知道客户端已收到它的初始序号。']},
  {question:'TCP 与 IP 怎样配合把应用数据传出去？',page:271,
   criteria:['指出 TCP 使用报文段交换数据。','指出 TCP 报文段封装在 IP 分组里。',
     '解释 IP 分组向下可封装在链路层帧中，并区分报文段和分组。']}
];

export function mountConceptCheck(doc) {
  const $=id=>doc.getElementById(id);
  const dialog=$('conceptCheck'), written=$('conceptWritten'), feedback=$('conceptRubric');
  let i=0;
  written.addEventListener('input',()=>feedback.replaceChildren());
  function start(){
    $('conceptQuestion').textContent=rubrics[i].question;
    written.value='';
    feedback.replaceChildren();
    $('conceptAssess').disabled=false;
  }
  function open(){
    if(dialog.open)return;
    start();dialog.showModal();
  }
  $('openConceptCheck').addEventListener('click',open);
  $('closeConceptCheck').addEventListener('click',()=>dialog.close());
  $('nextConceptCheck').addEventListener('click',()=>{i=(i+1)%rubrics.length;start();});
  $('conceptForm').addEventListener('submit',event=>{
    event.preventDefault();
    if(!written.value.trim())return;
    const {page,criteria}=rubrics[i];
    const list=doc.createElement('ul');
    list.className='study-rubric-list';
    const intro=doc.createElement('p');
    intro.textContent='请逐项核对。表达方式可以不同，由你结合教材判断是否解释完整。';
    const progress=doc.createElement('p');
    progress.className='study-review-score';
    progress.setAttribute('role','status');
    const update=()=>{progress.textContent='已核对 '+list.querySelectorAll('input:checked').length+' / '+criteria.length+' 项';};
    for(const criterion of criteria){
      const label=doc.createElement('label'), item=doc.createElement('li'), check=doc.createElement('input');
      const point=doc.createElement('span');
      point.textContent=criterion;
      check.type='checkbox';
      label.className='study-criterion';
      label.append(check,point);
      item.append(label);
      list.append(item);
    }
    list.addEventListener('change',update);
    update();
    const link=doc.createElement('a');
    link.href='./book-page.html?book=ca60b6b8e3bc15f4a2168c90842bcd120e8b84b35b7da48176ac3521b5ae6afd&cite='+page;
    link.textContent='打开教材 PDF 第 '+page+' 页';link.target='_blank';link.rel='noopener';
    link.className='study-evidence-link';
    feedback.replaceChildren(intro,progress,list,link);
  });
}
