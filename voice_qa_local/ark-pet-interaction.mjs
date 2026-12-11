import {getArkPetStudy} from './ark-pet-study.mjs';

const idleActions = [
  {label:'复习概念', draft:'我想复习一个基础概念，请先问我在学哪一章。'},
  {label:'做一道练习', draft:'我想做一道自测题，请先问我想练哪个知识点。'},
  {label:'浏览知识库', openLibrary:true}
];

// This local helper prepares questions and opens existing sources without submitting to a model.
export function mountArkPetStudyInteraction(doc, view, onAnchorChange = () => {}) {
  const drawer = doc.getElementById('arkPetStudyDrawer');
  const input = doc.getElementById('questionInput');
  const chat = doc.getElementById('chatBox');
  const settings = doc.getElementById('arkPetPanel');
  if (!(drawer && input && chat && settings)) return null;

  const create = (tag, className, text = '') => {
    const node = doc.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const row = create('div', 'ark-pet-study-row');
  const slot = create('span', 'ark-pet-study-avatar');
  const turn = create('section', 'ark-pet-study ark-pet-study-turn');
  turn.setAttribute('aria-label', '小特的问答建议');
  row.replaceChildren(slot, turn);
  let context = {};
  let visible = false;
  let idleTimer, idleWelcome, shownWelcome;
  let inlineAnchor = null;
  let previousDraft = '';

  function viewFor(container, inDrawer) {
    const heading = create('p', 'ark-pet-study-title', inDrawer ? '小特 · 陪你学' : '小特 · 接下来');
    const message = create('p', 'ark-pet-study-message');
    const actions = create('div', 'ark-pet-study-actions');
    const hint = create('p', 'ark-pet-study-hint');
    hint.setAttribute('role', 'status');
    container.replaceChildren(heading, message, actions, hint);
    return {message, actions, hint, inDrawer};
  }
  const panelView = viewFor(drawer, true);
  const turnView = viewFor(turn, false);

  const canDraft = () => doc.dispatchEvent(new view.Event('ark-pet-draft', {cancelable:true}));
  function writeDraft(text, target) {
    if (context.phase === 'pending') return;
    if (!canDraft()) {
      target.hint.textContent = '请先结束当前录音、编辑或档案切换，再试一次。';
      return;
    }
    if (input.value.trim() && input.value !== previousDraft) {
      target.hint.textContent = '输入框里已有手动编辑的草稿，小特没有覆盖。';
      return;
    }
    input.value = text;
    previousDraft = text;
    input.dispatchEvent(new view.Event('input', {bubbles:true}));
    target.hint.textContent = '已填入输入框，可以修改再发送。';
    if (target.inDrawer) settings.open = false;
    input.focus();
  }

  function syncIdle(restart = false) {
    const welcome = doc.getElementById('emptyHint');
    const next = !context.phase && welcome?.parentNode === chat ? welcome : null;
    if (next !== idleWelcome) {
      idleWelcome = next;
      restart = true;
    }
    if (restart || !visible || doc.hidden || input.value.trim() || !next) {
      view.clearTimeout?.(idleTimer);
      idleTimer = undefined;
    }
    if (!visible || doc.hidden || !next || shownWelcome === next || input.value.trim() || idleTimer !== undefined) return;
    idleTimer = view.setTimeout(() => {
      idleTimer = undefined;
      if (canDraft() && !doc.querySelector('dialog[open]') && !settings.open) {
        shownWelcome = next;
        render();
      } else {
        syncIdle();
      }
    }, 10000);
  }

  function render({scroll = false} = {}) {
    drawer.hidden = !visible;
    const anchor = context.anchor;
    const finished = context.phase === 'answer' && context.hasAnswer === true;
    const idle = idleWelcome?.parentNode === chat && shownWelcome === idleWelcome;
    const model = getArkPetStudy(context);
    const prompt = context.phase === 'pending' ? '正在等这轮回答，答完再看看下一步。' :
      context.phase === 'error' ? '这一轮没有答完，等你准备好了再试。' : model.message;
    const options = ['pending','error'].includes(context.phase) ? [] : idle ? idleActions : model.actions;
    const cites = finished && context.citationCount > 0 ? '本轮有 '+context.citationCount+' 条教材引用。' : '';
    for (const target of [panelView, turnView]) {
      target.hint.textContent = '';
      target.message.textContent = (idle ? '接下来想做什么？' : prompt) + cites;
      const controls = options.map(option => {
        const button = create('button', 'ark-pet-study-action', option.label);
        button.type = 'button';
        button.addEventListener('click', () => {
          if (option.openLibrary) {
            if (target.inDrawer) settings.open = false;
            doc.getElementById('openKnowledge')?.click();
            return;
          }
          const subnet = option.id === 'quiz' && /子网|掩码|CIDR|广播地址/i.test(context.question || '');
          if (subnet && !doc.dispatchEvent(new view.Event('ark-pet-subnet-practice', {cancelable:true}))) {
            if (target.inDrawer) settings.open = false;
            return;
          }
          writeDraft(option.draft, target);
        });
        return button;
      });
      if (finished && context.originalHref) {
        const link = create('a','ark-pet-study-action','查看教材原文');
        link.href = context.originalHref;
        link.target = '_blank';
        link.rel = 'noopener';
        controls.push(link);
      } else if (finished && context.excerpt) {
        const button = create('button','ark-pet-study-action','查看教材摘录');
        button.type = 'button';
        button.addEventListener('click', () => {
          if (target.inDrawer) settings.open = false;
          context.excerpt.parentElement.open = context.excerpt.open = true;
          context.excerpt.scrollIntoView({block:'nearest'});
          context.excerpt.firstElementChild.focus({preventScroll:true});
        });
        controls.push(button);
      }
      target.actions.replaceChildren(...controls);
    }
    const contextual = model.actions.some(action => action.id !== 'start') || context.originalHref || context.excerpt;
    const host = visible && (idle ? idleWelcome : finished && contextual && anchor?.parentNode === chat ? anchor : null);
    if (host) {
      if (host.nextElementSibling !== row) host.after(row);
      if (scroll) chat.scrollTop = chat.scrollHeight;
    } else {
      row.remove();
    }
    const nextAnchor = host ? slot : null;
    if (nextAnchor !== inlineAnchor) {
      inlineAnchor = nextAnchor;
      onAnchorChange(nextAnchor);
    }
  }

  doc.addEventListener('ark-pet-study', event => {
    context = event.detail || {};
    previousDraft = '';
    syncIdle();
    render({scroll:context.phase === 'answer'});
  });
  input.addEventListener('input', event => {
    if (event.isTrusted || input.value !== previousDraft) previousDraft = '';
  });
  for (const event of ['pointermove','pointerdown','keydown','input','focusin','visibilitychange']) {
    doc.addEventListener(event, () => syncIdle(true), {passive:true});
  }
  return {
    setVisible(next) {
      if (next === visible) return;
      visible = next;
      syncIdle();
      render();
    }
  };
}
