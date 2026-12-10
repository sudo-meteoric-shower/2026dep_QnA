const AVATAR_API = './api/ark-pet/avatar';
const STILL_SOURCE = `${AVATAR_API}.png`;
const MOTION_SOURCE = `${AVATAR_API}.apng`;
const MODE_KEY = 'expansion1.ark-pet.avatar-mode';
const MODES = new Set(['auto', 'still', 'off']);

const requestOptions = () => ({
  cache: 'no-store', mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout?.(8000)
});

export function mountArkPetUI(doc, view = doc.defaultView) {
  const byId = id => doc.getElementById(id);
  const panel = byId('arkPetPanel');
  const tools = byId('workspaceTools');
  const badge = byId('arkPetBadge');
  const art = byId('arkPetArt');
  const welcome = byId('arkPetWelcome');
  const chatBox = byId('chatBox');
  const settingsLabel = byId('arkPetSettingsLabel');
  const still = byId('arkPetStill');
  const motion = byId('arkPetMotion');
  const modeSelect = byId('arkPetMode');
  const status = byId('arkPetStatus');
  const recheck = byId('arkPetRecheck');
  const nativePanel = byId('arkPetNative');
  const nativeButton = byId('arkPetNativeToggle');
  const nativeStatus = byId('arkPetNativeStatus');
  if (![view, panel, tools, badge, art, welcome, chatBox, settingsLabel, still, motion, modeSelect,
        status, recheck, nativePanel, nativeButton, nativeStatus].every(Boolean)) return;

  let mode = 'auto';
  try {
    const saved = view.localStorage.getItem(MODE_KEY);
    if (MODES.has(saved)) mode = saved;
  } catch { /* Keep an in-memory preference when storage is blocked. */ }
  modeSelect.value = mode;

  const reducedMotion = view.matchMedia('(prefers-reduced-motion: reduce)');
  const spacious = view.matchMedia('(min-width: 1080px) and (min-height: 550px)');
  let assets = 'idle', motionAvailable = false;
  let stillReady = false, stillFailed = false, motionReady = false, motionFailed = false;

  const setText = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };
  const statusText = () => {
    if (assets === 'disabled') return '本机已关闭特蕾西娅桌宠。';
    if (mode === 'off') return '已在此浏览器关闭网页陪伴。';
    if (assets === 'missing') return '未找到本地特蕾西娅素材，暂不显示。';
    if (assets === 'error') return '无法检查本地素材，可以重新检查。';
    if (assets !== 'ready') return '正在检查本地素材…';
    if (stillFailed) return '无法读取本地图像，暂不显示。';
    if (!stillReady) return '正在加载本地特蕾西娅图像…';
    if (mode === 'still') return '正在显示静态图。';
    if (reducedMotion.matches) return '已遵循系统的减少动态效果偏好，正在显示静态图。';
    if (!motionAvailable || motionFailed) return '本地动效不可用，正在显示静态图。';
    if (doc.hidden) return '标签页在后台时仅显示静态图。';
    return motionReady ? '正在显示动效。' : '正在加载动效，当前显示静态图。';
  };

  function render() {
    if (assets === 'ready' && mode !== 'off' && !stillFailed) {
      if (!still.hasAttribute('src')) still.src = STILL_SOURCE;
    } else {
      still.removeAttribute('src');
      stillReady = false;
    }

    panel.hidden = assets === 'checking' || assets === 'disabled';
    const visible = mode !== 'off' && stillReady && assets !== 'disabled';
    const animate = visible && mode === 'auto' && !doc.hidden && !reducedMotion.matches &&
      motionAvailable && !motionFailed;
    if (animate) {
      if (!motion.hasAttribute('src')) motion.src = MOTION_SOURCE;
    } else {
      // Removing src stops the animated image request/playback, not just its painting.
      motion.removeAttribute('src');
      motionReady = false;
    }

    motion.hidden = !animate || !motionReady;
    still.hidden = !motion.hidden;
    badge.hidden = !visible;
    settingsLabel.hidden = visible;
    const emptyChat = chatBox.childElementCount === 1 && chatBox.firstElementChild?.id === 'emptyHint';
    welcome.hidden = !(visible && spacious.matches && emptyChat);
    const dock = welcome.hidden ? badge : welcome;
    if (art.parentNode !== dock) dock.prepend(art);
    recheck.hidden = mode === 'off' || !(assets === 'missing' || assets === 'error' || stillFailed);
    setText(status, statusText());
  }

  async function checkAssets() {
    if (assets === 'checking') return;
    assets = 'checking';
    stillFailed = motionFailed = false;
    render();
    try {
      const response = await view.fetch(AVATAR_API, requestOptions());
      if (!response.ok) throw new Error('Avatar manifest unavailable');
      const result = await response.json();
      if (result.enabled === false) {
        assets = 'disabled';
        panel.open = false;
      } else if (result.available === false) {
        assets = 'missing';
      } else if (result.available === true && result.still === STILL_SOURCE) {
        // Accept only the known local image endpoints, even if a manifest is malformed.
        assets = 'ready';
        motionAvailable = result.motion === MOTION_SOURCE;
      } else {
        assets = 'error';
      }
    } catch {
      assets = 'error';
    }
    render();
  }

  still.addEventListener('load', () => {
    if (!still.hasAttribute('src')) return;
    stillReady = true;
    render();
  });
  still.addEventListener('error', () => {
    if (!still.hasAttribute('src')) return;
    stillFailed = true;
    render();
  });
  motion.addEventListener('load', () => {
    if (!motion.hasAttribute('src')) return;
    motionReady = true;
    render();
  });
  motion.addEventListener('error', () => {
    if (!motion.hasAttribute('src')) return;
    motionFailed = true;
    render();
  });
  modeSelect.addEventListener('change', () => {
    if (!MODES.has(modeSelect.value)) return;
    mode = modeSelect.value;
    try { view.localStorage.setItem(MODE_KEY, mode); } catch { /* Optional persistence. */ }
    render();
  });
  recheck.addEventListener('click', () => {
    modeSelect.focus();
    void checkAssets();
  });
  for (const query of [reducedMotion, spacious]) {
    if (query.addEventListener) query.addEventListener('change', render);
    else query.addListener(render);
  }
  new view.MutationObserver(render).observe(chatBox, {childList: true});
  doc.addEventListener('visibilitychange', render);

  let nativeRunning = false, nativeAvailable = false, nativePending = false;
  async function syncNative(action) {
    if (nativePending) return;
    nativePending = true;
    nativeButton.setAttribute('aria-disabled', 'true');
    try {
      const options = requestOptions();
      if (action) Object.assign(options, {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action})
      });
      const response = await view.fetch('./api/ark-pet', options);
      const result = await response.json();
      if (!response.ok) {
        setText(nativeStatus, result.error || 'Windows 桌宠操作暂不可用。');
        return;
      }
      nativeAvailable = result.available === true;
      nativeRunning = result.running === true;
      setText(nativeStatus, result.message || 'Windows 桌宠状态已更新。');
    } catch (error) {
      setText(nativeStatus, error.name === 'TimeoutError' ? 'Windows 桌宠响应超时。' : 'Windows 桌宠暂不可用，请收起后重新展开检查。');
    } finally {
      nativePending = false;
      nativeButton.removeAttribute('aria-disabled');
      nativeButton.disabled = !nativeAvailable && !nativeRunning;
      setText(nativeButton, nativeRunning ? '关闭 Windows 桌宠' : '启动 Windows 桌宠');
    }
  }

  panel.addEventListener('toggle', () => {
    if (panel.open) tools.open = false;
    else nativePanel.open = false;
  });
  tools.addEventListener('toggle', () => { if (tools.open) panel.open = false; });
  nativePanel.addEventListener('toggle', () => {
    if (panel.open && nativePanel.open) void syncNative();
  });
  nativeButton.addEventListener('click', () => {
    if (panel.open && nativePanel.open && !nativeButton.disabled) {
      void syncNative(nativeRunning ? 'hide' : 'show');
    }
  });
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !panel.open) return;
    event.preventDefault();
    const disclosure = nativePanel.open && nativePanel.contains(event.target) ? nativePanel : panel;
    disclosure.open = false;
    disclosure.querySelector('summary').focus();
  });
  doc.addEventListener('click', event => {
    if (panel.open && !panel.contains(event.target)) panel.open = false;
  });

  void checkAssets();
}

if (typeof document !== 'undefined') mountArkPetUI(document);
