// 第一次安裝時打開引導頁：什麼時候開、什麼時候不開。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS } = require('./load-background');

const MASTER = 'Test-Only-master';

// 裝好的背景程式，opened 是 tabs.create 開過的網址
async function fresh(options) {
  const bg = loadBackground(options);
  const opened = [];
  bg.chrome.tabs.create = async ({ url }) => (opened.push(url), { id: 99, url });
  await bg.settle();
  const installed = async (reason) => {
    for (const listener of bg.chrome.runtime.onInstalled.listeners) listener({ reason });
    // 讀帳號要解密，不是排一次就跑得完
    await new Promise((resolve) => setTimeout(resolve, 200));
    return opened;
  };
  return { bg, installed };
}
const saveBackupPassword = (bg) => bg.send({ type: 'autoBackup.set', password: 'Test-Only-backup', enabled: true }, OPTIONS);

test('第一次安裝：打開引導頁，只開一次', async () => {
  const { installed } = await fresh();
  const opened = await installed('install');
  assert.equal(opened.length, 1);
  assert.match(opened[0], /\/src\/welcome\/welcome\.html$/);
});

test('更新版本、瀏覽器更新：不開', async () => {
  for (const reason of ['update', 'chrome_update']) {
    const { installed } = await fresh();
    assert.deepEqual(await installed(reason), [], reason);
  }
});

test('已經有帳號：不開', async () => {
  const { bg, installed } = await fresh();
  const saved = await bg.send({ type: 'entries.save', entry: { url: 'https://a.example', username: 'alice', password: 'Test-Only-1' } }, OPTIONS);
  assert.ok(saved.ok, saved.error);
  assert.deepEqual(await installed('install'), []);
});

test('已經設過備份密碼：不開', async () => {
  const { bg, installed } = await fresh();
  assert.ok((await saveBackupPassword(bg)).ok);
  assert.deepEqual(await installed('install'), []);
});

test('已經選過加密，而且鎖著：不開，也不能丟錯誤', async () => {
  const { bg, installed } = await fresh();
  assert.ok((await saveBackupPassword(bg)).ok);
  const set = await bg.send({ type: 'lock.setMode', mode: 'password', setup: { password: MASTER } }, OPTIONS);
  assert.ok(set.ok, set.error);
  await bg.run('setLocked(true)');
  assert.deepEqual(await installed('install'), []);
  assert.equal(await bg.run('openIfNew()'), false);
});

test('Firefox 設成永遠使用私密瀏覽，小管家不能用：不開', async () => {
  const { installed } = await fresh({ origin: 'moz-extension://unit-test', alwaysPrivate: true });
  assert.deepEqual(await installed('install'), []);
  const normal = await fresh({ origin: 'moz-extension://unit-test' });
  assert.equal((await normal.installed('install')).length, 1, '一般的 Firefox 要開');
});
