// Adapts the synchronous chat renderer to a serialized, profile-scoped save queue.
export function createProfileChatStorage({chat,save,onStatus=()=>{}}){
  const {profileId}=chat;
  let revision=chat.revision, raw=JSON.stringify(chat.snapshot), saved=raw;
  let pending=null, failure=null;
  function drain(){
    if(pending || failure || raw===saved)return;
    pending=(async()=>{
      while(raw!==saved){
        const captured=raw;
        onStatus('正在保存对话…');
        try{
          const reply=await save(JSON.parse(captured),revision,profileId);
          revision=reply.revision;
          saved=captured;
        }catch(error){
          failure=error;
          const conflict=['revision_conflict','profile_changed','profile_required'].includes(error.code);
          onStatus(`${error.message||'保存失败'} ${conflict?'未覆盖其他记录；请在重新读取档案前复制未保存内容。':'可在切换档案前重试保存。'}`);
          return;
        }
      }
      onStatus('已保存到当前档案');
    })().finally(()=>{pending=null;drain();});
  }
  return {
    getItem:()=>raw,
    setItem(_,value){raw=value;drain();},
    async flush(){
      if(failure){
        if(['revision_conflict','profile_changed','profile_required'].includes(failure.code))return false;
        failure=null;drain();
      }
      while(pending)await pending;
      return raw===saved;
    }
  };
}
