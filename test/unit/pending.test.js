// 暫存剛登入的帳密：兩段式登入的合併規則，以及加密的保護方式鎖著時不留下帳密。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./load-background');

async function fresh() {
  const bg = loadBackground();
  await bg.settle();
  return bg;
}
const site = (host, extra) => JSON.stringify({ host, origin: 'https://' + host, ...extra });
const pendingKeys = (bg) => Object.keys(bg.chrome.storage.session.data).filter((k) => k.startsWith('pending:'));

test('前一筆已經有密碼，換到同主網域的另一個網站，密碼不會帶過去', async () => {
  const bg = await fresh();
  await bg.run(`setPending(7, ${site('victim.github.io', { username: 'victim', password: 'Test-Only-victim' })})`);
  const merged = await bg.run(`setPending(7, ${site('evil.github.io', { username: 'evil' })})`);
  assert.equal(merged.host, 'evil.github.io');
  assert.equal(merged.username, 'evil');
  assert.equal(merged.password, undefined);
});

test('兩段式登入：帳號在 login 子網域、密碼在 auth 子網域，照常合併', async () => {
  const bg = await fresh();
  await bg.run(`setPending(7, ${site('login.example.com', { username: 'alice' })})`);
  const merged = await bg.run(`setPending(7, ${site('auth.example.com', { password: 'Test-Only-pass' })})`);
  assert.equal(merged.host, 'auth.example.com');
  assert.equal(merged.username, 'alice');
  assert.equal(merged.password, 'Test-Only-pass');
});

test('主機名稱一樣時，帳號和密碼都合併', async () => {
  const bg = await fresh();
  await bg.run(`setPending(7, ${site('a.example.com', { username: 'alice' })})`);
  const merged = await bg.run(`setPending(7, ${site('a.example.com', { password: 'Test-Only-pass' })})`);
  assert.equal(merged.username, 'alice');
  assert.equal(merged.password, 'Test-Only-pass');
});

test('主網域不同時不合併', async () => {
  const bg = await fresh();
  await bg.run(`setPending(7, ${site('login.example.com', { username: 'alice' })})`);
  const merged = await bg.run(`setPending(7, ${site('other.example.net', { password: 'Test-Only-pass' })})`);
  assert.equal(merged.username, undefined);
});

test('加密的保護方式鎖著時，不存新的暫存', async () => {
  const bg = await fresh();
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'password' } }, vaultKeyLock: { mode: 'password' } });
  // storage.session 沒有 vaultKey，加密的保護方式就算鎖著
  assert.equal(await bg.run(`setPending(7, ${site('a.example.com', { username: 'u', password: 'Test-Only-pass' })})`), null);
  assert.deepEqual(pendingKeys(bg), []);
});

test('只鎖畫面鎖著時，照舊暫存', async () => {
  const bg = await fresh();
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true } } });
  await bg.chrome.storage.session.set({ locked: true });
  const merged = await bg.run(`setPending(7, ${site('a.example.com', { username: 'u', password: 'Test-Only-pass' })})`);
  assert.equal(merged.password, 'Test-Only-pass');
});

test('clearAllPending 只清暫存的帳密，其他記憶體資料不動', async () => {
  const bg = await fresh();
  await bg.chrome.storage.session.set({ 'pending:7': { host: 'a.example.com', at: Date.now() }, 'pending:9': { host: 'b.example.com', at: Date.now() }, clickGuard: { 7: {} } });
  await bg.run('clearAllPending()');
  assert.deepEqual(pendingKeys(bg), []);
  assert.ok(bg.chrome.storage.session.data.clickGuard);
});

test('暫存和清除同時進來，清除之後不會留下暫存', async () => {
  const bg = await fresh();
  await Promise.all([bg.run(`setPending(7, ${site('a.example.com', { username: 'u', password: 'Test-Only-pass' })})`), bg.run('clearAllPending()')]);
  assert.deepEqual(pendingKeys(bg), []);
});
