const colors={structure:'#8b9db3',reference:'#806eb7',semantic:'#007e70'};

export function networkSlice(graph,id,group='',chapter='',limit=42) {
  const root=graph.nodes.get(id);
  if(!root)return {layers:[],edges:[]};
  const allowed=node=>node&&(!chapter||!node.chapter||node.chapter===Number(chapter));
  const depth=new Map([[id,0]]), first=[], second=[];
  const priority={semantic:0,reference:1,structure:2};
  const types={'章节':0,'概念':0,'笔记':0,'插图':1,'表格':1,'公式':1,'文档':1,'原页':2,'正文':5};
  function picks(nodeId){
    return (graph.adjacent.get(nodeId)||[]).filter(e=>!group||e.group===group).map(edge=>({
      edge,item:graph.nodes.get(edge.from===nodeId?edge.to:edge.from)
    })).filter(({item})=>allowed(item)&&!depth.has(item.id)).sort((a,b)=>
      priority[a.edge.group]-priority[b.edge.group]||
      (types[a.item.kind]??3)-(types[b.item.kind]??3)||(a.item.page||0)-(b.item.page||0));
  }
  const tokens = root.kind==='章节' ? 11 : 10;
  for(const {item} of picks(id).slice(0,tokens)) if(!depth.has(item.id)){depth.set(item.id,1);first.push(item);}
  const rays=first.map(item=>picks(item.id).map(candidate=>candidate.item));
  let work=true;
  while(work&&depth.size<limit){
    work=false;
    for(const ray of rays){
      while(ray.length&&depth.has(ray[0].id))ray.shift();
      const neighbor=ray.shift();
      if(!neighbor)continue;
      work=true;
      depth.set(neighbor.id,2);
      second.push(neighbor);
      if(depth.size>=limit)break;
    }
  }
  const edges=[];
  for(const nodeId of depth.keys()) for(const edge of graph.adjacent.get(nodeId)||[]) {
    if(edge.from===nodeId&&depth.has(edge.to)&&(!group||edge.group===group))edges.push(edge);
  }
  return {layers:[[root],first,second],edges};
}

export function mountNetwork(container,canvas,onPick) {
  const doc=canvas.ownerDocument, view=doc.defaultView;
  let current, boxes=new Map(), zoom=1;

  function layout() {
    if(!current)return;
    const width=Math.max(1,container.clientWidth), height=Math.max(1,container.clientHeight);
    const centerX=width/2,centerY=height/2;
    const anchors=new Map();
    const sizes=[0,.5,1];
    for(const [ring,layer] of current.layers.entries()) {
      for(const [i,item] of layer.entries()) {
        const a=2*Math.PI*i/Math.max(1,layer.length)-Math.PI/2+(ring===2?.09:0);
        const x=centerX+Math.cos(a)*Math.max(0,centerX-46)*sizes[ring]*zoom;
        const y=centerY+Math.sin(a)*Math.max(0,centerY-24)*sizes[ring]*zoom;
        anchors.set(item.id,[x,y]);
        const button=boxes.get(item.id);
        button.style.left=x+'px';
        button.style.top=y+'px';
      }
    }
    const density=Math.min(2,view.devicePixelRatio||1);
    canvas.width=width*density;canvas.height=height*density;
    const context=canvas.getContext('2d');
    context.scale(density,density);
    for(const edge of current.edges) {
      const from=anchors.get(edge.from),to=anchors.get(edge.to);
      const group=edge.group;
      context.globalAlpha=group==='semantic'?1:group==='reference'?.25:.46;
      context.strokeStyle=colors[group];
      context.lineWidth=group==='semantic'?2:1;
      context.setLineDash(group==='reference'?[5,4]:[]);
      context.beginPath();context.moveTo(...from);context.lineTo(...to);context.stroke();
    }
    context.globalAlpha=1;
  }
  new view.ResizeObserver(layout).observe(container);
  return {
    set(next){
      current=next;
      for(const button of boxes.values())button.remove();
      boxes=new Map();
      for(const [ring,items] of next.layers.entries()) for(const item of items){
        const button=doc.createElement('button');
        button.type='button';
        button.className='mesh-node '+(ring===0?'mesh-focus':ring===1?'mesh-inner':'mesh-outer');
        button.dataset.kind=item.kind;
        button.title=item.kind+' · '+item.label;
        button.setAttribute('aria-label',button.title);
        button.textContent=item.label;
        button.addEventListener('click',()=>onPick(item.id));
        boxes.set(item.id,button);
        container.append(button);
      }
      requestAnimationFrame(layout);
    },
    zoom(step){zoom=Math.max(.62,Math.min(1.42,zoom+step));layout();}
  };
}

export function buildCustomNetwork(dataset) {
  const nodes=new Map(),edges=[],adjacent=new Map();
  function add(id,kind,label,extra={}){
    nodes.set(id,{id,kind,label,...extra});adjacent.set(id,[]);
    return id;
  }
  function link(from,to,label='包含'){
    if(!nodes.has(from)||!nodes.has(to))return;
    const edge={from,to,group:'structure',label};
    edges.push(edge);adjacent.get(from).push(edge);adjacent.get(to).push(edge);
  }
  const root=add('import:course','课本',dataset.book||'课本');
  for(const chapter of dataset.chapters||[])link(root,add(chapter.id,'章节',chapter.title));
  for(const material of dataset.materials||[]) {
    const where=nodes.has(material.chapterId)?material.chapterId:root;
    link(where,add(material.id,'文档',material.title,{excerpt:material.count?('已建索引 '+material.count+' 块'):''}));
    for(const sample of material.samples||[]){
      const id=material.id+':'+sample.id;
      link(material.id,add(id,'正文',sample.label,{excerpt:sample.text,page:sample.page,filename:material.title,external:true}));
    }
  }
  for(const note of dataset.notes||[]) {
    link(nodes.has(note.parentId)?note.parentId:root,add(note.id,'笔记',note.title,{excerpt:note.body}));
  }
  return {nodes,adjacent,edges,sourceSha:null,figuresLoaded:true};
}

export function extendBookNetwork(base,dataset) {
  if(!dataset || !dataset.notes?.length&&!dataset.materials?.length)return base;
  const extras=buildCustomNetwork(dataset);
  const inBook=new Map([['import:course','book']]);
  for(const chapter of dataset.chapters||[]){
    if(chapter.pdfChapter)inBook.set(chapter.id,'chapter:'+chapter.pdfChapter);
  }
  const nodes=new Map(base.nodes), adjacent=new Map([...base.adjacent].map(([key,edges])=>[key,[...edges]]));
  const edges=[...base.edges];
  for(const [id,item] of extras.nodes) {
    if(inBook.has(id))continue;
    nodes.set(id,item);adjacent.set(id,[]);
  }
  for(const item of extras.edges){
    if(item.from==='import:course'&&inBook.has(item.to))continue;
    const from=inBook.get(item.from)||item.from, to=inBook.get(item.to)||item.to;
    if(!adjacent.has(from)||!adjacent.has(to))continue;
    const edge={...item,from,to};
    edges.push(edge);adjacent.get(from).push(edge);adjacent.get(to).push(edge);
  }
  return {...base,nodes,edges,adjacent};
}
