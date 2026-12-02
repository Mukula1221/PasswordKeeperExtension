// 工具鎖定：加密的保護方式鎖上時，記憶體裡不能留著金鑰和暫存的帳密，也要通知開著的頁面。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./load-background');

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
