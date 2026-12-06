const path=require('node:path');
const readline=require('node:readline');
const {createRequire}=require('node:module');
const [runtime,dir]=process.argv.slice(2);
const sherpa=createRequire(path.join(runtime,'package.json'))('sherpa-onnx-node');
const file=part=>path.join(dir,part+'-epoch-12-avg-2-chunk-16-left-64.int8.onnx');
const spotter=new sherpa.KeywordSpotter({
  featConfig:{sampleRate:16000,featureDim:80},
  modelConfig:{transducer:{encoder:file('encoder'),decoder:file('decoder'),joiner:file('joiner')},
    tokens:path.join(dir,'tokens.txt'),numThreads:2,provider:'cpu',debug:0},
  keywordsFile:path.join(__dirname,'wake-keyword.txt'),numTrailingBlanks:1
});
const reply=x=>process.stdout.write(JSON.stringify(x)+'\n');
reply({ready:true});
readline.createInterface({input:process.stdin,terminal:false}).on('line',line=>{
  try{
    const b=Buffer.from(line,'base64');
    const samples=new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));
    const stream=spotter.createStream();
    stream.acceptWaveform({sampleRate:16000,samples});
    stream.acceptWaveform({sampleRate:16000,samples:new Float32Array(4800)});
    stream.inputFinished();
    let detected=false;
    while(spotter.isReady(stream)){
      spotter.decode(stream);
      if(spotter.getResult(stream).keyword==='小爱同学'){detected=true;break;}
    }
    reply({detected});
  }catch(e){reply({error:e.message});}
});
