// 匯入 CSV 和備份檔：檔案可能是別人給的，內容要檢查過才存。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS } = require('./load-background');

const PASSWORD = 'Test-Only-backup';

async function fresh() {
  const bg = loadBackground();
  await bg.settle();
  // 疊代次數用 1000，測試才不會跑太久
  bg.pk().backup.BACKUP_ITERATIONS = 1000;
  return bg;
}

const importRows = async (bg, rows) => (await bg.send({ type: 'entries.import', rows }, OPTIONS)).data;
const row = (extra) => ({ host: 'bank.example', origin: 'https://bank.example', username: 'u', password: 'Test-Only-pass', ...extra });

// 用 body 做一個打得開的備份檔，kdf 是要改掉的欄位
async function backupFile(bg, body, kdf = {}) {
  const salt = Buffer.alloc(16).toString('base64');
  const sealed = await bg.run(`deriveKey(${JSON.stringify(PASSWORD)}, b64ToBytes(${JSON.stringify(salt)}), 1000).then((key) => encrypt(key, ${JSON.stringify(JSON.stringify(body))}))`);
  return JSON.stringify({ format: 'pk-backup', version: 1, kdf: { salt, iterations: 1000, ...kdf }, iv: sealed.iv, data: sealed.data });
}
const importBackup = (bg, content) => bg.send({ type: 'backup.import', password: PASSWORD, content }, OPTIONS);

test('匯入：網址跟網站對不上時，改成那個網站自己的網址', async () => {
  const bg = await fresh();
  await importRows(bg, [row({ origin: 'https://evil.example' }), row({ username: 'v', origin: 'javascript:alert(1)' }), row({ username: 'w', origin: 'http://bank.example:8080' })]);
  const origins = (await bg.run('loadEntries()')).map((e) => e.origin);
  assert.deepEqual([...origins], ['https://bank.example', 'https://bank.example', 'http://bank.example:8080']);
});

test('匯入：網站名稱不是單純的主機名稱，不收', async () => {
  const bg = await fresh();
  const stats = await importRows(bg, ['bank.example@evil.example', 'evil.example/bank.example', 'bank.example:8443', 'bank example'].map((host) => row({ host, origin: '' })));
  assert.equal(stats.invalid, 4, JSON.stringify(stats));
  assert.equal((await bg.run('loadEntries()')).length, 0);
});

// Chrome 匯出的檔案裡，手機 App 的密碼是 android:// 開頭
test('匯入：手機 App 的密碼不收，不會變成叫 android 的網站；沒寫 https 的網址照收', async () => {
  const bg = await fresh();
  const stats = await importRows(bg, ['android://abc123==@com.example.app/', 'ftp://files.example', 'a.example/login'].map((url) => ({ url, username: 'u', password: 'Test-Only-pass' })));
  assert.deepEqual([stats.added, stats.invalid], [1, 2], JSON.stringify(stats));
  assert.deepEqual([...(await bg.run('loadEntries()'))].map((e) => e.origin), ['https://a.example']);
});

test('匯入：IP、IPv6、只有一段的內部主機、中文網域照常收', async () => {
  const bg = await fresh();
  const urls = ['http://192.168.1.1', 'http://[fe80::1]:8080', 'http://nas', 'https://my_host.example', 'https://台灣.example'];
  const stats = await importRows(bg, urls.map((url) => ({ url, username: 'u', password: 'Test-Only-pass' })));
  assert.equal(stats.added, urls.length, JSON.stringify(stats));
});

test('匯入備份檔：時間、舊密碼、永遠不問的網站，格式不對的不收', async () => {
  const bg = await fresh();
  const now = Date.now();
  const entry = row({
    history: [null, { password: 5 }, { password: 'Test-Only-old', changedAt: 'yesterday' }, { password: 'Test-Only-older', changedAt: 1000 }],
    createdAt: 'abc',
    updatedAt: 2000,
    lastUsedAt: now + 1e12,
    passwordChangedAt: -5,
  });
  const res = await importBackup(bg, await backupFile(bg, { entries: [entry], neverSave: ['ok.example', 7, null, { a: 1 }] }));
  assert.equal(res.ok, true, JSON.stringify(res));
  const [saved] = JSON.parse(JSON.stringify(await bg.run('loadEntries()')));
  assert.deepEqual(saved.history.map((h) => h.password), ['Test-Only-old', 'Test-Only-older']);
  for (const time of [saved.createdAt, saved.passwordChangedAt, saved.history[0].changedAt]) assert.ok(time >= now && time <= Date.now(), '壞掉的時間要用現在：' + time);
  assert.deepEqual([saved.updatedAt, saved.history[1].changedAt, saved.lastUsedAt], [2000, 1000, 0], '好的照用，還沒到的時間當作沒用過');
  assert.deepEqual([...(await bg.run('getSettings()')).neverSave], ['ok.example']);
});

test('匯入備份檔：疊代次數大得離譜的不收，不會卡在那裡算', async () => {
  const bg = await fresh();
  const res = await importBackup(bg, await backupFile(bg, { entries: [row()] }, { iterations: 20 * 1000 * 1000 }));
  assert.equal(res.error, bg.text('bg_not_backup_file'));
});
