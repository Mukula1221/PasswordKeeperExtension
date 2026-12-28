// 工具鎖定：加密的保護方式鎖上時，記憶體裡不能留著金鑰和暫存的帳密，也要通知開著的頁面。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS } = require('./load-background');

// 32 個 0 的 AES 金鑰，只給測試用
const KEY = Buffer.alloc(32).toString('base64');
const session = (bg) => bg.chrome.storage.session.data;
const ENTRY = `{ id: 'w1', host: 'a.example.com', origin: 'https://a.example.com', username: 'u', password: 'Test-Only-pass' }`;

async function encryptedUnlocked() {
  const bg = loadBackground();
  await bg.settle();
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'password' } }, vaultKeyLock: { mode: 'password' } });
  await bg.chrome.storage.session.set({ vaultKey: KEY, locked: false });
  return bg;
}

// 記下背景程式送給頁面和分頁的通知
function capture(bg, tabIds) {
  const pages = [];
  const tabs = [];
  bg.chrome.runtime.sendMessage = async (msg) => {
    if (msg && msg.type === 'lockChanged') pages.push(JSON.parse(JSON.stringify(msg)));
  };
  bg.chrome.tabs.query = async () => tabIds.map((id) => ({ id }));
  bg.chrome.tabs.sendMessage = async (id, msg) => {
    if (msg && msg.type === 'locked') tabs.push(id);
  };
  return { pages, tabs };
}

test('加密的保護方式鎖上時，記憶體裡的金鑰要清掉', async () => {
  const bg = await encryptedUnlocked();
  await bg.run('setLocked(true)');
  assert.equal('vaultKey' in session(bg), false);
  assert.equal(session(bg).locked, true);
});

test('鎖上之後把 locked 改回 false，還是鎖著', async () => {
  const bg = await encryptedUnlocked();
  await bg.run('setLocked(true)');
  await bg.chrome.storage.session.set({ locked: false });
  assert.equal(await bg.run('isLocked()'), true);
});

// 讓寫入卡在 mutator 裡：假 storage 只走 microtask，不卡住的話看不出「先寫完才清金鑰」的順序
const openGate = (bg, name) => bg.run(`(() => { let open; globalThis.${name} = new Promise((r) => { open = r; }); return open; })()`);

test('鎖上時正在寫的帳號資料要先寫完，才清金鑰', async () => {
  const bg = await encryptedUnlocked();
  const open = await openGate(bg, '__gate');
  const write = bg.run(`modifyEntries(async (list) => { await globalThis.__gate; list.push(${ENTRY}); })`);
  const lock = bg.run('setLocked(true)');
  await bg.settle();
  assert.equal(session(bg).vaultKey, KEY, '寫入還沒做完，金鑰不能先刪');
  open();
  await write;
  await lock;
  assert.ok(bg.chrome.storage.local.data.vault, '帳號資料要寫進去');
  assert.equal('vaultKey' in session(bg), false);
});

test('鎖上時正在寫的設定要先寫完，才清金鑰', async () => {
  const bg = await encryptedUnlocked();
  const open = await openGate(bg, '__gate2');
  const write = bg.run(`updateSettings(async () => { await globalThis.__gate2; return { neverSave: ['b.example.com'] }; })`);
  const lock = bg.run('setLocked(true)');
  await bg.settle();
  assert.equal(session(bg).vaultKey, KEY, '設定還沒寫完，金鑰不能先刪');
  open();
  await write;
  await lock;
  assert.deepEqual(bg.chrome.storage.local.data.settings.neverSave, ['b.example.com']);
  assert.equal('vaultKey' in session(bg), false);
});

test('刪金鑰失敗時，錯誤要印出來、往外拋，頁面和分頁照樣通知，帳號資料的寫入佇列不能卡住', async () => {
  const bg = await encryptedUnlocked();
  const realRemove = bg.chrome.storage.session.remove;
  bg.chrome.storage.session.remove = (keys) => (keys === 'vaultKey' ? Promise.reject(new Error('remove failed')) : realRemove.call(bg.chrome.storage.session, keys));
  const sent = capture(bg, [1, 2]);
  const logged = [];
  const realError = console.error;
  console.error = (...args) => logged.push(args);
  try {
    await assert.rejects(bg.run('setLocked(true)'), /remove failed/);
  } finally {
    console.error = realError;
  }
  assert.ok(logged.some((args) => String(args[0]).includes('鎖定時刪除金鑰失敗')), '要印出錯誤');
  assert.deepEqual(sent.pages, [{ type: 'lockChanged', locked: true, encrypted: true }], '開著的管理頁和小視窗要收到鎖上的通知');
  assert.deepEqual(sent.tabs, [1, 2], '每個分頁都要收到 locked');
  bg.chrome.storage.session.remove = realRemove;
  await bg.chrome.storage.session.set({ locked: false });
  await bg.run(`modifyEntries((list) => { list.push(${ENTRY}); })`);
  assert.ok(bg.chrome.storage.local.data.vault, '後面的寫入還能執行');
});

test('鎖上後馬上解鎖，排在後面的清除不能刪掉新放回去的金鑰', async () => {
  const bg = await encryptedUnlocked();
  const write = bg.run(`modifyEntries((list) => { list.push(${ENTRY}); })`);
  const lock = bg.run('setLocked(true)');
  // 模擬使用者馬上解鎖：解鎖會放回金鑰，再把 locked 改成 false
  await bg.chrome.storage.session.set({ vaultKey: KEY, locked: false });
  await write;
  await lock;
  assert.equal(session(bg).vaultKey, KEY);
});

test('加密的保護方式鎖上時，清掉全部暫存的帳密，通知頁面，也廣播給每個分頁', async () => {
  const bg = await encryptedUnlocked();
  await bg.chrome.storage.session.set({ 'pending:7': { host: 'a.example.com', at: Date.now() }, clickGuard: { 7: {} } });
  const sent = capture(bg, [1, 2]);
  await bg.run('setLocked(true)');
  assert.equal('pending:7' in session(bg), false);
  assert.ok(session(bg).clickGuard);
  assert.deepEqual(sent.pages, [{ type: 'lockChanged', locked: true, encrypted: true }]);
  assert.deepEqual(sent.tabs, [1, 2]);
});

test('只鎖畫面鎖上時，暫存的帳密留著，通知帶 encrypted: false，不廣播 locked', async () => {
  const bg = loadBackground();
  await bg.settle();
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true } }, webauthn: { id: 'x' } });
  await bg.chrome.storage.session.set({ 'pending:7': { host: 'a.example.com', at: Date.now() } });
  const sent = capture(bg, [1, 2]);
  await bg.run('setLocked(true)');
  assert.ok(session(bg)['pending:7']);
  assert.deepEqual(sent.pages, [{ type: 'lockChanged', locked: true, encrypted: false }]);
  assert.deepEqual(sent.tabs, []);
});

const MASTER = 'Test-Only-master';

// 自訂密碼加密、鎖得上也解得開的背景程式。疊代次數用 1000，測試才不會跑太久
async function withMasterPassword() {
  const bg = await encryptedUnlocked();
  const password = await bg.run(`wrapWithPassword(${JSON.stringify(MASTER)}, ${JSON.stringify(KEY)}, 1000)`);
  await bg.chrome.storage.local.set({ vaultKeyLock: { mode: 'password', password } });
  return bg;
}

// 停在刪金鑰之前，回傳放行的函式。解鎖和刪金鑰沒有排隊的話，金鑰會在停住的時候放回去，放行之後就被刪掉
function holdKeyRemoval(bg) {
  const real = bg.chrome.storage.session.remove;
  let open;
  const gate = new Promise((r) => (open = r));
  bg.chrome.storage.session.remove = async (keys) => {
    if (keys === 'vaultKey') await gate;
    return real.call(bg.chrome.storage.session, keys);
  };
  return open;
}

test('鎖上正在刪金鑰時打自訂密碼解鎖，最後是解開的，金鑰還在', async () => {
  const bg = await withMasterPassword();
  const open = holdKeyRemoval(bg);
  const lock = bg.run('setLocked(true)');
  await bg.settle();
  const unlock = bg.send({ type: 'lock.unlockPassword', password: MASTER }, OPTIONS);
  await bg.settle();
  open();
  const res = await unlock;
  await lock;
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(session(bg).vaultKey, KEY);
  assert.equal(await bg.run('isLocked()'), false);
});

test('系統驗證加密：金鑰還在記憶體時解鎖，最後一樣解得開', async () => {
  const bg = await encryptedUnlocked();
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'hello' } }, vaultKeyLock: { mode: 'hello', hello: {} } });
  const open = holdKeyRemoval(bg);
  const lock = bg.run('setLocked(true)');
  await bg.settle();
  const unlock = bg.run(`unlockWithHello('')`);
  await bg.settle();
  open();
  await unlock;
  await lock;
  assert.equal(session(bg).vaultKey, KEY);
  assert.equal(await bg.run('isLocked()'), false);
});

test('解鎖寫不進記憶體時，錯誤回給畫面，後面的寫入照常', async () => {
  const bg = await withMasterPassword();
  await bg.run('setLocked(true)');
  const realSet = bg.chrome.storage.session.set;
  bg.chrome.storage.session.set = (items) => ('vaultKey' in items ? Promise.reject(new Error('session is full')) : realSet.call(bg.chrome.storage.session, items));
  // 訊息處理會把失敗印到 console.error，這裡接住，測試輸出才乾淨
  const realError = console.error;
  console.error = () => {};
  let res;
  try {
    res = await bg.send({ type: 'lock.unlockPassword', password: MASTER }, OPTIONS);
  } finally {
    console.error = realError;
  }
  assert.equal(res.ok, false);
  assert.match(res.error, /session is full/);
  bg.chrome.storage.session.set = realSet;
  await bg.chrome.storage.session.set({ vaultKey: KEY, locked: false });
  await bg.run(`modifyEntries((list) => { list.push(${ENTRY}); })`);
  assert.ok(bg.chrome.storage.local.data.vault, '後面的寫入還能執行');
});

test('閒置或鎖螢幕：開了工具鎖定就鎖上，沒開就不鎖，回來操作也不鎖', async () => {
  for (const [enabled, state, want] of [[true, 'idle', true], [true, 'locked', true], [true, 'active', false], [false, 'idle', false]]) {
    const bg = loadBackground();
    await bg.settle();
    await bg.chrome.storage.local.set({ settings: { lock: { enabled } }, webauthn: { id: 'x' } });
    await bg.chrome.storage.session.set({ locked: false });
    await bg.chrome.idle.onStateChanged.listeners[0](state);
    assert.equal(session(bg).locked, want, JSON.stringify([enabled, state]));
  }
});

test('瀏覽器重開：開了工具鎖定、也勾了「重開就鎖」才鎖', async () => {
  for (const [enabled, onStartup, want] of [[true, true, true], [true, false, undefined], [false, true, undefined]]) {
    const bg = loadBackground({ local: { settings: { lock: { enabled, onStartup } }, webauthn: { id: 'x' } } });
    await bg.settle();
    for (const started of bg.chrome.runtime.onStartup.listeners) await started();
    assert.equal(session(bg).locked, want, JSON.stringify([enabled, onStartup]));
  }
});

test('閒置幾分鐘鎖上：改了就請瀏覽器照新的時間通知，亂填的用 10 分鐘，太短太長的拉回範圍', async () => {
  const bg = loadBackground();
  await bg.settle();
  const { IDLE_MINUTES_MAX } = bg.pk().limits;
  for (const [typed, minutes] of [[5, 5], ['30', 30], ['abc', 10], [-3, 1], [IDLE_MINUTES_MAX + 1, IDLE_MINUTES_MAX]]) {
    const res = await bg.send({ type: 'lock.settings', idleMinutes: typed }, OPTIONS);
    await bg.settle();
    assert.equal(res.data.idleMinutes, minutes, String(typed));
    assert.equal(bg.chrome.idle.intervals.at(-1), minutes * 60, String(typed));
  }
  const res = await bg.send({ type: 'lock.settings', onStartup: false }, OPTIONS);
  assert.deepEqual([res.data.onStartup, res.data.idleMinutes], [false, IDLE_MINUTES_MAX], '沒帶到的不動');
});

test('測試可以換掉處理閒置的函式，換掉之後收到閒置也不鎖', async () => {
  const bg = loadBackground();
  await bg.settle();
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true } }, webauthn: { id: 'x' } });
  await bg.chrome.storage.session.set({ locked: false });
  bg.pk().lock.handleIdleState = async () => {};
  await bg.chrome.idle.onStateChanged.listeners[0]('idle');
  assert.equal(session(bg).locked, false);
});

// 停在算自訂密碼那一步，回傳放行的函式
function holdCalculation(bg) {
  const { crypto } = bg.run('globalThis');
  const { subtle } = crypto;
  let open;
  const gate = new Promise((r) => (open = r));
  const deriveKey = (...args) => gate.then(() => subtle.deriveKey(...args));
  crypto.subtle = new Proxy(subtle, { get: (target, name) => (name === 'deriveKey' ? deriveKey : target[name]) });
  return open;
}

for (const calculating of [true, false]) {
  test(`解鎖途中又鎖上（${calculating ? '還在算自訂密碼' : '算完了、排在還沒寫完的帳號後面'}），以鎖上為準，解鎖失敗也不通知頁面解鎖`, async () => {
    const bg = await withMasterPassword();
    const open = await openGate(bg, '__gate3');
    const write = bg.run(`modifyEntries(async (list) => { await globalThis.__gate3; list.push(${ENTRY}); })`);
    const sent = capture(bg, [1]);
    const finish = calculating ? holdCalculation(bg) : () => {};
    const unlock = bg.send({ type: 'lock.unlockPassword', password: MASTER }, OPTIONS);
    await bg.settle();
    const lock = bg.run('setLocked(true)');
    finish();
    await bg.settle();
    open();
    const [res] = await Promise.all([unlock, lock, write]);
    assert.equal(res.ok, false, JSON.stringify(res));
    assert.equal(res.locked, true);
    assert.equal(await bg.run('isLocked()'), true);
    assert.equal('vaultKey' in session(bg), false);
    assert.deepEqual(sent.pages, [{ type: 'lockChanged', locked: true, encrypted: true }]);
  });
}

// 系統驗證通過之後，背景程式還要核對簽章。duringCheck 是核對的中間發生的事
async function unlockByHello(duringCheck) {
  const bg = await encryptedUnlocked();
  const prf = Buffer.alloc(32, 9).toString('base64url');
  const hello = await bg.run(`wrapWithPrf(b64urlToBytes('${prf}'), '${KEY}')`);
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'hello' } }, vaultKeyLock: { mode: 'hello', hello } });
  await bg.run('setLocked(true)');
  const sent = capture(bg, [1]);
  bg.pk().webauthn.verifyAssertion = async () => {
    await duringCheck(bg);
  };
  const res = await bg.send({ type: 'webauthn.unlock', prf }, OPTIONS);
  return { bg, sent, res };
}

test('系統驗證解鎖：核對完就解開', async () => {
  const { bg, res } = await unlockByHello(() => {});
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(session(bg).vaultKey, KEY);
  assert.equal(await bg.run('isLocked()'), false);
});

test('系統驗證解鎖：核對的中間又鎖上，以鎖上為準，也不通知頁面解鎖', async () => {
  const { bg, sent, res } = await unlockByHello((bg) => bg.run('setLocked(true)'));
  assert.equal(res.ok, false, JSON.stringify(res));
  assert.equal(res.locked, true);
  assert.equal(await bg.run('isLocked()'), true);
  assert.equal('vaultKey' in session(bg), false);
  assert.deepEqual(sent.pages, [{ type: 'lockChanged', locked: true, encrypted: true }]);
});

test('系統驗證：亂數填成物件內建的名字，不能當成我們發的', async () => {
  const bg = loadBackground();
  await bg.chrome.storage.local.set({ webauthn: { id: 'x', alg: -7, publicKey: '' } });
  const clientData = { type: 'webauthn.get', origin: 'chrome-extension://unittestextensionid', challenge: 'toString' };
  const res = await bg.send({ type: 'webauthn.unlock', id: 'x', clientDataJSON: Buffer.from(JSON.stringify(clientData)).toString('base64url') }, OPTIONS);
  assert.equal(res.error, bg.text('bg_webauthn_expired'));
});

// 準備好可以換保護方式的背景程式，from 是原本的
async function readyToChange(from) {
  const bg = from === 'password' ? await withMasterPassword() : await encryptedUnlocked();
  if (from === 'screen') {
    await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'screen' } }, webauthn: { id: 'x' } });
    await bg.chrome.storage.local.remove('vaultKeyLock');
    await bg.chrome.storage.session.remove('vaultKey');
  }
  await bg.chrome.storage.local.set({ autoBackupKey: { publicKey: 'x', wrappedKey: {} } });
  // 自動備份的內容跟這裡要測的無關
  bg.pk().backup.exportAutoBackup = async () => ({ content: 'x', count: 0 });
  bg.pk().backup.BACKUP_ITERATIONS = 1000;
  await bg.run(`modifyEntries((list) => { list.push(${ENTRY}); })`);
  await bg.chrome.storage.session.set({ 'pending:7': { host: 'a.example.com', at: Date.now() } });
  return bg;
}

const changeTo = (bg, mode) => bg.send({ type: 'lock.setMode', mode, proof: { password: MASTER }, setup: { password: 'Test-Only-master-2' } }, OPTIONS);

// 換保護方式的最後幾毫秒鎖上：寫設定的那一刻。to 是要換成的
async function lockWhileChanging(from, to) {
  const bg = await readyToChange(from);
  const sent = capture(bg, [1, 2]);
  const { settings } = bg.pk();
  const realUpdate = settings.updateSettings;
  let lock = null;
  settings.updateSettings = (change) => {
    if (!lock) lock = bg.run('setLocked(true)');
    return realUpdate(change);
  };
  const res = await changeTo(bg, to);
  assert.ok(lock, '寫設定的時候要鎖上，不然這個測試沒測到東西');
  await lock;
  return { bg, res, sent };
}

test('從只鎖畫面換成加密的中間鎖上：開著的網頁也收到通知，才會清掉填好的密碼', async () => {
  const { sent } = await lockWhileChanging('screen', 'password');
  assert.deepEqual(sent.tabs, [1, 2]);
});

test('換保護方式的要求剛通過「有沒有鎖」的檢查就鎖上：不換，維持鎖著', async () => {
  const bg = await readyToChange('screen');
  const { session: area } = bg.chrome.storage;
  const realGet = area.get;
  let lock = null;
  area.get = async (keys) => {
    const value = await realGet.call(area, keys);
    if (!lock && [].concat(keys).includes('locked')) lock = bg.run('setLocked(true)');
    return value;
  };
  const res = await changeTo(bg, 'password');
  await lock;
  assert.equal(res.ok, false, JSON.stringify(res));
  assert.equal(await bg.run('isLocked()'), true);
});

test('鎖上的途中背景程式被關掉：醒來時補刪金鑰和暫存的帳密', async () => {
  const local = { settings: { lock: { enabled: true, mode: 'password' } }, vaultKeyLock: { mode: 'password' } };
  const pending = { 'pending:7': { host: 'a.example.com', password: 'Test-Only-pass', at: Date.now() } };
  const bg = loadBackground({ local, session: { locked: true, vaultKey: KEY, ...pending } });
  await bg.settle();
  assert.equal('vaultKey' in session(bg), false);
  assert.equal('pending:7' in session(bg), false);

  // 沒鎖的時候醒來，什麼都不能刪
  const awake = loadBackground({ local, session: { locked: false, vaultKey: KEY, ...pending } });
  await awake.settle();
  assert.equal(session(awake).vaultKey, KEY);
  assert.equal('pending:7' in session(awake), true);
});

for (const from of ['password', 'screen']) {
  test(`換保護方式（${from} 換成自訂密碼）的中間鎖上：換得成，最後是鎖著、記憶體沒有金鑰，用新的自訂密碼解得開`, async () => {
    const { bg, res } = await lockWhileChanging(from, 'password');
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.data.locked, true);
    assert.equal(session(bg).locked, true);
    assert.equal('vaultKey' in session(bg), false);
    assert.equal('pending:7' in session(bg), false, '暫存的帳密也要清掉');
    assert.equal((await bg.send({ type: 'entries.all' }, OPTIONS)).locked, true);
    assert.equal((await bg.send({ type: 'lock.unlockPassword', password: 'Test-Only-master-2' }, OPTIONS)).ok, true);
    assert.equal((await bg.send({ type: 'entries.all' }, OPTIONS)).data.length, 1);
  });
}

test('換保護方式換成「關閉」的中間鎖上：最後沒有鎖', async () => {
  const { bg, res } = await lockWhileChanging('password', 'off');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(session(bg).locked, false);
  assert.equal(await bg.run('isLocked()'), false);
  assert.equal((await bg.send({ type: 'entries.all' }, OPTIONS)).data.length, 1);
});

// 快捷鍵填入：按下快捷鍵，背景程式讀帳號，再把帳密送到目前的分頁
async function pressShortcut(lockDuringRead) {
  const bg = await encryptedUnlocked();
  const sent = [];
  bg.chrome.tabs.query = async () => [{ id: 7, url: 'https://a.example.com/login', incognito: false }];
  bg.chrome.tabs.sendMessage = async (id, msg) => {
    // 鎖上時背景程式也會通知分頁，只記帳密有沒有送出去
    if (msg.type !== 'locked') sent.push(msg.type);
  };
  const entry = { id: 'w1', host: 'a.example.com', origin: 'https://a.example.com', username: 'u', password: 'Test-Only-pass', createdAt: 1, updatedAt: 1, lastUsedAt: 1 };
  const { vault } = bg.pk();
  vault.loadEntries = async () => {
    const list = [entry];
    if (lockDuringRead) await bg.run('setLocked(true)');
    return list;
  };
  const [listener] = bg.chrome.commands.onCommand.listeners;
  await listener('fill-login');
  return sent;
}

test('快捷鍵填入：沒鎖時照常把帳密送到網頁', async () => {
  assert.deepEqual(await pressShortcut(false), ['fill']);
});

test('快捷鍵填入：讀帳號的中間鎖上，不把帳密送到網頁', async () => {
  assert.deepEqual(await pressShortcut(true), []);
});
