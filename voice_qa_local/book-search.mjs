export const format = 1;
export const model = 'bge-small-zh-v1.5';
export const weights = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx'];
export const embeddingOptions = {pooling:'mean', normalize:true};
export const queryPrefix = '为这个句子生成表示以用于检索相关文章：';

export function terms(text) {
  const tokens = [];
  for (const word of text.normalize('NFKC').toLowerCase().match(/[\p{Script=Han}]+|[a-z0-9]+(?:[.:/-][a-z0-9]+)*/gu) || []) {
    if (/\p{Script=Han}/u.test(word)) {
      const chars = Array.from(word);
      for (let i=0;i<chars.length;i++) {
        tokens.push(chars[i]);
        if (i+1<chars.length) tokens.push(chars[i]+chars[i+1]);
      }
    } else {
      tokens.push(word);
      const components = word.split(/[.:/-]/);
      if (components.length>1) tokens.push(...components);
    }
  }
  return tokens;
}

export function lexicalIndex(chunks) {
  const postings = Object.create(null);
  const lengths = chunks.map(({text},id) => {
    const counts = new Map();
    const tokens = terms(text);
    for (const token of tokens) counts.set(token,(counts.get(token)||0)+1);
    for (const [token,count] of counts) (postings[token] ||= []).push(id,count);
    return tokens.length;
  });
  return {lengths, postings};
}

function exactPhrases(query, postings, count) {
  const phrases = new Map();
  for (const word of query.normalize('NFKC').match(/[\p{Script=Han}]{4,}/gu) || []) {
    const chars = Array.from(word);
    for (let i=0;i+4<=chars.length;i++) {
      const phrase = chars.slice(i,i+4).join('');
      if (phrases.has(phrase)) continue;
      const df = Math.min(...[0,1,2].map(offset =>
        (postings[chars.slice(i+offset,i+offset+2).join('')]?.length || 0)/2));
      if (df) phrases.set(phrase,Math.log(1+(count-df+.5)/(df+.5)));
    }
  }
  return phrases;
}

export function selectEvidence(chunks, index, query, vector, mixed, limit=3) {
  const dot=(a,b)=>a.reduce((sum,value,i)=>sum+value*b[i],0);
  const dense=chunks.map((k,i)=>({i,score:dot(vector,k.embedding)}));
  dense.sort((a,b)=>b.score-a.score||a.i-b.i);
  if (!mixed) return dense.slice(0,limit).map(({i,score})=>({k:chunks[i],score}));

  const {postings,lengths}=index;
  const mean=lengths.reduce((sum,n)=>sum+n,0)/lengths.length || 1;
  const lexical=new Map();
  for (const token of new Set(terms(query))) {
    if (!Object.hasOwn(postings,token)) continue;
    const docs=postings[token];
    const df=docs.length/2;
    const idf=Math.log(1+(chunks.length-df+.5)/(df+.5));
    for (let j=0;j<docs.length;j+=2) {
      const id=docs[j],count=docs[j+1];
      const score=idf*count*2.2/(count+1.2*(.25+.75*lengths[id]/mean));
      lexical.set(id,(lexical.get(id)||0)+score);
    }
  }
  const fusion=new Map();
  const add=(ids,weight)=>ids.slice(0,24).forEach((id,rank)=>fusion.set(id,(fusion.get(id)||0)+weight/(11+rank)));
  add(dense.map(r=>r.i),1);
  add([...lexical].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).map(([id])=>id),1.5);
  // Boost an exact multi-character match within the candidates, using rare bigrams as the weight.
  const phrases=exactPhrases(query,postings,chunks.length);
  for (const [id,score] of fusion) {
    if (!phrases.size) break;
    const text=chunks[id].text.normalize('NFKC').replace(/\s+/g,'');
    let bonus=0;
    for (const [phrase,idf] of phrases) {
      if (text.includes(phrase)) bonus+=idf;
    }
    fusion.set(id,score+.004*bonus);
  }
  const result=[];
  for (const [id,score] of [...fusion].sort((a,b)=>b[1]-a[1]||a[0]-b[0])) {
    const k=chunks[id];
    if(result.some(({k:prior})=>prior.text===k.text)) continue;
    result.push({k,score});
    if(result.length===limit)break;
  }
  return result;
}
