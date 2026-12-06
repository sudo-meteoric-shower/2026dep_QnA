// Short overlapping windows keep keyword detection local and independent between tabs.
const rate=16000;
function join(frames){
  const audio=new Float32Array(frames.reduce((n,f)=>n+f.length,0));
  let offset=0;for(const f of frames){audio.set(f,offset);offset+=f.length;}
  return audio;
}
export function wakeListener({microphone,blocked,notice,question,onError}){
  let closed=false, ctx,stream,processor,source,mute,checking=false,epoch=0;
  let asking=false,frames=[],windowFrames=[],sinceCheck=0,samples=0,lastSpeech=0;
  const controller=new AbortController();
  function reset(){
    epoch++;asking=false;frames=[];windowFrames=[];sinceCheck=0;samples=0;lastSpeech=0;
  }
  async function post(action,body){
    const response=await fetch('./api/wake/'+action,{method:'POST',signal:controller.signal,
      headers:{'Content-Type':body?'application/octet-stream':'application/json'},body:body||'{}'});
    if(!response.ok)throw Error((await response.json().catch(()=>({}))).error||'唤醒服务不可用，请重启本地服务。');
    return response.json();
  }
  async function detect(audio){
    checking=true;const tag=epoch;
    try{
      const result=await post('detect',audio);
      if(!closed && tag===epoch && !blocked() && result.detected){
        reset();asking=true;notice('已唤醒，请说问题');
      }
    }catch(e){if(!closed)onError(e);}
    finally{checking=false;}
  }
  function accept(input){
    if(closed)return;
    if(blocked()){
      if(asking||windowFrames.length){reset();notice('唤醒已开启');}
      return;
    }
    const frame=new Float32Array(input);
    let power=0;for(const value of frame)power+=value*value;
    const rms=Math.sqrt(power/frame.length);
    if(!asking){
      windowFrames.push(frame);
      if(windowFrames.length>20)windowFrames.shift();
      sinceCheck+=frame.length;
      if(!checking && sinceCheck>=8192 && windowFrames.length>=4){
        sinceCheck=0;
        if(windowFrames.some(f=>f.some(x=>Math.abs(x)>0.006)))void detect(join(windowFrames));
      }
      return;
    }
    frames.push(frame);samples+=frame.length;
    if(rms>0.003)lastSpeech=samples;
    if(lastSpeech && (samples-lastSpeech>=rate || samples>=20*rate)){
      const audio=join(frames);reset();notice('唤醒已开启');question(audio);
    }else if(!lastSpeech && samples>=6*rate){reset();notice('未听到提问，请再说“小爱同学”');}
  }
  function stop(){
    closed=true;reset();controller.abort();
    if(processor){processor.onaudioprocess=null;processor.disconnect();}
    source?.disconnect();mute?.disconnect();stream?.getTracks().forEach(t=>t.stop());
    if(ctx && ctx.state!=='closed')void ctx.close().catch(()=>{});
  }
  async function start(){
    await post('load');
    if(closed)return;
    const opened=await microphone();
    if(closed){opened.getTracks().forEach(t=>t.stop());return;}
    stream=opened;
    for(const track of stream.getAudioTracks())track.onended=()=>{if(!closed)onError(Error('麦克风已断开'));};
    ctx=new AudioContext({sampleRate:rate});await ctx.resume();
    if(closed)return;
    source=ctx.createMediaStreamSource(stream);processor=ctx.createScriptProcessor(2048,1,1);
    mute=ctx.createGain();mute.gain.value=0;
    processor.onaudioprocess=e=>accept(e.inputBuffer.getChannelData(0));
    source.connect(processor);processor.connect(mute);mute.connect(ctx.destination);
    notice('等待“小爱同学”');
  }
  return {start,stop};
}
