import {buildCourseGraph, findNodes, neighborsOf, relationGroups} from './course-graph-data.mjs';
import {chapterMap} from './course-mind-map.mjs';
import {adaptExtraction, extractionNames} from './course-graph-import.mjs';
import {mountNetwork, networkSlice, buildCustomNetwork, extendBookNetwork} from './course-network.mjs';

const $ = id => document.getElementById(id);
const pageSize = 10;
const embedded = new URLSearchParams(location.search).get('embed')==='1';
if(embedded){
  document.body.classList.add('embedded-graph');
  $('restoreBook').textContent='回到当前课本图谱';
}
const network=mountNetwork($('mesh'),$('meshLines'),select);
$('zoomOut').addEventListener('click',()=>network.zoom(-.16));
$('zoomIn').addEventListener('click',()=>network.zoom(.16));
let waitingScope=null, catalogScope=false;
let graph, builtin, focus, offset = 0, lookupTimer, importEpoch = 0;
let treeRoot, drawnTreeRoot, mode = 'tree';
const pdfs = new Map(), localImages=new Map();
const colors = {structure:'#687992', reference:'#7065b1', semantic:'#0b8171'};

async function load(path) {
  const res=await fetch(path);
  if(!res.ok) throw Error('读取失败（HTTP '+res.status+'）');
  return res.json();
}
function node(tag,text='',cls='') {
  const el=document.createElement(tag);
  el.textContent=text;el.className=cls;
  return el;
}
function button(text,fn,cls='') {
  const el=node('button',text,cls);
  el.type='button';el.addEventListener('click',fn);return el;
}
function previewCrop(source,box) {
  const [left,top,right,bottom]=source.crop;
  const area=node('div','','evidence-crop');
  const image=node('img');
  image.alt=source.label;
  image.addEventListener('load',()=>{
    const width=right-left,height=bottom-top;
    area.style.aspectRatio=String((image.naturalWidth*width)/(image.naturalHeight*height));
    image.style.width=(100/width)+'%';
    image.style.left=(-100*left/width)+'%';
    image.style.top=(-100*top/height)+'%';
    area.hidden=false;
  });
  area.hidden=true;
  area.append(image);box.append(area);
  image.src='/api/book-page/'+graph.sourceSha+'/'+source.page+'.png';
}
function tablePreview(source,box) {
  const wrap=node('div','','evidence-table');
  const table=node('table');
  for(const [items,group,tag] of [[source.table.heads,'thead','th'],[source.table.rows,'tbody','td']]){
    const part=node(group);
    for(const item of items.slice(0,24)){
      if(!Array.isArray(item))continue;
      const row=node('tr');
      for(const cell of item.slice(0,16))row.append(node(tag,String(cell??'').slice(0,240)));
      part.append(row);
    }
    table.append(part);
  }
  wrap.append(table);
  box.append(wrap);
}
function proof(item,edge) {
  const box=$('evidence');
  const source=graph.nodes.get(edge?.evidence)||item;
  box.replaceChildren(node('h3',edge?.label||item.label),node('p',edge?relationGroups[edge.group]:item.kind,'badge'));
  if(edge?.group==='semantic') box.append(node('p','关系经过规则和教材原文核对。'));
  if(source.page) {
    for(let page=source.page;page<=(source.pages?.[1]||source.page);page++){
      const a=node('a','查看 PDF 第 '+page+' 页');
      if(graph.sourceSha&&!source.external) a.href='./book-page.html?'+new URLSearchParams({book:graph.sourceSha,cite:String(page)});
      else if(pdfs.has(source.filename)) a.href=pdfs.get(source.filename)+'#page='+page;
      else {
        box.append(node('p',(source.filename||'原始文件')+' · 第 '+page+' 页。选择同名 PDF 后可打开。'));
        continue;
      }
      a.target='_blank';a.rel='noopener';box.append(a);
    }
  }
  const uri=source.image||localImages.get(source.imageName);
  if(uri) {
    const image=node('img');image.src=uri;image.alt=source.label;box.append(image);
  } else if(source.crop && graph.sourceSha)previewCrop(source,box);
  if(source.table)tablePreview(source,box);
  if(!graph.sourceSha && ['插图','表格','公式'].includes(source.kind))box.append(node('p','内容来自导出，需对照原图或原始文件。'));
  if(source.excerpt) box.append(node('blockquote',source.excerpt));
}
function nodeButton(item) {
  const el=button(item.label,()=>select(item.id),'graph-node');
  el.title=item.label;
  el.append(node('span',item.kind,'kind'));
  return el;
}
function renderSearch() {
  const {rows,total}=findNodes(graph,$('search').value,$('chapter').value);
  $('matches').textContent=total?'显示 '+rows.length+' / '+total+' 个节点':'未找到节点';
  $('results').replaceChildren(...rows.map(item=>{
    const el=nodeButton(item);
    if(item.id===focus) el.setAttribute('aria-current','true');
    return el;
  }));
}
function draw() {
  const canvas=$('edges'), surface=$('map').getBoundingClientRect();
  if(!surface.width||!surface.height)return;
  const scale=Math.min(2,devicePixelRatio||1);
  canvas.width=Math.ceil(surface.width*scale);canvas.height=Math.ceil(surface.height*scale);
  const ctx=canvas.getContext('2d');ctx.scale(scale,scale);
  const anchor=$('focus').getBoundingClientRect();
  for(const peer of $('neighbors').querySelectorAll('.neighbor')) {
    const r=peer.getBoundingClientRect();
    const x=anchor.right-surface.left,y=anchor.top+anchor.height/2-surface.top;
    const endX=r.left-surface.left,endY=r.top+r.height/2-surface.top;
    const mid=(x+endX)/2;
    const group=peer.dataset.group;
    ctx.strokeStyle=colors[group];ctx.lineWidth=group==='semantic'?2:1.3;
    ctx.setLineDash(group==='reference'?[4,3]:[]);
    ctx.beginPath();ctx.moveTo(x,y);ctx.bezierCurveTo(mid,y,mid,endY,endX,endY);ctx.stroke();
    const outgoing=peer.dataset.direction==='out';
    const [ax,ay,dx]=outgoing?[endX,endY,-7]:[x,y,7];
    ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(ax+dx,ay-4);ctx.lineTo(ax,ay);ctx.lineTo(ax+dx,ay+4);ctx.stroke();
  }
}
function navigateCatalog(chapter) {
  if (!catalogScope) return false;
  window.parent.postMessage({type:'knowledge-graph-navigate',chapter},location.origin);
  return true;
}
function renderTree(root) {
  if (drawnTreeRoot === root.id) return;
  drawnTreeRoot = root.id;
  function branches(rows,depth) {
    const list = node('ul','','mind-branches');
    for(const branch of rows){
      const li = node('li');
      if(branch.children?.length){
        const details=node('details');
        details.open=depth===0 && branch.label!=='全部原页' && branch.label!=='其他图表与公式';
        const summary=node('summary',branch.label);
        details.append(summary);
        if(branch.item)details.append(button('查看所引原文',()=>select(branch.item.id),'mind-source'));
        details.append(branches(branch.children,depth+1));
        li.append(details);
      }else{
        li.append(button(branch.label,()=>{
          if(branch.chapter){
            if(navigateCatalog(branch.item.chapter||branch.item.id)) return;
            if(branch.item.chapter) $('chapter').value=String(branch.item.chapter);
            else treeRoot=branch.item.id;
          }
          if(branch.edge) proof(branch.item,branch.edge);
          else select(branch.item.id);
        },'mind-item'));
      }
      list.append(li);
    }
    return list;
  }
  const title=button(root.label,()=>select(root.id),'mind-root');
  const rootId=graph.sourceSha?'book':'import:course';
  const tree=$('mindMap');
  tree.replaceChildren();
  if(root.id!==rootId)tree.append(button('返回教材导图',()=>{
    if(navigateCatalog(null))return;
    $('chapter').value='';
    treeRoot=rootId;
    select(rootId);
  },'mind-back'));
  tree.append(title);
  const rows=chapterMap(graph,root);
  tree.append(rows.length?branches(rows,0):node('p','可以在知识库为本章添加材料。'));
}
function renderMap() {
  if(mode==='tree') {
    const id=$('chapter').value?'chapter:'+$('chapter').value:treeRoot;
    renderTree(graph.nodes.get(id));
    return;
  }
  const selected=graph.nodes.get(focus);
  const mesh=networkSlice(graph,focus,$('relation').value,$('chapter').value);
  network.set(mesh);
  $('meshCount').textContent=mesh.layers.flat().length+' 个节点 · '+mesh.edges.length+' 条关系。点击节点查看其周边。';
  $('focus').replaceChildren(node('span',selected.kind,'kind'),node('strong',selected.label));
  const {rows,total}=neighborsOf(graph,focus,$('relation').value,$('chapter').value,pageSize,offset);
  $('neighbors').replaceChildren(...rows.map(({node:item,edge})=>{
    const row=node('div','','neighbor');
    row.dataset.group=edge.group;row.dataset.direction=edge.from===focus?'out':'in';
    row.append(nodeButton(item),button(edge.label,()=>proof(item,edge),'relation '+edge.group));
    return row;
  }));
  if(!rows.length)$('neighbors').append(node('p','没有符合筛选条件的邻居。'));
  $('previous').disabled=offset===0;$('next').disabled=offset+rows.length>=total;
  $('pageInfo').textContent=total?(offset+1)+'–'+(offset+rows.length)+' / '+total:'0 条连接';
  requestAnimationFrame(draw);
}
function filter() {offset=0;renderSearch();renderMap();}
function select(id) {focus=id;filter();proof(graph.nodes.get(id));}
async function mount() {
  const manifest=await load('./book-index/manifest.json');
  if(!/^[a-f0-9]{24}$/.test(manifest.version||'')) throw Error('教材索引版本不正确。');
  const base='./book-index/'+manifest.version+'/';
  const [chunks,figures]=await Promise.all([
    load(base+'structured-chunks.json'),load(base+'figure-graph/graph.json').catch(()=>null)
  ]);
  builtin=buildCourseGraph(manifest,chunks,figures);
  if(waitingScope || !graph) showGraph(extendBookNetwork(builtin,waitingScope?.dataset),waitingScope||{});
  waitingScope=null;
}
function showGraph(nextGraph,{chapter=null,focusId=null}={}) {
  graph=nextGraph;
  const root=graph.sourceSha?'book':'import:course';
  treeRoot=graph.nodes.has(focusId)?focusId:root;
  drawnTreeRoot=null;
  $('chapter').replaceChildren(node('option','全部章节'));
  $('chapter').firstElementChild.value='';
  $('search').value='';
  $('relation').value='';
  for(const value of [...new Set([...graph.nodes.values()].map(n=>n.chapter).filter(Boolean))].sort((a,b)=>a-b)) {
    const option=node('option','第 '+value+' 章');option.value=String(value);$('chapter').append(option);
  }
  $('loadStatus').textContent=graph.nodes.get(root).label+'，'+graph.nodes.size+' 个节点，'+graph.edges.length+' 条连接'+
    (graph.figuresLoaded?'。':'。插图索引暂不可用。');
  for(const id of ['chapter','relation','search']) $(id).disabled=false;
  if(chapter && graph.nodes.has('chapter:'+chapter))$('chapter').value=String(chapter);
  select($('chapter').value?'chapter:'+$('chapter').value:treeRoot);
}

$('extractionFiles').addEventListener('change',async event=>{
  const epoch=++importEpoch;
  const handles=new Map([...event.target.files].map(file=>[file.name,file]));
  $('importStatus').textContent='正在读取本地导出…';
  try {
    const rows=await Promise.all(extractionNames.map(async name=>{
      const handle=handles.get(name);
      if(!handle||handle.size>16*1024*1024) throw Error('缺少 '+name+'，或文件超过 16 MiB。');
      return [name,JSON.parse(await handle.text())];
    }));
    const imported=adaptExtraction(Object.fromEntries(rows));
    if(epoch!==importEpoch)return;
    for(const url of pdfs.values()) URL.revokeObjectURL(url);
    pdfs.clear();
    for(const url of localImages.values()) if(url) URL.revokeObjectURL(url);
    localImages.clear();
    $('extractionImages').value='';
    $('extractionPdf').value='';
    catalogScope=false;
    showGraph(imported);
    $('importStatus').textContent='已导入到当前标签页。导出文件保存在你的本机。';
  }catch(error){
    if(epoch===importEpoch)$('importStatus').textContent=error.message;
  }
});
$('extractionPdf').addEventListener('change',event=>{
  for(const file of event.target.files){
    if(!/\.pdf$/i.test(file.name))continue;
    if(pdfs.has(file.name))URL.revokeObjectURL(pdfs.get(file.name));
    pdfs.set(file.name,URL.createObjectURL(file));
  }
  if(graph)proof(graph.nodes.get(focus));
});
$('extractionImages').addEventListener('change',event=>{
  if(!graph || graph.sourceSha)return;
  for(const url of localImages.values()) if(url) URL.revokeObjectURL(url);
  localImages.clear();
  for(const file of event.target.files) {
    if(!/\.(?:png|jpe?g|webp)$/i.test(file.name)||file.size>16*1024*1024)continue;
    if(localImages.has(file.name)){
      const previous=localImages.get(file.name);
      if(previous)URL.revokeObjectURL(previous);
      localImages.set(file.name,null);
    }else localImages.set(file.name,URL.createObjectURL(file));
  }
  proof(graph.nodes.get(focus));
});
$('restoreBook').addEventListener('click',()=>{
  if(!builtin && !embedded)return;
  importEpoch++;
  $('importStatus').textContent='';
  $('extractionFiles').value='';
  for(const url of pdfs.values())URL.revokeObjectURL(url);
  pdfs.clear();
  for(const url of localImages.values()) if(url) URL.revokeObjectURL(url);
  localImages.clear();
  $('extractionImages').value='';
  $('extractionPdf').value='';
  if(embedded)window.parent.postMessage({type:'knowledge-graph-refresh'},location.origin);
  else showGraph(builtin);
});
window.addEventListener('message',event=>{
  if(!embedded||event.origin!==location.origin||event.source!==window.parent||event.data?.type!=='knowledge-catalog')return;
  catalogScope=true;
  if(event.data.kind==='builtin'){
    const scope={chapter:event.data.chapter,dataset:event.data.dataset};
    if(builtin) showGraph(extendBookNetwork(builtin,scope.dataset),scope);
    else waitingScope=scope;
  }else if(event.data.kind==='custom' && event.data.dataset){
    waitingScope=null;
    showGraph(buildCustomNetwork(event.data.dataset),{focusId:event.data.dataset.chapterId});
  }
});
$('back').addEventListener('click',()=>{
  window.close();
  if(!window.closed)location.href='./voice_qa_assistant_local.html?backend=vulkan&mic=array';
});
$('search').addEventListener('input',()=>{clearTimeout(lookupTimer);lookupTimer=setTimeout(renderSearch,120);});
$('search').addEventListener('keydown',event=>{
  if(event.key==='Enter'){clearTimeout(lookupTimer);renderSearch();$('results').firstElementChild?.click();}
});
$('chapter').addEventListener('change',()=>{
  const chapter=$('chapter').value;
  if(!navigateCatalog(chapter?Number(chapter):null))select(chapter?'chapter:'+chapter:treeRoot);
});
function setMode(next) {
  mode=next;
  const tree=mode==='tree';
  $('treeMode').setAttribute('aria-pressed',String(tree));
  $('networkMode').setAttribute('aria-pressed',String(!tree));
  $('mindMap').hidden=!tree;
  $('networkView').hidden=tree;
  $('relationFilter').hidden=tree;
  if(graph)filter();
}
$('treeMode').addEventListener('click',()=>setMode('tree'));
$('networkMode').addEventListener('click',()=>setMode('network'));
$('relation').addEventListener('change',filter);
$('previous').addEventListener('click',()=>{offset=Math.max(0,offset-pageSize);renderMap();});
$('next').addEventListener('click',()=>{offset+=pageSize;renderMap();});
new ResizeObserver(draw).observe($('map'));
void mount().catch(error=>{$('loadStatus').textContent='图谱暂不可用。'+error.message;});
