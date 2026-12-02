const fs = require('node:fs');
const path = require('node:path');
const {spawn,execFileSync} = require('node:child_process');
const runDir = path.resolve(__dirname);
const app = path.join(runDir, '..', 'voice_qa_local');
const webgpu = process.argv.includes('--webgpu');
const nativeGpu = process.argv.includes('--native-gpu');
const reuseLoadedNative = process.argv.includes('--reuse-loaded-native');
const asrInputOnly = process.argv.includes('--asr-input-only');
const asrSuiteModel=process.argv.find(arg=>arg.startsWith('--asr-suite='))?.slice('--asr-suite='.length);
if(asrInputOnly && !nativeGpu) throw new Error('语音输入测试使用本机 Vulkan 版页面，不加载问答模型');
if(asrSuiteModel && (!asrInputOnly || !['base','small'].includes(asrSuiteModel))) throw new Error('请指定语音输入测试和有效的 ASR 对照模型');
if(reuseLoadedNative && !nativeGpu) throw new Error('只能复用已加载的本机 Vulkan 服务');
const high=process.argv.includes('--high');
const matrix=process.argv.includes('--matrix');
const comparison = process.argv.find(arg => arg.startsWith('--compare='))?.split('=')[1];
const ortProbe=process.argv.find(arg=>arg.startsWith('--ort-probe='))?.split('=')[1];
if(ortProbe && !['trace','single','no-opt','no-opt-single'].includes(ortProbe)) throw new Error('未知 WASM 探测模式');
const requestedModel=process.argv.find(arg=>arg.startsWith('--model='))?.split('=')[1];
const supportedModels=['qwen3_06b','qwen25_15b','qwen3_17b','qwen3_4b_2507'];
if(requestedModel && !supportedModels.includes(requestedModel)) throw new Error('未知问答模型');
const questionId=process.argv.find(arg=>arg.startsWith('--question='))?.split('=')[1];
if(questionId && !comparison) throw new Error('单题测试需要指定对照模式');
const qwenFourTrial=requestedModel==='qwen3_4b_2507';
if(qwenFourTrial && (!webgpu || comparison!=='candidate')) throw new Error('Qwen3-4B 对照需要候选页面和 WebGPU');
const cdpTimeout=requestedModel==='qwen3_17b'||qwenFourTrial?180000:60000;
const switchAfterLoad=process.argv.includes('--switch-after-load');
if(switchAfterLoad && (!comparison || !requestedModel)) throw new Error('切换测试需要指定对照模式和目标模型');
const promptProbe=process.argv.find(arg=>arg.startsWith('--prompt-probe='))?.split('=')[1];
if(promptProbe && !['original','evidence-last','brief','faithful'].includes(promptProbe)) throw new Error('未知提示词探测模式');
const requestedThreads=process.argv.find(arg=>arg.startsWith('--wasm-threads='))?.split('=')[1];
if(requestedThreads && !['2','4','8','12','16'].includes(requestedThreads)) throw new Error('未知 WASM 线程数');
const monitorResources=process.argv.includes('--monitor-resources');
if(monitorResources && !requestedThreads) throw new Error('资源对照需要指定线程数');
if(webgpu && (!monitorResources || comparison!=='candidate')) throw new Error('WebGPU 测评需要候选页面与资源监控');
if(nativeGpu && (webgpu || requestedModel || !monitorResources || comparison!=='candidate')) {
  throw new Error('Vulkan 测评需要候选页面与资源监控，并使用固定的 Qwen3.5-4B');
}
const studySet = process.argv.find(arg=>arg.startsWith('--study-set='))?.slice('--study-set='.length);
const studyEmbedding = process.argv.find(arg=>arg.startsWith('--study-emb='))?.slice('--study-emb='.length);
if (studySet && (!/^[a-z0-9-]+$/.test(studySet) || !['small','base'].includes(studyEmbedding) || comparison!=='candidate')) throw new Error('无效的检索对照参数');
const contextTrial=process.argv.includes('--context-trial');
if((contextTrial || promptProbe || requestedThreads) && comparison!=='candidate') throw new Error('上下文试验需要本地候选页面');
const holdout=process.argv.includes('--holdout');
const fresh=process.argv.includes('--fresh');
const resultTag=process.argv.find(arg=>arg.startsWith('--result-tag='))?.split('=')[1];
if(resultTag && !/^[a-z0-9-]+$/.test(resultTag)) throw new Error('结果标签只支持字母、数字和连字符');
const comparisonModes = ['teacher', 'current', 'single', 'small', 'candidate', 'candidate-small'];
if (comparison && !comparisonModes.includes(comparison)) throw new Error('未知对照模式');
const diagnostic=process.argv.find(arg=>arg.startsWith('--diagnose='))?.split('=')[1];
if(diagnostic && !['default','single-thread','context','context-cleanup'].includes(diagnostic)) throw new Error('未知 1.5B 诊断模式');
const audit=Boolean(ortProbe) || Boolean(diagnostic) || Boolean(comparison) || matrix || process.argv.includes('--audit');
const auditDir=path.join(runDir,'静音评测');
const resultName=ortProbe?'1.7B-probe-'+ortProbe+(high?'-q4f16':'-q8'):diagnostic?'1.5B-'+diagnostic:comparison?comparison+(fresh?'-fresh':holdout?'-holdout':''):matrix?'模型切换':high?'高精度':'实测';
const resultFile=path.join(auditDir,resultName+(resultTag?'-'+resultTag:'')+'.json');
const gpuMemory=execFileSync('nvidia-smi',['--query-gpu=memory.free','--format=csv,noheader,nounits'],{encoding:'utf8',windowsHide:true}).trim();
const indexInput=process.argv.find(arg=>arg.startsWith('--build-book='))?.slice('--build-book='.length);
const bookTest=process.argv.find(arg=>arg.startsWith('--test-book='))?.slice('--test-book='.length);
const bookRetrieveOnly=process.argv.includes('--book-retrieve-only');
const bookSmoke=process.argv.includes('--book-smoke');
const bookTrace=process.argv.includes('--book-trace');
const bookEvidence=process.argv.find(arg=>arg.startsWith('--book-evidence='))?.slice('--book-evidence='.length);
if(bookTrace && !bookRetrieveOnly) throw new Error('候选排名诊断只能在单测检索时使用');
if(bookEvidence && (!bookTest || bookRetrieveOnly)) throw new Error('定点证据对照需要运行整书生成');
const bookRankingRef=process.argv.find(arg=>arg.startsWith('--book-ranking-ref='))?.slice('--book-ranking-ref='.length);
const bookInstruction=process.argv.find(arg=>arg.startsWith('--book-instruction='))?.slice('--book-instruction='.length);
if(bookRankingRef && (!bookTest || !/^[0-9a-f]{7,40}$/.test(bookRankingRef))) throw new Error('检索对照需要提交 SHA');
if(bookInstruction && (!bookTest || bookRetrieveOnly)) throw new Error('生成指令对照需要运行整书生成');
const bookVectorPath=process.argv.find(arg=>arg.startsWith('--book-query-vectors='))?.slice('--book-query-vectors='.length);
if(bookVectorPath && (!bookTest || !webgpu || bookRetrieveOnly || bookSmoke)) throw new Error('预先编码的查询向量仅用于静音问答对照');
const bookEvidenceOrder=process.argv.find(arg=>arg.startsWith('--book-evidence-order='))?.slice('--book-evidence-order='.length);
if(bookEvidenceOrder && (!bookTest || bookRetrieveOnly || !['last','one'].includes(bookEvidenceOrder))) throw new Error('证据顺序对照参数无效');
const bookManifest=process.argv.find(arg=>arg.startsWith('--book-manifest='))?.slice('--book-manifest='.length);
if(bookManifest && !bookTest) throw new Error('索引清单对照需要运行整书测评');
const bookMode=process.argv.find(arg=>arg.startsWith('--book-mode='))?.slice('--book-mode='.length);
if(bookRetrieveOnly && (!bookTest || bookSmoke)) throw new Error('单测检索需指定教材题目且不能混用临时文件回归');
if(bookTest && ((!(webgpu || nativeGpu) && !bookRetrieveOnly) || comparison!=='candidate' || !/^(fixed|structured)-(dense|mixed)$/.test(bookMode||''))) throw new Error('整书测试需指定 GPU 后端及有效分块和检索模式');
const privateDir=path.join(runDir,'private');
const freeRam=require('node:os').freemem();
console.log('启动前可用资源',gpuMemory+' MiB 显存',Math.round(freeRam/2**20)+' MiB 内存');
// 复用路径只增加静音浏览器，不另加载 GPU 模型；仍保留测试中的 4 GiB RAM/1 GiB 显存保护。
const startVram=asrInputOnly||reuseLoadedNative?1024:(webgpu || nativeGpu)?6144:512;
const startRam=asrInputOnly||reuseLoadedNative?5:monitorResources?8:7;
if(Number(gpuMemory)<startVram || freeRam<startRam*2**30) throw new Error('可用资源不足，本轮未启动测试');
const profile = fs.mkdtempSync(path.join(runDir, 'edge-profile-'));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const shortVoiceRun = process.argv.includes('--short-voice');
const classroomVoiceRun = process.argv.includes('--classroom-voice');
const voiceOnly = shortVoiceRun || classroomVoiceRun;
const fixture = audit || classroomVoiceRun ? 'voice_classroom.wav' : shortVoiceRun ? 'voice_short.wav' : 'voice_fixture.wav';
const hostname = '127.0.0.1';
const params=new URLSearchParams();
if(nativeGpu) params.set('backend','vulkan');
else if(!webgpu)params.set('backend','wasm');
params.set('book',bookMode || 'off');
const origin = 'http://' + hostname + ':' + (nativeGpu ? 8001 : 8000);
const url = origin + '/voice_qa_assistant_local.html?' + params;
const summary = {comparison,diagnostic,ortProbe,promptProbe,requestedThreads,loadedModelFiles:[],resources:{freeVramMiB:Number(gpuMemory),freeRamMiB:Math.round(freeRam/2**20)},errors: [], failedRequests: [], remoteRequests: [], checks: {}};
if(bookTest) summary.bookTrial={mode:bookMode,rankingRef:bookRankingRef,manifestOverride:!!bookManifest,
  reusedVectors:!!bookVectorPath,evidenceOrder:bookEvidenceOrder,instruction:bookInstruction,verifiedEvidence:!!bookEvidence};
if(ortProbe) summary.wasmTrace=[];
if(webgpu) summary.runtimeWarnings=[];
const edgeArgs = [
  '--headless=new','--mute-audio','--edge-skip-compat-layer-relaunch', ...(webgpu ? ['--force_high_performance_gpu'] : ['--disable-gpu']), '--window-size=1450,950', '--remote-debugging-port=0', '--user-data-dir=' + profile,
  '--no-first-run', '--disable-background-networking', '--disable-component-update',
  '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
  '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream',
  '--use-file-for-fake-audio-capture=' + path.join(runDir, fixture) + '%noloop',
  'about:blank'
];
const server = reuseLoadedNative ? null : spawn('python', ['-u','serve.py',...(nativeGpu ? ['--native-gpu'] : [])],
  {cwd:app, windowsHide:true, stdio:['ignore','ignore','pipe']});
function stopServer() {
  if(!server) return;
  if(nativeGpu && server.pid && server.exitCode===null){
    try {execFileSync('taskkill.exe',['/PID',String(server.pid),'/T','/F'],{windowsHide:true,stdio:'ignore',timeout:10000});}
    catch {server.kill();}
  }else server.kill();
}
if(server) server.stderr.pipe(fs.createWriteStream(path.join(runDir,'http.log')));
const edge = spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', edgeArgs, {windowsHide:true, stdio:['ignore','ignore','pipe']});
edge.stderr.pipe(fs.createWriteStream(path.join(runDir,'browser.log')));
for (const child of [server,edge]) child?.on('error', e => summary.errors.push(e.message));
function stopBrowser() {
  if (!edge.pid || edge.exitCode !== null) return;
  try {
    execFileSync('taskkill.exe', ['/PID', String(edge.pid), '/T', '/F'], {
      windowsHide: true, stdio: 'ignore', timeout: 10000,
    });
  } catch {
    edge.kill();
  }
}
let ws, resourceAbort;
const pending = new Map();
let stopMonitoring;
if(monitorResources){
  summary.runtimeResources={samples:[]};
  stopMonitoring=require('./verify_resource_monitor.cjs').startResourceMonitor(summary.runtimeResources,message=>{
    resourceAbort=new Error(message);
    // 仅关闭为本次评测新建的浏览器和服务器。
    // Edge 偶尔重启浏览器主进程，先经本次调试连接关闭同一实例。
    if(ws?.readyState===WebSocket.OPEN) ws.send(JSON.stringify({id:0,method:'Browser.close'}));
    stopBrowser();
    stopServer();
    ws?.close();
    for(const callback of pending.values()) callback({error:{message}});
    pending.clear();
  });
}
let id = 0;
function cdp(method, params = {}) {
  if(resourceAbort) return Promise.reject(resourceAbort);
  return new Promise((resolve, reject) => {
    const requestId = ++id;
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(resourceAbort || new Error('CDP timeout: ' + method));
    }, cdpTimeout);
    pending.set(requestId, data => {
      clearTimeout(timer);
      if (data.error) reject(new Error(JSON.stringify(data.error)));
      else resolve(data.result);
    });
    ws.send(JSON.stringify({id:requestId, method, params}));
  });
}
async function poll(fn, ms, label) {
  const limit = Date.now() + ms;
  do {
    const value = await fn();
    if (value) return value;
    if(resourceAbort) throw resourceAbort;
    await pause(350);
  } while (Date.now() < limit);
  throw new Error('Timed out: ' + label);
}
async function evaluate(expression) {
  const data = await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
  if (data.exceptionDetails) throw new Error(data.exceptionDetails.exception?.description || data.exceptionDetails.text);
  return data.result.value;
}
function expression(fn, arg) {
  return '(' + fn.toString() + ')(' + (arg === undefined ? '' : JSON.stringify(arg)) + ')';
}
const log = (key, value) => {summary.checks[key] = value; console.log(key, JSON.stringify(value));};
const assert = (cond, detail) => {if (!cond) throw new Error(detail);};
const waitEvent = (type, ms=120000) => poll(() => evaluate(expression(t => {
  return window.testEvents.find(e => e.type === 'error') || window.testEvents.find(e => e.type === t);
}, type)),ms,type).then(event => {
  if (event.type === 'error') throw new Error(event.stage + ': ' + event.message);
  return event;
});
async function button(selector) {
  const rect = await evaluate(expression(sel => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return {x: r.x + r.width/2, y:r.y + r.height/2};
  }, selector));
  await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...rect,button:'left',clickCount:1});
  await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',...rect,button:'left',clickCount:1});
}
async function answer(label, question, useRag) {
  await evaluate(expression(({question,useRag}) => {
    window.testEvents.length = 0;
    window.gpuStart = window.gpuSubmissions;
    document.querySelector('#ragToggle').checked = useRag;
    document.querySelector('#questionInput').value = question;
  }, {question,useRag}));
  await button('button[title="发送问题"]');
  return collectAnswer(label);
}
async function collectAnswer(label) {
  const result = await waitEvent('answer',requestedModel==='qwen3_17b'?360000:240000);
  const metrics = await evaluate(expression(() => {
    const deltas = window.testEvents.filter(e => e.type === 'answer-delta');
    return {deltas:deltas.length,firstMs:deltas.length ? Math.round(deltas[0].ts - window._t0) : null,
      retrievalMs:window.testEvents.find(e=>e.type==='retrieval-done')?.ms,
      totalMs:Math.round(window.testEvents.find(e => e.type === 'answer').ts - window._t0),
      contextTrial:window.testEvents.find(e=>e.type==='context-trial'),
      gpuSubmissions: window.gpuStart === undefined ? undefined : window.gpuSubmissions-window.gpuStart,
      raw: window.testEvents.find(e=>e.type==='raw-answer')?.text,
      bookTrace:window.testEvents.find(e=>e.type==='book-trace')?.value,
      sourceShown:[...document.querySelectorAll('details > summary')].some(el => el.textContent.includes('RAG 引用来源'))};
  }));
  if(webgpu && !bookRetrieveOnly) assert(metrics.gpuSubmissions>0,label+' 生成期间未记录 GPU 命令提交');
  log(label, {...metrics, text:result.text, usedRag:result.usedRag, sources:result.sources, generation:result.generation});
  if(!comparison) assert(result.text && !result.text.includes('模型未返回有效内容'), label + ' returned no usable answer');
  return result;
}
function getLocal(url){
  return new Promise((resolve,reject)=>{
    require('node:http').get(url,res=>{
      const parts=[];
      res.on('data',part=>parts.push(part));
      res.on('end',()=>resolve({ok:res.statusCode===200,body:Buffer.concat(parts).toString('utf8')}));
      res.on('error',reject);
    }).on('error',reject);
  });
}
async function run() {
  if(reuseLoadedNative){
    const [page,status]=await Promise.all([getLocal(url),getLocal(origin+'/api/llm/status')]);
    const expected=fs.readFileSync(path.join(app,'voice_qa_assistant_local.html'),'utf8');
    assert(page.ok && page.body===expected,'8001 未提供本工作树的问答页面');
    assert(status.ok && JSON.parse(status.body).ready===true,'本机 Vulkan 尚未就绪；不会代为加载或重启');
    summary.reusedNative=true;
  }else{
    await poll(async () => {try{return (await getLocal(url)).ok;} catch {return false;}},15000,'HTTP');
  }
  const debugFile = path.join(profile,'DevToolsActivePort');
  const port = await poll(() => {
    try {return fs.readFileSync(debugFile,'utf8').split(/\s/)[0];} catch {return null;}
  },20000,'Edge remote debug port');
  const target = JSON.parse((await getLocal('http://' + hostname + ':' + port + '/json/list')).body).find(t => t.type === 'page');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject) => {ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  const requests = new Map();
  ws.addEventListener('message', ({data}) => {
    const event = JSON.parse(data);
    if (event.id && pending.has(event.id)) {pending.get(event.id)(event);pending.delete(event.id);}
    if (event.method === 'Page.javascriptDialogOpening') {
      summary.errors.push(event.params.message);
      cdp('Page.handleJavaScriptDialog',{accept:true}).catch(e => summary.errors.push(e.message));
    }
    if(ortProbe && event.method==='Runtime.consoleAPICalled'){
      const values=event.params.args.map(arg=>arg.value??arg.description);
      const message=values.join(' ');
      if(message.startsWith('ORT-PROBE ')){
        summary.wasmTrace.push(JSON.parse(message.slice('ORT-PROBE '.length)));
      }else if(/Session|onnxruntime|memory|wasm|kernel|Ort[A-Z]|allocat|Abort/i.test(message)){
        summary.wasmTrace.push({type:event.params.type,message});
      }
    }
    if (event.method === 'Runtime.consoleAPICalled' && event.params.type === 'error'){
      const message=event.params.args.map(a=>a.value||a.description).join(' ');
      if(webgpu && /\[W:onnxruntime:/i.test(message)) summary.runtimeWarnings.push(message);
      else if(!ortProbe || !/\[[IVW]:onnxruntime:/i.test(message)) summary.errors.push(message);
    }
    if (event.method === 'Runtime.exceptionThrown') summary.errors.push(event.params.exceptionDetails.exception?.description || event.params.exceptionDetails.text);
    if (event.method === 'Log.entryAdded' && event.params.entry.level === 'error')
      summary.errors.push(event.params.entry.text + (event.params.entry.url ? ' ' + event.params.entry.url : ''));
    if (event.method === 'Network.requestWillBeSent') {
      const {requestId, request} = event.params;
      requests.set(requestId, request.url);
      if(diagnostic || ortProbe) requests.set(requestId+':method', request.method);
      if (/^https?:/.test(request.url) && !request.url.startsWith(origin+'/')) summary.remoteRequests.push(request.url);
    }
    if (event.method === 'Network.responseReceived' &&
        ((diagnostic && event.params.response.url.includes('/models/Qwen2.5-1.5B-Instruct/')) ||
         (ortProbe && event.params.response.url.includes('/models/Qwen3-1.7B-ONNX/')))){
      const {url,status}=event.params.response;
      const method=requests.get(event.params.requestId+':method');
      summary.loadedModelFiles.push({url,status,method});
    }
    if (event.method === 'Network.responseReceived' && event.params.response.status >= 400)
      summary.failedRequests.push({status:event.params.response.status,url:event.params.response.url});
    if (event.method === 'Network.loadingFailed' && !event.params.canceled)
      summary.failedRequests.push({status:event.params.errorText,url:requests.get(event.params.requestId)});
  });
  await cdp('Page.enable');
  await cdp('Network.enable');
  await cdp('Runtime.enable');
  await cdp('Log.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:expression(silent => {
    window.testEvents = [];
    window.testSpeech = [];
    window.addEventListener('engine-msg', e => {
      if (e.detail.type !== 'progress' && e.detail.type !== 'index-progress') {
        window.testEvents.push({...e.detail,ts:performance.now()});
      }
    });
    const speak = speechSynthesis.speak.bind(speechSynthesis);
    speechSynthesis.speak = utterance => {
      window.testSpeech.push({event:'queued',lang:utterance.lang,voice:utterance.voice?.name,text:utterance.text});
      for (const event of ['start','end','error']) utterance.addEventListener(event,e => window.testSpeech.push({event,error:e.error}));
      if (silent) return;
      utterance.volume=0;
      return speak(utterance);
    };
  },audit)});
  if(comparison || diagnostic || ortProbe){
    let html = ortProbe ? require('./verify_1_7b.cjs').instrument(
      fs.readFileSync(path.join(app,'voice_qa_assistant_local.html'),'utf8'),ortProbe)
      : diagnostic ? require('./verify_1_5b.cjs').instrument(
      fs.readFileSync(path.join(app,'voice_qa_assistant_local.html'),'utf8'),diagnostic==='single-thread'?1:null)
      : comparison==='teacher'
      ? execFileSync('git',['show','7279dec:voice_qa_local/voice_qa_assistant_local.html'],
          {cwd:path.dirname(app),encoding:'utf8',windowsHide:true}).replaceAll('./ort2/','./ort/')
      : comparison.startsWith('candidate')
        ? fs.readFileSync(path.join(app,'voice_qa_assistant_local.html'),'utf8')
        : execFileSync('git',['show','76367a2:voice_qa_local/voice_qa_assistant_local.html'],
            {cwd:path.dirname(app),encoding:'utf8',windowsHide:true});
    if(reuseLoadedNative){
      const load='const info=await NativeChat.load();';
      assert(html.includes(load),'找不到 Vulkan 加载入口');
      html=html.replace(load,'const info=await NativeChat.status(); if(!info.ready) throw new Error("已加载的 Vulkan 服务不再就绪");');
    }
    if(qwenFourTrial) html=require('./verify_qwen_4b.cjs').instrument(html);
    if(!diagnostic){
      const cleanup = /answer=cleanAnswer\(answer(?:,generation\?\.finishReason)?\);/;
      assert(cleanup.test(html),'找不到答案清洗入口');
      html=html.replace(cleanup,call=>'emit({type:"raw-answer",text:answer});'+call);
    }
    if(bookVectorPath){
      const vectors=JSON.parse(fs.readFileSync(bookVectorPath,'utf8'));
      const questions=JSON.parse(fs.readFileSync(bookTest,'utf8'));
      for (const {question} of questions) {
        const vector=Object.hasOwn(vectors,question) && vectors[question];
        assert(Array.isArray(vector) && vector.length===512 && vector.every(Number.isFinite),'缺失或损坏的预编码向量');
      }
      const init='let book=null;';
      const condition='if(m.useRag && (KB.length || combinedBook) && embed){';
      const encode='const qv=Array.from(out.data);';
      const embeddingInput=html.includes('"+retrievalText,{pooling:')?'retrievalText':'q';
      const embedLine='const out=await embed("为这个句子生成表示以用于检索相关文章："+'+embeddingInput+',{pooling:"mean",normalize:true});';
      assert([init,condition,embedLine,encode].every(marker=>html.includes(marker)),'找不到预编码的检索对照入口');
      html=html.replace(init,init+'const testVectors=new Map('+JSON.stringify(Object.entries(vectors))+');')
        .replace(condition,condition.replace('&& embed','&& combinedBook'))
        .replace(embedLine,'')
        .replace(encode,'const qv=testVectors.get(q);');
    }
    if(bookTrace){
      const anchor='const qv=Array.from(out.data);';
      assert(html.includes(anchor),'找不到查询向量');
      html=html.replace(anchor,anchor+'if(combinedBook) emit({type:"book-trace",value:{vector:qv}});');
    }
    const instructionPattern=/q\+"\\n"\+ragInstruction\(q?\)/;
    if(bookInstruction){
      assert(instructionPattern.test(html),'找不到教材生成指令');
      html=html.replace(instructionPattern,call=>'q+"\\n"+(combinedBook ? '+JSON.stringify(bookInstruction)+' : '+call.slice('q+"\\n"+'.length)+')');
    }
    if(bookEvidence){
      const supplied=JSON.parse(fs.readFileSync(bookEvidence,'utf8'));
      const anchor='// Qwen3 系列需关闭思考';
      assert(html.includes(anchor),'找不到生成入口');
      html=html.replace(anchor,'const supplied=new Map('+JSON.stringify(Object.entries(supplied))+').get(q);'+
        'if(supplied) {sources=[supplied]; evidence="资料1（"+supplied.source+"）："+supplied.text; if(typeof calculationGrounded!=="undefined") calculationGrounded=false;}'+anchor);
    }
    if(bookRetrieveOnly){
      const edge='emit({type:"retrieval-done",ms:performance.now()-bookRetrievalStart});';
      assert(html.includes(edge),'找不到检索完成点');
      html=html.replace('if(!llm) throw new Error("问答模型未加载");','').replace(edge,edge+'emit({type:"answer",text:"",sources,usedRag:!!evidence});return;');
    }
    if(comparison==='single'){
      const marker='KB.map(k=>({k,score:cosine(qv,k.embedding)}))';
      assert(html.includes(marker),'找不到证据排序入口');
      html=html.replace(marker,'KB.filter(k=>k.source===window.testExpectedSource).map(k=>({k,score:cosine(qv,k.embedding)}))');
    }
    // 对照试验固定原指令，再由对应试验选择变量；默认测评直接运行页面的正式指令。
    if (promptProbe || studySet) {
      html=html.replace(instructionPattern, 'q+"\\n请只给出有依据的答案。"');
    }
    if(contextTrial || promptProbe || requestedThreads){
      html=require('./verify_context_trial.cjs').instrument(html,promptProbe);
      if(requestedThreads){
        const threadOption='wasm.numThreads = window.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;';
        assert(html.includes(threadOption),'找不到 WASM 线程配置');
        html=html.replace(threadOption,'wasm.numThreads = '+Number(requestedThreads)+';');
      }
    }
    if(bookEvidenceOrder){
      const anchor='evidence=ranked.map((r,i)';
      assert(html.includes(anchor),'找不到证据顺序入口');
      const rows=bookEvidenceOrder==='last'?'[...ranked].reverse()':'ranked.slice(0,1)';
      html=html.replace(anchor,'evidence='+rows+'.map((r,i)');
    }
    if (studySet) {
      const original = '请只给出有依据的答案。';
      const marker = '          let system=m.system';
      const ranked = '            sources=ranked.map';
      assert([original,marker,ranked].every(s=>html.includes(s)), '找不到阅读理解评测入口');
      html=html.replace('\\n'+original+'"', '\\n"+(typeof window.studyPrompt==="string" ? window.studyPrompt : window.studyPrompt ? '+JSON.stringify(require('./verify_context_trial.cjs').faithfulInstruction)+' : "'+original+'")')
        .replace(marker, '          const retrievalStart=performance.now();\n'+marker)
        .replace(ranked, '            emit({type:"study-retrieval",ms:performance.now()-retrievalStart});\n'+ranked);
      assert(html.includes('window.studyPrompt ?'), '回答指令未接入');
    }
    const body=Buffer.from(html,'utf8').toString('base64');
    const searchURL=new URL('./book-search.mjs',url).href;
    const manifestURL=new URL('./book-index/manifest.json',url).href;
    const manifest=bookManifest && fs.readFileSync(bookManifest).toString('base64');
    const originalRanking=bookRankingRef && execFileSync('git',['show',bookRankingRef+':voice_qa_local/book-search.mjs'],
      {cwd:path.dirname(app),windowsHide:true}).toString('base64');
    ws.addEventListener('message',({data})=>{
      const event=JSON.parse(data);
      if(event.method==='Fetch.requestPaused'){
        const requestURL=event.params.request.url;
        const isSearch=requestURL===searchURL;
        const isManifest=requestURL===manifestURL;
        cdp('Fetch.fulfillRequest',{requestId:event.params.requestId,responseCode:200,
          responseHeaders:[
            {name:'Content-Type',value:isSearch?'text/javascript; charset=utf-8':isManifest?'application/json':'text/html; charset=utf-8'},
            {name:'Cross-Origin-Opener-Policy',value:'same-origin'},
            {name:'Cross-Origin-Embedder-Policy',value:'require-corp'}
          ],body:isSearch?originalRanking:isManifest?manifest:body}).catch(error=>summary.errors.push(error.message));
      }
    });
    const patterns=[{urlPattern:url,resourceType:'Document'}];
    if(originalRanking) patterns.push({urlPattern:searchURL,resourceType:'Script'});
    if(manifest) patterns.push({urlPattern:manifestURL});
    await cdp('Fetch.enable',{patterns});
  }
  if (webgpu) {
    await cdp('Page.addScriptToEvaluateOnNewDocument',{source:expression(() => {
      window.gpuSubmissions = 0;
      const submit = GPUQueue.prototype.submit;
      GPUQueue.prototype.submit = function(...args) {
        const result = submit.apply(this,args);
        window.gpuSubmissions++;
        return result;
      };
    })});
  }
  await cdp('Page.navigate',{url});
  await poll(async () => {
    try {return await evaluate('document.readyState === "complete" && typeof window.EnginePost === "function"');}
    catch {return false;}
  },30000,'page');
  const selfCheck = await waitEvent('local-checked');
  log('selfCheck',selfCheck.result);
  assert(Object.values(selfCheck.result).every(v=>v.ok),'local default weights missing');
  if(indexInput){
    await button('#embBtn');
    await waitEvent('emb-ready');
    await require('./self_build/index.cjs').build({indexInput, app, evaluate, expression});
    return;
  }
  if(diagnostic){
    await evaluate(`(() => {
      const select=document.getElementById('llmModel');
      if(select.value==='qwen25_15b') return;
      window.testEvents.length=0;
      select.value='qwen25_15b';
      onModelChange('llm');
    })()`);
    const selectedCheck=await waitEvent('local-checked');
    assert(selectedCheck.result.llm.ok && selectedCheck.result.llm.label==='Qwen2.5-1.5B','1.5B 诊断模型自检失败');
    await button('#llmBtn');
    await waitEvent('llm-ready');
    for(const test of require('./verify_1_5b.cjs').cases(diagnostic)){
      await evaluate(expression(data=>{
        window.diagnosticRun=data;
        window.testEvents.length=0;
        document.getElementById('questionInput').value=data.question;
      },test));
      await button('button[title="发送问题"]');
      const result=await waitEvent('answer',240000);
      const trace=await waitEvent('diagnostic-answer');
      const {type,ts,...fields}=trace;
      summary.checks[test.id]={...fields,cleaned:result.text,expected:test.expected};
      console.log(test.id,JSON.stringify({expected:test.expected,firstDifference:fields.firstDifference,
        threads:fields.wasmThreads,count:fields.outputIDs.length,hitCap:fields.hitCap,
        returnedMatchesRaw:fields.returned===fields.raw,cleaned:result.text}));
    }
    return;
  }
  const modelChoice=(ortProbe?'qwen3_17b':null) || requestedModel || (comparison==='small' || comparison==='candidate-small' ? 'qwen3_06b' : null);
  const chooseModel=async()=>{
    await evaluate(expression(model=>{
      window.testEvents=window.testEvents.filter(event=>event.type!=='local-checked');
      document.getElementById('llmModel').value=model;
      onModelChange('llm');
    },modelChoice));
    const selected=await waitEvent('local-checked');
    log('requestedModel', {model:modelChoice,files:selected.result.llm,precision:high?'high':'fast'});
    assert(selected.result.llm.ok,'所选问答模型文件未就绪');
  };
  if (studySet) {
    await evaluate(expression(value=>{
      window.testEvents.length=0;
      document.getElementById('embModel').value=value;
      onModelChange('emb');
    },studyEmbedding));
    const check=await waitEvent('local-checked');
    assert(check.result.emb.ok && check.result.emb.label==='bge-'+studyEmbedding+'-zh','向量模型自检失败');
    log('studyEmbedding',check.result.emb.label);
  }
  if(modelChoice && !switchAfterLoad) await chooseModel();
  if(high) await evaluate("document.getElementById('precisionSelect').value='high';onPrecisionChange()");
  if(asrInputOnly){
    if(asrSuiteModel) await evaluate(expression(model=>{
      document.querySelector('#asrModel').value=model;
      onModelChange('asr');
    },asrSuiteModel));
    await button('#asrBtn');
    log('asr',await waitEvent('asr-ready'));
    if(asrSuiteModel){
      const fixtures=JSON.parse(fs.readFileSync(path.join(runDir,'self_build','speech_questions.json'),'utf8').replace(/^\uFEFF/,''));
      for(const fixture of fixtures){
        assert(/^net\d\d$/.test(fixture.id),'无效的录音测试编号');
        const audio=fs.readFileSync(path.join(privateDir,'speech-fixtures',fixture.id+'.wav'));
        await evaluate(expression(({id,audio})=>{
          window.testEvents.length=0;
          const bytes=Uint8Array.from(atob(audio),c=>c.charCodeAt(0));
          const view=new DataView(bytes.buffer);
          let fmt=null, data=null;
          for(let offset=12;offset+8<=bytes.length;){
            const type=String.fromCharCode(...bytes.subarray(offset,offset+4));
            const len=view.getUint32(offset+4,true), begin=offset+8;
            if(begin+len>bytes.length) throw new Error('损坏的 WAV 文件');
            if(type==='fmt ' && len>=16) fmt=[view.getUint16(begin,true),view.getUint16(begin+2,true),view.getUint32(begin+4,true),view.getUint16(begin+14,true)];
            if(type==='data') data=bytes.subarray(begin,begin+len);
            offset=begin+len+(len%2);
          }
          if(String(fmt)!=='1,1,16000,16' || !data?.length || data.length%2) throw new Error('录音须为 16 kHz PCM16 单声道');
          const dv=new DataView(data.buffer,data.byteOffset,data.byteLength), raw=Float32Array.from({length:data.length/2},(_,i)=>dv.getInt16(i*2,true)/32768);
          window.testAsrStart=performance.now();
          const pcm=prepareRecording(raw);
          if(!pcm) throw new Error('测试录音无有效声音');
          worker.postMessage({type:'transcribe',id,pcm});
        },{id:fixture.id,audio:audio.toString('base64')}));
        const transcript=await waitEvent('transcript');
        assert(transcript.id===fixture.id,'测试输出串题');
        const norm=transcript.text.normalize('NFKC').toUpperCase();
        const words=new Set(norm.match(/[A-Z][A-Z0-9]*/g)||[]);
        const hits=fixture.terms.filter(term=>/^[A-Z]+$/.test(term)?words.has(term):norm.includes(term));
        log(fixture.id,{text:transcript.text,hits,expected:fixture.terms,ms:Math.round(transcript.ts-await evaluate('window.testAsrStart')),suggestions:transcript.suggestions});
      }
      return;
    }
    await button('#micBtn');
    await poll(()=>evaluate('recording'),4000,'capture start');
    await pause(4200);
    const hit=await evaluate(`(() => {
      const b=document.querySelector('#micBtn'), p=document.querySelector('.pulse-ring'), r=b.getBoundingClientRect();
      const x=r.left+r.width/2,y=r.top+r.height/2;
      p.style.pointerEvents='auto'; document.head.insertAdjacentHTML('beforeend','<style id="probeOldRing">.pulse-ring::before,.pulse-ring::after { pointer-events:auto !important; }</style>');
      const old=document.elementFromPoint(x,y)===p;
      p.style.removeProperty('pointer-events');document.querySelector('#probeOldRing').remove();
      return {oldRingIntercepts:old,newHitsButton:document.elementFromPoint(x,y)?.closest('#micBtn')===b,elapsed:performance.now()};
    })()`);
    assert(hit.oldRingIntercepts && hit.newHitsButton,'未复现旧光圈遮挡或新按钮仍不可命中');
    await button('#micBtn');
    const stopped=await evaluate(`({pressed:document.querySelector('#micBtn').getAttribute('aria-pressed'),trackClosed:mediaStream===null,timerCleared:recTimer===null,stoppedAt:performance.now()})`);
    assert(stopped.pressed==='false' && stopped.trackClosed && stopped.timerCleared && stopped.stoppedAt-hit.elapsed<1000,'点击后未立即停止并释放音轨');
    const transcript=await waitEvent('transcript');
    assert(/语音识别/u.test(transcript.text),'示例录音未得到预期的简体技术词');
    const draft=await evaluate(`(() => {
      const input=document.querySelector('#questionInput');
      const liveDraft=input.value;
      const noAutoSend=!document.querySelector('.flex.justify-end');
      activeTranscript=10001;input.value='已有文字';
      onTranscript({id:10001,text:'TCC 的报文段怎样提供可靠传输？',suggestions:[{from:'TCC',replace:'TCP',name:'传输控制协议',start:0}]});
      const preserved=input.value==='已有文字' && !document.querySelector('#useVoiceDraft').hidden;
      document.querySelector('#useVoiceDraft').click();
      const candidateNotAutomatic=input.value.startsWith('TCC');
      document.querySelector('#voiceTerms button').click();
      const suggestionApplied=input.value.startsWith('TCP');
      let sent=null;
      const originalGenerate=doGenerate, originalState=state.llm;
      try{doGenerate=q=>{sent=q;};state.llm='ready';sendQuestion();}
      finally{doGenerate=originalGenerate;state.llm=originalState;}
      return {liveDraft,noAutoSend,preserved,candidateNotAutomatic,suggestionApplied,sent};
    })()`);
    assert(draft.liveDraft===transcript.text && draft.noAutoSend && draft.preserved && draft.candidateNotAutomatic && draft.suggestionApplied && draft.sent.startsWith('TCP'),'语音草稿、输入保护或手动确认回归失败');
    log('asrInputOnly',{...hit,...stopped,stopActionMs:Math.round(stopped.stoppedAt-hit.elapsed),transcript,draft});
    return;
  }
  if(ortProbe || process.argv.includes('--llm-first')){
    await button('#llmBtn');
    log('llm',await waitEvent('llm-ready'));
    if(ortProbe && !comparison) return;
  }
  if(bookTest) {
    if(!bookVectorPath) await button('#embBtn');
    if(!bookRetrieveOnly) await button('#llmBtn');
  } else {
    await button('button[onclick="loadAll()"]');
  }
  for (const kind of bookVectorPath?['llm']:bookRetrieveOnly?['emb']:bookTest?['llm','emb']:['asr','llm','emb']) {
    if(!summary.checks[kind]) log(kind,await waitEvent(kind+'-ready'));
  }
  if(webgpu && !bookRetrieveOnly) assert(summary.checks.llm.backend==='webgpu' && summary.checks.llm.vendor==='nvidia','未验证到 NVIDIA WebGPU 问答引擎');
  if(nativeGpu && !bookRetrieveOnly) assert(summary.checks.llm.backend==='vulkan' && /NVIDIA/.test(summary.checks.llm.device),'未验证到 NVIDIA Vulkan 问答引擎');
  if(switchAfterLoad){
    await chooseModel();
    await button('#llmBtn');
    log('switchedLLM',await waitEvent('llm-ready'));
  }
  if(bookTest){
    await cdp('HeapProfiler.collectGarbage');
    if(bookRetrieveOnly) await evaluate("state.llm='ready'");
    if(bookVectorPath) await evaluate("state.emb='ready'");
    const book=await waitEvent('book-ready');
    log('book',book);
    const questions=JSON.parse(fs.readFileSync(bookTest,'utf8'));
    if(bookSmoke){
      const temp=path.join(privateDir,'临时演示资料.txt');
      fs.writeFileSync(temp,'云杉测试台的唯一登记号为 ZX-6713，供本次临时上传回归验证。');
      const {root}=await cdp('DOM.getDocument');
      const {nodeId}=await cdp('DOM.querySelector',{nodeId:root.nodeId,selector:'#fileInput'});
      await cdp('DOM.setFileInputFiles',{nodeId,files:[temp]});
      await waitEvent('index-done');
      const temporary=await answer('temporary-doc','云杉测试台的唯一登记号是什么？',true);
      assert(temporary.sources.some(s=>s.source==='临时演示资料.txt'),'临时文件未参与检索');
      await evaluate('clearKB()');
      await waitEvent('kb-cleared');
      assert(await evaluate('state.bookCount>0&&Object.keys(state.files).length===0'),'清空临时文件影响教材');
    }
    const checkedPageTypes=new Set();
    for(const item of questions) {
      if(!bookRetrieveOnly) await cdp('HeapProfiler.collectGarbage');
      const result=await answer(item.id,item.question,true);
      if(process.argv.includes('--book-check-citations')){
        for(const [i,source] of result.sources.entries()){
          if(!source.pdf)continue;
          const type=source.pdf[0]===source.pdf[1]?'single':'range';
          if(checkedPageTypes.has(type))continue;
          const selector='#chatBox > :last-child details details:nth-of-type('+(i+1)+')';
          const scan=await evaluate(expression(async ({selector,source})=>{
            const card=document.querySelector(selector);
            if(!card || card.querySelector('img'))throw Error('原页应仅在点击引用后加载');
            const list=card.parentElement;
            if(!list.open)list.querySelector('summary').click();
            card.querySelector('summary').click();
            await new Promise(resolve=>card.addEventListener('toggle',resolve,{once:true}));
            const imgs=[...card.querySelectorAll('img')];
            if(card.querySelector('p').textContent!==source.text || imgs.length!==source.pdf[1]-source.pdf[0]+1)throw Error('原文或原页数量不符');
            for(const [j,img] of imgs.entries()){
              img.scrollIntoView();
              await img.decode();
              if(new URL(img.src).pathname!=='/api/book-page/'+source.sourceSha+'/'+(source.pdf[0]+j)+'.png')throw Error('原页定位错误');
            }
            list.querySelector('summary').click();
            return imgs.map(img=>({page:img.alt,width:img.naturalWidth,height:img.naturalHeight}));
          },{selector,source}));
          log('citation-'+type,scan);
          checkedPageTypes.add(type);
        }
      }
      fs.writeFileSync(path.join(privateDir,'book-'+resultTag+'.json'),JSON.stringify(summary,null,2));
    }
    return;
  }
  if (audit) {
    log('environment',await evaluate('({isolated:crossOriginIsolated, browser:navigator.userAgent, model:document.querySelector("#llmModel").value})'));
    const {root}=await cdp('DOM.getDocument');
    const {nodeId}=await cdp('DOM.querySelector',{nodeId:root.nodeId,selector:'#fileInput'});
    const fixtures=fresh?['新题设备说明.txt','新题巡检记录.txt','新题备用设备.txt']:holdout?['留出资料.txt','留出采样.xlsx','留出干扰项.txt']:['记录器说明.docx','采样参数.xlsx','校准卡.pdf'];
    const study = studySet && JSON.parse(fs.readFileSync(path.join(auditDir, 'study-'+studySet+'.json'),'utf8'));
    const files=(study ? study.files : fixtures).map(f=>path.join(auditDir,f));
    if(!study && !holdout && !fresh) files.push(path.join(runDir,'课堂复现测试资料.txt'));
    await cdp('DOM.setFileInputFiles',{nodeId,files});
    log('index',await waitEvent('index-done'));
    const parsed=await evaluate("Object.values(state.files).filter(file=>file.chunks>0).length");
    assert(parsed===files.length,'测试资料未全部建库');
    const chunks=await evaluate("chunkText('甲'.repeat(300)+'乙'.repeat(60)+'丙'.repeat(340),'测试').map(x=>typeof x==='string'?x:x.text)");
    log('chunks',{lengths:chunks.map(c=>c.length),overlap:chunks.length>1 && chunks[0].slice(-60)===chunks[1].slice(0,60)});
    if(matrix){
      for(const [asr,llm,emb,precision] of [
        ['tiny','qwen3_06b','base','fast'],['small','qwen3_17b','small','fast'],
        ['base','qwen25_15b','base','high'],['tiny','qwen3_06b','small','high'],
        ['small','qwen3_17b','small','high']]){
        const selection={asr,llm,emb,precision};
        await evaluate(expression(({asr,llm,emb,precision})=>{
          window.testEvents.length=0;
          for(const [id,val] of Object.entries({asrModel:asr,llmModel:llm,embModel:emb,precisionSelect:precision})){
            const sel=document.getElementById(id);
            if(sel.value!==val){sel.value=val;sel.dispatchEvent(new Event('change'));}
          }
          loadAll();
        },selection));
        await poll(async()=>await evaluate("window.testEvents.find(e=>e.type==='error') || (['asr','llm','emb'].every(k=>state[k]==='ready') && !window.testEvents.some(e=>e.type==='error'))"),120000,'模型切换');
        const result=await evaluate("({states:[state.asr,state.llm,state.emb],errors:window.testEvents.filter(e=>e.type==='error'),reindex:document.querySelector('#fileList').textContent})");
        log(Object.values(selection).join('/'), result);
        if(result.errors.length) throw new Error(result.errors[0].message);
      }
      return;
    }
    const questionFile = fresh ? '新题题目.json' : holdout ? '留出题目.json' : '题目.json';
    const rubric=study ? study.questions : JSON.parse(fs.readFileSync(path.join(auditDir,questionFile),'utf8'));
    const selectedQuestions=questionId?.split(',');
    if(selectedQuestions){
      assert(selectedQuestions.every(id=>rubric.some(([key])=>key===id)),'本次题集中没有所选题目');
    }
    for(const [index,[key,question,,expectedSource]] of rubric.entries()){
      if(selectedQuestions && !selectedQuestions.includes(key)) continue;
      if(switchAfterLoad && !questionId && key!=='charge') continue;
      if(comparison==='single'){
        if(!expectedSource) continue;
        await evaluate(expression(source=>{window.testExpectedSource=source;},expectedSource));
      }
      if(study){
        for (const variant of (index%2 ? ['direct','original'] : ['original','direct'])) {
          await evaluate(expression(value=>{window.studyPrompt=value;},variant==='direct' ? study.instruction || true : false));
          const label=key+'-'+variant;
          await answer(label,question,true);
          summary.checks[label].retrievalMs=await evaluate("window.testEvents.find(e=>e.type==='study-retrieval')?.ms");
          fs.writeFileSync(resultFile,JSON.stringify(summary,null,2));
        }
      }else if(contextTrial){
        // 交替先测完整或精简片段，减少固定运行顺序带来的偏差。
        const variants=index%2===0?['full','compact']:['compact','full'];
        for(const variant of variants){
          await evaluate(expression(compact=>{window.useCompactEvidence=compact;},variant==='compact'));
          await answer(key+'-'+variant,question,key!=='general');
          fs.writeFileSync(resultFile,JSON.stringify(summary,null,2));
        }
      }else{
        await answer(key,question,key!=='general');
        fs.writeFileSync(resultFile,JSON.stringify(summary,null,2));
      }
    }
    if(comparison && !(nativeGpu && classroomVoiceRun)) return;
    await evaluate('window.testEvents.length=0;document.querySelector("#ragToggle").checked=false');
    await button('#micBtn');
    await pause(6500);
    await evaluate('window.stopAt=performance.now()');
    await button('#micBtn');
    const transcript=await waitEvent('transcript');
    log('transcript',transcript);
    if(await evaluate('Boolean(document.getElementById("voiceDraft"))')) await button('button[title="发送问题"]');
    await collectAnswer('voice');
    log('voiceMs',await evaluate('Math.round(window.testEvents.find(e=>e.type==="answer").ts-window.stopAt)'));
    await button('button[title="播报最新回答"]');
    log('speechCall',await evaluate('window.testSpeech'));
    log('synthesisIntercepted',true);
    if(nativeGpu) return;
    const png=await cdp('Page.captureScreenshot',{format:'png'});
    if(!high) fs.writeFileSync(path.join(app,'界面预览.png'),Buffer.from(png.data,'base64'));
    return;
  }
  const question = '青岚实验箱的校验代号是什么？';
  if (!voiceOnly) await answer('plainText','深度学习是什么？请用一句话回答。',false);
  const noRag = voiceOnly ? null : await answer('withoutRag',question,false);
  await evaluate('window.testEvents.length = 0');
  const {root} = await cdp('DOM.getDocument');
  const {nodeId} = await cdp('DOM.querySelector',{nodeId:root.nodeId,selector:'#fileInput'});
  await cdp('DOM.setFileInputFiles',{nodeId,files:[path.join(runDir,'课堂复现测试资料.txt')]});
  log('index',await waitEvent('index-done'));
  if (!voiceOnly) {
    const baseline = await answer('withRag',question,true);
    assert(baseline.usedRag && baseline.sources[0]?.text.includes('松柏三七'),'RAG did not retrieve fixture');
    log('grounding', {without:noRag.text.includes('松柏三七'), with:baseline.text.includes('松柏三七')});
  }
  await evaluate('window.testEvents.length = 0');
  if (classroomVoiceRun) await evaluate('document.querySelector("#ragToggle").checked = false');
  await button('#micBtn');
  await pause(6500);
  if (classroomVoiceRun) await evaluate('document.querySelector("#ragToggle").checked = false');
  await button('#micBtn');
  log('transcript',await waitEvent('transcript'));
  if(await evaluate('Boolean(document.getElementById("voiceDraft"))')) await button('button[title="发送问题"]');
  const voiceAnswer = await collectAnswer('voiceAnswer');
  await button('button[title="播报最新回答"]');
  await poll(() => evaluate('window.testSpeech.some(e => e.event === "end" || e.event === "error")'),25000,'speech end');
  const speech = await evaluate(expression(() => ({
    voices:speechSynthesis.getVoices().filter(v => v.lang.startsWith('zh')).map(v => ({name:v.name,local:v.localService})),
    events:window.testSpeech
  })));
  log('speech',speech);
  log('browser',await evaluate('navigator.userAgent'));
  assert(speech.events.some(e => e.event === 'end') && !speech.events.some(e => e.event === 'error'), 'speech did not finish');
  assert(speech.voices.some(v => v.local && v.name === speech.events[0]?.voice), 'speech voice was not local');
  if (classroomVoiceRun) {
    const correct = !voiceAnswer.usedRag && /语音/.test(voiceAnswer.text) && /文字|文本|转成|转换/.test(voiceAnswer.text);
    log('voiceClassroomAnswer',correct);
    assert(correct, 'voice answer did not explain speech recognition');
  }
  if (shortVoiceRun) {
    const correct = voiceAnswer.usedRag && /(?:十五|15)\s*分钟/.test(voiceAnswer.text);
    log('voiceGroundedAnswer',correct);
    assert(correct, 'voice answer did not contain the expected charging time');
  }
}
run().catch(e => {summary.failure=e.stack;console.error(e);process.exitCode=1;}).finally(async () => {
  stopMonitoring?.();
  fs.writeFileSync(asrInputOnly ? path.join(privateDir,'asr-'+(resultTag||asrSuiteModel||'input')+'.json') : indexInput || bookTest ? path.join(privateDir,'book-'+(resultTag||'build')+'.json') : audit ? resultFile : path.join(runDir,classroomVoiceRun ? 'classroom_voice.json' : shortVoiceRun ? 'voice_followup.json' : 'result.json'),JSON.stringify(summary,null,2)+'\n');
  if (ws) {
    await cdp('Browser.close').catch(()=>{});
    ws.close();
  }
  stopBrowser();
  stopServer();
  console.log('结束',summary.failure||'完成');
});
