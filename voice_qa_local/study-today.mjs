import {appendPracticeReview, readStudyResponse, StudyServiceError, verifyPracticeRecord} from './study-review.mjs';

const API = '/api/profiles/today';

export function mountStudyToday(doc, {canOpen} = {}) {
  const $=id=>doc.getElementById(id);
  const dialog=$('studyToday'), list=$('todayList'), status=$('todayStatus');
  const goal=$('todayGoal'), form=$('todayGoalForm'), retry=$('todayRetry');
  let active=null, controller=null, snapshot=null, createKey=null;
  let incompatible=false;
  function element(tag,value='') {
    const node=doc.createElement(tag);
    node.textContent=value;
    return node;
  }
  function button(value,run) {
    const node=element('button',value);
    node.type='button';node.className='studio-tool';node.disabled=!!controller;
    node.addEventListener('click',run);
    return node;
  }
  function setStatus(message='') {status.textContent=message;}
  function taskLine(title) {
    const row=element('li');
    const label=element('strong',title);
    row.append(label);
    return row;
  }
  function change(record, kind, action, note) {
    return request('PUT',{taskId:record.id,kind,action,note});
  }
  function openPractice(record) {
    dialog.close();
    doc.dispatchEvent(new CustomEvent('study-open-practice',{detail:{reviewId:record?.id,kind:record?.kind}}));
  }
  function draw() {
    $('openStudyToday').disabled=$('petStudyToday').disabled=!active;
    $('todayAdd').disabled=goal.disabled=!!controller||!active||incompatible;
    $('todayDate').textContent=snapshot?.today||'';
    list.replaceChildren();
    if(!snapshot)return;
    if(snapshot.pending) {
      const row=taskLine('未完成的练习 · '+snapshot.pending.title);
      row.append(button('继续练习',()=>openPractice()));
      list.append(row);
    }
    for(const review of snapshot.reviews) {
      const row=taskLine('复习错题 · '+review.title);
      const notes=element('textarea');
      notes.rows=2;notes.maxLength=600;notes.value=review.note||'';
      notes.setAttribute('aria-label',review.title+' 的错因笔记');
      const detail=element('details');
      detail.append(element('summary','题目、参考答案与错因'));
      detail.append(element('p',review.question));
      appendPracticeReview(doc,detail,review);
      detail.append(notes,button('保存错因笔记',async()=>{
        if(await change(review,'review','note',notes.value))setStatus('错因笔记已保存。');
      }));
      row.append(detail,button('做一道变式',()=>openPractice(review)),
        button('标为完成',()=>change(review,'review','complete')),
        button('明天再看',()=>change(review,'review','tomorrow')));
      list.append(row);
    }
    for(const entry of snapshot.goals) {
      const row=taskLine((entry.done?'已完成 · ':'目标 · ')+entry.title);
      row.append(button(entry.done?'恢复待办':'标为完成',()=>change(entry,'goal',entry.done?'reopen':'complete')));
      if(!entry.done)row.append(button('明天再看',()=>change(entry,'goal','tomorrow')));
      list.append(row);
    }
    if(!list.children.length)list.append(element('li','今天暂无待办。'));
  }
  async function request(method='GET',payload) {
    if(!active||controller)return false;
    const expected=active.id, own=new AbortController();
    controller=own;setStatus(method==='GET'?'正在读取今日任务…':'正在保存…');
    retry.hidden=true;$('todayAdd').disabled=goal.disabled=true;
    for(const button of list.querySelectorAll('button'))button.disabled=true;
    try{
      const options={method,signal:own.signal};
      if(payload)Object.assign(options,{headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,profileId:expected})});
      const result=await readStudyResponse(await fetch(API,options));
      verifyPracticeRecord(result.pending);
      result.reviews.forEach(verifyPracticeRecord);
      if(result.profileId!==expected)throw Error('当前档案已切换，请重新读取档案。');
      if(controller!==own)return false;
      incompatible=false;
      snapshot=result;
      setStatus('');
      return true;
    }catch(error){
      if(controller===own){
        incompatible=error instanceof StudyServiceError;
        if(incompatible)snapshot=null;
        retry.hidden=false;
        setStatus(error.message);
      }
      return false;
    }finally{
      if(controller===own){controller=null;draw();}
    }
  }
  function open(){
    if(!active||canOpen?.()===false)return;
    snapshot=null;
    draw();
    if(!dialog.open)dialog.showModal();
    void request();
  }
  $('openStudyToday').addEventListener('click',open);
  $('petStudyToday').addEventListener('click',open);
  $('closeStudyToday').addEventListener('click',()=>dialog.close());
  retry.addEventListener('click',()=>{ void request(); });
  goal.addEventListener('input',()=>{createKey=null;});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(incompatible)return;
    createKey ||= crypto.randomUUID();
    if(await request('POST',{title:goal.value,taskId:createKey})){
      form.reset();createKey=null;
    }
  });
  draw();
  return {
    setProfile(profile){
      if(active?.id===profile?.id)return;
      controller?.abort();controller=null;active=profile;snapshot=null;
      createKey=null;incompatible=false;retry.hidden=true;form.reset();setStatus('');
      if(dialog.open)dialog.close();
      draw();
    }
  };
}
