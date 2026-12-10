import test from 'node:test';
import assert from 'node:assert/strict';
import {mountArkPetUI} from '../ark-pet-ui.mjs';

const avatar = './api/ark-pet/avatar';
const native = './api/ark-pet';
const manifest = {available: true, still: `${avatar}.png`, motion: `${avatar}.apng`};
const flush = () => new Promise(resolve => setImmediate(resolve));
const fire = (node, type) => node.dispatchEvent(new Event(type));

class Element extends EventTarget {
  attributes = new Map();
  summary = {focus: () => { this.summaryFocused = true; }};
  setAttribute(key, value) { this.attributes.set(key, value); }
  hasAttribute(key) { return this.attributes.has(key); }
  removeAttribute(key) { this.attributes.delete(key); }
  get src() { return this.attributes.get('src'); }
  set src(value) { this.setAttribute('src', value); }
  prepend(node) { node.parentNode = this; }
  focus() { this.focused = true; }
  contains(target) { return target === this; }
  querySelector(selector) { return selector === 'summary' ? this.summary : null; }
}

function start({assetResult = manifest, savedMode = null, spacious = false, reduced = false} = {}) {
  const ids = {
    arkPetPanel: 'panel', workspaceTools: 'tools', arkPetBadge: 'badge', arkPetArt: 'art',
    arkPetWelcome: 'welcome', chatBox: 'chat', arkPetSettingsLabel: 'label', arkPetStill: 'still',
    arkPetMotion: 'motion', arkPetMode: 'mode', arkPetStatus: 'status', arkPetRecheck: 'recheck',
    arkPetNative: 'nativePanel', arkPetNativeToggle: 'nativeButton', arkPetNativeStatus: 'nativeStatus'
  };
  const ui = Object.fromEntries(Object.values(ids).map(id => [id, new Element()]));
  ui.badge.prepend(ui.art);
  ui.nativeButton.disabled = true;
  ui.chat.childElementCount = 1;
  ui.chat.firstElementChild = {id: 'emptyHint'};
  const doc = Object.assign(new EventTarget(), {hidden: false, getElementById: id => ui[ids[id]]});
  const reducedQuery = Object.assign(new EventTarget(), {matches: reduced});
  const spaciousQuery = Object.assign(new EventTarget(), {matches: spacious});
  const requests = [];
  let currentManifest = assetResult;
  let running = false;
  let onChatChange;
  const mount = () => mountArkPetUI(doc, {
    localStorage: {getItem: () => savedMode, setItem: (_, value) => { savedMode = value; }},
    matchMedia: query => query.includes('reduced-motion') ? reducedQuery : spaciousQuery,
    MutationObserver: class { constructor(callback) { onChatChange = callback; } observe() {} },
    async fetch(url, options) {
      const action = options.body && JSON.parse(options.body).action;
      requests.push([url, options.method || 'GET', action]);
      assert.equal(options.mode, 'same-origin');
      assert.equal(options.redirect, 'error');
      if (url === avatar) return {ok: true, json: () => currentManifest};
      if (action) running = action === 'show';
      return {ok: true, json: () => ({available: true, running})};
    }
  });
  mount();
  return Object.assign(ui, {
    doc, reducedQuery, spaciousQuery, requests,
    changeManifest: value => { currentManifest = value; },
    savedMode: () => savedMode,
    message: () => { ui.chat.firstElementChild = {id: 'reply'}; onChatChange(); }
  });
}

test('machine opt-out hides all pet controls even with a saved animated mode', async () => {
  const ui = start({savedMode:'auto', assetResult:{enabled:false, available:false, still:null, motion:null}});
  await flush();
  assert.equal(ui.panel.hidden, true);
  assert.equal(ui.welcome.hidden, true);
  assert.equal(ui.still.src, undefined);
  assert.equal(ui.motion.src, undefined);
  assert.deepEqual(ui.requests, [[avatar, 'GET', undefined]]);
});

test('shows real art by default, then docks the same image after the first message or when narrow', async () => {
  const ui = start({spacious: true});
  await flush();
  assert.deepEqual(ui.requests, [[avatar, 'GET', undefined]]);
  assert.equal(ui.badge.hidden, true);
  assert.equal(ui.still.src, manifest.still);
  assert.equal(ui.motion.src, undefined);
  fire(ui.still, 'load');
  assert.equal(ui.badge.hidden, false);
  assert.equal(ui.welcome.hidden, false);
  assert.equal(ui.art.parentNode, ui.welcome);
  assert.equal(ui.motion.src, manifest.motion);
  assert.equal(ui.still.hidden, false);
  fire(ui.motion, 'load');
  assert.equal(ui.still.hidden, true);
  assert.equal(ui.motion.hidden, false);

  ui.spaciousQuery.matches = false;
  fire(ui.spaciousQuery, 'change');
  assert.equal(ui.welcome.hidden, true);
  assert.equal(ui.art.parentNode, ui.badge);
  ui.spaciousQuery.matches = true;
  fire(ui.spaciousQuery, 'change');
  assert.equal(ui.art.parentNode, ui.welcome);
  ui.message();
  assert.equal(ui.welcome.hidden, true);
  assert.equal(ui.art.parentNode, ui.badge);
  assert.equal(ui.motion.src, manifest.motion);
});

test('uses only the still image while reduced, hidden, or configured static', async () => {
  const ui = start({reduced: true});
  await flush();
  fire(ui.still, 'load');
  assert.equal(ui.still.hidden, false);
  assert.equal(ui.motion.src, undefined);
  ui.reducedQuery.matches = false;
  fire(ui.reducedQuery, 'change');
  assert.equal(ui.motion.src, manifest.motion);
  fire(ui.motion, 'load');
  ui.doc.hidden = true;
  fire(ui.doc, 'visibilitychange');
  assert.equal(ui.motion.src, undefined);
  assert.equal(ui.still.hidden, false);
  ui.mode.value = 'still';
  fire(ui.mode, 'change');
  ui.doc.hidden = false;
  fire(ui.doc, 'visibilitychange');
  assert.equal(ui.motion.src, undefined);
  assert.equal(ui.savedMode(), 'still');
});

test('persists off locally and does not load images when already off', async () => {
  const ui = start({savedMode: 'off'});
  await flush();
  assert.equal(ui.mode.value, 'off');
  assert.equal(ui.still.src, undefined);
  assert.equal(ui.badge.hidden, true);
  assert.equal(ui.label.hidden, false);
  ui.mode.value = 'auto';
  fire(ui.mode, 'change');
  fire(ui.still, 'load');
  ui.mode.value = 'off';
  fire(ui.mode, 'change');
  assert.equal(ui.still.src, undefined);
  assert.equal(ui.motion.src, undefined);
  assert.equal(ui.savedMode(), 'off');
});

test('does not show a substitute, retries missing assets, and rejects unrecognized image URLs', async () => {
  const ui = start({spacious: true, assetResult: {available: false}});
  await flush();
  assert.equal(ui.welcome.hidden, true);
  assert.equal(ui.badge.hidden, true);
  assert.equal(ui.recheck.hidden, false);
  assert.match(ui.status.textContent, /未找到/);

  ui.changeManifest({...manifest, still: 'https://example.invalid/avatar.png'});
  fire(ui.recheck, 'click');
  await flush();
  assert.equal(ui.mode.focused, true);
  assert.equal(ui.still.src, undefined);

  ui.changeManifest({...manifest, motion: 'https://example.invalid/avatar.apng'});
  fire(ui.recheck, 'click');
  await flush();
  fire(ui.still, 'load');
  assert.equal(ui.welcome.hidden, false);
  assert.equal(ui.motion.src, undefined);
  assert.match(ui.status.textContent, /本地动效不可用/);
});

test('falls back to the still on animation failure and hides unrenderable stills', async () => {
  const ui = start();
  await flush();
  fire(ui.still, 'load');
  fire(ui.motion, 'error');
  assert.equal(ui.motion.src, undefined);
  assert.equal(ui.still.hidden, false);
  assert.equal(ui.badge.hidden, false);
  assert.match(ui.status.textContent, /本地动效不可用/);
  fire(ui.still, 'error');
  assert.equal(ui.badge.hidden, true);
  assert.equal(ui.recheck.hidden, false);
  assert.match(ui.status.textContent, /无法读取本地图像/);
});

test('keeps Windows launch explicitly separate and restores keyboard focus on Escape', async () => {
  const ui = start();
  await flush();
  ui.tools.open = true;
  ui.panel.open = true;
  fire(ui.panel, 'toggle');
  assert.equal(ui.tools.open, false);
  assert.equal(ui.requests.length, 1);
  ui.nativePanel.open = true;
  fire(ui.nativePanel, 'toggle');
  await flush();
  assert.deepEqual(ui.requests.at(-1), [native, 'GET', undefined]);
  fire(ui.nativeButton, 'click');
  await flush();
  assert.deepEqual(ui.requests.at(-1), [native, 'POST', 'show']);
  fire(ui.nativeButton, 'click');
  await flush();
  assert.deepEqual(ui.requests.at(-1), [native, 'POST', 'hide']);
  ui.panel.dispatchEvent(Object.assign(new Event('keydown', {cancelable: true}), {key: 'Escape'}));
  assert.equal(ui.panel.open, false);
  assert.equal(ui.panel.summaryFocused, true);
});
