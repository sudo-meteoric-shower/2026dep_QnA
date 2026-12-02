// Run after building the structured textbook index. No model is loaded.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {networkTerms} from '../../voice_qa_local/book-query.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const app=path.resolve(here,'../../voice_qa_local');
const root=path.join(app,'book-index');
const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
if(!/^[a-f0-9]{24}$/.test(manifest.version)||!/^[a-f0-9]{64}$/.test(manifest.sourceSha))throw Error('教材清单无效');
const versionDir=path.join(root,manifest.version);
const meta=manifest.layouts.structured.files.chunks;
const bytes=fs.readFileSync(path.join(versionDir,meta.name));
if(createHash('sha256').update(bytes).digest('hex')!==meta.sha)throw Error('正文分块与清单不一致');
const chunks=JSON.parse(bytes);
const dir=path.join(versionDir,'figure-graph');
const rows=JSON.parse(execFileSync('python',['-B','-X','utf8',path.join(app,'book_figures.py'),path.resolve(here,'../private'),manifest.sourceSha,dir],{encoding:'utf8',maxBuffer:16*1024*1024,windowsHide:true}));
if(!rows.length)throw Error('没有可用的教材插图或本机 OCR 建库记录');
const norm=s=>s.normalize('NFKC').toLowerCase().trim();
const segmenter=new Intl.Segmenter('zh-CN',{granularity:'word'});
const stop=new Set('示意图 示意 结构 格式 过程 工作 机制 实例 模型 一个 基本 使用 信息 系统 主要 比较 通过 分别 分析 计算 方式 进行 图中 地址 网络'.split(' '));
const vocabulary=new Map();
const add=(key,forms)=>{if(!vocabulary.has(key))vocabulary.set(key,forms);return key};
const codeBoundary=s=>new RegExp('(?<![a-z0-9])'+s+'(?![a-z0-9])','i');
const refs=chunks.map(k=>new Set([...k.text.normalize('NFKC').matchAll(/图\s*(\d{1,2})\s*[.,、·-]\s*(\d{1,3})(?!\d)/gu)].map(m=>Number(m[1])+'.'+Number(m[2]))));
const counts=new Map();
for(const row of rows)counts.set(row.number,(counts.get(row.number)||0)+1);
for(const row of rows){
  const title=norm(row.title), concepts=new Set();
  for(const [code,name] of networkTerms){
    if(codeBoundary(code).test(title)||title.replace(/\s/g,'').includes(name))concepts.add(add(norm(code),[norm(code),name]));
  }
  const subject=title.replace(/(?:的)?(?:基本)?(?:格式|结构|配置|工作过程|示意图)$/u,"").replace(/\s/g,"");
  if(subject.length>=4 && subject.length<=16 && /[\p{Script=Han}]/u.test(subject))concepts.add(add(subject,[subject]));
  for(const {segment,isWordLike} of segmenter.segment(title)){
    if(isWordLike && segment.length>=2 && !stop.has(segment) && /[\p{Script=Han}a-z]/u.test(segment))concepts.add(add(segment,[segment]));
  }
  row.concepts=[...concepts];
  row.samePage=[];row.referencedBy=[];
  for(const [id,k] of chunks.entries()){
    if(k.pdf[0]<=row.page && row.page<=k.pdf[1])row.samePage.push(id);
    if(counts.get(row.number)===1 && refs[id].has(row.number))row.referencedBy.push(id);
  }
}
const graph={schema:1,sourceSha:manifest.sourceSha,version:manifest.version,chunkSha:meta.sha,concepts:Object.fromEntries(vocabulary),figures:rows};
const tmp=path.join(dir,randomUUID()+'.tmp'),dest=path.join(dir,'graph.json');
try{fs.writeFileSync(tmp,JSON.stringify(graph));fs.renameSync(tmp,dest)}finally{fs.rmSync(tmp,{force:true})}
console.log(JSON.stringify({figures:rows.length,concepts:vocabulary.size,chunks:chunks.length,pages:new Set(rows.map(r=>r.page)).size,conceptEdges:rows.reduce((n,r)=>n+r.concepts.length,0),references:rows.reduce((n,r)=>n+r.referencedBy.length,0),samePage:rows.reduce((n,r)=>n+r.samePage.length,0),graphBytes:fs.statSync(dest).size,imageBytes:[...new Set(rows.map(r=>r.thumbnail))].reduce((n,f)=>n+fs.statSync(path.join(dir,f)).size,0)}));
