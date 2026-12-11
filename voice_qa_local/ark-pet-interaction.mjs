import {getArkPetStudy} from './ark-pet-study.mjs';

// The companion is a local UI helper. It never submits a question or calls a model.
export function mountArkPetStudyInteraction(doc, view) {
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
  const turn = create('section', 'ark-pet-study ark-pet-study-turn');
  turn.setAttribute('aria-label', '小特的问答建议');
  let context = {};
  let visibility = false;
  let lastVisibility;

  function viewFor(container, inDrawer) {
    const heading = create('p', 'ark-pet-study-title', inDrawer ? '小特 · 陪你学' : '小特 · 接下来');
    const message = create('p', 'ark-pet-study-message');
    const actions = create('div', 'ark-pet-study-actions');
    const hint = create('p', 'ark-pet-study-hint');
    hint.setAttribute('role', 'status');
    container.replaceChildren(heading, message, actions, hint);
    return {container, message, actions, hint, inDrawer};
  }
  const panelView = viewFor(drawer, true);
  const turnView = viewFor(turn, false);

  function writeDraft(text, target) {
    if (context.phase === 'pending') return;
    if (!doc.dispatchEvent(new view.Event('ark-pet-draft', {cancelable:true}))) {
      target.hint.textContent = '请先结束当前录音、编辑或档案切换，再试一次。';
      return;
    }
    if (input.value.trim()) {
      target.hint.textContent = '输入框里已有草稿，小特没有覆盖。';
      return;
    }
    input.value = text;
    input.dispatchEvent(new view.Event('input', {bubbles: true}));
    target.hint.textContent = '已填入输入框，可以修改再发送。';
    if (target.inDrawer) settings.open = false;
    input.focus();
  }

  function render({scroll = false} = {}) {
    drawer.hidden = !visibility;
    turn.hidden = !visibility;
    const anchor = context.anchor;
    const finished = context.phase === 'answer' && context.hasAnswer === true;
    const model = getArkPetStudy(context);
    const prompt = context.phase === 'pending' ? '正在等这轮回答，答完再看看下一步。' :
      context.phase === 'error' ? '这一轮没有答完，等你准备好了再试。' : model.message;
    const options = ['pending', 'error'].includes(context.phase) ? [] : model.actions;
    for (const target of [panelView, turnView]) {
      target.hint.textContent = '';
      const cites = finished && model.citationCount !== null ? `本轮有 ${model.citationCount} 条教材引用。` : '';
      target.message.textContent = prompt + cites;
      target.actions.replaceChildren(...options.map(option => {
        const button = create('button', 'ark-pet-study-action', option.label);
        button.type = 'button';
        button.addEventListener('click', () => {
          const subnet = option.id === 'quiz' && /子网|掩码|CIDR|广播地址/i.test(context.question || '');
          if (subnet && !doc.dispatchEvent(new view.Event('ark-pet-subnet-practice', {cancelable:true}))) {
            if (target.inDrawer) settings.open = false;
            return;
          }
          writeDraft(option.draft, target);
        });
        return button;
      }));
    }
    if (visibility && finished && anchor?.parentNode === chat && model.actions.some(action => action.id !== 'start')) {
      if (anchor.nextElementSibling !== turn) anchor.after(turn);
      if (scroll) chat.scrollTop = chat.scrollHeight;
    } else {
      turn.remove();
    }
  }

  doc.addEventListener('ark-pet-study', event => {
    context = event.detail || {};
    render({scroll:context.phase === 'answer'});
  });
  return {
    setVisible(visible) {
      if (visible === lastVisibility) return;
      lastVisibility = visibility = visible;
      render();
    }
  };
}
