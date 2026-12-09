// Expansion-only local profiles. The browser sends an HttpOnly cookie; no token is exposed to JS.
const ROOT = '/api/profiles';
const LIMIT_USERNAME = 64;
const LIMIT_NOTES = 8192;
const FIELD = 'w-full rounded border border-gray-300 bg-white px-2 py-1 text-xs focus-visible:ring-2';
const BUTTON = 'shrink-0 rounded border border-gray-300 bg-white px-2 py-1 text-xs hover:bg-blue-50 focus-visible:ring-2 disabled:opacity-50';

export class ProfileApiError extends Error {
  constructor(status, data = {}) {
    super(typeof data.message === 'string' ? data.message : '暂时无法访问本地档案。');
    this.name = 'ProfileApiError';
    this.status = status;
    this.code = typeof data.error === 'string' ? data.error : 'profiles_unavailable';
    this.data = data;
  }
}

function changedProfile() {
  return new ProfileApiError(409, { error: 'profile_changed', message: '此浏览器已切换档案，请重新读取当前档案。' });
}

/**
 * The async change callback receives (profile|null, {profileId,revision,snapshot}|null).
 * A selected profile with null chat means loading its snapshot failed; do not enable saves.
 */
export function mountProfiles(container, { onProfileChange = () => {}, beforeProfileChange = () => true, onProfileOperation = () => {} } = {}) {
  const doc = container.ownerDocument;
  const view = doc.defaultView;
  let profiles = [];
  let active = null;
  let memory = null;
  let operation = null;
  let loaded = false;

  function element(tag, text = '', classes = '') {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    if (classes) node.className = classes;
    return node;
  }
  function button(text, type = 'button') {
    const node = element('button', text, BUTTON);
    node.type = type;
    return node;
  }
  function labelled(text, control) {
    const label = element('label', '', 'block min-w-0 flex-1');
    label.append(element('span', text, 'block text-xs text-gray-700'), control);
    return label;
  }

  const panel = element('section', '', 'space-y-2 text-gray-800');
  const heading = element('h2', '本地档案', 'text-sm font-semibold');
  const identity = element('p', '', 'break-words text-xs text-gray-600');
  const notice = element('p', '', 'break-words text-xs text-gray-700');
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-atomic', 'true');
  const disclosure = element('p', '供本机共同使用，不设密码，不是身份验证。', 'text-xs text-gray-600');

  const selectForm = element('form', '', 'flex items-end gap-1');
  const picker = element('select', '', FIELD);
  const selectButton = button('切换', 'submit');
  selectForm.append(labelled('选择档案', picker), selectButton);

  const createForm = element('form', '', 'flex items-end gap-1');
  const username = element('input', '', FIELD);
  username.type = 'text';
  username.required = true;
  // HTML counts UTF-16 units; leave room for all allowed supplementary characters.
  username.maxLength = LIMIT_USERNAME * 2;
  username.autocomplete = 'off';
  const createButton = button('创建', 'submit');
  createForm.append(labelled('新档案用户名', username), createButton);
  const reloadButton = button('重新读取');

  const preferences = element('details');
  preferences.append(element('summary', '记忆笔记与设置', 'cursor-pointer rounded text-xs font-medium focus-visible:ring-2'));
  const memoryForm = element('form', '', 'mt-2 space-y-2');
  const toggleLabel = element('label', '', 'flex items-center gap-2 text-xs');
  const toggle = element('input');
  toggle.type = 'checkbox';
  toggleLabel.append(toggle, element('span', '开启记忆'));
  const notes = element('textarea', '', FIELD);
  notes.rows = 4;
  notes.maxLength = LIMIT_NOTES * 2;
  const help = element('p', '只保存你填写的笔记。关闭记忆不会删除笔记；笔记不会自动发送给模型。', 'text-xs text-gray-600');
  const actions = element('div', '', 'flex flex-wrap gap-1');
  const saveButton = button('保存记忆设置', 'submit');
  const clearButton = button('清空笔记');
  actions.append(saveButton, clearButton);
  memoryForm.append(toggleLabel, labelled('记忆笔记', notes), help, actions);
  preferences.append(memoryForm);
  panel.append(heading, identity, disclosure, selectForm, createForm, reloadButton, preferences, notice);
  container.replaceChildren(panel);

  function show(message = '') {
    notice.textContent = message;
  }

  function syncDisabled() {
    const busy = operation !== null;
    // Keep the status outside the busy region so assistive tech can announce changes.
    for (const group of [selectForm, createForm, memoryForm]) group.setAttribute('aria-busy', String(busy));
    picker.disabled = busy || !profiles.length;
    selectButton.disabled = busy || !picker.value || picker.value === active?.id;
    username.disabled = createButton.disabled = busy || !loaded;
    reloadButton.disabled = busy;
    toggle.disabled = notes.disabled = saveButton.disabled = busy || memory === null;
    clearButton.disabled = busy || memory === null || !memory.notes;
  }

  function renderProfiles() {
    identity.textContent = active ? `当前档案：${active.username}` : '尚未选择本地档案。';
    const placeholder = element('option', '请选择档案');
    placeholder.value = '';
    placeholder.disabled = true;
    picker.replaceChildren(placeholder, ...profiles.map(profile => {
      const option = element('option', profile.username);
      option.value = profile.id;
      return option;
    }));
    picker.value = active?.id ?? '';
    preferences.hidden = active === null;
    syncDisabled();
  }

  function renderMemory(value) {
    memory = value;
    toggle.checked = value?.enabled ?? false;
    notes.value = value?.notes ?? '';
    syncDisabled();
  }

  async function api(path = '', method = 'GET', body) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await view.fetch(ROOT + path, { method, headers, cache: 'no-store', credentials: 'same-origin',
        body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new ProfileApiError(0);
    }
    const value = await response.json().catch(() => null);
    if (!response.ok || value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new ProfileApiError(response.status, value && typeof value === 'object' ? value : {});
    }
    return value;
  }

  function checkProfile(value, profileId) {
    if (value.profileId !== profileId) throw changedProfile();
    return value;
  }

  async function loadChat(profileId = active?.id) {
    if (!profileId) throw changedProfile();
    return checkProfile(await api('/chat'), profileId);
  }

  async function saveChat(snapshot, revision, profileId) {
    if (!profileId) throw changedProfile();
    return checkProfile(await api('/chat', 'PUT', { profileId, revision, snapshot }), profileId);
  }

  async function announceSelection(profile, successMessage = '') {
    active = profile;
    renderProfiles();
    renderMemory(null);
    let chat = null;
    const failures = [];
    if (profile) {
      const [chatResult, memoryResult] = await Promise.allSettled([loadChat(profile.id), api('/memory')
        .then(value => checkProfile(value, profile.id))]);
      if (chatResult.status === 'fulfilled') chat = chatResult.value;
      else failures.push(chatResult.reason.message);
      if (memoryResult.status === 'fulfilled') renderMemory(memoryResult.value);
      else failures.push(memoryResult.reason.message);
    }
    await onProfileChange(profile ? { ...profile } : null, chat);
    show([...new Set(failures)].join(' ') || successMessage);
  }

  function run(task) {
    if (operation !== null) return operation;
    show();
    operation = Promise.resolve().then(task).then(() => true, error => {
      show(error?.message || '本地档案操作未完成。');
      return false;
    }).finally(() => {
      operation = null;
      syncDisabled();
    });
    syncDisabled();
    return operation;
  }

  function refresh() {
    return run(async () => {
      const result = await api();
      if (!Array.isArray(result.profiles)) throw new ProfileApiError(200);
      profiles = result.profiles;
      loaded = true;
      await announceSelection(result.current ?? null);
    });
  }

  function mayDiscardMemory() {
    return memory === null || (memory.enabled === toggle.checked && memory.notes === notes.value) ||
      view.confirm('有未保存的记忆设置，确定放弃这些编辑？');
  }

  async function change(next, endpoint) {
    if (!mayDiscardMemory()) return;
    await run(async () => {
      onProfileOperation(true);
      try {
        const verdict = await beforeProfileChange(next);
        if (typeof verdict === 'string' || verdict === false) {
          show(verdict || '当前操作尚未完成，请稍后切换档案。');
          return;
        }
        const { current: profile } = await api(endpoint, 'POST', next);
        if (!profile?.id) throw new ProfileApiError(200);
        if (!profiles.some(item => item.id === profile.id)) profiles = [...profiles, profile];
        if (endpoint === '') username.value = '';
        await announceSelection(profile, '已选中本地档案。');
      } finally { onProfileOperation(false); }
    });
  }

  picker.addEventListener('change', syncDisabled);
  selectForm.addEventListener('submit', event => {
    event.preventDefault();
    if (picker.value && picker.value !== active?.id) void change({ profileId: picker.value }, '/current');
  });
  createForm.addEventListener('submit', event => {
    event.preventDefault();
    if (username.value.trim()) void change({ username: username.value }, '');
    else show('请输入用户名。');
  });
  reloadButton.addEventListener('click', () => {
    if (!mayDiscardMemory()) return;
    void run(async () => {
      onProfileOperation(true);
      try {
        const verdict = await beforeProfileChange({refresh:true});
        if (verdict === false || typeof verdict === 'string') {show(verdict || '请等待当前任务完成。');return;}
        const result = await api();
        if (!Array.isArray(result.profiles)) throw new ProfileApiError(200);
        profiles = result.profiles;
        loaded = true;
        await announceSelection(result.current ?? null);
      } finally {onProfileOperation(false);}
    });
  });
  memoryForm.addEventListener('submit', event => {
    event.preventDefault();
    const profileId = active?.id;
    if (!profileId || memory === null) return;
    const body = { profileId, enabled: toggle.checked, notes: notes.value };
    void run(async () => {
      renderMemory(checkProfile(await api('/memory', 'PUT', body), profileId));
      show('已保存记忆设置。');
    });
  });
  clearButton.addEventListener('click', () => {
    const profileId = active?.id;
    if (!profileId || !memory?.notes || !view.confirm('确定清空已保存的笔记？未保存的编辑也将丢弃。')) return;
    void run(async () => {
      renderMemory(checkProfile(await api('/memory', 'DELETE', { profileId }), profileId));
      show('已清空记忆笔记。');
    });
  });

  renderProfiles();
  const ready = refresh();
  return { ready, current: () => active ? { ...active } : null, refresh, loadChat, saveChat };
}
