// 每次寫入都要把整包帳號重新加密，沒有東西要改的時候不能寫。帳號幾千筆時，自動填入和打開管理頁才不會慢。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS } = require('./load-background');

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

async function ok(bg, msg) {
  const res = await bg.send(msg, OPTIONS);
  assert.equal(res.ok, true, msg.type + ' 應該成功，結果：' + JSON.stringify(res));
  return res.data;
}

// 同一個網站兩個帳號，a 比 b 晚用。minutesAgo 是 a 幾分鐘前用過的
async function twoAccounts(minutesAgo) {
  const bg = loadBackground();
  await bg.settle();
  const save = async (username) => (await ok(bg, { type: 'entries.save', entry: { url: 'https://example.com', username, password: 'pw-' + username } })).entry.id;
  const [a, b] = [await save('a'), await save('b')];
  const now = Date.now();
  await bg.run(`modifyEntries((list) => { list.find((e) => e.id === '${a}').lastUsedAt = ${now - minutesAgo * MINUTE}; list.find((e) => e.id === '${b}').lastUsedAt = ${now - (minutesAgo + 1) * MINUTE}; })`);
  return { bg, a, b };
}

const stored = (bg) => bg.chrome.storage.local.data.vault.data;
const usedAt = async (bg, id) => (await ok(bg, { type: 'entries.all' })).find((e) => e.id === id).lastUsedAt;
const firstOn = async (bg) => (await ok(bg, { type: 'entries.forHost', host: 'example.com' })).entries[0].id;

test('剛用過、又排在最前面的帳號再用一次，不重寫', async () => {
  const { bg, a } = await twoAccounts(1);
  const before = stored(bg);
  await ok(bg, { type: 'entries.touch', id: a });
  assert.equal(stored(bg), before);
});

test('超過 5 分鐘再用，時間要更新', async () => {
  const { bg, a } = await twoAccounts(6);
  await ok(bg, { type: 'entries.touch', id: a });
  assert.ok(Date.now() - (await usedAt(bg, a)) < MINUTE);
});

test('兩個帳號輪流用，排最前面的一直是剛用的那個', async () => {
  const { bg, a, b } = await twoAccounts(1);
  await ok(bg, { type: 'entries.touch', id: b });
  assert.equal(await firstOn(bg), b);
  // 同時送出，後送的算後用
  await new Promise((resolve) => setTimeout(resolve, 5));
  await Promise.all([ok(bg, { type: 'entries.touch', id: a }), ok(bg, { type: 'entries.touch', id: b })]);
  assert.ok((await usedAt(bg, b)) >= (await usedAt(bg, a)));
});

test('找不到的帳號不重寫', async () => {
  const { bg } = await twoAccounts(6);
  const before = stored(bg);
  await ok(bg, { type: 'entries.touch', id: 'nope' });
  assert.equal(stored(bg), before);
});

test('列回收桶：沒有過期的不重寫，有過期的照樣清掉', async () => {
  const { bg, a, b } = await twoAccounts(1);
  await ok(bg, { type: 'entries.deleteMany', ids: [a, b] });
  const before = stored(bg);
  assert.equal((await ok(bg, { type: 'trash.list' })).length, 2);
  assert.equal(stored(bg), before);

  await bg.run(`modifyVault((vault) => { vault.trash.find((e) => e.id === '${a}').deletedAt = ${Date.now() - 31 * DAY}; })`);
  assert.deepEqual((await ok(bg, { type: 'trash.list' })).map((e) => e.id), [b]);
  // 直接看存的東西，不能只是列的時候濾掉
  assert.deepEqual((await bg.run('loadVault()')).trash.map((e) => e.id).join(), b);
});

// 鎖住時的自動備份只能用事先準備好的內容。準備失敗過的話，之後沒寫入密碼庫也要補做，不然會一直失敗或存到舊的
async function encryptedWithBackup() {
  const { bg, a } = await twoAccounts(1);
  bg.pk().backup.BACKUP_ITERATIONS = 1000;
  await ok(bg, { type: 'autoBackup.set', password: 'Test-Only-backup' });
  await ok(bg, { type: 'lock.setMode', mode: 'password', setup: { password: 'Test-Only-master' } });
  // 換保護方式時會排進佇列準備一次，等它做完
  await bg.run('refreshAutoBackupReadyLater()');
  return { bg, a, ready: () => bg.chrome.storage.local.data.autoBackupReady };
}

// 回傳的函式把失敗解除
function breakPreparing(bg) {
  const { backup } = bg.pk();
  const original = backup.exportAutoBackup;
  backup.exportAutoBackup = async () => {
    throw new Error('unit test: cannot prepare');
  };
  return () => {
    backup.exportAutoBackup = original;
  };
}

for (const [name, msg] of [['列回收桶', () => ({ type: 'trash.list' })], ['再用一次剛用過的帳號', (id) => ({ type: 'entries.touch', id })]]) {
  test(`鎖住用的備份內容：${name}不寫入密碼庫，內容不見或過時會補做，沒過時不重做`, async () => {
    const { bg, a, ready } = await encryptedWithBackup();
    assert.equal(ready().count, 2);

    const same = ready().content;
    const vault = stored(bg);
    await ok(bg, msg(a));
    assert.equal(ready().content, same, '沒過時不重做');

    await bg.chrome.storage.local.remove('autoBackupReady');
    await ok(bg, msg(a));
    assert.equal(ready()?.count, 2, '不見了要補做');
    assert.equal(stored(bg), vault, '密碼庫不重寫');

    const repair = breakPreparing(bg);
    await ok(bg, { type: 'entries.save', entry: { url: 'https://other.example', username: 'c', password: 'pw-c' } });
    assert.equal(ready().count, 2, '準備失敗，留著舊的');
    repair();
    await ok(bg, msg(a));
    assert.equal(ready().count, 3, '過時了要補做');
  });
}
