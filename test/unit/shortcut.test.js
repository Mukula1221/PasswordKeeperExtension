// 快捷鍵填入（預設 Ctrl+Shift+L）：什麼時候把帳密送進網頁，什麼時候不送。
// 讀帳號的中間剛好鎖上的情形在 lock.test.js。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./load-background');

// 在 url 這個分頁按快捷鍵。sent 是送進網頁的訊息種類，popups 是打開小視窗的次數
async function press({ url = 'https://a.example/login', saved = 'https://a.example', command = 'fill-login', incognito = false, locked = false, options } = {}) {
  const bg = loadBackground(options);
  await bg.settle();
  if (saved) {
    const res = await bg.send({ type: 'entries.save', entry: { url: saved, username: 'u', password: 'Test-Only-pass' } }, bg.OPTIONS);
    assert.ok(res.ok, res.error);
  }
  if (locked) {
    await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'screen' } } });
    await bg.chrome.storage.session.set({ locked: true });
  }
  const sent = [];
  let popups = 0;
  bg.chrome.tabs.query = async () => [{ id: 7, url, incognito }];
  bg.chrome.tabs.sendMessage = async (id, msg) => {
    sent.push(msg.type);
    return { ok: true, error: null };
  };
  bg.chrome.action.openPopup = async () => {
    popups++;
  };
  const [listener] = bg.chrome.commands.onCommand.listeners;
  await listener(command);
  return { sent, popups };
}

test('有存帳號的網站：把帳密送進網頁', async () => {
  assert.deepEqual(await press(), { sent: ['fill'], popups: 0 });
});

test('鎖著時：打開小視窗讓使用者解鎖，不送帳密', async () => {
  assert.deepEqual(await press({ locked: true }), { sent: [], popups: 1 });
});

test('網頁沒加密、帳號是在 https 存的：不直接填，請使用者從清單選', async () => {
  assert.deepEqual(await press({ url: 'http://a.example/login' }), { sent: ['fillBlocked'], popups: 0 });
  assert.deepEqual(await press({ url: 'http://a.example/login', saved: 'http://a.example' }), { sent: ['fill'], popups: 0 }, '本來就存在 http 的照常填');
});

test('沒存帳號的網站、瀏覽器自己的頁面、別的快捷鍵：什麼都不做', async () => {
  for (const [what, options] of [
    ['沒存帳號', { saved: null }],
    ['別的網站', { url: 'https://b.example/login' }],
    ['瀏覽器自己的頁面', { url: 'edge://settings/' }],
    ['別的快捷鍵', { command: 'something-else' }],
  ]) {
    assert.deepEqual(await press(options), { sent: [], popups: 0 }, what);
  }
});

test('Firefox 的私密分頁不填，Edge、Chrome 照常', async () => {
  assert.deepEqual(await press({ incognito: true, options: { origin: 'moz-extension://unit-test' } }), { sent: [], popups: 0 });
  assert.deepEqual(await press({ incognito: true }), { sent: ['fill'], popups: 0 });
});
