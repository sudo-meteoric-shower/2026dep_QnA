const BUILTIN = 'builtin';
const DB_NAME = 'voice-qa-local-book-library';
const META = 'books';
const CHUNKS = 'chunks';
const SETTINGS = 'settings';
const ACTIVE = 'active';
const CATALOG = 'course-catalog';
const emptyCatalog=()=>({courses:[],books:[],chapters:[],notes:[]});
const MAX_BYTES = 128 * 1024 * 1024;
const MAX_PAGES = 800;
const MAX_CHUNKS = 6000;
const MAX_BATCH = 10;
const OCR_SIDE = 2100;
const OCR_TIMEOUT = 40000;
const SEARCHABLE = /[\p{L}\p{Nd}\p{Script=Han}]/u;

export function deleteProfileBooks(profileId) {
  if(!globalThis.indexedDB)return Promise.resolve();
  return new Promise((resolve,reject)=>{
    const request=indexedDB.deleteDatabase(profileDatabase(profileId));
    request.onsuccess=()=>resolve();
    request.onerror=()=>reject(Error('档案已删除，但浏览器教材索引清理失败。'));
    request.onblocked=()=>reject(Error('档案已删除。请关闭使用该教材的其他标签页，浏览器才能清理索引。'));
  });
}
const profileDatabase = profileId => DB_NAME + ':' + profileId;

function openDatabase(databaseName) {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('此浏览器未启用 IndexedDB。'));
      return;
    }
    const request = indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore(META, {keyPath:'id'});
      db.createObjectStore(CHUNKS, {keyPath:'id'});
      db.createObjectStore(SETTINGS);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error('其他标签页占用了教材库，请关闭后重新打开。'));
    };
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
  });
}

function resultOf(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function completed(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('教材库写入已中止。'));
  });
}

async function write(db, stores, operation) {
  const tx = db.transaction(stores, 'readwrite');
  const done = completed(tx);
  try {
    operation(tx);
  } catch (error) {
    tx.abort(); // A synchronous failure must not leave a partly written book.
    await done.catch(() => {});
    throw error;
  }
  await done;
}

async function readLibrary(db) {
  const tx = db.transaction([META, SETTINGS], 'readonly');
  return Promise.all([
    resultOf(tx.objectStore(META).getAll()),
    resultOf(tx.objectStore(SETTINGS).get(ACTIVE)),
    completed(tx),
  ]);
}

async function readBook(db, meta) {
  const tx = db.transaction(CHUNKS, 'readonly');
  const [record] = await Promise.all([resultOf(tx.objectStore(CHUNKS).get(meta.id)), completed(tx)]);
  if (!Array.isArray(record?.chunks) || record.chunks.length !== meta.chunkCount || !record.chunks.length) {
    throw new Error('该教材的索引不完整，请删除后重新导入。');
  }
  return record.chunks;
}

function errorMessage(error) {
  if (error?.name === 'QuotaExceededError') return '浏览器教材库空间不足，请删除不需要的教材后重试。';
  return error?.message || String(error);
}

function addChunks(chunks, rawText, title, page = null) {
  const text = rawText.replace(/\r\n?/g, '\n').trim();
  const source = page === null ? title : `${title} · PDF 第 ${page} 页`;
  const lowSurrogateAt = i => (text.charCodeAt(i) & 0xFC00) === 0xDC00;
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 400, text.length);
    if (lowSurrogateAt(end)) end--;
    const part = text.slice(start, end).trim();
    if (part) {
      if (chunks.length === MAX_CHUNKS) throw new Error(`内容超过 ${MAX_CHUNKS} 个文本块，无法完整导入。`);
      chunks.push({id:chunks.length, text:part, source, title, page});
    }
    if (end === text.length) break;
    start = end - 60;
    if (lowSurrogateAt(start)) start--;
  }
}

async function ocrPage(page, document) {
  const base = page.getViewport({scale:1});
  const longest = Math.max(base.width, base.height);
  if (!Number.isFinite(longest) || Math.min(base.width, base.height) <= 0) {
    throw new Error('PDF 页面尺寸无效。');
  }
  const viewport = page.getViewport({scale:OCR_SIDE / longest});
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.min(OCR_SIDE, Math.ceil(viewport.width)));
  canvas.height = Math.max(1, Math.min(OCR_SIDE, Math.ceil(viewport.height)));
  let png;
  try {
    const canvasContext = canvas.getContext('2d', {alpha:false});
    if (!canvasContext) throw new Error('浏览器无法创建 OCR 图像。');
    await page.render({canvasContext, viewport, background:'#ffffff'}).promise;
    png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('浏览器无法生成 OCR 所需的 PNG。');
  } finally {
    canvas.width = canvas.height = 0;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OCR_TIMEOUT);
  try {
    const response = await fetch('/api/ocr-page', {
      method:'POST', headers:{'Content-Type':'image/png'}, body:png,
      credentials:'same-origin', mode:'same-origin', redirect:'error',
      cache:'no-store', signal:controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (controller.signal.aborted) throw new Error('等待本机 OCR 返回结果超时。');
    if (!response.ok) {
      const detail = typeof data?.error === 'string' ? data.error : (data?.error?.message || data?.message);
      if ([404, 405, 501, 503].includes(response.status)) {
        throw new Error(`本机 OCR 不可用。请通过本地服务打开页面，并确认 Windows 已提供简体中文（zh-Hans）OCR。${detail ? ` ${detail}` : ''}`);
      }
      throw new Error(detail || `本机 OCR 失败（HTTP ${response.status}）。`);
    }
    if (typeof data?.text !== 'string') throw new Error('本机 OCR 返回的文本格式无效。');
    return data.text;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('等待本机 OCR 返回结果超时。');
    if (error instanceof TypeError) throw new Error('无法连接本机 OCR，请通过本地服务打开页面。');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function parseFile(file, document, progress) {
  const format = file.name.split('.').pop().toLowerCase();
  if (!['pdf','txt','docx'].includes(format) || !file.name.includes('.')) {
    throw new Error('仅支持 PDF、TXT 和 DOCX。');
  }
  if (!file.size) throw new Error('文件为空。');
  if (file.size > MAX_BYTES) throw new Error('单个教材文件不得超过 128 MiB。');
  const chunks = [];
  let pageCount = null, ocrPages = 0, emptyPages = 0;
  if (format === 'pdf') {
    const pdfjs = globalThis.pdfjsLib;
    if (!pdfjs) throw new Error('未加载本地 PDF.js，无法读取 PDF。');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./lib/pdf.worker.min.js', import.meta.url).href;
    const task = pdfjs.getDocument({data:await file.arrayBuffer(), isEvalSupported:false});
    try {
      const pdf = await task.promise;
      pageCount = pdf.numPages;
      if (!pageCount || pageCount > MAX_PAGES) throw new Error(`PDF 必须有 1–${MAX_PAGES} 页，超出限制的教材不会部分导入。`);
      for (let n = 1; n <= pageCount; n++) {
        progress(`正在读取第 ${n}/${pageCount} 页…`);
        let page;
        try {
          page = await pdf.getPage(n);
          const content = await page.getTextContent();
          let text = content.items.map(item => typeof item.str === 'string'
            ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('');
          if (!SEARCHABLE.test(text)) {
            progress(`正在对第 ${n}/${pageCount} 页执行本机 OCR…`);
            text = await ocrPage(page, document);
            ocrPages++;
          }
          if (SEARCHABLE.test(text)) addChunks(chunks, text, file.name, n);
          else emptyPages++;
        } catch (error) {
          throw new Error(`第 ${n} 页：${errorMessage(error)}`, {cause:error});
        } finally {
          page?.cleanup();
        }
      }
    } finally {
      await task.destroy();
    }
  } else {
    let text;
    if (format === 'txt') text = await file.text();
    else {
      if (!globalThis.mammoth) throw new Error('未加载本地 Mammoth，无法读取 DOCX。');
      const parsed = await globalThis.mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()});
      if (parsed.messages?.some(({type}) => type === 'error')) throw new Error('DOCX 无法完整读取。');
      text = parsed.value;
    }
    addChunks(chunks, text || '', file.name);
  }
  if (!chunks.length) throw new Error('未提取到可索引的文字。');
  return {chunks, format, pageCount, ocrPages, emptyPages};
}

async function embedBook(chunks, indexChunks, progress) {
  const input = chunks.map(chunk => ({...chunk}));
  const output = await indexChunks(input, progress) ?? input;
  if (!Array.isArray(output) || output.length !== chunks.length) {
    throw new Error('向量索引不完整，未保存教材。');
  }
  let dimensions = 0;
  return chunks.map((chunk, i) => {
    const vector = output[i]?.embedding ?? output[i];
    if (!(Array.isArray(vector) || ArrayBuffer.isView(vector)) || !vector.length || vector.length > 4096) {
      throw new Error('向量索引不完整，未保存教材。');
    }
    dimensions ||= vector.length;
    if (vector.length !== dimensions || !vector.every(Number.isFinite)) throw new Error('向量索引无效，未保存教材。');
    const embedding = new Float32Array(vector);
    if (!embedding.every(Number.isFinite)) throw new Error('向量索引无效，未保存教材。');
    return {...chunk, embedding};
  });
}

function nextId() {
  return 'import-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Manage browser-local imported books. Only one book is selected at a time.
 * onSelect(meta, chunks) is awaited; chunks is null for the built-in book.
 * Imported chunks carry {id, text, source, title, page, embedding:Float32Array}.
 */
export function createBookLibrary({list, status, canChange, onSelect, ensureEncoder, indexChunks, profileId, onCatalog=()=>{}}) {
  if(!/^[0-9a-f-]{36}$/i.test(profileId||'')) throw new Error('请先选择本机用户档案。');
  const databaseName = profileDatabase(profileId);
  const document = list.ownerDocument;
  const books = new Map();
  let catalog=emptyCatalog();
  let builtin = {id:BUILTIN, title:'内置教材'};
  let db = null, startup = null, activeId = null, busy = false;
  if (!status.hasAttribute('role')) status.setAttribute('role', 'status');
  if (!status.hasAttribute('aria-live')) status.setAttribute('aria-live', 'polite');
  const report = text => { status.textContent = text; };
  const find = id => id === BUILTIN ? builtin : books.get(id);

  function render() {
    const focus = list.contains(document.activeElement) ? document.activeElement.dataset : null;
    let nextFocus, fallbackFocus;
    const makeButton = (meta, action, label, handle) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = action === 'select'
        ? 'btn flex-1 min-w-0 text-left break-words text-[#165DFF]'
        : 'btn shrink-0 px-1 text-gray-600 hover:text-red-700';
      button.textContent = label;
      button.dataset.action = action;
      button.dataset.bookId = meta.id;
      button.setAttribute('aria-disabled', String(busy));
      button.addEventListener('click', handle);
      if (focus?.action === action && focus.bookId === meta.id) nextFocus = button;
      if (meta.id === BUILTIN) fallbackFocus = button;
      return button;
    };
    const entries = [builtin, ...[...books.values()].sort((a, b) => b.importedAt - a.importedAt)];
    list.replaceChildren(...entries.map(meta => {
      const row = document.createElement(['UL', 'OL'].includes(list.tagName) ? 'li' : 'div');
      row.className = 'flex items-start gap-2 bg-gray-50 rounded px-2 py-1';
      const active = meta.id === activeId;
      const label = `${meta.title}${active ? '（当前）' : ''}`;
      const button = makeButton(meta, 'select', label, () => { void select(meta.id); });
      button.setAttribute('aria-pressed', String(active));
      row.append(button);
      const count = meta.chunkCount ?? meta.count;
      if (Number.isFinite(count)) {
        const summary = document.createElement('span');
        summary.className = 'shrink-0 text-gray-500';
        summary.textContent = `${count} 块`;
        row.append(summary);
      }
      if (meta.id !== BUILTIN) {
        const remove = makeButton(meta, 'remove', '删除', () => { void removeBook(meta.id); });
        remove.setAttribute('aria-label', `删除教材：${meta.title}`);
        row.append(remove);
      }
      return row;
    }));
    if (focus?.action) (nextFocus || fallbackFocus)?.focus({preventScroll:true});
    onCatalog({catalog,books:entries,activeId});
  }

  function blocked() {
    if (busy) return '教材库正在处理，请稍候。';
    if (!canChange()) {
      const message = '请在当前任务结束后再更改教材。';
      report(message);
      return message;
    }
    return null;
  }

  async function operation(callback) {
    busy = true;
    render();
    try { return await callback(); }
    finally {
      busy = false;
      render();
    }
  }

  async function activate(meta, chunks) {
    await onSelect(meta, chunks);
    activeId = meta.id;
  }

  async function rememberActive(id) {
    if (db) await write(db, [SETTINGS], tx => tx.objectStore(SETTINGS).put(id, ACTIVE));
  }

  function start() {
    if (!startup) startup = operation(async () => {
      report('正在读取本地教材库…');
      let stored;
      try {
        db = await openDatabase(databaseName);
        db.onversionchange = () => {
          db?.close();
          db = null;
          report('本地教材库已在其他标签页升级，请重新打开页面。');
        };
        const [records, id] = await readLibrary(db);
        catalog = await resultOf(db.transaction(SETTINGS).objectStore(SETTINGS).get(CATALOG))||emptyCatalog();
        for (const record of records) books.set(record.id, record);
        stored = id;
      } catch (error) {
        db?.close();
        db = null;
        report(`本地教材库不可用：${errorMessage(error)}`);
      }
      if (db && stored && stored !== BUILTIN) {
        try {
          const meta = find(stored);
          if (!meta) throw new Error('上次使用的教材已不存在。');
          await activate(meta, await readBook(db, meta));
          report(`当前教材：${meta.title}`);
          return meta;
        } catch (error) {
          report(`无法恢复上次使用的教材，已回退到内置教材：${errorMessage(error)}`);
        }
      }
      try {
        await activate(builtin, null);
        if (db && (!stored || stored === BUILTIN)) report(`当前教材：${builtin.title}`);
        if (db && stored && stored !== BUILTIN) await rememberActive(BUILTIN);
        return builtin;
      } catch (error) {
        report(`启动教材库时出错：${errorMessage(error)}`);
        return find(activeId) || null;
      }
    });
    return startup;
  }

  async function select(id) {
    if (blocked()) return null;
    if (!startup) {
      await start();
      if (blocked()) return null;
    }
    const meta = find(id);
    if (!meta) { report('此教材不在本地教材库中。'); return null; }
    if (id === activeId) return meta;
    return operation(async () => {
      report(`正在切换教材：${meta.title}…`);
      try {
        if (id !== BUILTIN && !db) throw new Error('本地教材库不可用，请重新打开页面。');
        await activate(meta, id === BUILTIN ? null : await readBook(db, meta));
      } catch (error) {
        report(`无法切换教材：${errorMessage(error)}`);
        return null;
      }
      try {
        await rememberActive(id);
        report(`当前教材：${meta.title}`);
      } catch (error) {
        report(`已切换到 ${meta.title}，但无法保存选择：${errorMessage(error)}`);
      }
      return meta;
    });
  }

  async function removeBook(id) {
    if (blocked()) return;
    const meta = books.get(id);
    if (!meta || !db) return;
    if (!globalThis.confirm(`删除本地教材“${meta.title}”及其索引？`)) return;
    await operation(async () => {
      const wasActive = activeId === id;
      try {
        if (wasActive) await activate(builtin, null);
        await write(db, [META, CHUNKS, SETTINGS], tx => {
          tx.objectStore(META).delete(id);
          tx.objectStore(CHUNKS).delete(id);
          const settings = tx.objectStore(SETTINGS);
          const current = settings.get(ACTIVE);
          current.onsuccess = () => {
            if (wasActive || current.result === id) settings.put(BUILTIN, ACTIVE);
          };
        });
        books.delete(id);
        report(`已删除 ${meta.title}。${wasActive ? '当前使用内置教材。' : ''}`);
      } catch (error) {
        report(`无法删除教材：${errorMessage(error)}${wasActive && activeId === BUILTIN ? ' 当前已切换到内置教材。' : ''}`);
      }
    });
  }

  async function materialSamples(id) {
    const meta = books.get(id);
    if(!db || !meta) return [];
    const all = await readBook(db,meta);
    return all.slice(0,16).map((item,i)=>({id:i,label:item.title||item.text.slice(0,36),
      text:item.text.slice(0,1200),page:Number.isSafeInteger(item.page)?item.page:null}));
  }

  async function addCatalog(kind, fields) {
    if(!db||busy||!canChange())throw new Error('请等教材库准备好后再添加。');
    const buckets={course:'courses',book:'books',chapter:'chapters',note:'notes'};
    const bucket=buckets[kind];
    if(!bucket || !fields.title || fields.title.length>100)throw new Error('名称应为 1 至 100 个字符。');
    const item={id:nextId(),title:fields.title};
    if(kind==='book')item.courseId=fields.courseId;
    if(kind==='chapter')item.bookId=fields.bookId;
    if(kind==='note'){
      item.parentId=fields.parentId;
      item.body=fields.content.slice(0,4000);
    }
    await write(db,[SETTINGS],tx=>{
      const store=tx.objectStore(SETTINGS);
      const request=store.get(CATALOG);
      request.onsuccess=()=>{
        const saved=request.result||emptyCatalog();
        catalog={...saved,[bucket]:[...saved[bucket],item]};
        store.put(catalog,CATALOG);
      };
    });
    render();
    return item.id;
  }

  async function add(files, placement=null) {
    const incoming = Array.from(files || []);
    const failure = message => ({added:[], failed:incoming.map(({name}) => ({name, message})), activeId});
    if (!incoming.length) return failure('');
    let reason = blocked();
    if (reason) return failure(reason);
    if (!startup) {
      await start();
      reason = blocked();
      if (reason) return failure(reason);
    }
    if (!db) {
      report('本地教材库不可用，请通过本地服务重新打开页面。');
      return failure(status.textContent);
    }
    if (incoming.length > MAX_BATCH) {
      report(`每批最多导入 ${MAX_BATCH} 本教材，请分批选择。`);
      return failure(status.textContent);
    }
    return operation(async () => {
      const added = [], failed = [];
      let last;
      for (const file of incoming) {
        const progress = detail => report(`${file.name}：${detail}`);
        try {
          progress('正在解析…');
          const {chunks, ...info} = await parseFile(file, document, progress);
          progress('正在加载本地向量模型…');
          await ensureEncoder();
          progress(`正在生成向量 0/${chunks.length}…`);
          const indexed = await embedBook(chunks, indexChunks, (done, total) => {
            progress(`正在生成向量 ${done}/${total ?? chunks.length}…`);
          });
          progress('正在保存…');
          const meta = {id:nextId(), title:file.name, ...info, chunkCount:indexed.length,
            size:file.size, importedAt:Date.now(), ...(placement?{catalog:{...placement}}:{})};
          await write(db, [META, CHUNKS], tx => {
            tx.objectStore(META).add(meta);
            tx.objectStore(CHUNKS).add({id:meta.id, chunks:indexed});
          });
          books.set(meta.id, meta);
          added.push(meta);
          last = {meta, indexed};
          render();
        } catch (error) {
          failed.push({name:file.name, message:errorMessage(error)});
        }
      }
      let switchError = '';
      if (last) {
        try {
          await activate(last.meta, last.indexed);
          try { await rememberActive(last.meta.id); }
          catch (error) { switchError = `已切换，但无法保存选择：${errorMessage(error)}`; }
        } catch (error) {
          switchError = `已导入，但未切换：${errorMessage(error)}`;
        }
      }
      const blank = added.filter(book => book.emptyPages).map(book => `${book.title} 有 ${book.emptyPages} 页未识别出文字`);
      report([
        added.length ? `已导入 ${added.length} 本；当前教材：${find(activeId)?.title ?? '未选择'}` : '没有导入任何教材',
        ...blank, switchError,
        ...failed.map(({name, message}) => `${name} 导入失败：${message}`),
      ].filter(Boolean).join('。'));
      return {added, failed, activeId};
    });
  }

  function setBuiltin(meta) {
    const title = meta?.title || builtin.title;
    builtin = {...builtin, ...meta, id:BUILTIN, title};
    render();
  }

  function dispose(){
    db?.close();db=null;
    books.clear();list.replaceChildren();
  }
  return {start, add, addCatalog, materialSamples, select, removeBook, setBuiltin, dispose, get busy() { return busy; }};
}
