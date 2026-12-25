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
  await bg.run(`setPending(7, ${site('shop.example.com', { username: 'victim', password: 'Test-Only-victim' })})`);
  const merged = await bg.run(`setPending(7, ${site('forum.example.com', { username: 'evil' })})`);
  assert.equal(merged.host, 'forum.example.com');
  assert.equal(merged.username, 'evil');
  assert.equal(merged.password, undefined);
});

test('共用網域底下別人的網站，連第一頁打的帳號也不帶過去', async () => {
  const bg = await fresh();
  await bg.run(`setPending(7, ${site('victim.github.io', { username: 'victim' })})`);
  const merged = await bg.run(`setPending(7, ${site('evil.github.io', { password: 'Test-Only-evil' })})`);
  assert.equal(merged.username, undefined);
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

test('放滿 2 分鐘就清掉，不用等人來問，別的分頁還沒滿的不動', async () => {
  const bg = await fresh();
  const alarms = [];
  bg.chrome.alarms.create = async (name, info) => {
    alarms.push({ name, ...info });
  };
  await bg.run(`setPending(7, ${site('a.example.com', { username: 'u', password: 'Test-Only-pass' })})`);
  assert.equal(alarms.length, 1);
  const [alarm] = alarms;
  assert.ok(alarm.when - Date.now() > 110 * 1000 && alarm.when - Date.now() < 130 * 1000, '要排在大約 2 分鐘後：' + (alarm.when - Date.now()));

  // 時間到了。背景程式跑在自己的環境裡，要改那裡的時鐘
  bg.run('(() => { const now = Date.now; Date.now = () => now() + 125 * 1000; })()');
  await bg.run(`setPending(8, ${site('b.example.com', { username: 'u', password: 'Test-Only-pass' })})`);
  for (const listener of bg.chrome.alarms.onAlarm.listeners) listener({ name: alarm.name });
  await bg.settle();
  assert.deepEqual(pendingKeys(bg), ['pending:8']);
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

test('同一個分頁連續登入兩次，第一組已經存過：丟掉第一組時不能丟到第二組', async () => {
  const bg = await fresh();
  await bg.send({ type: 'entries.save', entry: { url: 'https://a.example.com', username: 'alice', password: 'Test-Only-old' } }, OPTIONS);
  const login = page('https://a.example.com/login');
  const home = page('https://a.example.com/home');
  await bg.send({ type: 'pending.set', username: 'alice', password: 'Test-Only-old' }, login);
  // 背景程式正在查存著的帳號時，第二次登入才到
  const realGet = bg.chrome.storage.local.get;
  let second = null;
  bg.chrome.storage.local.get = async (keys) => {
    if (!second && [].concat(keys).includes('vault')) {
      second = bg.send({ type: 'pending.set', username: 'alice', password: 'Test-Only-new' }, login);
      await second;
    }
    return realGet.call(bg.chrome.storage.local, keys);
  };
  const first = await bg.send({ type: 'pending.get' }, home);
  bg.chrome.storage.local.get = realGet;
  assert.equal(first.data.pending, null);
  const next = await bg.send({ type: 'pending.get' }, home);
  assert.equal(next.data.mode, 'update');
  assert.equal(next.data.pending.password, 'Test-Only-new');
});

test('帳密還在存，登入後跳到的另一個網站就按了「儲存」：等存完才判斷能不能存', async () => {
  const bg = await fresh();
  const open = holdPendingWrites(bg);
  const setting = bg.send({ type: 'pending.set', username: 'alice', password: 'Test-Only-pass', submitUrl: 'https://login.example/signin' }, page('https://login.example/signin'));
  const saving = bg.send({ type: 'entries.save', entry: { host: 'login.example', username: 'alice' } }, page('https://app.other/home'));
  await bg.settle();
  open();
  await setting;
  const res = await saving;
  assert.equal(res.ok, true, JSON.stringify(res));
  const saved = await bg.send({ type: 'entries.all' }, OPTIONS);
  assert.deepEqual(saved.data.map((e) => [e.host, e.password]), [['login.example', 'Test-Only-pass']]);
});

test('同一台主機換了通訊協定或連接埠：前一筆已經有密碼就不帶過去，只有帳號照樣帶', async () => {
  for (const url of ['http://login.example/next', 'https://login.example:8443/next']) {
    const signin = page('https://login.example/signin');
    const done = await fresh();
    await done.send({ type: 'pending.set', username: 'alice', password: 'Test-Only-pass' }, signin);
    await done.send({ type: 'pending.set', username: 'mallory' }, page(url));
    assert.deepEqual((await done.send({ type: 'pending.get' }, page(url))).data, { pending: null, mode: null }, url);
    const twoStep = await fresh();
    await twoStep.send({ type: 'pending.set', username: 'alice' }, signin);
    await twoStep.send({ type: 'pending.set', password: 'Test-Only-pass' }, page(url));
    const { pending } = (await twoStep.send({ type: 'pending.get' }, page(url))).data;
    assert.deepEqual([pending.username, pending.password], ['alice', 'Test-Only-pass'], url);
  }
});

test('永遠不問的網站：丟掉的時候，同一個分頁剛登入的別的網站不能一起丟掉', async () => {
  const bg = await fresh();
  await bg.send({ type: 'neverSave.add', host: 'a.example.com' }, OPTIONS);
  await bg.send({ type: 'pending.set', username: 'alice', password: 'Test-Only-a' }, page('https://a.example.com/login'));
  // 背景程式正在讀設定時，同一個分頁又登入了另一個網站
  const realGet = bg.chrome.storage.local.get;
  let second = null;
  bg.chrome.storage.local.get = async (keys) => {
    if (!second && [].concat(keys).includes('settings')) {
      second = bg.send({ type: 'pending.set', username: 'bob', password: 'Test-Only-b' }, page('https://b.example.org/login'));
      await second;
    }
    return realGet.call(bg.chrome.storage.local, keys);
  };
  const first = await bg.send({ type: 'pending.get' }, page('https://a.example.com/home'));
  bg.chrome.storage.local.get = realGet;
  assert.equal(first.data.pending, null);
  const next = await bg.send({ type: 'pending.get' }, page('https://b.example.org/home'));
  assert.equal(next.data.pending.password, 'Test-Only-b');
});

const loginPage = (tab) => page('https://site' + tab + '.example.com/login', tab);
const login = (bg, tab, username) => bg.send({ type: 'pending.set', username, password: 'Test-Only-' + username, submitUrl: loginPage(tab).url }, loginPage(tab));
// 不用等前面的工作就該有回答的，等超過 2 秒算沒過，不然整個測試會停住
const soon = (promise) => Promise.race([promise, new Promise((_, reject) => setTimeout(reject, 2000, new Error('不應該等前面排著的')))]);

test('一個分頁塞滿，另一個分頁的讀取不用等', async () => {
  const bg = await fresh();
  const open = holdPendingWrites(bg);
  const flood = Array.from({ length: 200 }, (_, i) => login(bg, 7, 'u' + i));
  await bg.settle();
  assert.equal((await soon(bg.send({ type: 'entries.forHost' }, loginPage(9)))).ok, true);
  assert.equal((await soon(bg.send({ type: 'pending.get' }, loginPage(9)))).data.pending, null);
  open();
  await Promise.all(flood);
});

test('同一個分頁最多排 50 個：再來的寫入、讀取、網頁叫的清除都不收，做完之後又收得到', async () => {
  const bg = await fresh();
  const open = holdPendingWrites(bg);
  const first = Array.from({ length: 50 }, (_, i) => login(bg, 7, 'u' + i));
  await bg.settle();
  assert.equal((await soon(login(bg, 7, 'late'))).data, false);
  assert.equal(await soon(bg.run(`setPending(7, ${site('site7.example.com', { username: 'late' })})`)), null);
  assert.equal(await soon(bg.run('getPending(7)')), null);
  for (const left of [{}, { page: loginPage(7).url }]) assert.equal((await soon(bg.send({ type: 'pending.clear', ...left }, loginPage(7)))).data, false, JSON.stringify(left));
  open();
  assert.ok((await Promise.all(first)).every((res) => res.data === true), '前 50 個都要收');
  assert.equal(bg.chrome.storage.session.data['pending:7'].username, 'u49');
  assert.equal((await login(bg, 7, 'again')).data, true);
  assert.equal((await bg.run('getPending(7)')).username, 'again');
});

test('分頁關掉時一定要清，排滿了也一樣', async () => {
  const bg = await fresh();
  const open = holdPendingWrites(bg);
  const first = Array.from({ length: 50 }, (_, i) => login(bg, 7, 'u' + i));
  await bg.settle();
  for (const closed of bg.chrome.tabs.onRemoved.listeners) closed(7);
  open();
  await Promise.all(first);
  await bg.settle();
  assert.deepEqual(pendingKeys(bg), []);
});

test('很多分頁各排一些，鎖上之後一筆都不剩，清到一半才到的寫入也不留', async () => {
  const bg = await fresh();
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'password' } }, vaultKeyLock: { mode: 'password' } });
  await bg.chrome.storage.session.set({ vaultKey: Buffer.alloc(32).toString('base64'), locked: false });
  const open = holdPendingWrites(bg);
  const early = [];
  for (let tab = 1; tab <= 20; tab++) for (const name of ['a', 'b', 'c']) early.push(login(bg, tab, name));
  await bg.settle();
  // 清的時候先看有哪些才刪，卡在這兩步中間
  const realGet = bg.chrome.storage.session.get;
  let looked, goOn;
  const atGap = new Promise((r) => (looked = r));
  const gate = new Promise((r) => (goOn = r));
  bg.chrome.storage.session.get = async (keys) => {
    const found = await realGet.call(bg.chrome.storage.session, keys);
    if (keys === null) {
      looked(Object.keys(found).filter((k) => k.startsWith('pending:')).length);
      await gate;
    }
    return found;
  };
  const lock = bg.run('setLocked(true)');
  await bg.settle();
  open();
  assert.equal(await atGap, 20, '每個分頁排著的都要先寫完才清，不然這個測試沒測到東西');
  const late = [15, 21, 22].map((tab) => login(bg, tab, 'late'));
  await bg.settle();
  goOn();
  await lock;
  await Promise.all(early);
  assert.deepEqual((await Promise.all(late)).map((res) => res.data), [false, false, false]);
  assert.deepEqual(pendingKeys(bg), []);
});

test('鎖上的同一刻離開兩段式登入的第二步：加密的保護方式不留帳號，只鎖畫面照舊留著', async () => {
  for (const [lock, vaultKeyLock, left] of [
    [{ enabled: true, mode: 'password' }, { mode: 'password' }, []],
    [{ enabled: true, mode: 'screen' }, undefined, ['pending:7']],
  ]) {
    const bg = await fresh();
    await bg.chrome.storage.local.set({ settings: { lock }, ...(vaultKeyLock && { vaultKeyLock }) });
    await bg.chrome.storage.session.set({ vaultKey: Buffer.alloc(32).toString('base64'), locked: false });
    await login(bg, 7, 'alice');
    // 離開的訊息在 locked 寫好之後才到，卡在寫回帳號那一步，等清除做完才放行
    const open = holdPendingWrites(bg);
    const realRemove = bg.chrome.storage.session.remove;
    let leaving = null;
    bg.chrome.storage.session.remove = async (keys) => {
      if (!leaving && Array.isArray(keys)) {
        leaving = bg.run("clearPendingIf(7, () => true, true)");
        await bg.settle();
      }
      return realRemove.call(bg.chrome.storage.session, keys);
    };
    await bg.run('setLocked(true)');
    // 只鎖畫面時不清暫存，鎖上之後才離開
    if (!leaving) leaving = bg.run("clearPendingIf(7, () => true, true)");
    await bg.settle();
    open();
    await leaving;
    assert.deepEqual(pendingKeys(bg), left, lock.mode);
    if (left.length) assert.deepEqual([bg.chrome.storage.session.data['pending:7'].username, bg.chrome.storage.session.data['pending:7'].password], ['alice', undefined]);
  }
});

test('沒有工作在排的分頁要從清單拿掉，失敗過的也一樣', async () => {
  const bg = await fresh();
  // 佇列的清單在 pending.js 的閉包裡。從這裡開始，記下用數字當 key 的 Map，分頁編號就是數字
  const lists = bg.run(`(() => {
    const seen = new Set();
    const set = Map.prototype.set;
    Map.prototype.set = function (key, value) {
      if (typeof key === 'number') seen.add(this);
      return set.call(this, key, value);
    };
    return seen;
  })()`);
  for (let tab = 1; tab <= 30; tab++) {
    await login(bg, tab, 'alice');
    await bg.send({ type: 'pending.get' }, loginPage(tab));
  }
  const realSet = bg.chrome.storage.session.set;
  bg.chrome.storage.session.set = () => Promise.reject(new Error('session is full'));
  await assert.rejects(bg.run(`setPending(31, ${site('a.example.com', { username: 'u' })})`), /session is full/);
  bg.chrome.storage.session.set = realSet;
  assert.equal((await login(bg, 31, 'again')).data, true, '失敗一次之後，同一個分頁還收得到');
  await bg.settle();
  assert.ok(lists.size > 0, '沒看到佇列的清單，這個測試沒測到東西');
  assert.deepEqual([...lists].map((list) => list.size), [...lists].map(() => 0));
});
