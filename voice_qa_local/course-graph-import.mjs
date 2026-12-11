const files = ['documents','pages','content_list','multimodal_nodes','relationships'];
export const extractionNames = files.map(name=>name+'.json');

const text = (...values) => values.filter(value=>typeof value==='string'&&value.trim()).map(value=>value.trim()).join('\n');
const kinds = {text:'正文',image:'插图',table:'表格',equation:'公式'};
const nodeKinds = {TextChunk:'正文',Figure:'插图',Table:'表格',Formula:'公式'};
const relations = {
  COURSE_CONTAINS_DOCUMENT:'包含文档',
  DOCUMENT_CONTAINS_PAGE:'包含页',
  PAGE_CONTAINS_CONTENT:'包含内容',
  NEXT_PAGE:'下一页'
};

export function adaptExtraction(bundle) {
  if(files.some(name=>!Array.isArray(bundle[name+'.json']))) throw Error('请选择 extraction 的五个 JSON 导出文件。');
  const nodes=new Map(),adjacent=new Map(),edges=[],positions=new Map(),seen=new Set();
  function put(id, record) {
    if(typeof id!=='string'||!id||nodes.has(id)) return;
    nodes.set(id,{id,...record});adjacent.set(id,[]);
  }
  function edge(from,to,label) {
    const key=JSON.stringify([from,to,label]);
    if(!nodes.has(from)||!nodes.has(to)||seen.has(key))return;
    seen.add(key);
    const link={from,to,label,group:'structure',evidence:null};
    edges.push(link);adjacent.get(from).push(link);adjacent.get(to).push(link);
  }
  put('import:course',{kind:'教材',label:'导入的 extraction 图谱',chapter:null});
  for(const d of bundle['documents.json']){
    if(!d||typeof d.document_id!=='string') continue;
    const filename=text(d.file_name);
    put(d.document_id,{kind:'文档',label:text(d.chapter_title)||filename||'未命名文档',filename,chapter:null});
    edge('import:course',d.document_id,'包含文档');
  }
  for(const p of bundle['pages.json']){
    if(!p)continue;
    const doc=nodes.get(p.document_id);
    if(doc?.kind!=='文档'||!Number.isSafeInteger(p.page_no)||p.page_no<1)continue;
    const position={page:p.page_no,filename:doc.filename,chapter:null};
    put(p.page_id,{kind:'原页',label:'第 '+p.page_no+' 页 '+text(p.title),excerpt:text(p.source_text,p.source_text?null:p.raw_text),...position});
    if(!nodes.has(p.page_id))continue;
    positions.set(p.page_id,position);
    edge(p.document_id,p.page_id,'包含页');
  }
  const mappedNodes=new Map(bundle['multimodal_nodes.json'].filter(Boolean).map(n=>[n.node_id,n]));
  for(const i of bundle['content_list.json']){
    if(!i)continue;
    const pos=positions.get(i.page_id), meta=mappedNodes.get(i.element_id);
    const kind=kinds[i.type]||nodeKinds[meta?.node_type];
    if(!pos||!kind)continue;
    const excerpt=text(i.raw_text||i.text,i.caption,i.latex,i.description,meta?.summary);
    put(i.element_id,{kind,label:(text(i.caption,meta?.name)||excerpt.slice(0,38)||kind+' · 第 '+pos.page+' 页').slice(0,120),
      excerpt,
      imageName:text(i.img_path||i.source_image).split(/[\\/]/).pop(),
      table:kind==='表格' && Array.isArray(i.cells)?{
        heads:Array.isArray(i.headers)?i.headers:[],rows:i.cells
      }:null,
      ...pos});
    edge(i.page_id,i.element_id,'包含内容');
  }
  for(const [id,meta] of mappedNodes){
    const pos=positions.get(meta.source_page_id), kind=nodeKinds[meta.node_type];
    if(!pos||!kind||nodes.has(id))continue;
    put(id,{kind,label:text(meta.name)||kind,excerpt:text(meta.summary,meta.description),...pos});
    edge(meta.source_page_id,id,'包含内容');
  }
  for(const r of bundle['relationships.json']){
    if(!r||!Object.hasOwn(relations,r.relationship_type))continue;
    if(r.relationship_type==='NEXT_PAGE'&&positions.has(r.source_id)&&positions.has(r.target_id))
      edge(r.source_id,r.target_id,relations.NEXT_PAGE);
  }
  if(nodes.size<=1) throw Error('导出文件里没有可定位到原页的内容。');
  return {nodes,edges,adjacent,sourceSha:null,figuresLoaded:true};
}
