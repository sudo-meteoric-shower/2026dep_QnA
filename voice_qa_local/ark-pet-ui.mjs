const panel = document.getElementById('arkPetPanel');
const button = document.getElementById('arkPetToggle');
const message = document.getElementById('arkPetStatus');
const tools = document.getElementById('workspaceTools');

if (panel && button && message && tools) {
  let running = false, available = false, pending = false, timer;
  const updateButton = () => {
    button.disabled = pending || !(available || running);
    button.textContent = running ? '关闭桌宠' : '开启桌宠';
    panel.dataset.running = String(running);
  };
  async function sync(action) {
    if (pending) return;
    pending = true;
    clearTimeout(timer);
    updateButton();
    try {
      const options = {signal:AbortSignal.timeout(8000),cache:'no-store'};
      if (action) Object.assign(options, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})});
      const response = await fetch('./api/ark-pet', options);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '桌宠操作暂不可用。');
      available = result.available === true;
      running = result.running === true;
      if (message.textContent !== result.message) message.textContent = result.message;
    } catch (error) {
      message.textContent = error.name === 'TimeoutError' ? '桌宠响应超时，请收起后重新打开检查。' : (error.message || '桌宠暂不可用。');
    } finally {
      pending = false;
      updateButton();
      if (running && panel.open) timer = setTimeout(sync,2600);
    }
  }
  panel.addEventListener('toggle', () => {
    if (panel.open) { tools.open = false; void sync(); }
    else clearTimeout(timer);
  });
  tools.addEventListener('toggle', () => { if (tools.open) panel.open = false; });
  button.addEventListener('click', () => { void sync(running ? 'hide' : 'show'); });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && panel.open) {
      panel.open = false;
      panel.querySelector('summary')?.focus();
    }
  });
}
