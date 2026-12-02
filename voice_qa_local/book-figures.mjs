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

export function pureMiss(answer) {
  // Only switch on a standalone abstention; keep cited answers with a partial gap.
  const text=answer.trim().replace(/[。.!！]$/u,"");
  if(/[。；;！？!?]/u.test(text) || /但|不过|然而/u.test(text))return false;
  return /^(?:根据(?:提供的|现有的?)?(?:资料|材料)[，,]\s*)?(?:所给|提供的|现有)?(?:资料|教材|材料|文档|知识库)(?:中|里)?(?:未(?:提及|提供|说明|给出)|没有(?:提及|提供|说明|给出))[^，,：:]{0,60}$/u.test(text);
}
