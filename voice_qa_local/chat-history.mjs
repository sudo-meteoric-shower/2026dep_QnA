// Expansion-only conversation store. localStorage itself scopes this key by origin.
const STORAGE_KEY = 'voice-qa-local:expansion:chat-history:v1';
const VERSION = 1;
const UNTITLED = '新对话';
const MAX_SOURCES = 12;
const MAX_SOURCE_PAGES = 12;
const BOOK_SHA = /^[a-f0-9]{64}$/;
const THUMBNAIL = /^\.\/book-index\/[a-f0-9]{24}\/figure-graph\/[a-f0-9]{64}\.webp$/;
const DATE_FORMAT = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
});
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function titleFor(text) {
  const title = text.replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(title.slice(0, 100));
  return chars.length > 48 ? chars.slice(0, 48).join('') + '…' : title || UNTITLED;
}

function cleanSources(items) {
  if (!Array.isArray(items)) return [];
  const sources = [];
  for (const item of items.slice(0, MAX_SOURCES)) {
    if (!isRecord(item) || typeof item.source !== 'string' || typeof item.text !== 'string') continue;
    const source = {
      source: item.source.slice(0, 512),
      text: item.text.slice(0, 8192),
      score: Number.isFinite(item.score) ? item.score : null
    };
    if (typeof item.sourceSha === 'string' && BOOK_SHA.test(item.sourceSha) &&
        Array.isArray(item.pdf) && item.pdf.length === 2) {
      const [start, end] = item.pdf;
      if (Number.isInteger(start) && Number.isInteger(end) &&
          start >= 1 && start <= end && end <= 9999 && end - start < MAX_SOURCE_PAGES) {
        source.sourceSha = item.sourceSha;
        source.pdf = [start, end];
        if (start === end && Number.isInteger(item.figureY) && item.figureY >= 0 && item.figureY <= 99999) {
          source.figureY = item.figureY;
          // Never pass through arbitrary URLs to the message renderer.
          if (typeof item.thumbnail === 'string' && THUMBNAIL.test(item.thumbnail)) source.thumbnail = item.thumbnail;
        }
      }
    }
    sources.push(source);
  }
  return sources;
}

function recover(raw) {
  const envelope = JSON.parse(raw);
  if (!isRecord(envelope) || envelope.version !== VERSION || !Array.isArray(envelope.sessions)) {
    throw new Error('Invalid chat history format');
  }
  let damaged = false;
  const ids = new Set();
  const sessions = [];
  for (const item of envelope.sessions) {
    if (!isRecord(item) || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(item.id) || ids.has(item.id)) {
      damaged = true;
      continue;
    }
    ids.add(item.id);
    const turns = [];
    if (!Array.isArray(item.turns)) damaged = true;
    for (const turn of Array.isArray(item.turns) ? item.turns : []) {
      if (!isRecord(turn) || typeof turn.question !== 'string' || !turn.question.trim()) {
        damaged = true;
        continue;
      }
      if (typeof turn.text !== 'string') damaged = true;
      turns.push({
        question: turn.question,
        text: typeof turn.text === 'string' ? turn.text : '',
        sources: cleanSources(turn.sources),
        usedRag: turn.usedRag === true
      });
    }
    const updated = Number.isSafeInteger(item.updated) && item.updated > 0 && item.updated <= 253402300799999
      ? item.updated : 0;
    const title = titleFor(typeof item.title === 'string' && item.title.trim() ? item.title : turns[0]?.question ?? '');
    sessions.push({ id: item.id, title, turns, updated });
  }
  return { sessions, selectedId: envelope.selectedId, damaged };
}

function snapshot(session) {
  return session && {
    ...session,
    turns: session.turns.map(turn => ({
      ...turn,
      sources: turn.sources.map(source => source.pdf ? { ...source, pdf: [...source.pdf] } : { ...source })
    }))
  };
}

export function createChatHistory({ list, status, onSelect = () => {}, canSwitch = () => true, profileStorage }) {
  const doc = list.ownerDocument;
  const view = doc.defaultView;
  const nativeList = list.localName === 'ul' || list.localName === 'ol';
  let sessions = [];
  let selected = null;
  let pendingTurn = null;
  let started = false;
  let storage = null;
  let storedRaw = null;
  let storageNotice = '';
  let actionNotice = '';
  let rowButtons = new Map();

  const current = () => snapshot(selected);
  const newestFirst = () => [...sessions].sort((a, b) => b.updated - a.updated);

  function makeSession() {
    let id;
    do {
      id = view?.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    } while (sessions.some(session => session.id === id));
    const session = { id, title: UNTITLED, turns: [], updated: Date.now() };
    sessions.unshift(session);
    return session;
  }

  function showStatus() {
    status.textContent = [actionNotice, storageNotice].filter(Boolean).join(' ');
  }

  function persist() {
    if (storage) {
      try {
        // A stale tab must not knowingly overwrite a newer set of conversations.
        if (storage.getItem(STORAGE_KEY) !== storedRaw) {
          storageNotice = '另一页面已更改本地对话记录；本页的新改动只保留在当前页面。';
        } else {
          const raw = JSON.stringify({ version: VERSION, selectedId: selected.id, sessions });
          storage.setItem(STORAGE_KEY, raw);
          storedRaw = raw;
          storageNotice = '';
        }
      } catch (error) {
        storageNotice = error?.name === 'QuotaExceededError'
          ? '本地存储空间不足；未保存的改动只保留在当前页面。'
          : '无法保存本地对话记录；未保存的改动只保留在当前页面。';
      }
    }
    showStatus();
  }

  function maySwitch() {
    if (canSwitch()) return true;
    actionNotice = '当前操作尚未完成，请稍后管理对话。';
    showStatus();
    return false;
  }

  function render() {
    const focused = doc.activeElement;
    let restoreId, restoreAction;
    for (const [id, buttons] of rowButtons) {
      if (focused === buttons.open || focused === buttons.remove) {
        restoreId = id;
        restoreAction = focused === buttons.open ? 'open' : 'remove';
        break;
      }
    }
    const fragment = doc.createDocumentFragment();
    rowButtons = new Map();
    for (const session of newestFirst()) {
      const active = session === selected;
      const row = doc.createElement(nativeList ? 'li' : 'div');
      if (!nativeList) row.setAttribute('role', 'listitem');
      row.className = 'flex items-center gap-1 rounded border ' + (active ? 'border-blue-200 bg-blue-50' : 'border-gray-100');

      const open = doc.createElement('button');
      open.type = 'button';
      open.className = 'min-w-0 flex-1 rounded px-2 py-1 text-left hover:bg-blue-50 focus-visible:ring-2';
      if (active) open.setAttribute('aria-current', 'true');
      open.title = session.title;
      const title = doc.createElement('span');
      title.className = 'block truncate text-xs font-medium';
      title.textContent = session.title;
      const stamp = doc.createElement(session.updated ? 'time' : 'span');
      stamp.className = 'block text-[10px] text-gray-500';
      if (session.updated) {
        const date = new Date(session.updated);
        stamp.dateTime = date.toISOString();
        stamp.textContent = DATE_FORMAT.format(date);
      } else {
        stamp.textContent = '更新时间未知';
      }
      open.append(title, stamp);
      open.addEventListener('click', () => {
        if (session !== selected && sessions.includes(session) && maySwitch()) select(session);
      });

      const remove = doc.createElement('button');
      remove.type = 'button';
      remove.className = 'shrink-0 rounded px-2 py-1 text-[10px] text-gray-600 hover:bg-red-50 hover:text-red-700 focus-visible:ring-2';
      remove.textContent = '删除';
      remove.setAttribute('aria-label', `删除对话：${session.title}`);
      remove.addEventListener('click', () => removeSession(session));

      row.append(open, remove);
      fragment.append(row);
      rowButtons.set(session.id, { open, remove });
    }
    list.replaceChildren(fragment);
    if (restoreId) {
      const button = rowButtons.get(restoreId)?.[restoreAction] ?? rowButtons.get(selected.id)?.open;
      button?.focus({ preventScroll: true });
    }
  }

  function notifySelection() {
    const session = current();
    onSelect(session);
    return session;
  }

  function select(session) {
    selected = session;
    pendingTurn = null;
    actionNotice = '';
    persist();
    render();
    return notifySelection();
  }

  function removeSession(session) {
    if (!sessions.includes(session) || !maySwitch() || !view?.confirm?.(`确定删除对话“${session.title}”？此操作无法撤销。`)) return;
    sessions = sessions.filter(item => item !== session);
    const changed = session === selected;
    if (changed) {
      selected = newestFirst()[0] ?? makeSession();
      pendingTurn = null;
    }
    actionNotice = '已从当前列表删除对话。';
    persist();
    render();
    if (changed) notifySelection();
  }

  function start() {
    if (started) return current();
    started = true;
    if (!nativeList && !list.hasAttribute('role')) list.setAttribute('role', 'list');
    if (!status.hasAttribute('role')) status.setAttribute('role', 'status');
    let selectedId;
    try {
      const store = profileStorage;
      if(!store) throw Error('档案历史未就绪');
      storedRaw = store.getItem(STORAGE_KEY);
      storage = store;
    } catch {
      storageNotice = '无法读取本地对话记录；本次对话只保留在当前页面。';
    }
    if (storedRaw !== null) {
      try {
        const restored = recover(storedRaw);
        sessions = restored.sessions;
        selectedId = restored.selectedId;
        if (restored.damaged) throw new Error('Incomplete chat history');
      } catch {
        // Show what could be recovered but do not overwrite unreadable stored conversations.
        storage = null;
        storageNotice = '部分或全部本地对话记录无法读取，原记录未覆盖；新改动只保留在当前页面。';
      }
    }
    selected = sessions.find(session => session.id === selectedId) ?? newestFirst()[0] ?? makeSession();
    showStatus();
    render();
    return notifySelection();
  }

  function newSession() {
    return started && maySwitch() ? select(makeSession()) : null;
  }

  function question(text, { replace = false } = {}) {
    if (!selected || typeof text !== 'string' || !text.trim()) return null;
    const turn = { question: text.trim(), text: '', sources: [], usedRag: false };
    if (replace && selected.turns.length) selected.turns[selected.turns.length - 1] = turn;
    else selected.turns.push(turn);
    pendingTurn = turn;
    if (selected.turns.length === 1) selected.title = titleFor(turn.question);
    selected.updated = Date.now();
    actionNotice = '';
    persist();
    render();
    return current();
  }

  function answer({ text, sources, usedRag } = {}) {
    if (!pendingTurn || typeof text !== 'string') return null;
    pendingTurn.text = text;
    pendingTurn.sources = cleanSources(sources);
    pendingTurn.usedRag = usedRag === true;
    pendingTurn = null;
    selected.updated = Date.now();
    actionNotice = '';
    persist();
    render();
    return current();
  }

  return { start, newSession, question, answer, current };
}
