const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');

async function build({indexInput,app,evaluate,expression}) {
  const start=Date.now();
  const {format,model,weights,lexicalIndex}=await import('../../voice_qa_local/book-search.mjs');
  const input=fs.readFileSync(indexInput);
  const corp=JSON.parse(input);
  const hashes=Object.fromEntries(weights.map(file=>[file,sha(fs.readFileSync(path.join(app,'models',model,file)))]));
  const engineSha=sha(fs.readFileSync(path.join(app,'lib','transformers.min.js')));
  const version=sha(JSON.stringify([format,sha(input),hashes,engineSha])).slice(0,24);
  const root=path.join(app,'book-index');
  fs.mkdirSync(root,{recursive:true});
  const out=path.join(root,version);
  fs.mkdirSync(out,{recursive:true});
  const manifest={format,version,book:corp.book,sourceSha:corp.sourceSha,model,dtype:'q8',modelFiles:hashes,
    engineSha,pageCount:corp.pages.length,layouts:{},defaultMode:'structured-mixed'};
  const current=path.join(root, corp.pages.length===440?'manifest.json':'sample-manifest.json');
  const cached=new Map();
  try {
    const previous=JSON.parse(fs.readFileSync(current,'utf8'));
    if(previous.format===format && previous.engineSha===engineSha && JSON.stringify(previous.modelFiles)===JSON.stringify(hashes)){
      for(const spec of Object.values(previous.layouts)){
        const read=kind=>fs.readFileSync(path.join(root,previous.version,spec.files[kind].name));
        const metadata=read('chunks'),data=read('vectors');
        if(sha(metadata)!==spec.files.chunks.sha || sha(data)!==spec.files.vectors.sha)continue;
        const oldChunks=JSON.parse(metadata);
        const vectors=new Float32Array(data.buffer,data.byteOffset,data.byteLength/4);
        if(vectors.length!==oldChunks.length*spec.dim)continue;
        for(let i=0;i<oldChunks.length;i++)cached.set(oldChunks[i].text,vectors.subarray(i*spec.dim,(i+1)*spec.dim));
      }
    }
  } catch (error) {
    if(error.code!=='ENOENT') console.warn('无法复用旧索引，继续重建',error.message);
  }
  const encode=texts=>evaluate(expression(t=>window.embedBookBatch(t),texts));
  for (const [name,chunks] of Object.entries(corp.layouts)) {
    if (!chunks.length || chunks.some((c,i)=>c.id!==i || !c.text || !c.source)) throw Error('分块 ID 或正文无效');
    let vectors;
    const batchSize=8;
    for (let i=0;i<chunks.length;i+=batchSize) {
      const group=chunks.slice(i,i+batchSize).map(r=>r.text);
      const missing=group.filter(text=>!cached.has(text));
      const computed=missing.length ? await encode(missing) : [];
      let offset=0;
      const values=group.map(text=>cached.get(text)||computed[offset++]);
      const dim=values[0].length;
      vectors ||= new Float32Array(chunks.length*dim);
      if (values.length!==group.length||values.some(v=>v.length!==dim||v.some(x=>!Number.isFinite(x))||
          Math.abs(v.reduce((s,x)=>s+x*x,0)-1)>.02)) throw Error('向量维度/归一化无效');
      for (let j=0;j<values.length;j++) vectors.set(values[j],(i+j)*dim);
      if(i===0) {
        const [solo]=await encode([group[0]]);
        const dot=solo.reduce((s,x,j)=>s+x*values[0][j],0);
        if(dot<.999) throw Error('预建批量向量与浏览器单条向量不一致 '+dot);
        console.log(name+' 索引/网页单条余弦 '+dot);
      }
      if(i%128===0) console.log(name+' '+i+'/'+chunks.length);
    }
    const lexical=lexicalIndex(chunks);
    for(const posting of Object.values(lexical.postings)) {
      if(posting.length%2||posting.some((n,i)=>i%2?n<1:n<0||n>=chunks.length))throw Error('倒排引用无效');
    }
    const artifacts={chunks:Buffer.from(JSON.stringify(chunks)),lexical:Buffer.from(JSON.stringify(lexical)),vectors:Buffer.from(vectors.buffer)};
    const files={};
    for(const [type,data] of Object.entries(artifacts)) {
      const filename=name+'-'+type+(type==='vectors'?'.f32':'.json');
      const temp=path.join(out,filename+'.tmp');
      fs.writeFileSync(temp,data);
      fs.renameSync(temp,path.join(out,filename));
      files[type]={name:filename,bytes:data.length,sha:sha(data)};
    }
    manifest.layouts[name]={count:chunks.length,dim:vectors.length/chunks.length,files};
  }
  manifest.buildMs=Date.now()-start;
  const dest=current;
  fs.writeFileSync(dest+'.tmp',JSON.stringify(manifest,null,2)+'\n');
  fs.renameSync(dest+'.tmp',dest);
  console.log(JSON.stringify(manifest));
}
module.exports={build};
