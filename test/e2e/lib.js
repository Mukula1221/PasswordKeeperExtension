// test/e2e 共用的工具：開一個拋棄式的瀏覽器，把擴充功能裝進去，用 CDP（瀏覽器的除錯協定）操作。
// 假 chrome API（shim.js）跑在網頁的主環境，測不到 content script 隔離環境才有的問題，例如 CSP 擋 javascript: 連結。
// 只用 Node 內建的東西。瀏覽器設定檔放系統暫存資料夾、跑完就刪，不會動到平常用的設定。
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PACKAGE_FILES = require('../../tools/files');

const ROOT = path.join(__dirname, '..', '..');
// 同時跑好幾份時，每一份要用自己的資料夾
const WORK = process.env.PK_E2E_WORK || path.join(os.tmpdir(), 'pk-e2e');

const BROWSER_PATHS = {
  edge: ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'],
  chrome: ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'],
  // 最後一個是從 Microsoft Store 裝的 Firefox，執行檔是 WindowsApps 底下的捷徑
  firefox: [
    'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
    'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'firefox.exe'),
  ],
};

// Microsoft Store 裝的程式，執行檔是 WindowsApps 底下的捷徑，existsSync 跟過去會找不到，要用 lstat 看捷徑本身
function fileExists(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function findBrowser(nameOrPath) {
  const found = (BROWSER_PATHS[nameOrPath] || [nameOrPath]).find(fileExists);
  if (!found) throw new Error('找不到瀏覽器：' + nameOrPath + '。可以直接給執行檔的完整路徑');
  return found;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// 開發用的電腦常常同時在忙別的事，所有等條件的時間上限都放寬這麼多倍。條件成立就馬上往下，不會真的多等。
const WAIT_FACTOR = 3;

// 等 fn 回傳真值，出現了就馬上回傳。頁面正在跳轉時 eval 會失敗，那一輪當作還沒好。
async function until(fn, ms = 8000, step = 150) {
  const end = Date.now() + ms * WAIT_FACTOR;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch {
      // 頁面正在跳轉時 eval 會失敗，再試一次
    }
    await sleep(step);
  }
  return last;
}

// 頁面卡在帳密視窗、已經關掉的時候，CDP 的呼叫會一直等不到回覆。要設時間上限的呼叫用這個包起來。
function within(promise, ms) {
  promise.catch(() => {
    // 逾時之後才失敗的呼叫沒人等了，不用理
  });
  return Promise.race([promise, sleep(ms).then(() => Promise.reject(new Error('等了 ' + ms + ' 毫秒沒有回應')))]);
}

// 在 GitHub Actions 上，印成 ::error 讓沒過的案例列在那一次執行的摘要頁。
// 換行和 % 不換掉，訊息會在第一行就被切斷。標題的 : 和 , 是欄位分隔字元，也要換掉。
function reportFailure(name, message) {
  if (process.env.GITHUB_ACTIONS !== 'true') return;
  const escapeData = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const escapeTitle = (s) => escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
  console.log('::error title=' + escapeTitle(name) + '::' + escapeData(message));
}

// 瀏覽器設定檔刪不掉不算測試沒過（Windows 上防毒或索引程式偶爾還抓著檔案），印個警告，下次開跑時會清
async function removeProfile(dir) {
  try {
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {
    console.log('  刪不掉暫存的瀏覽器設定檔，下次開跑時再清：' + dir);
  }
}

// 上次沒刪掉的設定檔（測試中途被砍、檔案被占住）每個都好幾百 MB，開跑時順便清。
// 只清超過一小時沒動的，同時在跑的另一個測試用的設定檔不會被刪到。
let cleanedOldProfiles = false;
function cleanOldProfiles() {
  if (cleanedOldProfiles) return;
  cleanedOldProfiles = true;
  const limit = Date.now() - 60 * 60 * 1000;
  let names = [];
  try {
    names = fs.readdirSync(WORK);
  } catch {
    // 還沒跑過任何測試，資料夾不存在
  }
  for (const name of names) {
    if (!/^(ff-)?profile-/.test(name)) continue;
    const dir = path.join(WORK, name);
    try {
      if (fs.statSync(dir).mtimeMs < limit) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // 刪不掉的略過，下次開跑再試
    }
  }
}

// 擴充功能的程式都包在閉包裡，只留全域的 PK，函式在 PK.<檔名> 底下（例如 PK.settings.getSettings）。
// 測試照舊寫 getSettings()：這裡用 with 讓 PK 底下的名稱變成這次執行看得到的名稱。
// 不放進全域，正式程式漏寫 PK. 的地方才不會被測試蓋過去。網頁裡沒有 PK 時就是一般的執行。
// 用 Proxy 而不是複製一份：測試寫 saveFile = 假的函式 時，要換到 PK.backupFiles.saveFile 本身。
const PK_SCOPE = `new Proxy(Object.create(null), {
  has(_, k) { return typeof k === 'string' && !!pkOwner(k); },
  get(_, k) { const o = typeof k === 'string' && pkOwner(k); return o ? o[k] : undefined; },
  set(_, k, v) { pkOwner(k)[k] = v; return true; },
})`;
const PK_OWNER = `function pkOwner(k) {
  return Object.values(globalThis.PK || {}).find((o) => o && typeof o === 'object' && !Array.isArray(o) && Object.hasOwn(o, k));
}`;

// 把最外層的分號切開，最後一句當回傳值，跟 Runtime.evaluate 原本回傳最後一句的值一樣
function splitLast(code) {
  let depth = 0;
  let quote = null;
  let cut = -1;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ';' && depth === 0 && code.slice(i + 1).trim()) cut = i;
  }
  const last = (cut < 0 ? code : code.slice(cut + 1)).replace(/;\s*$/, '');
  return { head: cut < 0 ? '' : code.slice(0, cut + 1), last };
}

function withPk(expression) {
  const { head, last } = splitLast(expression);
  return '(function () { ' + PK_OWNER + '\nwith (' + PK_SCOPE + ') {\n' + head + '\nreturn (' + last + '\n); } })()';
}

// 複製到暫存資料夾再載入，不讓瀏覽器直接開雲端硬碟裡的檔案。
// 只帶 tools/files.js 列的檔案，跟正式版 zip 裡的一樣，漏列的檔案在測試就會出問題。
function copyExtension() {
  const dest = path.join(WORK, 'ext');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const name of PACKAGE_FILES) {
    fs.cpSync(path.join(ROOT, name), path.join(dest, name), { recursive: true });
  }
  return dest;
}

// 正式版只能連 GitHub 和 HIBP，測試改用本機假的那兩個，要多放行一個
function allowTestServer(manifest, origin) {
  const policy = manifest.content_security_policy.extension_pages.replace('connect-src ', 'connect-src ' + origin + ' ');
  return { ...manifest, content_security_policy: { extension_pages: policy } };
}

// 測試頁原本會載假的 chrome API 和整份擴充功能，裝真的擴充功能測的時候要拿掉，不然會有兩份 content.js 一起跑
function startServer(port, routes = {}) {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css' };
  const hits = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    hits.push(req.url);
    if (routes[url.pathname]) {
      // 回傳字串就是 200 的 HTML。要指定狀態、標頭或慢慢回的話，回傳 { status, headers, body, delayMs }
      const r = routes[url.pathname](url);
      const { status = 200, headers = {}, body = '', delayMs = 0 } = r != null && typeof r === 'object' && !Buffer.isBuffer(r) ? r : { body: r };
      const reply = () => {
        res.writeHead(status, { 'Content-Type': types['.html'], 'Cache-Control': 'no-store', ...headers });
        res.end(body);
      };
      if (delayMs) setTimeout(reply, delayMs);
      else reply();
      return;
    }
    const file = path.join(ROOT, url.pathname);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end('not found');
    }
    let body = fs.readFileSync(file);
    if (file.endsWith('.html')) {
      body = body.toString('utf8').replace(/<script src="(shim\.js|\.\.\/src\/background\/crypto\.js|\.\.\/src\/background\/background\.js|\.\.\/src\/content\/content\.js)"><\/script>\s*/g, '');
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  });
  return new Promise((resolve, reject) => {
    // 連接埠被別的程式占住。開好之後的錯誤不能接，不然會被吞掉
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve({ server, hits });
    });
  });
}

// 用 pipe 連線，訊息是以 NUL 結尾的 JSON。Chrome 正式版不收 --load-extension，只能在 pipe 模式用 Extensions.loadUnpacked 裝擴充功能。
class Cdp {
  constructor(input, output) {
    this.input = input;
    this.next = 1;
    this.pending = new Map();
    this.listeners = [];
    let buf = '';
    // 中文可能被切在兩段資料中間，setEncoding 才接得回來
    output.setEncoding('utf8');
    output.on('data', (chunk) => {
      buf += chunk;
      let end;
      while ((end = buf.indexOf('\0')) >= 0) {
        this.receive(JSON.parse(buf.slice(0, end)));
        buf = buf.slice(end + 1);
      }
    });
    input.on('error', (err) => this.failAll(err));
  }
  receive(m) {
    if (m.id && this.pending.has(m.id)) {
      const { resolve, reject } = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message + ' (' + JSON.stringify(m.error) + ')'));
      else resolve(m.result);
    } else {
      for (const fn of this.listeners) fn(m);
    }
  }
  send(method, params = {}, sessionId) {
    if (this.gone) return Promise.reject(this.gone);
    const id = this.next++;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.input.write(JSON.stringify(msg) + '\0');
    });
  }
  on(fn) {
    this.listeners.push(fn);
  }
  // 瀏覽器中途結束時，還在等回覆的、之後再叫的都要失敗，不然腳本會一直卡著
  failAll(err) {
    this.gone = err;
    for (const { reject } of this.pending.values()) reject(err);
    this.pending.clear();
  }
}

const WELCOME = '/src/welcome/welcome.html';

// 每次開瀏覽器都是第一次安裝，擴充功能會自己打開引導頁。沒打開回傳 null
async function findWelcome(cdp, timeoutMs = 10000) {
  const find = async () => (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.endsWith(WELCOME));
  return (await until(find, timeoutMs)) || null;
}

// lang 是瀏覽器的介面語言，擴充功能的文字跟著它。預設繁體中文，測試檢查的中文字才對得上，在英文系統上跑也一樣。
// 自動打開的引導頁會搶走焦點，先關掉。要測引導頁的給 keepWelcome
async function launch(browserPath, extDir, { lang = 'zh-TW', keepWelcome = false } = {}) {
  cleanOldProfiles();
  const profile = path.join(WORK, 'profile-' + Date.now());
  fs.mkdirSync(profile, { recursive: true });
  const proc = spawn(
    browserPath,
    [
      '--remote-debugging-pipe',
      '--enable-unsafe-extension-debugging',
      '--user-data-dir=' + profile,
      '--lang=' + lang,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      '--window-size=1280,900',
      // 擴充功能的背景程式在背景的 renderer 程序裡，Windows 會把背景程序的優先權調低，電腦忙的時候背景程式讀一次儲存區要好幾秒，案例會誤報
      '--disable-renderer-backgrounding',
      '--headless=new',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] }
  );
  const cdp = new Cdp(proc.stdio[3], proc.stdio[4]);
  proc.on('exit', (code) => cdp.failAll(new Error('瀏覽器結束了，結束代碼 ' + code)));
  await cdp.send('Extensions.loadUnpacked', { path: extDir });
  await cdp.send('Target.setDiscoverTargets', { discover: true });
  if (!keepWelcome) {
    const welcome = await findWelcome(cdp);
    if (welcome) await cdp.send('Target.closeTarget', { targetId: welcome.targetId });
  }
  return {
    cdp,
    async close() {
      cdp.send('Browser.close').catch(() => {
        // 瀏覽器關掉時這個呼叫本來就可能等不到回覆，不用理
      });
      await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(3000)]);
      if (proc.exitCode == null) proc.kill();
      // Windows 要等瀏覽器放開檔案才刪得掉
      await sleep(500);
      await removeProfile(profile);
    },
  };
}

async function findServiceWorker(cdp, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const { targetInfos } = await cdp.send('Target.getTargets');
    // 要比對完整路徑：新版 Edge 自帶的擴充功能也有叫 background.js 的背景程式
    const sw = targetInfos.find((t) => t.type === 'service_worker' && t.url.endsWith('/src/background/background.js'));
    if (sw) return sw;
    await sleep(300);
  }
  return null;
}

// 一個分頁或跨網站 iframe 的操作
class Page {
  constructor(cdp, targetId, sessionId) {
    this.cdp = cdp;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.console = [];
    this.dialogs = [];
    // 小管家的 content script 跑在擴充功能自己的隔離環境，網頁的主環境看不到 PK。記下它的 contextId，waitReady 才問得到。
    this.extContexts = new Set();
    cdp.on((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.executionContextCreated') {
        const c = m.params.context;
        const aux = c.auxData || {};
        if (aux.type === 'isolated' && String(c.origin).startsWith('chrome-extension://') && aux.frameId === targetId) this.extContexts.add(c.id);
      }
      if (m.method === 'Runtime.executionContextDestroyed') this.extContexts.delete(m.params.executionContextId);
      if (m.method === 'Runtime.executionContextsCleared') this.extContexts.clear();
      if (m.method === 'Runtime.consoleAPICalled') {
        this.console.push(m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      }
      if (m.method === 'Runtime.exceptionThrown') {
        this.console.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
      }
      if (m.method === 'Log.entryAdded') {
        this.console.push('log.' + m.params.entry.level + ': ' + m.params.entry.text);
      }
      if (m.method === 'Page.javascriptDialogOpening') {
        this.dialogs.push(m.params.message);
        cdp.send('Page.handleJavaScriptDialog', { accept: true }, sessionId).catch(() => {
          // 對話框可能已經跟著頁面一起關了，不用理
        });
      }
    });
  }
  send(method, params) {
    return this.cdp.send(method, params, this.sessionId);
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression: withPk(expression), awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval 失敗：' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  async goto(url, waitMs = 0) {
    await this.send('Page.navigate', { url });
    if (waitMs) {
      // 先等滿 waitMs，舊頁面這時已經換掉了，再等新頁面載好，不然 readyState 還是舊頁面的 complete
      await sleep(waitMs);
      await this.waitReady();
    }
  }
  // 等頁面載完。網址是 http、https 時，還要等小管家的 content script 跑完，不然一開頁就操作，慢的電腦上會搶在它前面。
  // 等不到就往下，由後面的檢查說明哪裡不對。不丟例外，頁面正在跳轉、已經關掉、卡在帳密視窗都是正常的情形。
  async waitReady(ms = 10000) {
    const probe = async (expression, contextId) => {
      const r = await within(this.send('Runtime.evaluate', { expression, contextId, returnByValue: true }), 3000);
      if (r.exceptionDetails) throw new Error('probe 失敗');
      return r.result.value;
    };
    await until(async () => {
      const [state, protocol] = (await probe("document.readyState + ' ' + location.protocol")).split(' ');
      if (state !== 'complete') return false;
      if (protocol !== 'http:' && protocol !== 'https:') return true;
      for (const contextId of this.extContexts) {
        if ((await probe('!!(globalThis.PK && PK.contentLoaded)', contextId)) === true) return true;
      }
      return false;
    }, ms);
  }
  url() {
    return this.eval('location.href');
  }
  async mouse(type, x, y, extra = {}) {
    await this.send('Input.dispatchMouseEvent', { type, x, y, ...extra });
  }
  async moveTo(x, y) {
    await this.mouse('mouseMoved', x, y);
  }
  // 從這裡發的滑鼠事件 isTrusted 是 true，跟真人按的一樣。選取模式只認這種。
  async clickAt(x, y) {
    await this.mouse('mouseMoved', x, y);
    await sleep(60);
    await this.mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
    await sleep(40);
    await this.mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
  }
  async centerOf(selector) {
    const r = await this.eval(
      '(()=>{const e=document.querySelector(' + JSON.stringify(selector) + ');if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height};})()'
    );
    if (!r) throw new Error('找不到 ' + selector);
    return r;
  }
  async click(selector) {
    const c = await this.centerOf(selector);
    await this.clickAt(c.x, c.y);
  }
  // text 是這個鍵打出來的字。在輸入框按 Enter 送出表單要給 '\r'，不給的話瀏覽器只當成單純的按鍵，不會送出。
  async press(key, code, vk, text) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text ? { text } : {}) });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  }
  // 小管家的畫面在 closed shadow DOM 裡，網頁的程式碰不到，要用 CDP 的 pierce 才看得到
  async shadowNodes() {
    const { root } = await this.send('DOM.getDocument', { depth: -1, pierce: true });
    const out = [];
    const textOf = (n) => (n.nodeType === 3 ? n.nodeValue : (n.children || []).map(textOf).join(''));
    const walk = (n, inShadow) => {
      if (inShadow && n.nodeType === 1) out.push({ nodeId: n.nodeId, name: n.nodeName, attrs: n.attributes || [], text: textOf(n) });
      for (const c of n.children || []) walk(c, inShadow);
      // 瀏覽器內建的 shadow（輸入框內部）不算，裡面有欄位的值
      for (const s of n.shadowRoots || []) if (s.shadowRootType !== 'user-agent') walk(s, true);
      if (n.contentDocument) walk(n.contentDocument, inShadow);
    };
    walk(root, false);
    return out;
  }
  async shadowTexts() {
    return (await this.shadowNodes()).filter((n) => /^(DIV|H2|SPAN|LABEL|BUTTON)$/.test(n.name)).map((n) => n.text.trim()).filter(Boolean);
  }
  async toastText() {
    const nodes = await this.shadowNodes();
    const hit = nodes.filter((n) => {
      const i = n.attrs.indexOf('class');
      return i >= 0 && n.attrs[i + 1] === 'toast';
    });
    return hit.length ? hit[hit.length - 1].text : '';
  }
  async shadowCenterOf(text, name = 'BUTTON') {
    const nodes = await this.shadowNodes();
    const hit = nodes.find((n) => n.name === name && n.text.trim() === text);
    if (!hit) throw new Error('shadow 裡找不到 ' + text + '，現有：' + JSON.stringify(nodes.map((n) => n.text.trim()).filter(Boolean).slice(0, 20)));
    const { model } = await this.send('DOM.getBoxModel', { nodeId: hit.nodeId });
    const q = model.content;
    return { x: (q[0] + q[2]) / 2, y: (q[1] + q[5]) / 2 };
  }
  async clickShadow(text, name = 'BUTTON') {
    const { x, y } = await this.shadowCenterOf(text, name);
    await this.clickAt(x, y);
  }
  async screenshot(file) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  }
}

// 還開著的頁面。案例沒過時，run.js 拿來截圖和印網址、主控台
const openPages = new Set();

// 跨網站的 iframe 跑在別的行程，要另外接上去
async function attachFrame(cdp, urlPart) {
  const { targetInfos } = await cdp.send('Target.getTargets');
  const t = targetInfos.find((x) => x.type === 'iframe' && x.url.includes(urlPart));
  if (!t) throw new Error('找不到 iframe ' + urlPart + '，現有：' + JSON.stringify(targetInfos.map((x) => x.type + ' ' + x.url)));
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true });
  const page = new Page(cdp, t.targetId, sessionId);
  openPages.add(page);
  await page.send('Runtime.enable');
  await page.send('DOM.enable');
  return page;
}

// 接到已經開著的分頁。用 Target.detachFromTarget 放開的分頁，也從這裡再接上去。
async function attachPage(cdp, targetId, extraInit) {
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const page = new Page(cdp, targetId, sessionId);
  openPages.add(page);
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Log.enable');
  await page.send('DOM.enable');
  if (extraInit) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: extraInit });
  return page;
}

async function openPage(cdp, url = 'about:blank', extraInit) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const page = await attachPage(cdp, targetId, extraInit);
  if (url !== 'about:blank') await page.goto(url);
  return page;
}

// 接到背景程式上。background.js 最外層的函式和變數（像 handlers）都叫得到。
async function attachWorker(cdp, sw) {
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: sw.targetId, flatten: true });
  // 背景程式印的 error/warn 和沒接住的例外，就是 chrome://extensions「錯誤」按鈕會列出來的東西
  const logs = [];
  cdp.on((m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) {
      logs.push(m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      logs.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    }
  });
  await cdp.send('Runtime.enable', {}, sessionId);
  return {
    console: logs,
    async eval(expression) {
      const r = await cdp.send('Runtime.evaluate', { expression: withPk(expression), awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error('背景程式 eval 失敗：' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
  };
}

module.exports = { Cdp, allowTestServer, findBrowser, copyExtension, startServer, launch, findServiceWorker, findWelcome, openPage, attachPage, attachFrame, attachWorker, sleep, until, within, reportFailure, removeProfile, cleanOldProfiles, openPages, WAIT_FACTOR, WORK };
