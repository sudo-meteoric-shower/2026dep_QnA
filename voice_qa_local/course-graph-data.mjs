import {chapterTitle} from './course-outline.mjs';

const concepts = [
  ['tcp','TCP',['传输控制协议','Transmission Control Protocol']],
  ['ip','IP',['网际协议','网络层','Internet Protocol']],
  ['handshake','三次握手',['TCP 连接建立','three-way handshake']],
  ['ack','ACK',['确认段','确认号']],
  ['subnet','IPv4 子网',['子网','子网掩码','CIDR','广播地址']],
  ['fragment','IP 分段',['IP 分片','MTU','分段偏移']]
];
const claims = [
  ['tcp','ip','报文段封装于',991,/tcp报文段封装在ip分组/],
  ['tcp','handshake','使用它建立连接',1001,/tcp中使用三次握手.{0,45}实现连接建立/],
  ['handshake','ack','最后由客户方确认对方初始序号',1003,/最后客户方发送一个tcp报文段来确认对方的初始顺序号/],
];
const clean = (text = '') => String(text).normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
const termMatch = (text, term) => /^[a-z0-9]+$/i.test(term)
  ? new RegExp('(?:^|[^a-z0-9])'+term+'(?:$|[^a-z0-9])','i').test(String(text).normalize('NFKC'))
  : clean(text).includes(clean(term));
const positive = n => Number.isSafeInteger(n)&&n>0;

export const relationGroups = {
  structure: '教材结构', reference: '引用与提及', semantic: '原文支持'
};

export function buildCourseGraph(manifest, chunks, figureGraph) {
  if (!/^[a-f0-9]{24}$/.test(manifest?.version || '') || !/^[a-f0-9]{64}$/.test(manifest?.sourceSha || '') ||
      !positive(manifest.pageCount) || !Array.isArray(chunks)) throw Error('教材索引缺少有效版本或页码。');
  const nodes = new Map(), edges = [], adjacent = new Map(), signatures = new Set();
  const chunkRows = new Map(chunks.filter(r=>Number.isSafeInteger(r.id)).map(r=>[r.id,r]));
  const latestFigures = figureGraph?.schema===1 && figureGraph.version===manifest.version &&
    figureGraph.sourceSha===manifest.sourceSha && figureGraph.chunkSha===manifest.layouts.structured.files.chunks.sha;
  const figures = latestFigures && Array.isArray(figureGraph.figures) ? figureGraph.figures : [];
  const add = node => {
    if (!nodes.has(node.id)) {
      nodes.set(node.id,node);
      adjacent.set(node.id,[]);
    }
    return node.id;
  };
  const link = (from,to,group,label,evidence=null) => {
    if (!nodes.has(from) || !nodes.has(to)) return;
    const key = [from,to,group,label].join('|');
    if (signatures.has(key)) return;
    signatures.add(key);
    const edge = {from,to,group,label,evidence};
    edges.push(edge);
    adjacent.get(from).push(edge);
    adjacent.get(to).push(edge);
  };
  const pageOK = page => positive(page) && page<=manifest.pageCount;
  const book = add({id:'book',kind:'教材',label:manifest.book,chapter:null});
  for(let page=1;page<=manifest.pageCount;page++) add({id:'page:'+page,kind:'原页',label:'PDF 第 '+page+' 页',page,chapter:null});
  for (const row of chunkRows.values()) {
    const [first,last] = Array.isArray(row.pdf) ? row.pdf : [];
    if (!pageOK(first) || !pageOK(last) || last<first || !row.text?.trim()) continue;
    const chapter = positive(row.chapter) ? row.chapter : null;
    if (chapter) {
      add({id:'chapter:'+chapter,kind:'章节',label:chapterTitle(chapter),chapter});
      link(book,'chapter:'+chapter,'structure','包含章');
    }
    const excerpt = row.text.trim();
    const id = add({id:'text:'+row.id,kind:'正文',label:excerpt.slice(0,30).trim(),excerpt,page:first,pages:[first,last],chapter});
    for (let page=first;page<=last;page++) {
      const pageNode=nodes.get('page:'+page);
      if(chapter && !pageNode.chapter) pageNode.chapter=chapter;
      link('page:'+page,id,'structure','包含正文');
    }
  }
  for (const page of nodes.values()) {
    if(page.kind==='原页') link(page.chapter?'chapter:'+page.chapter:book,page.id,'structure','包含页');
  }

  for (const figure of figures) {
    if (!pageOK(figure.page) || !/^\d+\.\d+$/.test(figure.number) || !/^[a-f0-9]{64}\.webp$/.test(figure.thumbnail)) continue;
    const id = add({id:'figure:'+figure.number+':'+figure.page,kind:'插图',label:'图 '+figure.number+' '+figure.title,
      excerpt:figure.labels,page:figure.page,chapter:nodes.get('page:'+figure.page).chapter,
      image:'/book-index/'+manifest.version+'/figure-graph/'+figure.thumbnail});
    link('page:'+figure.page,id,'structure','包含图');
    for (const chunk of Array.isArray(figure.referencedBy)?figure.referencedBy:[])
      link('text:'+chunk,id,'reference','正文引用');
  }

  // Checked on the pinned scan. The first four numbers are normalized crop boundaries.
  const pinnedScan=manifest.sourceSha==='ca60b6b8e3bc15f4a2168c90842bcd120e8b84b35b7da48176ac3521b5ae6afd';
  const handshake=nodes.get('text:1003');
  if(pinnedScan && handshake?.page===275 && /最后客户方发送一个tcp报文段/.test(clean(handshake.excerpt))) {
    const figure=add({id:'figure:6.9:275',kind:'插图',label:'图 6.9 TCP 连接建立的三次握手过程',
      page:275,chapter:6,crop:[.615,.262,.931,.474],
      excerpt:'正常建连的三次报文交换。第三步的标志位以同页正文的 ACK=1、SYN=0 为准。'});
    link('page:275',figure,'structure','包含图');
    link(handshake.id,figure,'reference','图文对照',handshake.id);
  }

  // The table locator comes from a caption mention. The original scan verifies the visual table.
  const tableText = nodes.get('text:709');
  if (tableText && /表5[.、]3/.test(clean(tableText.excerpt))) {
    const table=add({id:'table:5.3',kind:'表格',label:'表 5.3 IP 分段和重组',page:tableText.page,chapter:tableText.chapter,
      crop:pinnedScan && tableText.page===189?[.072,.759,.925,.905]:null,
      excerpt:'原表展示长 IP 分组的分段长度、偏移和 MF 标志。可打开原页核对单元格。' });
    link('page:'+tableText.page,table,'structure','包含表');
    link(tableText.id,table,'reference','正文引用');
  }
  const subnetText = nodes.get('text:722');
  if (subnetText && /26比特.{0,360}62个地址/.test(clean(subnetText.excerpt))) {
    const formula=add({id:'formula:usable-hosts',kind:'公式',label:'可用地址数 2^(32 − 前缀长度) − 2',
      page:subnetText.page,chapter:subnetText.chapter,
      excerpt:'据课本 /26、62 个可用地址的例子归纳，适用于普通 IPv4 子网（不含 /31、/32）。'});
    link(subnetText.id,formula,'reference','由教材例子归纳',subnetText.id);
  }

  for (const [id,label,aliases] of concepts) add({id:'concept:'+id,kind:'概念',label,aliases,chapter:null});
  for (const [from,to,label,chunk,pattern] of claims) {
    const evidence=nodes.get('text:'+chunk);
    if(evidence && pattern.test(clean(evidence.excerpt))) link('concept:'+from,'concept:'+to,'semantic',label,evidence.id);
  }
  for (const [id,label,aliases] of concepts) {
    const terms=[label,...aliases];
    const concept='concept:'+id;
    const chapterEvidence=new Map();
    for (const node of nodes.values()) {
      if ((node.kind==='正文'||node.kind==='插图'||node.kind==='表格') &&
          terms.some(term=>termMatch(node.kind==='正文'?node.excerpt:node.label+' '+(node.excerpt||''),term)))
        {
          link(concept,node.id,'reference',node.kind==='正文'?'正文提及':'图表标题或标注');
          if(node.kind==='正文'&&node.chapter){
            const match=chapterEvidence.get(node.chapter)||{count:0,id:node.id};
            match.count++;
            chapterEvidence.set(node.chapter,match);
          }
        }
    }
    for(const [chapter,match] of chapterEvidence)
      if(match.count>=3)link('chapter:'+chapter,concept,'reference','本章涉及',match.id);
  }
  for (const id of ['table:5.3','formula:usable-hosts']) {
    if(nodes.has(id)) link(id==='table:5.3'?'concept:fragment':'concept:subnet',id,'reference','教材例子');
  }
  return {nodes,edges,adjacent,sourceSha:manifest.sourceSha,version:manifest.version,figuresLoaded:figures.length>0};
}

export function findNodes(graph, query, chapter = '', limit = 24) {
  const term = clean(query);
  const tokens = String(query).trim().split(/\s+/u).filter(Boolean);
  const matches = [];
  for (const node of graph.nodes.values()) {
    if (chapter && node.chapter!=Number(chapter) &&
        !(node.kind==='概念'&&graph.adjacent.get(node.id).some(e=>graph.nodes.get(e.to)?.chapter===Number(chapter)))) continue;
    const label = clean(node.label);
    const aliases=node.aliases||[];
    const keyword=[node.label,...aliases].some(v=>clean(v)===term);
    const labelHit=[node.label,...aliases].some(v=>clean(v).includes(term));
    const textHit=tokens.every(t=>termMatch(node.excerpt||'',t));
    if(term&&!labelHit&&!textHit)continue;
    if(!term&&node.kind==='正文')continue;
    const score=Number(keyword)*50+Number(labelHit)*10+
       ({概念:6,插图:5,表格:5,公式:5,教材:4,章节:3,原页:2}[node.kind]||0);
    matches.push({node,score});
  }
  matches.sort((a,b)=>b.score-a.score||a.node.label.localeCompare(b.node.label,'zh-CN'));
  return {total:matches.length,rows:matches.slice(0,limit).map(m=>m.node)};
}

export function neighborsOf(graph,id,group='',chapter='',limit=12,offset=0) {
  const candidates=(graph.adjacent.get(id)||[]).flatMap(edge=>{
    const node=graph.nodes.get(edge.from===id?edge.to:edge.from);
    return (group&&edge.group!==group)||(chapter&&node.chapter&&node.chapter!==Number(chapter))?[]:[{node,edge}];
  });
  const priority = {semantic:14,reference:8,structure:2};
  const score = item => priority[item.edge.group]+({插图:4,表格:4,公式:4,原页:2}[item.node.kind]||0);
  candidates.sort((a,b)=>score(b)-score(a)||(a.node.page||0)-(b.node.page||0)||a.node.label.localeCompare(b.node.label,'zh-CN'));
  return {total:candidates.length,rows:candidates.slice(offset,offset+limit)};
}
