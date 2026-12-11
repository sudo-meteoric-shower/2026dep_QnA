const API = '/api/profiles/practice';

export function mountSubnetPractice(doc, {canOpen} = {}) {
  const byId = id => doc.getElementById(id);
  const dialog = byId('subnetPractice');
  const opener = byId('openSubnetPractice');
  const form = byId('subnetAnswers');
  const fields = byId('subnetFields');
  const picker = byId('practiceKind');
  let prepared = null;
  const status = byId('subnetStatus');
  const next = byId('nextSubnet');
  const wrongList = byId('subnetWrongList');
  const detail = byId('subnetResult');
  let profile = null;
  let current = null;
  let wrong = [];
  let pending = null;

  function element(tag, text) {
    const node = doc.createElement(tag);
    node.textContent = text;
    return node;
  }

  function showResult(container, record, includeExplanation) {
    const result = record.result;
    const parts = Object.entries(record.fields).map(([key, label]) => {
      const check = result.checks[key];
      const comparison = check.correct ? '正确' : '应为 ' + check.expected + '。' + check.hint;
      return element('li', label + '　' + check.submitted + '（' + comparison + '）');
    });
    const explanation = includeExplanation ? [element('p', result.explanation)] : [];
    container.append(element('ul', ''), ...explanation);
    container.querySelector('ul').append(...parts);
  }

  function render() {
    opener.disabled = !profile;
    form.hidden = !current || Boolean(current.result);
    fields.disabled = Boolean(pending);
    next.hidden = byId('practicePicker').hidden = Boolean(current && !current.result);
    picker.disabled = Boolean(pending) || !profile;
    next.disabled = Boolean(pending) || !profile;
    next.textContent = current ? '换一道变式' : '开始练习';
    byId('subnetQuestion').textContent = current?.question || '';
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
      showResult(detail, current, true);
    }
    wrongList.replaceChildren();
    if (!wrong.length) wrongList.append(element('p', '暂无已记录的错题。'));
    for (const item of wrong) {
      const entry = element('details', '');
      entry.append(element('summary', item.title + ' · ' + item.question));
      showResult(entry, item, true);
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
    status.textContent = '正在读取练习…';
    render();

    async function fetchPractice(path, payload) {
      const options = {signal: controller.signal};
      if (payload) Object.assign(options, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...payload, profileId: expected})
      });
      const response = await fetch(API + path, options);
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || '练习暂时不可用。');
      if (data.profileId !== expected) throw new Error('当前档案已切换，请重新读取档案。');
      return data;
    }

    function apply(data) {
      if (pending !== controller) return;
      if (data.current?.id !== current?.id) form.reset();
      current = data.current;
      if (data.wrong) wrong = data.wrong;
    }

    try {
      apply(await fetchPractice(action, body));
      if (action === '/answer') apply(await fetchPractice(''));
      if (startIfEmpty && !current) apply(await fetchPractice('', {previousId: null, kind:'subnet'}));
      if (pending === controller) status.textContent = '';
    } catch (error) {
      if (pending === controller) status.textContent = error.message || '无法访问本地练习，请检查工作台服务。';
    } finally {
      if (pending === controller) {
        pending = null;
        render();
      }
    }
  }

  function open(startIfEmpty = false) {
    if (!profile || canOpen?.() === false) return false;
    if (!dialog.open) dialog.showModal();
    void request('', null, {startIfEmpty});
    return true;
  }

  opener.addEventListener('click', () => open());
  byId('closeSubnetPractice').addEventListener('click', () => dialog.close());
  next.addEventListener('click', () => request('', {previousId: current?.id || null, kind:picker.value}));
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!current || current.result) return;
    void request('/answer', {exerciseId: current.id, answers: Object.fromEntries(new FormData(form))});
  });
  doc.addEventListener('ark-pet-subnet-practice', event => {
    if (open(true)) event.preventDefault();
  });

  doc.addEventListener('study-open-practice',async event=>{
    if(!profile || canOpen?.()===false)return;
    const previous=event.detail?.reviewId;
    const expectedProfile=profile.id;
    if(!dialog.open)dialog.showModal();
    await request('', null);
    if(profile?.id!==expectedProfile||!previous)return;
    // Variants keep an already open exercise so a review cannot silently discard it.
    if(current?.result)await request('', {previousId:current.id, kind:event.detail?.kind || current.kind});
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
      byId('subnetWrong').open = false;
      if (dialog.open) dialog.close();
      status.textContent = '';
      render();
    }
  };
}
