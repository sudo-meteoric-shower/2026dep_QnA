const compact = text => text.normalize("NFKC").toLowerCase().replace(/\s+/gu,"");
const numberPattern = /图\s*(\d{1,2})\s*[.．、-]\s*(\d{1,3})(?!\d)/gu;
export function wantsFigure(question) {
  return /图\s*\d|图示|示意图|结构图|格式图|流程图|图中|哪[一张幅个]*图/u.test(question.normalize("NFKC"));
}
export function findFigures(rows, question) {
  const q = compact(question);
  const numbers = [...q.matchAll(numberPattern)].map(m => Number(m[1])+"."+Number(m[2]));
  if(numbers.length) return numbers.flatMap(n => {
    const matches=rows.filter(row=>row.number===n);
    return matches.length===1 ? matches : [];
  }).slice(0,2);
  // Named figures only. A query containing just “图中” cannot locate a particular image.
  const strip = text => compact(text).replace(/的/g,"");
  const titleHits=rows.filter(row=>strip(row.title).length>=4 && strip(question).includes(strip(row.title)));
  return titleHits.length===1 ? titleHits : [];
}

export function pureMiss(answer, question="") {
  // An exact echo of a sub-question carries no answer. Any substantive clause keeps the citations.
  const clauses = text => text.split(/[。！？!?；;\n]+/u)
    .map(part=>part.trim().replace(/^(?:问题[：:]\s*)?(?:\d+[.、]\s*)?/u,"").replace(/\.$/u,""))
    .filter(Boolean);
  const echoes = new Set(clauses(question).map(compact));
  const remaining = clauses(answer).filter(part=>!echoes.has(compact(part)));
  if (!remaining.length) return false;
  const missing = /^(?:根据(?:提供的|现有的?)?(?:资料|材料)[，,]\s*)?(?:所给|提供的|现有)?(?:资料|教材|材料|文档|知识库)(?:中|里)?(?:未(?:提及|提供|说明|给出)|没有(?:提及|提供|说明|给出))[^，,：:]{0,60}$/u;
  return remaining.every(part=>!/但|不过|然而/u.test(part) && missing.test(part));
}

export function prepareFigureGraph(graph, book) {
  if(graph?.schema!==1 || graph.version!==book.version || graph.sourceSha!==book.sourceSha ||
     graph.chunkSha!==book.chunkSha || !Array.isArray(graph.figures) || !graph.concepts)return null;
  const frequencies=new Map();
  for(const row of graph.figures)for(const term of row.concepts)
    frequencies.set(term,(frequencies.get(term)||0)+1);
  const concepts=Object.entries(graph.concepts).map(([term,forms])=>{
    const match=forms.map(form=>{
      if(!/^[a-z0-9]+$/i.test(form))return s=>s.includes(form);
      const boundary=new RegExp("(?<![a-z0-9])"+form+"(?![a-z0-9])","i");
      return s=>boundary.test(s);
    });
    const weight=Math.log(1+graph.figures.length/(frequencies.get(term)||1));
    return {term,match,weight};
  });
  return {figures:graph.figures,concepts};
}

// Match the queried concepts and follow explicit figure references or page links from retrieved text.
export function relatedFigure(graph, question, chunkIds) {
  if(!graph || !chunkIds.length || /图\s*\d/u.test(question.normalize("NFKC")))return null;
  const normalized=question.normalize("NFKC").toLowerCase();
  const terms=new Map(graph.concepts.filter(c=>c.match.some(f=>f(normalized))).map(c=>[c.term,c.weight]));
  if(!terms.size)return null;
  // For two named subjects, shared words such as “窗口” cannot support both sides.
  let comparisonSides=[];
  const comparison=normalized.match(/^(.+?)(?:和|与|跟)(.+?)(?:有何|有什么|有哪些|的)?(?:区别|差异|异同|不同)/u);
  if(comparison){
    const sides=comparison.slice(1).map(part=>{
      // A protocol prefix may qualify both subjects, e.g. “TCP 的接收窗口和拥塞窗口”.
      const subject=part.trim().replace(/^[a-z][a-z0-9/-]*\s*(?:的\s*|\s+)(?=[\p{Script=Han}])/u,"");
      return graph.concepts.filter(c=>c.match.some(f=>f(subject))).map(c=>c.term);
    });
    comparisonSides=sides.map((side,i)=>side.filter(t=>!sides[1-i].includes(t)));
    if(comparisonSides.some(side=>!side.length))return null;
  }
  const matches=[];
  for(const figure of graph.figures){
    if(comparisonSides.some(side=>!side.some(t=>figure.concepts.includes(t))))continue;
    const cited=chunkIds.findIndex(id=>figure.referencedBy.includes(id));
    const onPage=chunkIds.findIndex(id=>figure.samePage.includes(id));
    const linked=cited>=0 || onPage>=0;
    const hits=figure.concepts.filter(term=>terms.has(term));
    if(!hits.length)continue;
    const namesLabel=figure.labels.split(" · ").some(label=>{
      const value=compact(label);
      return value.length>=3 && /[\p{Script=Han}a-z]/u.test(value) && compact(question).includes(value);
    });
    const distinctive=hits.some(term=>/\p{Script=Han}/u.test(term) && term.length>=4);
    const termScore=hits.reduce((sum,term)=>sum+terms.get(term),0);
    if(!linked && !distinctive && (hits.length<2 || termScore<6.5))continue;
    if(hits.length<2 && !namesLabel && !distinctive)continue;
    const score=termScore
      +(cited>=0 ? 3/(1+cited) : 0)+(onPage>=0 ? 1/(1+onPage) : 0)+Number(namesLabel);
    matches.push({figure,score});
  }
  matches.sort((a,b)=>b.score-a.score);
  if(!matches.length || (matches[1] && matches[0].score-matches[1].score<1))return null;
  return matches[0].figure;
}
