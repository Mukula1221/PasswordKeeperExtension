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

test('鎖上時正在寫的帳號資料要先寫完，才清金鑰', async () => {
  const bg = await encryptedUnlocked();
  const write = bg.run(`modifyEntries((list) => { list.push(${ENTRY}); })`);
  const lock = bg.run('setLocked(true)');
  await write;
  await lock;
  assert.ok(bg.chrome.storage.local.data.vault, '帳號資料要寫進去');
  assert.equal('vaultKey' in session(bg), false);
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
