// Reading sections checked against the indexed edition. IDs refer to its structured chunks.
const outlineVersion = 'f30837f610757ac04fe9f99b';
const sections = {
  1: [[94,'访问 Internet'],[135,'交换技术'],[147,'计算机网络体系结构'],[178,'计算机网络发展'],[212,'计算机网络标准化组织']],
  2: [[254,'传输媒体'],[285,'信道的最大数据传输速率'],[286,'数字编码'],[301,'数字调制'],[309,'多路复用技术'],[321,'接入网技术']],
  3: [[377,'数据链路层的功能'],[384,'差错检测与校正'],[421,'数据链路协议'],[441,'数据链路层协议举例']],
  4: [[475,'媒体访问概述'],[507,'以太网'],[555,'无线局域网'],[593,'RFID']],
  5: [[629,'交换和路由'],[652,'网桥'],[692,'Internet 网络层'],[784,'路由协议'],[871,'IP 组播'],[903,'移动节点的路由'],[915,'移动自组网的路由'],[923,'IPv6']],
  6: [[971,'运输服务'],[985,'TCP',[
    [987,'概述'],[991,'报文段格式'],[1001,'连接管理'],[1014,'可靠传输保障'],
    [1019,'流量控制'],[1029,'拥塞控制'],[1040,'计时器'],[1044,'特殊网络环境下的 TCP']
  ]],[1050,'UDP 与 RTP',[[1051,'UDP'],[1055,'RTP']]]],
  7: [[1097,'域名服务'],[1120,'传统应用'],[1195,'多媒体应用'],[1228,'内容递交']],
  8: [[1280,'网络安全基本原理'],[1293,'安全机制'],[1334,'安全协议'],[1363,'网络安全技术'],[1384,'网络管理基础']],
  9: [[1426,'服务质量'],[1432,'服务质量框架'],[1456,'服务质量体系结构'],[1482,'MPLS 服务质量'],[1496,'拥塞控制'],[1509,'多媒体系统服务质量']]
};

const byPage = (a,b) => (a.page||0)-(b.page||0) || a.label.localeCompare(b.label,'zh-CN',{numeric:true});
const media = new Set(['插图','表格','公式']);
const leaf = item => ({label:item.label,item});
const group = (label,children) => ({label,children});
const outgoing = (graph,id,type) => (graph.adjacent.get(id)||[])
  .filter(edge=>edge.from===id && edge.group===type)
  .map(edge=>graph.nodes.get(edge.to));

export function chapterMap(graph, root) {
  const children = outgoing(graph,root.id,'structure');
  const chapters = children.filter(item=>item.kind==='章节').sort((a,b)=>(a.chapter||0)-(b.chapter||0));
  if (root.kind!=='章节' && chapters.length) {
    const added = children.filter(item=>['文档','笔记'].includes(item.kind));
    const branches = [group('章节',chapters.map(item=>({...leaf(item),chapter:true})))];
    if(added.length)branches.push(group('补充资料',added.map(leaf)));
    return branches;
  }
  if (!graph.sourceSha) {
    return children.map(item => {
      const nested = outgoing(graph,item.id,'structure').sort(byPage);
      return nested.length ? {...leaf(item),children:nested.map(leaf)} : leaf(item);
    });
  }
  const chapter = root.chapter;
  const inChapter = [...graph.nodes.values()].filter(item => item.chapter===chapter);
  const concepts = outgoing(graph,root.id,'reference').filter(item=>item.kind==='概念');
  const relationships = graph.edges.filter(edge => edge.group==='semantic' &&
    graph.nodes.get(edge.evidence)?.chapter===chapter)
    .map(edge=>({...leaf(graph.nodes.get(edge.to)),edge,
      label:graph.nodes.get(edge.from).label+' → '+edge.label+' → '+graph.nodes.get(edge.to).label}));
  const pages = children.filter(item=>item.kind==='原页').sort(byPage);
  const figures = inChapter.filter(item=>media.has(item.kind)).sort(byPage);
  const extras = children.filter(item=>['文档','笔记'].includes(item.kind));
  const articles = graph.version===outlineVersion ? (sections[chapter]||[]) : [];
  const articleIds = new Set();
  function reading(entries, prefix, end) {
    const items = [];
    for (const [index,[id,title,sub]] of entries.entries()) {
      const item = graph.nodes.get('text:'+id);
      if(item?.chapter!==chapter)continue;
      const next = entries.slice(index+1).map(entry=>graph.nodes.get('text:'+entry[0])).find(candidate=>candidate?.chapter===chapter);
      const stop = next?.page ?? end;
      const number = prefix+'.'+(index+1);
      const nested = sub ? reading(sub,number,stop) : [];
      if(!nested.length){
        for(const figure of figures){
          if(figure.page<item.page || figure.page>=stop || articleIds.has(figure.id))continue;
          nested.push(leaf(figure));
          articleIds.add(figure.id);
        }
      }
      items.push({...leaf(item),label:number+' '+title,children:nested});
    }
    return items;
  }
  const ordered = reading(articles,chapter,(pages.at(-1)?.page||0)+1);
  const leftover = figures.filter(item=>!articleIds.has(item.id));
  const branches = ordered.length ? [group('按教材顺序',ordered)] : [];
  if (concepts.length) branches.push(group('本章涉及的概念',concepts.map(leaf)));
  if (relationships.length) branches.push(group('原文支持的关系',relationships));
  if (leftover.length) branches.push(group('其他图表与公式',leftover.map(leaf)));
  if (extras.length) branches.push(group('补充资料',extras.map(leaf)));
  if (pages.length) {
    const ranges = [];
    for(let i=0;i<pages.length;i+=12){
      const slice=pages.slice(i,i+12);
      ranges.push(group('PDF 第 '+slice[0].page+'–'+slice.at(-1).page+' 页',slice.map(leaf)));
    }
    branches.push(group('全部原页',ranges));
  }
  return branches;
}
