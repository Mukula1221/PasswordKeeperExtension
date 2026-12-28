// 單元測試用：把 src/background/background.js 載進 Node 的 vm，配一份放在記憶體的假 chrome API。
// 每次叫 loadBackground() 都是全新的背景程式和空的 storage，測試之間不會互相影響。
// 只用 Node 內建的東西，不用裝套件。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { webcrypto } = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const EXT_ID = 'unittestextensionid';
const EXT_ORIGIN = 'chrome-extension://' + EXT_ID;
const ZH = JSON.parse(fs.readFileSync(path.join(ROOT, '_locales', 'zh_TW', 'messages.json'), 'utf8'));
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

// PK 底下各檔匯出的東西攤平成一個物件
const FLAT_PK = 'Object.assign({}, ...Object.values(globalThis.PK || {}))';

function memoryStorage() {
  const data = {};
  return {
    data,
    async get(keys) {
      if (keys == null) return structuredClone(data);
      const out = {};
      for (const k of [].concat(keys)) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(obj) {
      Object.assign(data, structuredClone(obj));
    },
    async remove(keys) {
      for (const k of [].concat(keys)) delete data[k];
    },
    // 網頁裡的 content.js 能不能用這個儲存區，記下背景程式要求了什麼
    levels: [],
    async setAccessLevel(options) {
      this.levels.push(structuredClone(options));
    },
  };
}

// 假的 IndexedDB，只做 key-store.js 用到的。data 是裡面存的東西，fail 設成 true 就打不開，模擬硬碟出錯。
// durability 記下每次寫入要求的保證，strict 才是等寫進硬碟。
// 用 queueMicrotask 而不是 setTimeout：下面的 settle() 才等得到。
function memoryIndexedDB(key) {
  const state = { data: new Map(key ? [['vault', key]] : []), fail: false, durability: [] };
  let created = false;
  const store = {
    get: (k) => ({ result: state.data.get(k) }),
    put: (v, k) => (state.data.set(k, v), { result: k }),
    delete: (k) => (state.data.delete(k), { result: undefined }),
  };
  const db = {
    createObjectStore() {},
    close() {},
    transaction(name, mode, options) {
      if (mode === 'readwrite') state.durability.push(options && options.durability);
      const tx = { objectStore: () => store };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    },
  };
  const api = {
    open() {
      const req = {};
      queueMicrotask(() => {
        if (state.fail) {
          req.error = new Error('unit test: indexedDB is broken');
          req.onerror();
          return;
        }
        req.result = db;
        if (!created) req.onupgradeneeded();
        created = true;
        req.onsuccess();
      });
      return req;
    },
  };
  return { state, api };
}

function events() {
  const listeners = [];
  return { listeners, addListener: (fn) => listeners.push(fn), removeListener() {} };
}

// open 是開著的視窗。要模擬使用者關掉視窗，就把它從 open 刪掉，之後再動它會跟瀏覽器一樣丟錯誤
function fakeWindows() {
  const open = new Map();
  const updates = [];
  let nextId = 1;
  return {
    open,
    updates,
    async create(options) {
      const id = nextId++;
      open.set(id, structuredClone(options));
      return { id };
    },
    async update(id, change) {
      if (!open.has(id)) throw new Error('No window with id: ' + id + '.');
      updates.push({ id, ...structuredClone(change) });
      return { id };
    },
  };
}

// 記得排了哪些計時器。created 是叫過 create 的每一次，看得出有沒有重排
function fakeAlarms() {
  const active = new Map();
  const created = [];
  return {
    active,
    created,
    async create(name, info) {
      created.push(name);
      active.set(name, { name, scheduledTime: info.when });
    },
    get: async (name) => active.get(name),
    clear: async (name) => active.delete(name),
    onAlarm: events(),
  };
}

function fakeChrome(origin) {
  const local = memoryStorage();
  const session = memoryStorage();
  const onMessage = events();
  return {
    storage: { local, session, onChanged: events() },
    runtime: {
      id: EXT_ID,
      lastError: undefined,
      getURL: (p) => origin + '/' + p,
      getManifest: () => structuredClone(MANIFEST),
      onMessage,
      onStartup: events(),
      onInstalled: events(),
      sendMessage: async () => undefined,
      openOptionsPage: async () => undefined,
    },
    i18n: {
      getUILanguage: () => 'zh-TW',
      getMessage(key, subs) {
        const entry = ZH[key];
        if (!entry) return '';
        const list = [].concat(subs == null ? [] : subs);
        return entry.message.replace(/\$(\$|[1-9])/g, (m, d) => (d === '$' ? '$' : String(list[d - 1] ?? '')));
      },
    },
    alarms: fakeAlarms(),
    // intervals 是要瀏覽器閒置幾秒通知，最後一個才算數
    idle: { intervals: [], setDetectionInterval(seconds) { this.intervals.push(seconds); }, onStateChanged: events() },
    tabs: {
      query: async () => [],
      get: async (id) => ({ id, url: '' }),
      sendMessage: async () => undefined,
      create: async (opts) => ({ id: 99, url: opts.url }),
      onActivated: events(),
      onUpdated: events(),
      onRemoved: events(),
    },
    action: { setBadgeText: async () => undefined, setBadgeBackgroundColor: async () => undefined, openPopup: async () => undefined },
    commands: { onCommand: events() },
    webRequest: { onAuthRequired: events() },
    downloads: { download: async () => 1, search: async () => [], removeFile: async () => undefined },
    windows: fakeWindows(),
    // 載入解壓縮的開發版。測試商店版時改成 normal。
    management: { getSelf: async () => ({ installType: 'development' }) },
  };
}

// 真的加解密，另外記著還有幾個沒算完，settle() 才知道背景程式是不是真的停下來了
function countedCrypto() {
  let running = 0;
  const subtle = new Proxy(webcrypto.subtle, {
    get: (target, name) => (...args) => {
      running++;
      return target[name](...args).finally(() => running--);
    },
  });
  const crypto = { subtle, getRandomValues: (array) => webcrypto.getRandomValues(array), randomUUID: () => webcrypto.randomUUID() };
  return { crypto, busy: () => running > 0 };
}

// 背景程式有些東西一分鐘後才清，測試跑完不用等它
function backgroundTimeout(fn, ms, ...args) {
  const timer = setTimeout(fn, ms, ...args);
  if (ms >= 10000) timer.unref();
  return timer;
}

// origin 是擴充功能自己的網址開頭，要模擬 Firefox 就給 moz-extension://<UUID>
// canRestrict 是 false 時模擬 Firefox：storage.local 沒有 setAccessLevel
// alwaysPrivate 模擬 Firefox 設成永遠使用私密瀏覽：背景程式也在私密環境，IndexedDB 打不開
// local、session 是載入前 storage 就有的東西，key 是 IndexedDB 裡已經有的金鑰，模擬背景程式重新啟動
function loadBackground({ origin = EXT_ORIGIN, local = {}, session = {}, key, canRestrict = true, alwaysPrivate = false } = {}) {
  const chrome = fakeChrome(origin);
  Object.assign(chrome.storage.local.data, structuredClone(local));
  Object.assign(chrome.storage.session.data, structuredClone(session));
  if (!canRestrict) delete chrome.storage.local.setAccessLevel;
  const idb = memoryIndexedDB(key);
  if (alwaysPrivate) {
    chrome.extension = { inIncognitoContext: true };
    idb.state.fail = true;
  }
  const { crypto, busy } = countedCrypto();
  const sandbox = {
    chrome,
    console,
    crypto,
    URL,
    TextEncoder,
    TextDecoder,
    atob,
    btoa,
    structuredClone,
    setTimeout: backgroundTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    AbortController,
    indexedDB: idb.api,
    location: { href: origin + '/src/background/background.js' },
    // 測試不該連網，有人叫到就讓它失敗
    fetch: async (url) => {
      throw new Error('unit test: fetch is not allowed: ' + url);
    },
  };
  const context = vm.createContext(sandbox);
  sandbox.self = vm.runInContext('globalThis', context);
  const load = (file) => vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  sandbox.importScripts = (...files) => {
    for (const f of files) load(path.join(ROOT, 'src', 'background', f));
  };
  load(path.join(ROOT, 'src', 'background', 'background.js'));

  const [listener] = chrome.runtime.onMessage.listeners;
  // 照瀏覽器的方式叫背景程式的 onMessage，回傳 sendResponse 收到的 { ok, data | error }。
  // 回傳的物件來自 vm 裡的另一個 realm，deepStrictEqual 比原型會不相等，所以轉成一般物件。
  function send(msg, sender) {
    return new Promise((resolve, reject) => {
      let answered = false;
      const keepOpen = listener(msg, sender, (res) => {
        answered = true;
        resolve(JSON.parse(JSON.stringify(res)));
      });
      // 沒有馬上回答、又沒有回傳 true 的話，真的瀏覽器會把通道關掉，之後回答也收不到
      if (!answered && keepOpen !== true) reject(new Error('onMessage 要回傳 true，不然瀏覽器收不到回答：' + msg.type));
    });
  }
  return {
    chrome,
    idb: idb.state,
    send,
    // 等背景程式停下來。啟動時會在背後改設定（例如 migrateLock），測試要直接改 storage 前先等它跑完。
    // 假的 storage 不會真的等，排一個 setTimeout 就能讓前面所有的 Promise 跑完。加解密要真的算，算完之前不算停。
    async settle() {
      do await new Promise((resolve) => setTimeout(resolve, 0));
      while (busy());
    },
    // 背景程式有自己的時鐘，從這裡換
    setNow: (ms) => vm.runInContext('(ms) => { Date.now = () => ms; }', context)(ms),
    // 拿背景程式裡的 const、function，例如 run('MESSAGE_RULES')。
    // 背景程式的函式都在 PK.<檔名> 底下，這裡用 with 攤平成這次執行的區域名稱，不會變成全域。
    run: (code) => vm.runInContext('(function () { with (' + FLAT_PK + ') { return (' + code + '); } })()', context),
    pk: () => vm.runInContext('globalThis.PK', context),
    text: (key, ...subs) => chrome.i18n.getMessage(key, subs),
    // 這個背景程式的管理頁。origin 不是預設的時候，用下面匯出的 OPTIONS 會被當成別人的頁面。
    OPTIONS: { url: origin + '/src/options/options.html', tab: { id: 50, url: origin + '/src/options/options.html' } },
  };
}

// 擴充功能自己的頁面
const OPTIONS = { url: EXT_ORIGIN + '/src/options/options.html', tab: { id: 50, url: EXT_ORIGIN + '/src/options/options.html' } };
const POPUP = { url: EXT_ORIGIN + '/src/popup/popup.html' };

// 網頁裡的 content.js，frameId 不是 0 代表 iframe
function page(url, tabId = 7, frameId = 0) {
  return { url, frameId, tab: { id: tabId, url } };
}

module.exports = { loadBackground, OPTIONS, POPUP, page, ROOT };
