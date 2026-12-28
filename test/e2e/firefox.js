// 把 Firefox 版裝進真的 Firefox，跑幾個主要流程。看不到視窗，跑完會關掉 Firefox。不用裝套件。
//   node test/e2e/firefox.js                    用找得到的 Firefox
//   node test/e2e/firefox.js <firefox.exe 路徑>
// Edge、Chrome 的完整流程在 run.js。這裡只測 Firefox 跟它們不一樣、或最容易壞的地方。
// 結束代碼：0 全過、1 有案例沒過、2 跑不起來。
const fs = require('fs');
const http = require('http');
const path = require('path');
const { allowTestServer, findBrowser, startServer, sleep, until, within, reportFailure, WORK } = require('./lib');
const { findTab, launchFirefox, openTab } = require('./bidi');
const PACKAGE_FILES = require('../../tools/files');
const { targetManifest, build } = require('../../tools/build');

const ROOT = path.join(__dirname, '..', '..');
// 跟 run.js、package.js 錯開，同時跑也不會搶
const PORT = 8775;
const AUTH_PORT = 8776;
const BIDI_PORT = 9335;
const ORIGIN = 'http://127.0.0.1:' + PORT;
const T = ORIGIN + '/test/';
const SHOTS = path.join(WORK, 'shots');
const DOWNLOADS = path.join(WORK, 'ff-downloads');
// 固定擴充功能的網址，管理頁才知道要開哪裡。Firefox 平常是安裝時隨機產生。
const UUID = '7c0a3f52-5d8e-4b6a-9f21-3e4d5c6b7a80';
const EXT = 'moz-extension://' + UUID + '/';

const MASTER = 'firefox-master-123';
const BACKUP_PASSWORD = 'firefox-backup-123';

const GH_RELEASES = 'https://github.com/Mukula1221/PasswordKeeperExtension/releases/';

// 假的 GitHub /releases/latest，?v= 是版本號。附檔跟 release.yml 放上去的一樣。
const ROUTES = {
  // 別的網站（用 localhost 開，主機名稱跟 127.0.0.1 不同）框進要帳密的假設備
  '/x-iframe': () => '<!doctype html><meta charset="utf-8"><title>x iframe</title><iframe src="http://127.0.0.1:' + AUTH_PORT + '/auth"></iframe>',
  // 只有一個密碼欄、網站沒標新密碼的註冊頁
  '/signup': () => `<!doctype html><meta charset="utf-8"><title>signup</title>
<h1>註冊</h1><form><p>帳號 <input name="username"></p><p>密碼 <input id="p1" name="password" type="password"></p><button>註冊</button></form>`,
  // 註冊頁，限制寫在密碼欄的格式或旁邊的文字
  '/limits': (url) => `<!doctype html><meta charset="utf-8"><title>limits</title>
<form><p>帳號 <input name="username"> 4～8 碼英數字</p>
<p>新密碼 <input id="p1" type="password" autocomplete="new-password" ${{ pattern: 'pattern="[A-Za-z0-9]{6,12}"', slow: 'pattern="(([A-Za-z0-9])+)+!"' }[url.searchParams.get('mode')] || ''}> ${url.searchParams.get('mode') === 'text' ? '6～12 碼英數字' : ''}</p>
<p>確認密碼 <input id="p2" type="password" autocomplete="new-password"></p></form>`,
  '/fake-gh/latest': (url) => {
    const v = url.searchParams.get('v');
    const asset = (name) => ({ name, browser_download_url: GH_RELEASES + 'download/v' + v + '/' + name });
    return JSON.stringify({
      tag_name: 'v' + v,
      html_url: GH_RELEASES + 'tag/v' + v,
      published_at: '2026-11-23T04:00:00Z',
      assets: ['.zip', '.zip.sha256', '-firefox.zip', '-firefox.zip.sha256'].map((ext) => asset('password-keeper-' + v + ext)),
    });
  },
};

fs.mkdirSync(SHOTS, { recursive: true });

// 一般視窗的案例，和另外開一個整個都是私密瀏覽的 Firefox 跑的案例
const cases = [];
const privateCases = [];
const test = (name, fn) => cases.push({ name, fn });
const privateTest = (name, fn) => privateCases.push({ name: '私密視窗：' + name, fn });

function check(cond, label) {
  if (!cond) throw new Error('沒過：' + label);
}

// 照 Firefox 版的 manifest 放一份解開的擴充功能，跟打包的 zip 內容一樣
function copyFirefoxExtension() {
  const dest = path.join(WORK, 'ext-firefox');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const name of PACKAGE_FILES) fs.cpSync(path.join(ROOT, name), path.join(dest, name), { recursive: true });
  fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(allowTestServer(targetManifest('firefox'), ORIGIN), null, 2) + '\n');
  return dest;
}

// 要求瀏覽器自己跳帳密視窗（HTTP Basic）的網站。帳密對了才回 ok，記下收到的帳號。
// 瀏覽器會記住通過驗證的帳密，同一個 realm 下一次會直接帶上，後面的案例要換 realm。
function startAuthServer(realm = 'pk-e2e') {
  const seen = [];
  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization || '';
    const [user, pass] = auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString().split(':') : [];
    seen.push(user || '');
    if (user === 'test-user@example.test' && pass === 'right') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<p id="ok">ok</p>');
    }
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="' + realm + '"' });
    res.end('need auth');
  });
  return new Promise((resolve) => server.listen(AUTH_PORT, '127.0.0.1', () => resolve({ server, seen })));
}

let fx;
let options;
// 測試伺服器收到的網址
let hits;
// 裝好之後自動打開的引導頁上，看得到哪一步、有哪幾種保護方式。沒打開是 null
let welcome = null;
let caseNo = 0;

// 電腦閒置時背景程式會自己把工具鎖上，跑到一半的案例就解不開或讀不到帳號。換成背景程式自己的 isLocked（只讀，沒有副作用）。
// 換成管理頁建立的函式不行：管理頁重新載入後那個函式就失效，閒置通知一來會丟例外。
// 私密瀏覽那組拿不到背景頁，略過。
const quietIdle = () =>
  options.eval(`chrome.runtime.getBackgroundPage().then((bg) => {
    if (!bg) return false;
    bg.PK.lock.handleIdleState = bg.PK.lock.isLocked;
    return true;
  })`);

// 從管理頁送訊息給背景程式，跟管理頁自己送的一樣
const send = (msg) => options.eval(`new Promise((resolve) => chrome.runtime.sendMessage(${JSON.stringify(msg)}, resolve))`);
const t = (key, ...subs) => options.eval(`PK.i18n.t(${JSON.stringify(key)}, ...${JSON.stringify(subs)})`);

test('裝得起來：背景程式收得到訊息，認得出是 Firefox、暫時載入的 Firefox 版', async () => {
  const st = await send({ type: 'lock.status' });
  check(st && st.ok, '背景程式要回 lock.status：' + JSON.stringify(st));
  check((await options.eval('PK.platform.engine()')) === 'firefox', '要認得出是 Firefox');
  check((await options.eval('PK.platform.extensionOrigin()')) === EXT.slice(0, -1), '擴充功能網址要是 moz-extension://');
  const up = await send({ type: 'update.status' });
  check(up.ok && up.data.channel === 'firefox', '暫時載入的要算 Firefox 版：' + JSON.stringify(up));
  const title = await options.eval(`document.querySelector('[data-tab="passwords"] span').textContent`);
  check(title === (await t('opt_tab_passwords')), '管理頁要套上介面文字：' + title);
});

test('引導頁：第一次安裝會自動打開，沒有系統驗證加密', async () => {
  check(welcome, '裝好要自動打開引導頁');
  check(welcome.step === 'stepBackup', '先看到第 1 步：' + welcome.step);
  check(welcome.modes === 'off,password', '只能選關閉和自訂密碼加密：' + welcome.modes);
});

test('網站權限：安裝時就給了所有網站', async () => {
  const granted = await options.eval(`chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] })`);
  check(granted === true, '安裝後要有測試網站的權限，不然網頁上什麼都不會跳');
});

test('工具鎖定：不顯示系統驗證加密，閒置時間旁邊有說明', async () => {
  await options.goto(EXT + 'src/options/options.html#settings', 1500);
  const view = await options.eval(`({
    hello: document.getElementById('lockCardHello').hidden,
    password: document.querySelector('input[name="lockMode"][value="password"]').disabled,
    info: document.getElementById('lockInfo').textContent,
    tip: !document.getElementById('lockIdleTip').hidden,
  })`);
  check(view.hello && !view.password, '系統驗證加密的卡片要隱藏，自訂密碼加密可以選：' + JSON.stringify(view));
  check(view.info === (await t('opt_lock_info_no_hello')), '要說明只能選自訂密碼加密：' + view.info);
  check(view.tip, '閒置時間旁邊要有鎖螢幕的說明');
  // 工具鎖定的區塊預設收合，展開才截得到三張卡片
  await options.eval(`(() => {
    const box = document.getElementById('lockMinutes').closest('details');
    box.open = true;
    box.scrollIntoView({ block: 'start' });
    return true;
  })()`);
  await sleep(300);
  await options.screenshot(path.join(SHOTS, 'ff-options-lock.png'));
  const res = await send({ type: 'lock.setMode', mode: 'hello', setup: {} });
  check(!res.ok && res.error === (await t('wa_unsupported')), '背景程式也要擋系統驗證加密：' + JSON.stringify(res));
});

test('外洩檢查：沒在 Firefox 的同意視窗按允許，背景程式不連', async () => {
  const res = await send({ type: 'breach.check' });
  check(!res.ok && res.error === (await t('bg_breach_no_consent')), '沒同意不能檢查：' + JSON.stringify(res));
  const declared = targetManifest('firefox').browser_specific_settings.gecko.data_collection_permissions;
  check(JSON.stringify(declared) === JSON.stringify({ required: ['none'], optional: ['authenticationInfo'] }), 'Firefox 版要宣告選用的 authenticationInfo：' + JSON.stringify(declared));
});

test('連線限制：背景程式和管理頁只連得到放行的網址，用圖片也連不出去', async () => {
  const other = 'http://localhost:' + PORT + '/test/done.html?';
  hits.length = 0;
  // 背景頁和管理頁跑同一段，w 是要測的那一頁
  const connect = (page, url) => options.eval(`Promise.resolve(${page}).then((w) => w.fetch('${url}')).then((r) => (r.ok ? 'connected' : 'failed'), () => 'blocked')`);
  for (const [name, page] of [['background', 'chrome.runtime.getBackgroundPage()'], ['options', 'window']]) {
    const allowed = await connect(page, T + 'done.html?ok-' + name);
    check(allowed === 'connected', name + '：放行的要連得到：' + allowed);
    const blocked = await connect(page, other + 'fetch-' + name);
    check(blocked === 'blocked', name + '：沒放行的要擋掉：' + blocked);
  }
  await options.eval(`new Promise((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => resolve(true);
    img.src = '${other}image';
  })`);
  const count = (needle) => hits.filter((h) => h.includes(needle)).length;
  check(count('?ok-') === 2 && count('?fetch-') === 0 && count('?image') === 0, '伺服器只收到放行的：' + JSON.stringify(hits));
});

test('網頁：存的帳號會自動填入', async () => {
  const saved = await send({ type: 'entries.save', entry: { host: '127.0.0.1', origin: ORIGIN, username: 'test-user@example.test', password: 'right' } });
  check(saved.ok, '存帳號：' + JSON.stringify(saved));
  const page = await openTab(fx.bidi, T + 'harness.html', 1500);
  try {
    const filled = await until(() => page.eval(`document.getElementById('p').value === 'right' && document.getElementById('u').value`), 6000);
    check(filled === 'test-user@example.test', '帳號密碼要自動填好：' + filled);
  } finally {
    await page.close();
  }
});

// 清單畫在 closed shadow DOM 裡，測試看不到。位置固定在帳號欄正下方，第一個帳號在標題那一行下面
async function clickFirstAccount(page, prepare) {
  await page.eval(`(() => { for (const id of ['u', 'p']) document.getElementById(id).value = ''; return true; })()`);
  const u = await page.eval(`(() => { const r = document.getElementById('u').getBoundingClientRect(); return { x: r.left + 30, middle: r.top + r.height / 2, bottom: r.bottom }; })()`);
  await page.clickAt(u.x, u.middle);
  await sleep(1200);
  if (prepare) await page.eval(prepare);
  await sleep(400);
  await page.clickAt(u.x, u.bottom + 2 + 24 + 16);
  await sleep(400);
  return page.eval(`document.getElementById('p').value`);
}

test('帳號清單：照常點得到，網頁在 shadow DOM 裡開 popover 蓋住就不填', async () => {
  const quiet = await send({ type: 'settings.set', patch: { autoFill: false } });
  check(quiet.ok, '關掉自動填入：' + JSON.stringify(quiet));
  const page = await openTab(fx.bidi, T + 'harness.html', 1500);
  try {
    check((await clickFirstAccount(page)) === 'right', '點清單要照常填入');
    const covered = await clickFirstAccount(
      page,
      `(() => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const d = document.createElement('div');
        d.setAttribute('popover', 'manual');
        d.style.cssText = 'pointer-events: none; position: fixed; inset: 0; width: 100vw; height: 100vh; margin: 0; border: 0; background: #fff;';
        host.attachShadow({ mode: 'closed' }).appendChild(d);
        d.showPopover();
        addEventListener('pointerdown', () => d.hidePopover(), true);
        return true;
      })()`
    );
    check(covered === '', '清單被蓋住，點了不能填：' + covered);
    await page.screenshot(path.join(SHOTS, 'ff-list-covered.png'));
  } finally {
    await page.close();
    await send({ type: 'settings.set', patch: { autoFill: true } });
  }
});

test('產生密碼：照密碼欄的格式和旁邊的文字，檢查很慢的格式不會卡住網頁，單欄的註冊頁也可以', async () => {
  // slow 的格式不符合時要試 2 的次方次，Firefox 沒有次數上限，全部試完要好幾年
  const wants = { '/limits?mode=pattern': /^[A-Za-z0-9]{12}$/, '/limits?mode=text': /^[A-Za-z0-9]{12}$/, '/limits?mode=slow': /^.{16,20}$/, '/signup': /^.{16,20}$/ };
  for (const [route, want] of Object.entries(wants)) {
    const page = await openTab(fx.bidi, ORIGIN + route, 1500);
    try {
      const p = await page.eval(`(() => { const r = document.getElementById('p1').getBoundingClientRect(); return { x: r.left + 30, middle: r.top + r.height / 2, bottom: r.bottom }; })()`);
      await page.clickAt(p.x, p.middle);
      await sleep(1600);
      await page.clickAt(p.x, p.bottom + 2 + 24 + 16);
      // 單欄的註冊頁會先自動填入存過的帳號，要等到換成產生的密碼
      const filled = await until(async () => want.test(await page.eval(`document.getElementById('p1').value`)), 4000);
      check(filled, route + ' 產生的不符合：' + (await page.eval(`document.getElementById('p1').value`)));
    } finally {
      await page.close();
    }
  }
});

test('沒加密的金鑰：不在網頁讀得到的 storage.local，Firefox 也答應留著', async () => {
  const exposed = await options.eval(`chrome.storage.local.get(null).then((all) => Object.keys(all))`);
  check(exposed.includes('vault') && !exposed.includes('keyB64'), 'Firefox 的網頁讀得到 storage.local，裡面只能有加密過的資料：' + exposed);
  const key = await options.eval(`chrome.runtime.getBackgroundPage().then((bg) => bg.PK.keyStore.loadKey()).then((k) => typeof k)`);
  check(key === 'string', '金鑰要在 IndexedDB：' + key);
  const kept = await options.eval(`chrome.runtime.getBackgroundPage().then((bg) => bg.navigator.storage.persisted())`);
  check(kept === true, '硬碟快滿時不能被清掉：' + kept);
});

test('網頁：登入後背景程式收到要問要不要儲存的帳密', async () => {
  const page = await openTab(fx.bidi, T + 'harness.html', 1500);
  try {
    await page.eval(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      for (const [id, v] of [['u', 'typed-user'], ['p', 'typed-pass']]) {
        const el = document.getElementById(id);
        set.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      document.querySelector('button[type=submit]').click();
      return true;
    })()`);
    const pending = await until(
      () => options.eval(`chrome.storage.session.get(null).then((all) => Object.entries(all).filter(([k, v]) => k.startsWith('pending:') && v.username === 'typed-user').length)`),
      6000
    );
    check(pending === 1, '背景程式要暫存剛送出的帳密');
    await sleep(800);
    await page.screenshot(path.join(SHOTS, 'ff-save-prompt.png'));
  } finally {
    await page.close();
  }
});

test('瀏覽器的帳密視窗：有存帳號的網站直接回答', async () => {
  const auth = await startAuthServer();
  const page = await openTab(fx.bidi, null);
  try {
    // 帳密視窗會讓 navigate 一直等不到載入完成，所以不等，之後看頁面內容
    fx.bidi.send('browsingContext.navigate', { context: page.context, url: 'http://127.0.0.1:' + AUTH_PORT + '/auth', wait: 'none' }).catch(() => {});
    const ok = await until(() => page.eval(`document.getElementById('ok') ? document.getElementById('ok').textContent : ''`), 8000);
    check(ok === 'ok', '要用存的帳密通過驗證，收到的帳號：' + JSON.stringify(auth.seen));
  } finally {
    await page.close();
    auth.server.close();
  }
});

test('瀏覽器的帳密視窗：別的網站框進來的不回答', async () => {
  const auth = await startAuthServer('pk-e2e-iframe');
  const page = await openTab(fx.bidi, null);
  try {
    fx.bidi.send('browsingContext.navigate', { context: page.context, url: 'http://localhost:' + PORT + '/x-iframe', wait: 'none' }).catch(() => {});
    await sleep(2000);
    check(auth.seen.length > 0, '假設備要收到請求，不然測不到什麼');
    check(!auth.seen.includes('test-user@example.test'), '別的網站框進來的不能用存的帳密回答：' + JSON.stringify(auth.seen));
  } finally {
    await page.close();
    auth.server.close();
  }
});

test('自動備份：用 blob 網址存到下載資料夾底下的子資料夾', async () => {
  const set = await send({ type: 'autoBackup.set', password: BACKUP_PASSWORD, folder: 'pk-firefox-e2e' });
  check(set.ok, '設定自動備份：' + JSON.stringify(set));
  const run = await send({ type: 'autoBackup.runNow' });
  check(run.ok, '立即備份要成功：' + JSON.stringify(run));
  const files = await options.eval(`chrome.downloads.search({ filenameRegex: 'pk-firefox-e2e' }).then((list) => list.map((d) => ({ state: d.state, exists: d.exists, filename: d.filename })))`);
  check(files.length === 1 && files[0].state === 'complete' && files[0].exists, '下載要完成：' + JSON.stringify(files));
  check(/[\\/]pk-firefox-e2e[\\/][^\\/]+\.pkbak$/.test(files[0].filename), '要存在子資料夾裡、副檔名 .pkbak：' + files[0].filename);
});

test('匯出 CSV：管理頁做的 blob 網址，背景程式下載得到，內容正確', async () => {
  const page = await openTab(fx.bidi, EXT + 'src/options/options.html#backup', 1500);
  const inBackground = (body) => page.eval(`chrome.runtime.getBackgroundPage().then((bg) => { ${body}; return true; })`);
  try {
    // 沒有視窗的瀏覽器跳不出另存新檔，只換掉這一項
    await inBackground(`const { downloads } = bg.chrome; window.__real = downloads.download; downloads.download = (o) => window.__real.call(downloads, { ...o, saveAs: false })`);
    await page.eval(`(document.getElementById('export').click(), true)`);
    const file = await until(() => page.eval(`chrome.downloads.search({ mime: 'text/csv' }).then((list) => list.find((d) => d.state === 'complete') || null)`), 6000);
    check(file, '下載要完成，畫面的提示：' + (await page.eval(`document.getElementById('toast').textContent`)));
    check(file.url.startsWith('blob:'), '下載紀錄只能記到 blob 網址：' + file.url.slice(0, 60));
    const csv = fs.readFileSync(file.filename, 'utf8');
    check(csv.includes('"test-user@example.test","right"'), '檔案裡要有帳號密碼：' + csv.slice(0, 200));
  } finally {
    await inBackground('bg.chrome.downloads.download = window.__real');
    await page.close();
  }
});

test('工具鎖定：自訂密碼加密，鎖上之後打自訂密碼解開', async () => {
  const set = await send({ type: 'lock.setMode', mode: 'password', setup: { password: MASTER } });
  check(set.ok && set.data.mode === 'password', '換成自訂密碼加密：' + JSON.stringify(set));
  // 加密的保護方式鎖上時管理頁會整頁重新載入，送 lock.now 的這一頁收不到回覆。不等回覆，等新的一頁載好再問鎖定狀態
  await options.eval(`(window.__before = 1, chrome.runtime.sendMessage({ type: 'lock.now' }), true)`);
  check(await until(() => options.eval(`window.__before === undefined && !document.getElementById('lockScreen').hidden`)), '管理頁要重新載入，回到驗證畫面');
  const locked = await send({ type: 'lock.status' });
  check(locked.ok && locked.data.locked, '要鎖上：' + JSON.stringify(locked));
  const blocked = await send({ type: 'entries.all' });
  check(!blocked.ok, '鎖住時不能讀帳號');
  const wrong = await send({ type: 'lock.unlockPassword', password: 'wrong-password-1' });
  check(!wrong.ok && wrong.error === (await t('bg_master_password_wrong')), '打錯要說自訂密碼不對：' + JSON.stringify(wrong));
  const right = await send({ type: 'lock.unlockPassword', password: MASTER });
  check(right.ok && !right.data.locked, '打對要解開：' + JSON.stringify(right));
  const all = await send({ type: 'entries.all' });
  check(all.ok && all.data.some((e) => e.username === 'test-user@example.test' && e.password === 'right'), '解開後要讀得到加密前存的帳號');
});

test('鎖定提示：點了開解鎖視窗，打自訂密碼解鎖後，網頁自動填好', async () => {
  await options.eval(`(window.__before = 1, chrome.runtime.sendMessage({ type: 'lock.now' }), true)`);
  check(await until(() => options.eval(`window.__before === undefined && !document.getElementById('lockScreen').hidden`)), '先鎖上');
  const page = await openTab(fx.bidi, T + 'harness.html', 1500);
  try {
    const unlockUrl = EXT + 'src/unlock/unlock.html';
    // 鎖著時清單的第一列就是鎖定提示
    await clickFirstAccount(page);
    const win = await until(() => findTab(fx.bidi, unlockUrl), 6000);
    check(win, '要開出解鎖視窗');
    check(await until(() => win.eval(`document.getElementById('pwForm').checkVisibility()`), 5000), '要問自訂密碼');
    await win.eval(`(document.getElementById('pw').value = ${JSON.stringify(MASTER)}, document.getElementById('pwSubmit').click(), true)`);
    const filled = await until(() => page.eval(`document.getElementById('p').value === 'right' && document.getElementById('u').value`), 6000);
    check(filled === 'test-user@example.test', '解鎖後要自動填好：' + filled);
    check(await until(async () => !(await findTab(fx.bidi, unlockUrl)), 5000), '解鎖後視窗要自己關掉');
  } finally {
    await page.close();
  }
});

test('小視窗：打得開，畫面有套上介面文字', async () => {
  const popup = await openTab(fx.bidi, EXT + 'src/popup/popup.html', 1200);
  try {
    const manage = await popup.eval(`document.getElementById('manage').textContent.trim()`);
    check(manage === (await t('pop_manage')), '小視窗要套上介面文字：' + manage);
    await popup.screenshot(path.join(SHOTS, 'ff-popup.png'));
  } finally {
    await popup.close();
  }
});

test('色系：選深色後，小視窗和管理頁打開就是深色', async () => {
  await options.eval(`chrome.storage.local.set({ uiTheme: 'dark' }).then(() => true)`);
  const popup = await openTab(fx.bidi, EXT + 'src/popup/popup.html', 1200);
  try {
    check((await popup.eval(`document.documentElement.dataset.theme`)) === 'dark', '小視窗要是深色');
    await popup.screenshot(path.join(SHOTS, 'ff-popup-dark.png'));
    await options.goto(EXT + 'src/options/options.html#passwords', 1500);
    check((await options.eval(`document.documentElement.dataset.theme`)) === 'dark', '管理頁要是深色');
    await options.screenshot(path.join(SHOTS, 'ff-options-dark.png'));
  } finally {
    await popup.close();
    await options.eval(`(localStorage.removeItem('pk.uiTheme'), chrome.storage.local.remove('uiTheme')).then(() => true)`);
  }
});

// Firefox 的背景程式是一般頁面，管理頁拿得到，可以把 GitHub 換成 ROUTES 的假 GitHub
const useUpdateApi = (url) => options.eval(`chrome.runtime.getBackgroundPage().then((bg) => (bg.PK.update.useUpdateApi(${JSON.stringify(url)}), true))`);

test('版本分頁：寫明是暫時載入的 Firefox 版，有新版時下載 Firefox 版的 zip', async () => {
  let page = null;
  try {
    await useUpdateApi(ORIGIN + '/fake-gh/latest?v=99.0.0');
    const res = await send({ type: 'update.check' });
    check(res.ok && res.data.available && !res.data.release, '要看出有新版，自動檢查不能打開：' + JSON.stringify(res));
    check(res.data.latest.zipUrl === GH_RELEASES + 'download/v99.0.0/password-keeper-99.0.0-firefox.zip', '要下載 Firefox 版的 zip：' + res.data.latest.zipUrl);
    page = await openTab(fx.bidi, EXT + 'src/options/options.html#versions', 1500);
    const view = await page.eval(`(() => {
      const shown = (id) => document.getElementById(id).checkVisibility();
      return {
        firefox: shown('updateFirefox'),
        dev: shown('updateDev'),
        stepsFirefox: shown('updateStepsFirefox'),
        steps: shown('updateSteps'),
        download: shown('updateDownload'),
        extensions: shown('updateExtensions'),
        autoDisabled: document.getElementById('updateAuto').disabled,
        autoShown: shown('updateAutoWrap'),
      };
    })()`);
    check(view.firefox && !view.dev, '要說是暫時載入的 Firefox 版，不是開發版：' + JSON.stringify(view));
    check(view.stepsFirefox && !view.steps && view.download, '要寫 Firefox 的載入步驟，給下載按鈕：' + JSON.stringify(view));
    check(!view.extensions && view.autoDisabled && !view.autoShown, 'Firefox 開不了擴充功能管理頁，不顯示那顆按鈕，也不顯示自動檢查的勾選框：' + JSON.stringify(view));
    await page.screenshot(path.join(SHOTS, 'ff-update-available.png'));
  } finally {
    await useUpdateApi(null);
    await options.eval(`chrome.storage.local.remove('updateInfo').then(() => true)`);
    if (page) await page.close();
  }
});

// 照「版本」分頁寫的步驟：拿打包出來的 Firefox 版 zip 本身，再暫時載入一次。
// 會重新啟動擴充功能，所以排在一般視窗的最後一個。
test('載入新版：Firefox 版的 zip 再暫時載入一次，存的帳號和工具鎖定都還在', async () => {
  const { file } = build('firefox', path.join(WORK, 'built'));
  await fx.bidi.send('webExtension.install', { extensionData: { type: 'archivePath', path: file } });
  await sleep(1500);
  options = await openTab(fx.bidi, EXT + 'src/options/options.html', 1500);
  const st = await send({ type: 'lock.status' });
  check(st.ok && st.data.mode === 'password', '工具鎖定要還是自訂密碼加密：' + JSON.stringify(st && st.data));
  if (st.data.locked) {
    const unlocked = await send({ type: 'lock.unlockPassword', password: MASTER });
    check(unlocked.ok && !unlocked.data.locked, '打原本的自訂密碼要解得開：' + JSON.stringify(unlocked));
  }
  const all = await send({ type: 'entries.all' });
  check(all.ok && all.data.some((e) => e.username === 'test-user@example.test'), '存的帳號要還在');
});

// ---- 私密視窗：Firefox 版整個停用，AMO 規定不能儲存私密瀏覽的資料。另外開一個整個都是私密瀏覽的 Firefox ----

// 前提：擴充功能有在私密視窗跑，不然下面的案例什麼都沒測到也會過
privateTest('擴充功能有在私密視窗跑，管理頁照常能用', async () => {
  check((await options.eval('chrome.extension.isAllowedIncognitoAccess()')) === true, '要允許擴充功能在私密視窗執行');
  check((await options.eval('PK.platform.inPrivateContext()')) === true, '管理頁要在私密瀏覽裡');
  const saved = await send({ type: 'entries.save', entry: { host: '127.0.0.1', origin: ORIGIN, username: 'test-user@example.test', password: 'right' } });
  check(saved.ok, '管理頁要能存帳號：' + JSON.stringify(saved));
});

privateTest('不打開引導頁', async () => {
  check(welcome === null, '私密視窗不能用，不要打開引導頁：' + JSON.stringify(welcome));
});

privateTest('小視窗只顯示不能用的提示', async () => {
  const popup = await openTab(fx.bidi, EXT + 'src/popup/popup.html', 1200);
  try {
    const view = await popup.eval(`({
      text: document.getElementById('privateScreen').checkVisibility() ? document.getElementById('privateScreen').textContent.trim() : '',
      main: document.getElementById('main').checkVisibility(),
      search: document.getElementById('search').checkVisibility(),
    })`);
    check(view.text.startsWith(await t('pop_private_blocked')) && !view.main && !view.search, '只顯示提示：' + JSON.stringify(view));
    await popup.screenshot(path.join(SHOTS, 'ff-private-popup.png'));
  } finally {
    await popup.close();
  }
});

privateTest('網頁上不自動填入，登入後也不暫存帳密', async () => {
  const page = await openTab(fx.bidi, T + 'harness.html', 2500);
  try {
    const filled = await page.eval(`document.getElementById('u').value + document.getElementById('p').value`);
    check(filled === '', '不能自動填入：' + filled);
    await page.eval(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      for (const [id, v] of [['u', 'typed-user'], ['p', 'typed-pass']]) {
        const el = document.getElementById(id);
        set.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      document.querySelector('button[type=submit]').click();
      return true;
    })()`);
    await sleep(2000);
    const pending = await options.eval(`chrome.storage.session.get(null).then((all) => Object.keys(all).filter((k) => k.startsWith('pending:')).length)`);
    check(pending === 0, '不能暫存私密視窗裡打的帳密');
  } finally {
    await page.close();
  }
});

privateTest('瀏覽器的帳密視窗不回答', async () => {
  const auth = await startAuthServer();
  const page = await openTab(fx.bidi, null);
  try {
    fx.bidi.send('browsingContext.navigate', { context: page.context, url: 'http://127.0.0.1:' + AUTH_PORT + '/auth', wait: 'none' }).catch(() => {});
    await sleep(3000);
    check(auth.seen.length > 0, '網站要收到請求');
    check(!auth.seen.includes('test-user@example.test'), '不能用存的帳密回答：' + JSON.stringify(auth.seen));
  } finally {
    await page.close();
    auth.server.close();
  }
});

// 剪貼簿的權限是選用的，要使用者在 Firefox 的對話框按允許。這組先在設定檔記好已經允許，跟使用者按過允許一樣。
// Firefox 的背景程式自己讀寫剪貼簿，跟 Edge、Chrome 用 offscreen document 的做法不一樣，所以這裡另外測。
const clipboardCases = [];
const clipboardTest = (name, fn) => clipboardCases.push({ name: '剪貼簿：' + name, fn });

clipboardTest('時間到清掉小管家複製的密碼，使用者後來複製的不動', async () => {
  check((await options.eval(`chrome.permissions.contains({ permissions: ['clipboardRead', 'clipboardWrite'] })`)) === true, '要先有剪貼簿權限');
  const set = await send({ type: 'settings.set', patch: { clipboardClearSeconds: 30 } });
  check(set.ok, '設定 30 秒：' + JSON.stringify(set));
  const write = (text) => options.eval(`navigator.clipboard.writeText(${JSON.stringify(text)}).then(() => true)`);
  const read = () => options.eval(`navigator.clipboard.readText()`);

  await write('ff-copied-secret-1');
  const noted = await send({ type: 'clipboard.copied', text: 'ff-copied-secret-1' });
  check(noted.ok && noted.data === true, '應該排好清除的時間：' + JSON.stringify(noted));
  await sleep(32000);
  check((await read()) === '', '30 秒後應該清掉，實際 ' + JSON.stringify(await read()));

  await write('ff-copied-secret-2');
  await send({ type: 'clipboard.copied', text: 'ff-copied-secret-2' });
  await write('something the user copied later');
  await sleep(32000);
  check((await read()) === 'something the user copied later', '使用者後來複製的不應該清，實際 ' + JSON.stringify(await read()));
});

// 記下自動打開的引導頁長什麼樣子，關掉才不會搶走焦點
async function takeWelcome() {
  const find = () => findTab(fx.bidi, EXT + 'src/welcome/welcome.html');
  const tab = await until(find, 5000);
  welcome = null;
  if (!tab) return;
  const look = `(() => {
    const step = ['stepBackup', 'stepLock', 'stepDone'].find((id) => !document.getElementById(id).hidden);
    const cards = Array.from(document.querySelectorAll('.lock-card')).filter((c) => !c.hidden);
    return step ? { step, modes: cards.map((c) => c.querySelector('input').value).join() } : null;
  })()`;
  welcome = await until(() => tab.eval(look), 5000);
  await tab.close();
  // 還沒關完就開新分頁，Firefox 會回「分頁不存在」
  await until(async () => !(await find()), 5000);
  await sleep(500);
}

// 開一個 Firefox 裝好擴充功能，跑完一組案例就關掉。回傳沒過的數量。
async function runSuite(firefoxPath, extDir, { prefs: extraPrefs = {}, files = {} }, list) {
  const geckoId = targetManifest('firefox').browser_specific_settings.gecko.id;
  let failed = 0;
  fx = await launchFirefox(firefoxPath, {
    port: BIDI_PORT,
    files,
    prefs: {
      'extensions.webextensions.uuids': JSON.stringify({ [geckoId]: UUID }),
      'browser.download.dir': DOWNLOADS,
      'browser.download.folderList': 2,
      'browser.download.useDownloadDir': true,
      'browser.shell.checkDefaultBrowser': false,
      'browser.aboutwelcome.enabled': false,
      'datareporting.policy.dataSubmissionEnabled': false,
      'toolkit.telemetry.reportingpolicy.firstRun': false,
      ...extraPrefs,
    },
  });
  try {
    const { extension } = await fx.bidi.send('webExtension.install', { extensionData: { type: 'path', path: extDir } });
    console.log('Firefox，擴充功能 ' + extension);
    await sleep(1500);
    await takeWelcome();
    options = await openTab(fx.bidi, EXT + 'src/options/options.html', 1500);
    for (const c of list) {
      const start = Date.now();
      caseNo++;
      try {
        await quietIdle();
        await c.fn();
        console.log('PASS ' + c.name + ' (' + (Date.now() - start) + 'ms)');
      } catch (err) {
        failed++;
        console.log('FAIL ' + c.name + '：' + err.message);
        reportFailure(c.name, err.message);
        await within(options.screenshot(path.join(SHOTS, 'fail-' + caseNo + '.png')), 5000).catch((e) => console.log('  存不了截圖：' + e.message));
      }
    }
  } finally {
    await fx.close();
  }
  return failed;
}

(async () => {
  let firefoxPath;
  try {
    firefoxPath = findBrowser(process.argv[2] || 'firefox');
  } catch (err) {
    console.error(err.message);
    reportFailure('跑不起來', err.message);
    process.exit(2);
  }
  const srv = await startServer(PORT, ROUTES);
  const { server } = srv;
  hits = srv.hits;
  fs.rmSync(DOWNLOADS, { recursive: true, force: true });
  fs.mkdirSync(DOWNLOADS, { recursive: true });
  const extDir = copyFirefoxExtension();
  const total = cases.length + privateCases.length + clipboardCases.length;
  let failed = 0;
  try {
    failed += await runSuite(firefoxPath, extDir, {}, cases);
    // 整個 Firefox 都用私密瀏覽，開的分頁全是私密分頁。
    // 擴充功能預設不准在私密視窗執行，跟使用者在附加元件管理員打開「在隱私視窗中執行」一樣，先在設定檔記好允許。
    const geckoId = targetManifest('firefox').browser_specific_settings.gecko.id;
    failed += await runSuite(
      firefoxPath,
      extDir,
      {
        prefs: { 'browser.privatebrowsing.autostart': true },
        files: { 'extension-preferences.json': JSON.stringify({ [geckoId]: { permissions: ['internal:privateBrowsingAllowed'], origins: [] } }) },
      },
      privateCases
    );
    failed += await runSuite(
      firefoxPath,
      extDir,
      { files: { 'extension-preferences.json': JSON.stringify({ [geckoId]: { permissions: ['clipboardRead', 'clipboardWrite'], origins: [] } }) } },
      clipboardCases
    );
  } catch (err) {
    console.error('跑不起來：' + err.message);
    reportFailure('跑不起來', err.message);
    failed = -1;
  } finally {
    server.close();
  }
  if (failed < 0) process.exit(2);
  console.log('結果：' + (total - failed) + ' 過、' + failed + ' 沒過，共 ' + total);
  console.log('截圖在 ' + SHOTS);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error('跑不起來：', err);
  reportFailure('跑不起來', String(err && err.message ? err.message : err));
  process.exit(2);
});
