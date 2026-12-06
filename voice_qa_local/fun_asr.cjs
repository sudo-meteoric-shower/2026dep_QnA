// One local CPU recognizer shared by successive recordings.
const path=require('node:path');
const readline=require('node:readline');
const {createRequire}=require('node:module');
const runtime=process.argv[2], model=process.argv[3];
const sherpa=createRequire(path.join(runtime,'package.json'))('sherpa-onnx-node');
const asset=name=>path.join(model,name);
const engine=new sherpa.OfflineRecognizer({
  featConfig:{sampleRate:16000,featureDim:80},
  modelConfig:{numThreads:4,provider:'cpu',debug:0,funasrNano:{
    encoderAdaptor:asset('encoder_adaptor.int8.onnx'),llm:asset('llm.int8.onnx'),
    embedding:asset('embedding.int8.onnx'),tokenizer:asset('Qwen3-0.6B'),maxNewTokens:96
  }}
});
const reply=payload=>process.stdout.write(JSON.stringify(payload)+'\n');
reply({ready:true});
readline.createInterface({input:process.stdin,terminal:false}).on('line',line=>{
  try{
    const bytes=Buffer.from(line,'base64');
    const samples=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
    const stream=engine.createStream();
    stream.acceptWaveform({sampleRate:16000,samples});engine.decode(stream);
    reply({text:engine.getResult(stream).text});
  }catch(e){reply({error:e.message});}
});
