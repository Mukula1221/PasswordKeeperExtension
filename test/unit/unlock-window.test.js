// 解鎖視窗：網頁上的鎖定提示和小視窗都請背景程式開，同時只能有一個。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, POPUP, page } = require('./load-background');

const SITE = page('https://example.com/login');

async function lockedBackground() {
  const bg = loadBackground();
  await bg.settle();
  // 自訂密碼加密、記憶體裡沒有金鑰，就是鎖著
  await bg.run(`setSettings({ lock: { enabled: true, mode: 'password' } })`);
  return bg;
}

// 網頁也能叫，所以回覆只說有沒有開，連視窗的編號都不給
async function openFrom(bg, sender) {
  assert.deepEqual(await bg.send({ type: 'lock.openWindow' }, sender), { ok: true, data: true });
}

const opened = (bg) => [...bg.chrome.windows.open.values()];

test('鎖著時網頁叫得到，開的是獨立的解鎖視窗', async () => {
  const bg = await lockedBackground();
  await openFrom(bg, SITE);
  assert.deepEqual(opened(bg), [{ url: bg.chrome.runtime.getURL('src/unlock/unlock.html'), type: 'popup', width: 460, height: 300, focused: true }]);
});

test('已經開著就還原、拉到最前面，不再開一個，小視窗叫的也一樣', async () => {
  const bg = await lockedBackground();
  await openFrom(bg, SITE);
  await openFrom(bg, SITE);
  await openFrom(bg, POPUP);
  assert.equal(opened(bg).length, 1);
  // 只給 focused 的話，被最小化的視窗不會動
  assert.deepEqual(bg.chrome.windows.updates, [
    { id: 1, state: 'normal', focused: true },
    { id: 1, state: 'normal', focused: true },
  ]);
});

test('同時叫兩次只開一個', async () => {
  const bg = await lockedBackground();
  await Promise.all([openFrom(bg, SITE), openFrom(bg, POPUP)]);
  assert.equal(opened(bg).length, 1);
});

test('視窗關掉之後再叫，重新開一個，之後記得的是新的', async () => {
  const bg = await lockedBackground();
  await openFrom(bg, SITE);
  bg.chrome.windows.open.delete(1);
  await openFrom(bg, SITE);
  assert.deepEqual([...bg.chrome.windows.open.keys()], [2]);
  await openFrom(bg, SITE);
  assert.deepEqual(bg.chrome.windows.updates.map((u) => u.id), [2]);
});

test('背景程式被瀏覽器重開過，還記得開著的視窗', async () => {
  const before = await lockedBackground();
  await openFrom(before, SITE);
  const { local, session } = before.chrome.storage;
  const after = loadBackground({ local: local.data, session: session.data });
  after.chrome.windows = before.chrome.windows;
  await after.settle();
  await openFrom(after, SITE);
  assert.equal(opened(after).length, 1);
});

test('沒鎖就不開，回 false 讓網頁知道不用驗證', async () => {
  const bg = loadBackground();
  await bg.settle();
  assert.deepEqual(await bg.send({ type: 'lock.openWindow' }, SITE), { ok: true, data: false });
  assert.deepEqual(opened(bg), []);
});
