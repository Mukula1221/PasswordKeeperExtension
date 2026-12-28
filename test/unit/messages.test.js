// 背景程式收訊息時檢查是誰送的：網頁裡的 content.js 只能叫它用得到的訊息，網站也一律用它所在的網址算。
// 網頁的執行程序被攻破時，攻擊者可以冒充 content.js 送任何訊息，這裡模擬的就是那種情況。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadBackground, OPTIONS, POPUP, page, ROOT } = require('./load-background');

const EVIL = page('https://evil.example/login');

function contentMessageTypes() {
  const dir = path.join(ROOT, 'src', 'content');
  const text = fs.readdirSync(dir).map((name) => fs.readFileSync(path.join(dir, name), 'utf8')).join('\n');
  return [...new Set([...text.matchAll(/\btype:\s*'([\w.]+)'/g)].map((m) => m[1]))].sort();
}

async function ok(bg, msg, sender) {
  const res = await bg.send(msg, sender);
  assert.equal(res.ok, true, msg.type + ' 應該成功，結果：' + JSON.stringify(res));
  return res.data;
}

async function rejected(bg, msg, sender, key) {
  const res = await bg.send(msg, sender);
  assert.equal(res.ok, false, JSON.stringify(msg) + ' 應該被拒絕，結果：' + JSON.stringify(res));
  if (key) assert.equal(res.error, bg.text(key));
  return res;
}

async function saveFromOptions(bg, entry) {
  return (await ok(bg, { type: 'entries.save', entry }, OPTIONS)).entry;
}

test('每種訊息都有規則，規則也都有對應的訊息', () => {
  const bg = loadBackground();
  // 展開成這邊的陣列：vm 裡的陣列原型不同，deepEqual 會判成不相等
  const handlers = [...bg.run('Object.keys(handlers)')].sort();
  const rules = bg.run('MESSAGE_RULES');
  assert.deepEqual(Object.keys(rules).sort(), handlers);
  for (const [type, rule] of Object.entries(rules)) {
    assert.ok(['any', 'extension'].includes(rule.from), type + ' 的 from 要是 any 或 extension');
    assert.ok(rule.whenLocked === undefined || rule.whenLocked === true, type + ' 的 whenLocked 只能是 true 或不寫');
  }
});

test('只有 content.js 用得到的訊息才開放給網頁', () => {
  const bg = loadBackground();
  const rules = bg.run('MESSAGE_RULES');
  const any = Object.keys(rules).filter((type) => rules[type].from === 'any').sort();
  assert.deepEqual(any, contentMessageTypes());
});

test('網頁送來只限擴充功能頁面的訊息，一律拒絕', async () => {
  const bg = loadBackground();
  const rules = bg.run('MESSAGE_RULES');
  for (const type of Object.keys(rules).filter((t) => rules[t].from === 'extension')) {
    await rejected(bg, { type }, EVIL, 'bg_extension_page_only');
  }
  // 沒有 url 的 sender 也不算擴充功能頁面
  await rejected(bg, { type: 'entries.all' }, {}, 'bg_extension_page_only');
});

// 規則表寫錯的時候還有這一道
test('換保護方式、打自訂密碼、清掉資料：就算規則表放行了，處理函式自己也會擋網頁', async () => {
  const bg = loadBackground();
  const { handlers } = bg.pk().messages;
  for (const type of ['lock.setMode', 'lock.unlockPassword', 'lock.reset']) {
    await assert.rejects(handlers[type]({ type }, EVIL), { message: bg.text('bg_extension_page_only') }, type);
  }
});

test('網頁可以叫醒背景程式，鎖住時也可以，回答裡沒有資料', async () => {
  const bg = loadBackground();
  await bg.settle();
  assert.equal(await ok(bg, { type: 'ping' }, EVIL), 'pong');
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'password' } }, vaultKeyLock: { mode: 'password' } });
  assert.equal(await ok(bg, { type: 'ping' }, EVIL), 'pong');
});

test('sandbox 頁面的網址是網站的、來源卻是 null：不能當成那個網站', async () => {
  const bg = loadBackground();
  await saveFromOptions(bg, { host: 'files.example', origin: 'https://files.example', username: 'u', password: 'Test-Only-pass' });
  const uploaded = page('https://files.example/upload/1.html');
  await rejected(bg, { type: 'entries.forHost' }, { ...uploaded, origin: 'null' }, 'bg_site_not_allowed');
  assert.equal((await ok(bg, { type: 'entries.forHost' }, { ...uploaded, origin: 'https://files.example' })).entries.length, 1);
  assert.equal((await ok(bg, { type: 'entries.forHost' }, uploaded)).entries.length, 1, '舊版瀏覽器沒有 origin，照舊看網址');
});

test('不認得的訊息和 Object 內建的名字都拒絕', async () => {
  const bg = loadBackground();
  for (const type of ['nope', 'toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
    await rejected(bg, { type }, OPTIONS);
  }
  await rejected(bg, null, OPTIONS);
  await rejected(bg, { type: 42 }, OPTIONS);
});

test('網頁只拿得到自己網站的帳號，訊息裡帶的 host 不算數', async () => {
  const bg = loadBackground();
  await saveFromOptions(bg, { host: 'bank.example', username: 'alice', password: 'bank-pw' });
  await saveFromOptions(bg, { host: 'evil.example', username: 'mallory', password: 'evil-pw' });

  const fromPage = await ok(bg, { type: 'entries.forHost', host: 'bank.example' }, EVIL);
  assert.deepEqual(fromPage.entries.map((e) => e.username), ['mallory']);

  // 小視窗要看目前分頁的網站，用訊息裡帶的
  const fromPopup = await ok(bg, { type: 'entries.forHost', host: 'bank.example' }, POPUP);
  assert.deepEqual(fromPopup.entries.map((e) => e.username), ['alice']);
});

test('網頁不能存別的網站的帳號，origin 也不收網頁給的', async () => {
  const bg = loadBackground();
  await rejected(bg, { type: 'entries.save', entry: { host: 'bank.example', username: 'x', password: 'y' } }, EVIL, 'bg_site_not_allowed');

  const saved = await ok(
    bg,
    { type: 'entries.save', entry: { host: 'evil.example', origin: 'javascript:alert(1)', username: 'm', password: 'p' } },
    EVIL
  );
  assert.equal(saved.entry.origin, 'https://evil.example');

  const all = await ok(bg, { type: 'entries.all' }, OPTIONS);
  assert.deepEqual(all.map((e) => e.host), ['evil.example']);
});

test('登入後跳到別的網域，還是能存剛登入的那個網站', async () => {
  const bg = loadBackground();
  const login = page('https://login.example/signin', 7);
  const app = page('https://app.other/home', 7);

  // pending.set 帶的 host 是假的，背景程式要用 content.js 所在的網址記
  await ok(
    bg,
    { type: 'pending.set', host: 'bank.example', origin: 'https://bank.example', username: 'u', password: 'p', submitUrl: 'https://login.example/signin' },
    login
  );
  const decision = await ok(bg, { type: 'pending.get' }, app);
  assert.equal(decision.pending.host, 'login.example');
  assert.equal(decision.pending.origin, 'https://login.example');

  // 同一個分頁跳到 app.other 後，跳出來的「要儲存嗎？」存的是 login.example
  const saved = await ok(bg, { type: 'entries.save', entry: { host: 'login.example', origin: 'https://evil.example', username: 'u', password: 'p' } }, app);
  assert.equal(saved.entry.origin, 'https://login.example');
  await rejected(bg, { type: 'entries.save', entry: { host: 'bank.example', username: 'u', password: 'p' } }, app, 'bg_site_not_allowed');

  // 別的分頁沒有暫存，不能存 login.example
  await rejected(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'v', password: 'q' } }, page('https://app.other/home', 8), 'bg_site_not_allowed');
});

test('登入框在 iframe 裡時，最外層的頁面可以存 iframe 那個網站', async () => {
  const bg = loadBackground();
  await ok(bg, { type: 'pending.set', host: 'sso.example', username: 'u', password: 'p' }, page('https://sso.example/frame', 7, 3));
  await ok(bg, { type: 'entries.save', entry: { host: 'sso.example', username: 'u', password: 'p' } }, page('https://portal.example/', 7, 0));
  await ok(bg, { type: 'neverSave.add', host: 'sso.example' }, page('https://portal.example/', 7, 0));
});

test('網頁不能拿 id 改掉別的網站的帳號', async () => {
  const bg = loadBackground();
  const bank = await saveFromOptions(bg, { host: 'bank.example', username: 'alice', password: 'bank-pw' });
  await rejected(bg, { type: 'entries.save', id: bank.id, entry: { host: 'evil.example', username: 'alice', password: 'stolen' } }, EVIL, 'bg_site_not_allowed');
  const all = await ok(bg, { type: 'entries.all' }, OPTIONS);
  assert.equal(all.length, 1);
  assert.equal(all[0].host, 'bank.example');
  assert.equal(all[0].password, 'bank-pw');
});

test('網頁只能把自己的網站設成永遠不問', async () => {
  const bg = loadBackground();
  await rejected(bg, { type: 'neverSave.add', host: 'bank.example' }, EVIL, 'bg_site_not_allowed');
  await ok(bg, { type: 'neverSave.add', host: 'evil.example' }, EVIL);
  const settings = await ok(bg, { type: 'settings.get' }, OPTIONS);
  assert.deepEqual(settings.neverSave, ['evil.example']);
});

// 設定裡有使用者設過的其他網站、自動點選的網址、備份檔的路徑
test('網頁設「永遠不問」只拿得到 true，管理頁照舊拿到整份設定', async () => {
  const bg = loadBackground();
  await ok(bg, { type: 'neverSave.add', host: 'clinic.example' }, OPTIONS);
  for (const times of ['第一次', '設過了又設一次']) assert.equal(await ok(bg, { type: 'neverSave.add', host: 'evil.example' }, EVIL), true, times);
  const full = await ok(bg, { type: 'neverSave.add', host: 'other.example' }, OPTIONS);
  assert.deepEqual(full.neverSave, ['clinic.example', 'evil.example', 'other.example']);
  assert.deepEqual(full, await ok(bg, { type: 'settings.get' }, OPTIONS));
});

test('網頁產生密碼時不能改掉產生密碼的設定', async () => {
  const bg = loadBackground();
  const weak = { minLength: 4, maxLength: 4, upper: false, lower: true, digits: false, symbols: false };
  const fromPage = await ok(bg, { type: 'password.generate', options: weak, save: true }, EVIL);
  assert.ok(fromPage.password.length >= 16, '網頁給的選項不該生效：' + fromPage.password);
  assert.equal((await ok(bg, { type: 'settings.get' }, OPTIONS)).generator.minLength, 16);

  // 小視窗改選項照常能存
  await ok(bg, { type: 'password.generate', options: weak, save: true }, POPUP);
  assert.equal((await ok(bg, { type: 'settings.get' }, OPTIONS)).generator.minLength, 4);
});

test('網頁選的自動點選規則，一律存在網頁自己的網站底下', async () => {
  const bg = loadBackground();
  const rule = { host: 'bank.example', path: '/login', selector: '#go', text: 'Go', when: 'onLoad' };
  await ok(bg, { type: 'clickRules.save', rule }, page('https://site.example/login'));
  const settings = await ok(bg, { type: 'settings.get' }, OPTIONS);
  assert.deepEqual(settings.clickRules.map((r) => r.host), ['site.example']);

  const forBank = await ok(bg, { type: 'clickRules.forHost', host: 'site.example' }, page('https://bank.example/login'));
  assert.equal(forBank.rules.length, 0);
});

// 鎖著時還能用的訊息。加一個進來之前，先確定不會把帳號和密碼交出去
const WHILE_LOCKED = [
  'autoBackup.get', 'backup.status', 'clickRules.claim', 'clickRules.forHost', 'clickRules.pause', 'clickRules.pickDone', 'clipboard.copied', 'display.current',
  'entries.forHost', 'language.get', 'language.set', 'lock.now', 'lock.openWindow', 'lock.reset', 'lock.status', 'lock.unlockPassword', 'password.generate',
  'pending.clear', 'pending.get', 'pending.ready', 'pending.set', 'ping', 'settings.get', 'theme.set', 'update.check', 'update.download', 'update.status',
  'webauthn.challenge', 'webauthn.status', 'webauthn.unlock',
];

test('鎖著時只有列出來的訊息能用，其他的一律說已鎖定', async () => {
  const bg = loadBackground();
  await bg.settle();
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'screen' } } });
  await bg.chrome.storage.session.set({ locked: true });
  const rules = bg.run('MESSAGE_RULES');
  assert.deepEqual(Object.keys(rules).filter((type) => rules[type].whenLocked).sort(), WHILE_LOCKED);
  for (const type of Object.keys(rules).filter((t) => !WHILE_LOCKED.includes(t))) {
    assert.equal((await rejected(bg, { type }, OPTIONS, 'bg_locked')).locked, true, type);
  }
});

test('鎖著時網頁和小視窗問有哪些帳號：一筆都不給，只說已鎖定', async () => {
  const bg = loadBackground();
  await saveFromOptions(bg, { url: 'https://evil.example', username: 'u', password: 'Test-Only-pass' });
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'screen' } } });
  await bg.chrome.storage.session.set({ locked: true });
  for (const sender of [EVIL, POPUP]) {
    const res = await ok(bg, { type: 'entries.forHost', host: 'evil.example' }, sender);
    assert.deepEqual([res.locked, res.entries, res.autoFillEntry], [true, [], null]);
  }
});

// 印成 console.error 的話，瀏覽器的擴充功能頁會冒出紅色的「錯誤」按鈕，使用者會以為壞了
test('已鎖定、欄位填錯這類拒絕不印錯誤，程式真的出錯才印', async () => {
  const bg = loadBackground();
  await bg.settle();
  const printed = [];
  const realError = console.error;
  console.error = (...args) => printed.push(args);
  try {
    await rejected(bg, { type: 'entries.save', entry: { url: 'abc def', username: 'u', password: 'p' } }, OPTIONS, 'bg_site_invalid');
    await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'screen' } } });
    await bg.chrome.storage.session.set({ locked: true });
    await rejected(bg, { type: 'entries.all' }, OPTIONS, 'bg_locked');
    assert.deepEqual(printed, []);
    bg.pk().messages.handlers.ping = async () => {
      throw new TypeError('測試用的意外');
    };
    assert.equal((await rejected(bg, { type: 'ping' }, OPTIONS)).error, '測試用的意外');
    assert.equal(printed.length, 1);
  } finally {
    console.error = realError;
  }
});

test('網頁沒加密、帳號是在 https 存的：不自動填，標出來讓使用者先確認。網頁說自己是 https 不算數', async () => {
  const bg = loadBackground();
  await saveFromOptions(bg, { url: 'https://nas.example', username: 'u', password: 'Test-Only-pass' });
  const HTTP = 'http://nas.example/login';
  for (const [what, msg, sender, insecure] of [
    ['沒加密的網頁', { url: 'https://nas.example/login' }, page(HTTP), true],
    ['有加密的網頁', {}, page('https://nas.example/login'), false],
    ['小視窗開在沒加密的網頁上', { host: 'nas.example', url: HTTP }, POPUP, true],
  ]) {
    const res = await ok(bg, { type: 'entries.forHost', ...msg }, sender);
    assert.deepEqual([!!res.entries[0].insecure, res.autoFillEntry === null], [insecure, insecure], what);
  }
});

test('主網域、網址轉網站', () => {
  const bg = loadBackground();
  const baseDomain = bg.run('baseDomain');
  assert.equal(baseDomain('jira.example.com'), 'example.com');
  assert.equal(baseDomain('a.b.example.com.tw'), 'example.com.tw');
  assert.equal(baseDomain('192.168.1.10'), '192.168.1.10');
  assert.equal(baseDomain('localhost'), 'localhost');
  assert.equal(baseDomain('[::1]'), '[::1]');

  const hostFromUrl = bg.run('hostFromUrl');
  assert.equal(hostFromUrl('HTTPS://Bank.Example:8443/x?y=1'), 'bank.example');
  assert.equal(hostFromUrl('javascript:alert(1)'), '');
  assert.equal(hostFromUrl('not a url'), '');
  assert.equal(hostFromUrl(undefined), '');
});

test('主網域：很多人共用的網域底下，每個子網域算不同的網站', () => {
  const baseDomain = loadBackground().run('baseDomain');
  assert.equal(baseDomain('victim.github.io'), 'victim.github.io');
  assert.equal(baseDomain('shop.go.jp'), 'shop.go.jp');
  // 同一個人自己再分的子網域，照樣算同一個
  assert.equal(baseDomain('dsm.home.synology.me'), 'home.synology.me');
  // 中間還隔著地區的，主機名稱完全一樣才算
  assert.equal(baseDomain('a.s3.ap-northeast-1.amazonaws.com'), 'a.s3.ap-northeast-1.amazonaws.com');
  assert.equal(baseDomain('shop-1.eastasia-01.azurewebsites.net'), 'shop-1.eastasia-01.azurewebsites.net');
  // 名字很像的、共用網域本身，不受影響
  assert.equal(baseDomain('www.notgithub.io'), 'notgithub.io');
  assert.equal(baseDomain('docs.github.com'), 'github.com');
  assert.equal(baseDomain('github.io'), 'github.io');
});

test('擴充功能頁面的網址用 getURL 算', () => {
  const bg = loadBackground();
  assert.equal(bg.run('extensionOrigin()'), 'chrome-extension://unittestextensionid');
  assert.equal(bg.run('fromExtensionPage')(OPTIONS), true);
  assert.equal(bg.run('fromExtensionPage')({ url: 'chrome-extension://otherextension/src/options/options.html' }), false);
  assert.equal(bg.run('fromExtensionPage')({ url: 'chrome-extension://unittestextensionid.evil.example/' }), false);
  assert.equal(bg.run('fromExtensionPage')(EVIL), false);
});

test('改設定：管理頁會改的四個欄位照常存', async () => {
  const bg = loadBackground();
  await bg.settle();
  for (const patch of [{ autoFill: false }, { backupReminderDays: 0 }, { backupReminderDays: 365 }, { clipboardClearSeconds: 0 }, { clipboardClearSeconds: 120 }, { healthIgnoreHttp: ['a', 'a', 'b'] }]) {
    await ok(bg, { type: 'settings.set', patch }, OPTIONS);
  }
  const s = await bg.run('getSettings()');
  assert.equal(s.autoFill, false);
  assert.deepEqual([...s.healthIgnoreHttp], ['a', 'b']);
});

test('改設定：改不到工具鎖定，值不對也拒絕', async () => {
  const bg = loadBackground();
  await bg.settle();
  const cases = [
    [{ lock: { enabled: false, mode: 'off' } }, 'lock'],
    [{ autoFill: 'no' }, 'autoFill'],
    [{ backupReminderDays: 366 }, 'backupReminderDays'],
    [{ backupReminderDays: -1 }, 'backupReminderDays'],
    [{ backupReminderDays: 1.5 }, 'backupReminderDays'],
    [{ clipboardClearSeconds: 45 }, 'clipboardClearSeconds'],
    [{ healthIgnoreHttp: 'a' }, 'healthIgnoreHttp'],
    [{ healthIgnoreHttp: [1] }, 'healthIgnoreHttp'],
    [null, 'patch'],
    [['autoFill'], 'patch'],
  ];
  for (const [patch, key] of cases) {
    const res = await bg.send({ type: 'settings.set', patch }, OPTIONS);
    assert.equal(res.ok, false, JSON.stringify(patch) + ' 應該被拒絕');
    assert.equal(res.error, bg.text('bg_setting_not_allowed', key));
  }
});

test('改設定：合格和不合格的欄位一起送，整個請求拒絕，合格的也不存', async () => {
  const bg = loadBackground();
  await bg.settle();
  const res = await bg.send({ type: 'settings.set', patch: { autoFill: false, lock: {} } }, OPTIONS);
  assert.equal(res.ok, false);
  assert.equal((await bg.run('getSettings()')).autoFill, true);
});

test('網頁拿到的帳號只有填入要用的五個欄位，小視窗照舊拿整筆', async () => {
  const bg = loadBackground();
  await bg.settle();
  await saveFromOptions(bg, { url: 'https://x.example', username: 'alice', password: 'Test-Only-old', note: '部門共用' });
  await saveFromOptions(bg, { url: 'https://x.example', username: 'alice', password: 'Test-Only-new', note: '部門共用' });
  const fromPage = await ok(bg, { type: 'entries.forHost', host: 'x.example' }, page('https://x.example/login'));
  const FIELDS = ['host', 'id', 'insecure', 'password', 'username'];
  assert.deepEqual(Object.keys(fromPage.entries[0]).sort(), FIELDS);
  assert.deepEqual(Object.keys(fromPage.autoFillEntry).sort(), FIELDS);
  assert.equal(fromPage.entries[0].password, 'Test-Only-new');
  const fromPopup = await ok(bg, { type: 'entries.forHost', host: 'x.example', url: 'https://x.example/login' }, POPUP);
  assert.equal(fromPopup.entries[0].note, '部門共用');
  assert.equal(fromPopup.entries[0].history.length, 1);
});

// 在 login.example 登入，暫存在分頁 7。後面的測試從不同的網頁來問
async function loggedIn(bg, extra) {
  await ok(bg, { type: 'pending.set', username: 'alice', password: 'Test-Only-pass', submitUrl: 'https://login.example/signin', ...extra }, page('https://login.example/signin'));
}
const SAME_TOP = page('https://login.example/home');
const OTHER_TOP = page('https://app.other/home');
const SAME_FRAME = page('https://login.example/frame', 7, 3);
const OTHER_FRAME = page('https://ads.other/frame', 7, 4);
const savedPasswords = async (bg) => (await ok(bg, { type: 'entries.all' }, OPTIONS)).map((e) => [e.host, e.username, e.password]);

test('暫存的帳密：最上層、同一個來源的網頁拿得到密碼，存的是提示上改過的', async () => {
  const bg = loadBackground();
  await loggedIn(bg);
  const got = await ok(bg, { type: 'pending.get' }, SAME_TOP);
  assert.equal(got.pending.password, 'Test-Only-pass');
  assert.equal(got.pending.submitUrl, 'https://login.example/signin');
  await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-edited' } }, SAME_TOP);
  assert.deepEqual(await savedPasswords(bg), [['login.example', 'alice', 'Test-Only-edited']]);
});

test('暫存的帳密：最上層、不同來源的網頁只拿得到帳號和網站，存的是背景程式記著的密碼', async () => {
  const bg = loadBackground();
  await loggedIn(bg);
  const got = await ok(bg, { type: 'pending.get' }, OTHER_TOP);
  assert.deepEqual(Object.keys(got.pending).sort(), ['host', 'origin', 'username']);
  assert.equal('existingId' in got, false);
  await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-forged' } }, OTHER_TOP);
  assert.deepEqual(await savedPasswords(bg), [['login.example', 'alice', 'Test-Only-pass']]);
});

test('暫存的帳密：不同來源的網頁不帶密碼也存得了，改過的帳號照存', async () => {
  const bg = loadBackground();
  await loggedIn(bg);
  await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice2' } }, OTHER_TOP);
  assert.deepEqual(await savedPasswords(bg), [['login.example', 'alice2', 'Test-Only-pass']]);
});

test('同一台主機換了通訊協定或連接埠，算不同來源', async () => {
  for (const url of ['http://login.example/home', 'https://login.example:8443/home']) {
    const bg = loadBackground();
    await loggedIn(bg);
    assert.equal('password' in (await ok(bg, { type: 'pending.get' }, page(url))).pending, false, url);
    await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-forged' } }, page(url));
    assert.deepEqual(await savedPasswords(bg), [['login.example', 'alice', 'Test-Only-pass']], url);
  }
});

test('只記到帳號、還沒有密碼時，不同來源的網頁不能替登入的網站存密碼', async () => {
  const bg = loadBackground();
  await loggedIn(bg, { password: null });
  await rejected(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-forged' } }, OTHER_TOP, 'bg_site_not_allowed');
});

test('暫存的帳密：iframe 問不到，不能存，也不能設成永遠不問', async () => {
  for (const frame of [SAME_FRAME, OTHER_FRAME]) {
    const bg = loadBackground();
    await loggedIn(bg);
    assert.deepEqual(await ok(bg, { type: 'pending.get' }, frame), { pending: null, mode: null });
    await rejected(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'x' } }, frame, 'bg_site_not_allowed');
    await rejected(bg, { type: 'neverSave.add', host: 'login.example' }, frame, 'bg_site_not_allowed');
    await ok(bg, { type: 'pending.clear' }, frame);
    assert.equal((await ok(bg, { type: 'pending.get' }, SAME_TOP)).pending.username, 'alice', 'iframe 不能直接丟掉');
  }
});

test('iframe 裡登入完，叫同一個分頁的最外層來問要不要儲存，訊息裡沒有帳密', async () => {
  const bg = loadBackground();
  const sent = [];
  bg.chrome.tabs.sendMessage = async (...args) => {
    sent.push(structuredClone(args));
  };
  await loggedIn(bg);
  assert.equal(await ok(bg, { type: 'pending.ready' }, SAME_FRAME), true);
  assert.deepEqual(sent, [[SAME_FRAME.tab.id, { type: 'askToSave' }, { frameId: 0 }]]);
});

test('剛登入的不是這個 iframe，或根本沒有剛登入的，叫不動最外層', async () => {
  const bg = loadBackground();
  const sent = [];
  bg.chrome.tabs.sendMessage = async (...args) => {
    sent.push(args);
  };
  assert.equal(await ok(bg, { type: 'pending.ready' }, SAME_FRAME), false, '還沒登入');
  await loggedIn(bg);
  assert.equal(await ok(bg, { type: 'pending.ready' }, OTHER_FRAME), false, '別的網站的 iframe');
  assert.deepEqual(sent, []);
});

test('離開登入頁：從同一頁送出的才丟，同來源的 iframe 也可以，不同來源的 iframe 不行', async () => {
  const left = { type: 'pending.clear', page: 'https://login.example/signin' };
  for (const [msg, sender, gone] of [
    [left, page('https://login.example/signin'), true],
    [left, SAME_FRAME, true],
    [left, OTHER_FRAME, false],
    [{ type: 'pending.clear', page: 'https://login.example/home' }, SAME_TOP, false],
    [{ type: 'pending.clear' }, OTHER_TOP, true],
  ]) {
    const bg = loadBackground();
    await loggedIn(bg);
    await ok(bg, msg, sender);
    const { pending } = await ok(bg, { type: 'pending.get' }, SAME_TOP);
    assert.equal(pending === null, gone, JSON.stringify([msg, sender.url, sender.frameId]));
  }
});

// 註冊成功的網頁上常常另外有登入框，使用者在那裡點連結離開，不代表註冊沒成功
test('離開登入頁：註冊、改密碼送出的那組不丟，按「不用」才丟', async () => {
  const left = { type: 'pending.clear', page: 'https://login.example/signin' };
  const bg = loadBackground();
  await loggedIn(bg, { signup: true });
  for (const sender of [page('https://login.example/signin'), SAME_FRAME]) {
    assert.equal(await ok(bg, left, sender), false, '給了 page 不能丟：' + sender.frameId);
  }
  assert.equal((await ok(bg, { type: 'pending.get' }, SAME_TOP)).pending.username, 'alice');
  await ok(bg, { type: 'pending.clear' }, SAME_TOP);
  assert.equal((await ok(bg, { type: 'pending.get' }, SAME_TOP)).pending, null, '沒給 page 照舊丟');
});

test('離開登入頁：註冊之後同一個分頁又登入一次，就照登入的規則丟', async () => {
  // 只有 true 才算註冊，網頁送別的值來也當成登入
  for (const signup of [false, undefined, null, 1, 'true', {}]) {
    const bg = loadBackground();
    await loggedIn(bg, { signup: true });
    await loggedIn(bg, { signup });
    assert.equal(await ok(bg, { type: 'pending.clear', page: 'https://login.example/signin' }, page('https://login.example/signin')), true, JSON.stringify(signup));
    assert.equal((await ok(bg, { type: 'pending.get' }, SAME_TOP)).pending, null, JSON.stringify(signup));
  }
});

test('暫存的帳密：是不是註冊只有背景程式自己用，不回給網頁', async () => {
  const bg = loadBackground();
  await loggedIn(bg, { signup: true });
  const got = await ok(bg, { type: 'pending.get' }, SAME_TOP);
  assert.deepEqual(Object.keys(got.pending).sort(), ['host', 'origin', 'password', 'submitUrl', 'username']);
});

// 兩段式登入的第二頁只有密碼欄，照第一頁打的帳號決定填哪一組。帳號在 tab 7 的 first 打，再到 second
async function secondPage(first, second) {
  const bg = loadBackground();
  for (const username of ['alice', 'bob']) {
    await saveFromOptions(bg, { url: second, username, password: 'Test-Only-' + username });
    // 隔開幾毫秒，最近用過的才一定是最後存的 bob
    await new Promise((r) => setTimeout(r, 5));
  }
  await ok(bg, { type: 'pending.set', username: first.username }, page(first.url));
  return (await ok(bg, { type: 'entries.forHost' }, page(second))).autoFillEntry;
}

test('兩段式登入：同一個主網域的第二頁，填第一頁打的那個帳號，沒存過就不填', async () => {
  for (const second of ['https://login.example.com/pass', 'https://auth.example.com/pass']) {
    assert.equal((await secondPage({ url: 'https://login.example.com/name', username: 'alice' }, second)).username, 'alice', second);
    assert.equal(await secondPage({ url: 'https://login.example.com/name', username: 'carol' }, second), null, second);
  }
});

test('在一個網站只打了帳號就到別的網站，不影響別的網站的自動填入', async () => {
  for (const username of ['alice', 'carol']) {
    assert.equal((await secondPage({ url: 'https://id.example.com/name', username }, 'https://shop.example.org/login')).username, 'bob', username);
  }
});

const LEFT = { type: 'pending.clear', page: 'https://login.example/signin' };
const SIGNIN = page('https://login.example/signin');
const stored = (bg) => bg.chrome.storage.session.data['pending:7'];

// 兩段式登入的第二步沒有帳號欄。帳號也丟掉的話，使用者回來打對密碼，存到的就沒有帳號
test('離開兩段式登入的第二步：只丟密碼，帳號留著，跟下一次送的密碼合併', async () => {
  const bg = loadBackground();
  await loggedIn(bg);
  // 往前調 1 分鐘，看得出時間有沒有重算
  const at = (stored(bg).at -= 60 * 1000);
  // 丟掉之後馬上來問，不能問到剛丟的密碼
  const [cleared, asked] = await Promise.all([ok(bg, { ...LEFT, keepUsername: true }, SIGNIN), ok(bg, { type: 'pending.get' }, SAME_TOP)]);
  assert.equal(cleared, true);
  assert.deepEqual(asked, { pending: null, mode: null });
  assert.deepEqual({ ...stored(bg) }, { host: 'login.example', origin: 'https://login.example', username: 'alice', submitUrl: 'https://login.example/signin', at });
  assert.deepEqual(await ok(bg, { type: 'pending.get' }, SAME_TOP), { pending: null, mode: null });
  await loggedIn(bg, { username: '', password: 'Test-Only-2' });
  const { pending } = await ok(bg, { type: 'pending.get' }, SAME_TOP);
  assert.deepEqual([pending.username, pending.password], ['alice', 'Test-Only-2']);
});

test('離開登入頁：只有 keepUsername 是 true 才留帳號，沒給 page 的不看', async () => {
  for (const [msg, sender] of [
    ...[false, undefined, null, 1, 'true', {}].map((keepUsername) => [{ ...LEFT, keepUsername }, SIGNIN]),
    [{ type: 'pending.clear', keepUsername: true }, SAME_TOP],
  ]) {
    const bg = loadBackground();
    await loggedIn(bg);
    assert.equal(await ok(bg, msg, sender), true, JSON.stringify(msg));
    assert.equal(stored(bg), undefined, JSON.stringify(msg));
  }
});

test('離開兩段式登入的第二步：暫存裡沒有帳號就整筆刪掉，註冊的照舊不丟', async () => {
  const noName = loadBackground();
  await loggedIn(noName, { username: '' });
  assert.equal(await ok(noName, { ...LEFT, keepUsername: true }, SIGNIN), true);
  assert.equal(stored(noName), undefined);

  const signup = loadBackground();
  await loggedIn(signup, { signup: true });
  assert.equal(await ok(signup, { ...LEFT, keepUsername: true }, SIGNIN), false);
  assert.equal(stored(signup).password, 'Test-Only-pass');
});

test('網頁存完的回答不帶密碼、歷史和備註，管理頁照舊拿到整筆', async () => {
  for (const sender of [OTHER_TOP, SAME_TOP]) {
    const bg = loadBackground();
    await loggedIn(bg);
    const res = await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-typed' } }, sender);
    const text = JSON.stringify(res);
    assert.equal(text.includes('Test-Only-typed'), false, sender.url);
    assert.equal(text.includes('Test-Only-pass'), false, sender.url);
    assert.equal(text.includes('history'), false, sender.url);
    assert.equal(res.action, 'added');
  }
  const bg = loadBackground();
  const full = await ok(bg, { type: 'entries.save', entry: { host: 'x.example', username: 'u', password: 'Test-Only-opt' } }, OPTIONS);
  assert.equal(full.entry.password, 'Test-Only-opt');
});

test('沒有 frameId 的送件者不算最上層', async () => {
  const bg = loadBackground();
  await loggedIn(bg);
  const noFrame = { url: 'https://login.example/home', tab: { id: 7, url: 'https://login.example/home' } };
  assert.deepEqual(await ok(bg, { type: 'pending.get' }, noFrame), { pending: null, mode: null });
  await rejected(bg, { type: 'neverSave.add', host: 'login.example' }, noFrame, 'bg_site_not_allowed');
});

test('記下帳密的回答裡沒有帳密，iframe 不能用這個問到剛登入的密碼', async () => {
  const bg = loadBackground();
  const first = await ok(bg, { type: 'pending.set', username: 'alice', password: 'Test-Only-pass', submitUrl: 'https://login.example/signin' }, page('https://login.example/signin'));
  const frame = await ok(bg, { type: 'pending.set', username: 'alice' }, SAME_FRAME);
  assert.deepEqual([first, frame], [true, true]);
});

test('同一台主機換了通訊協定或連接埠，暫存不見了：按「儲存」要拒絕，存著的密碼不變', async () => {
  for (const url of ['https://login.example:8443/home', 'http://login.example/home']) {
    for (const how of ['過期', '被只有帳號的登入換掉']) {
      const bg = loadBackground();
      await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-old' } }, OPTIONS);
      await loggedIn(bg);
      const asker = page(url);
      if (how === '過期') bg.chrome.storage.session.data['pending:7'].at = Date.now() - 121 * 1000;
      else await ok(bg, { type: 'pending.set', username: 'alice' }, asker);
      await rejected(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice' } }, asker, 'bg_site_not_allowed');
      await rejected(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'bob', password: '' } }, asker, 'bg_site_not_allowed');
      assert.deepEqual(await savedPasswords(bg), [['login.example', 'alice', 'Test-Only-old']], url + ' ' + how);
    }
  }
});

test('網頁存帳號時只收網站、帳號、密碼，備註不能被清掉', async () => {
  for (const sender of [SAME_TOP, OTHER_TOP]) {
    const bg = loadBackground();
    await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-old', note: 'Test-Only note' } }, OPTIONS);
    await loggedIn(bg);
    await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-typed', note: '' } }, sender);
    const [entry] = await ok(bg, { type: 'entries.all' }, OPTIONS);
    assert.equal(entry.note, 'Test-Only note', sender.url);
  }
});

test('離開登入頁：不同來源的最上層網頁猜登入頁的路徑也丟不掉', async () => {
  const bg = loadBackground();
  await loggedIn(bg);
  assert.equal(await ok(bg, { type: 'pending.clear', page: 'https://login.example/signin' }, OTHER_TOP), false);
  assert.equal((await ok(bg, { type: 'pending.get' }, SAME_TOP)).pending.username, 'alice');
});

test('網頁存完的回答：只有新增或更新、網站、來源、帳號，更新有歷史和備註的帳號也一樣', async () => {
  const bg = loadBackground();
  await loggedIn(bg);
  const added = await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice' } }, OTHER_TOP);
  assert.deepEqual(added, { action: 'added', entry: { host: 'login.example', origin: 'https://login.example', username: 'alice' } });
  await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-v2', note: 'Test-Only note' } }, OPTIONS);
  const updated = await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-v3' } }, SAME_TOP);
  assert.deepEqual(updated, { action: 'updated', entry: { host: 'login.example', origin: 'https://login.example', username: 'alice' } });
  const [entry] = await ok(bg, { type: 'entries.all' }, OPTIONS);
  assert.ok(entry.history.length > 0 && entry.note === 'Test-Only note', '歷史和備註要真的存在，上面的比對才有意義');
});

test('不同來源的網頁問到：已存過同帳號是更新，沒有帳號的改密碼表單回那一組的帳號，存下去更新同一筆', async () => {
  const bg = loadBackground();
  await ok(bg, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-old' } }, OPTIONS);
  await loggedIn(bg);
  const got = await ok(bg, { type: 'pending.get' }, OTHER_TOP);
  assert.deepEqual([got.mode, got.existingUsername], ['update', 'alice']);

  const bg2 = loadBackground();
  await ok(bg2, { type: 'entries.save', entry: { host: 'login.example', username: 'alice', password: 'Test-Only-old' } }, OPTIONS);
  await ok(bg2, { type: 'pending.set', password: 'Test-Only-pass', submitUrl: 'https://login.example/change' }, page('https://login.example/change'));
  const noName = await ok(bg2, { type: 'pending.get' }, OTHER_TOP);
  assert.deepEqual([noName.mode, noName.existingUsername, noName.pending.username], ['update', 'alice', undefined]);
  await ok(bg2, { type: 'entries.save', entry: { host: 'login.example', username: noName.existingUsername } }, OTHER_TOP);
  assert.deepEqual(await savedPasswords(bg2), [['login.example', 'alice', 'Test-Only-pass']]);
});

// ---- 網頁上畫面的語言和色系：content.js 讀不到 storage.local，用訊息問 ----

test('display.current：網頁拿得到指定的語言、翻譯和色系，鎖住時也可以', async () => {
  const bg = loadBackground();
  await bg.settle();
  assert.deepEqual(await ok(bg, { type: 'display.current' }, EVIL), { locale: null, messages: null });
  bg.pk().locale.localeMessages = async (locale) => ({ from: { message: locale } });
  await bg.chrome.storage.local.set({ uiLanguage: 'ja', uiTheme: 'dark', settings: { lock: { enabled: true, mode: 'password' } }, vaultKeyLock: { mode: 'password' } });
  assert.deepEqual(await ok(bg, { type: 'display.current' }, EVIL), { locale: 'ja', messages: { from: { message: 'ja' } }, theme: 'dark' });
});

test('換語言或色系時通知每個分頁，改別的設定不通知', async () => {
  const bg = loadBackground();
  await bg.settle();
  const sent = [];
  bg.chrome.tabs.query = async () => [{ id: 7 }, { id: 8 }];
  bg.chrome.tabs.sendMessage = async (id, msg) => {
    sent.push(id + ' ' + msg.type);
    // 沒有 content.js 的分頁會失敗，不能影響其他分頁
    if (id === 7) throw new Error('Receiving end does not exist');
  };
  const changed = async (changes, area = 'local') => {
    sent.length = 0;
    for (const fn of bg.chrome.storage.onChanged.listeners) fn(changes, area);
    await bg.settle();
    return sent.filter((x) => x.endsWith('displayChanged'));
  };
  assert.deepEqual(await changed({ uiTheme: { newValue: 'dark' } }), ['7 displayChanged', '8 displayChanged']);
  assert.deepEqual(await changed({ uiLanguage: { oldValue: 'ja' } }), ['7 displayChanged', '8 displayChanged']);
  assert.deepEqual(await changed({ settings: { newValue: {} } }), []);
  assert.deepEqual(await changed({ uiTheme: { newValue: 'dark' } }, 'session'), []);
});
