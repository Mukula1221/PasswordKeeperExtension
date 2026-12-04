// 暫存剛登入的帳密：兩段式登入的合併規則，以及加密的保護方式鎖著時不留下帳密。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS, page } = require('./load-background');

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

// 把「寫暫存」卡住，模擬電腦慢。回傳放行的函式
function holdPendingWrites(bg) {
  const real = bg.chrome.storage.session.set;
  let open;
  const gate = new Promise((r) => (open = r));
  bg.chrome.storage.session.set = async (items) => {
    if (Object.keys(items).some((k) => k.startsWith('pending:'))) await gate;
    return real.call(bg.chrome.storage.session, items);
  };
  return open;
}

test('帳密還在存，登入後的網頁就來問：等存完才回答', async () => {
  const bg = await fresh();
  const open = holdPendingWrites(bg);
  const setting = bg.send({ type: 'pending.set', username: 'alice', password: 'Test-Only-pass', submitUrl: 'https://a.example.com/login' }, page('https://a.example.com/login'));
  const asking = bg.send({ type: 'pending.get' }, page('https://a.example.com/home'));
  await bg.settle();
  open();
  await setting;
  assert.equal((await asking).data.pending.username, 'alice');
});

test('兩段式登入：第一頁的帳號還在存，第二頁來要帳號清單，等存完才決定填哪一組', async () => {
  const bg = await fresh();
  for (const username of ['alice', 'bob']) {
    await bg.send({ type: 'entries.save', entry: { url: 'https://a.example.com', username, password: 'Test-Only-' + username } }, OPTIONS);
    // 隔開幾毫秒，最近用過的才一定是最後存的 bob。沒等第一頁的帳號存完，就會填成 bob
    await new Promise((r) => setTimeout(r, 5));
  }
  const open = holdPendingWrites(bg);
  const setting = bg.send({ type: 'pending.set', username: 'alice', submitUrl: 'https://a.example.com/step1' }, page('https://a.example.com/step1'));
  const asking = bg.send({ type: 'entries.forHost' }, page('https://a.example.com/step2'));
  await bg.settle();
  open();
  await setting;
  assert.equal((await asking).data.autoFillEntry.username, 'alice');
});

test('過期的暫存拿不到，刪過期的不會刪到剛存進去的', async () => {
  const bg = await fresh();
  await bg.chrome.storage.session.set({ 'pending:7': { host: 'a.example.com', username: 'old', password: 'Test-Only-old', at: Date.now() - 121 * 1000 } });
  // 第一次刪的動作慢一點。讀取沒有排隊的話，刪除會落在新的存進去之後
  const realRemove = bg.chrome.storage.session.remove;
  let slow = true;
  bg.chrome.storage.session.remove = async (keys) => {
    if (slow) {
      slow = false;
      await new Promise((r) => setTimeout(r, 100));
    }
    return realRemove.call(bg.chrome.storage.session, keys);
  };
  const [expired] = await Promise.all([bg.run('getPending(7)'), bg.run(`setPending(7, ${site('a.example.com', { username: 'new', password: 'Test-Only-new' })})`)]);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(expired, null);
  assert.equal(bg.chrome.storage.session.data['pending:7'].username, 'new');
});

test('符合條件才丟掉，丟掉之後馬上來問也問不到', async () => {
  const bg = await fresh();
  await bg.run(`setPending(7, ${site('a.example.com', { username: 'u', password: 'Test-Only-pass', submitUrl: 'https://a.example.com/login' })})`);
  assert.equal(await bg.run(`clearPendingIf(7, (p) => p.submitUrl === 'https://a.example.com/other')`), false);
  assert.equal((await bg.run('getPending(7)')).username, 'u');
  const [cleared, after] = await Promise.all([bg.run(`clearPendingIf(7, (p) => p.submitUrl === 'https://a.example.com/login')`), bg.run('getPending(7)')]);
  assert.equal(cleared, true);
  assert.equal(after, null);
  assert.equal(await bg.run('clearPendingIf(7, () => true)'), false, '沒有暫存時回傳 false');
});

test('兩個分頁同時登入不同的網站，各記各的', async () => {
  const bg = await fresh();
  const open = holdPendingWrites(bg);
  const work = [7, 9].map((tab) => {
    const at = (p) => page('https://site' + tab + '.example.com/' + p, tab);
    return [bg.send({ type: 'pending.set', username: 'user' + tab, password: 'Test-Only-' + tab }, at('login')), bg.send({ type: 'pending.get' }, at('home'))];
  });
  await bg.settle();
  open();
  for (const [i, tab] of [7, 9].entries()) {
    await work[i][0];
    const { pending } = (await work[i][1]).data;
    assert.deepEqual([pending.host, pending.username], ['site' + tab + '.example.com', 'user' + tab]);
  }
});
