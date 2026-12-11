import {appendPracticeReview, readStudyResponse, StudyServiceError, verifyPracticeRecord} from './study-review.mjs';

const API = '/api/profiles/practice';

export function mountSubnetPractice(doc, {canOpen} = {}) {
  const byId = id => doc.getElementById(id);
  const dialog = byId('subnetPractice');
  const opener = byId('openSubnetPractice');
  const form = byId('subnetAnswers');
  const fields = byId('subnetFields');
  const picker = byId('practiceKind');
  let prepared = null;
  let tab = 'practice';
  let loaded = false;
  let incompatible = false;
  const status = byId('subnetStatus');
  const next = byId('nextSubnet');
  const wrongList = byId('subnetWrongList');
  const detail = byId('subnetResult');
  const retry = byId('practiceRetry');
  let profile = null;
  let current = null;
  let wrong = [];
  let pending = null;

  function element(tag, text) {
    const node = doc.createElement(tag);
    node.textContent = text;
    return node;
  }

  function showTab(nextTab) {
    tab = nextTab;
    const practice = tab === 'practice';
    byId('practiceView').hidden = !practice;
    byId('subnetWrong').hidden = practice;
    byId('practiceViewTab').setAttribute('aria-pressed',String(practice));
    byId('wrongViewTab').setAttribute('aria-pressed',String(!practice));
  }

  function render() {
    opener.disabled = !profile;
    form.hidden = !current || Boolean(current.result) || incompatible;
    fields.disabled = Boolean(pending);
    byId('practicePicker').hidden = incompatible || !loaded || Boolean(current && !current.result);
    picker.disabled = Boolean(pending) || !profile;
    next.disabled = Boolean(pending) || !profile;
    next.textContent = current ? '换一道变式' : '开始练习';
    byId('subnetQuestion').textContent = incompatible ? '' : current?.question ||
      (loaded ? '选择题型开始练习。系统会逐项判分。' : '');
    if(current?.id!==prepared) {
      prepared=current?.id;
      if(current)picker.value=current.kind;
      byId('practiceInputs').replaceChildren(...Object.entries(current?.fields||{}).map(([key,text])=>{
        const label=element('label',text), input=element('input','');
        input.name=key;input.required=true;input.maxLength=32;input.autocomplete='off';
        if(key==='hosts'||current.kind!=='subnet')input.inputMode=current.kind==='delay'?'decimal':'numeric';
        label.append(input);
        return label;
      }));
    }
    detail.replaceChildren();
    if (current?.result) {
      detail.append(element('p', current.result.correct ? '全部答对。' : '已收入当前档案的错题本。'));
      appendPracticeReview(doc, detail, current);
    }
    const expanded = new Set([...wrongList.querySelectorAll('details[open]')].map(entry=>entry.dataset.id));
    wrongList.replaceChildren();
    if (loaded && !wrong.length) wrongList.append(element('p', '暂无已记录的错题。'));
    for (const item of wrong) {
      const entry = element('details', '');
      entry.className = 'study-wrong-card';
      entry.dataset.id = item.id;
      entry.open = expanded.has(item.id);
      entry.append(element('summary', item.title), element('p', item.question));
      appendPracticeReview(doc, entry, item);
      const similar = element('button', '做一道同类题');
      similar.className = 'studio-tool';
      similar.type = 'button';
      similar.disabled = Boolean(pending);
      similar.addEventListener('click', () => { void doSimilar(item.kind); });
      entry.append(similar);
      if(item.review) {
        entry.append(element('p',item.review.done?'复习已完成':'复习日期 '+item.review.due));
        if(item.review.note)entry.append(element('p','错因笔记　'+item.review.note));
      }
      wrongList.append(entry);
    }
  }

  async function request(action, body, {startIfEmpty = false} = {}) {
    if (!profile || pending) return;
    const expected = profile.id;
    const controller = new AbortController();
    pending = controller;
    status.textContent = action === '/answer' ? '正在判分…' : '正在读取练习…';
    retry.hidden = true;
    render();

    async function fetchPractice(path, payload) {
      const options = {signal: controller.signal};
      if (payload) Object.assign(options, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...payload, profileId: expected})
      });
      const response = await fetch(API + path, options);
      const data = await readStudyResponse(response);
      verifyPracticeRecord(data.current);
      data.wrong?.forEach(verifyPracticeRecord);
      if (data.profileId !== expected) throw new Error('当前档案已切换，请重新读取档案。');
      return data;
    }

    function apply(data) {
      if (pending !== controller) return;
      if (data.current?.id !== current?.id) form.reset();
      current = data.current;
      loaded = true;
      incompatible = false;
      if (data.wrong) wrong = data.wrong;
    }

    try {
      apply(await fetchPractice(action, body));
      if (action === '/answer') apply(await fetchPractice(''));
      if (startIfEmpty && !current) apply(await fetchPractice('', {previousId: null, kind:'subnet'}));
      if (pending === controller) status.textContent = '';
      return true;
    } catch (error) {
      if (pending === controller) {
        incompatible = error instanceof StudyServiceError;
        status.textContent = error.message || '无法访问本地练习，请重新读取。';
        retry.hidden = Boolean(loaded && !incompatible);
        if(incompatible){ current = null; wrong = []; loaded = false; }
      }
      return false;
    } finally {
      if (pending === controller) {
        pending = null;
        render();
      }
    }
  }

  function open(subnetShortcut = false) {
    if (!profile || canOpen?.() === false) return false;
    if (!dialog.open) dialog.showModal();
    void request('', null, {startIfEmpty:subnetShortcut}).then(ok=>{
      if(ok && subnetShortcut && current?.result)void doSimilar('subnet');
    });
    return true;
  }

  async function doSimilar(kind) {
    showTab('practice');
    if (current && !current.result) {
      status.textContent = '有一道未完成的题。提交后可以选择新的题型。';
      return;
    }
    if (kind) picker.value = kind;
    await request('', {previousId:current?.id || null,kind:picker.value});
  }

  opener.addEventListener('click', () => { showTab('practice'); open(); });
  byId('practiceViewTab').addEventListener('click',()=>showTab('practice'));
  byId('wrongViewTab').addEventListener('click',()=>showTab('wrong'));
  retry.addEventListener('click',()=>{ void request(''); });
  byId('closeSubnetPractice').addEventListener('click', () => dialog.close());
  next.addEventListener('click', () => request('', {previousId: current?.id || null, kind:picker.value}));
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!current || current.result || incompatible) return;
    void request('/answer', {exerciseId: current.id, answers: Object.fromEntries(new FormData(form))});
  });
  doc.addEventListener('ark-pet-subnet-practice', event => {
    if (open(true)) { showTab('practice'); event.preventDefault(); }
  });

  doc.addEventListener('study-open-practice',async event=>{
    if(!profile || canOpen?.()===false)return;
    const previous=event.detail?.reviewId;
    const expectedProfile=profile.id;
    if(!dialog.open)dialog.showModal();
    showTab('practice');
    if (!await request('', null) || profile?.id!==expectedProfile || !previous) return;
    await doSimilar(event.detail?.kind);
  });

  render();
  return {
    setProfile(nextProfile) {
      if (nextProfile?.id === profile?.id) return;
      pending?.abort();
      pending = null;
      profile = nextProfile;
      current = null;
      wrong = [];
      form.reset();
      loaded = incompatible = false;
      retry.hidden = true;
      showTab('practice');
      if (dialog.open) dialog.close();
      status.textContent = '';
      render();
    }
  };
}
