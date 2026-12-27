// 瀏覽器的帳密視窗：只回答使用者自己開的頁面，和同一個網站自己發的請求。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS } = require('./load-background');

const HOST = 'nas.example.com';
// [說明, 瀏覽器給的 details, 要不要回答]
const CASES = [
  ['網址列直接開', { type: 'main_frame', method: 'GET' }, true],
  ['從別的網站點連結', { type: 'main_frame', method: 'GET', initiator: 'https://portal.example.com' }, true],
  ['別的網站用表單 POST', { type: 'main_frame', method: 'POST', initiator: 'https://portal.example.com' }, false],
  ['設備自己的登入表單 POST，連接埠不同也算同一個網站', { type: 'main_frame', method: 'POST', initiator: 'http://nas.example.com:8080' }, true],
  ['看不出是誰的 POST', { type: 'main_frame', method: 'POST' }, false],
  ['別的網站的 iframe', { type: 'sub_frame', method: 'GET', initiator: 'https://portal.example.com' }, false],
  ['別的網站的 fetch', { type: 'xmlhttprequest', method: 'GET', initiator: 'https://portal.example.com' }, false],
  ['設備自己的 fetch', { type: 'xmlhttprequest', method: 'GET', initiator: 'http://nas.example.com' }, true],
  ['沙箱 iframe 發的', { type: 'xmlhttprequest', method: 'GET', initiator: 'null' }, false],
  ['看不出是誰的圖片', { type: 'image', method: 'GET' }, false],
  ['Firefox：從別的網站點連結', { type: 'main_frame', method: 'GET', originUrl: 'https://portal.example.com/home' }, true],
  ['Firefox：別的網站的 iframe', { type: 'sub_frame', method: 'GET', originUrl: 'https://portal.example.com/home' }, false],
  ['Firefox：設備自己的 fetch', { type: 'xmlhttprequest', method: 'GET', originUrl: 'http://nas.example.com/ui/' }, true],
];

test('帳密視窗：照請求的類型和發起者決定要不要回答', async () => {
  const bg = loadBackground();
  await bg.settle();
  for (const [label, details, expected] of CASES) {
    assert.equal(bg.run(`authRequestAllowed(${JSON.stringify(details)}, ${JSON.stringify(HOST)})`), expected, label);
  }
});

test('帳密視窗：IPv6 位址的設備自己發的請求照常回答', async () => {
  const bg = loadBackground();
  await bg.settle();
  const details = JSON.stringify({ type: 'xmlhttprequest', method: 'GET', initiator: 'http://[fd00::1]:8080' });
  assert.equal(bg.run(`authRequestAllowed(${details}, '[fd00::1]')`), true);
  assert.equal(bg.run(`authRequestAllowed(${details}, 'fd00::1')`), true);
});

test('帳密視窗：別的網站框進來的請求，就算存了帳號也不回答', async () => {
  const bg = loadBackground();
  await bg.settle();
  const saved = await bg.send({ type: 'entries.save', entry: { url: 'http://nas.example.com', username: 'admin', password: 'Test-Only-nas' } }, OPTIONS);
  assert.ok(saved.ok, JSON.stringify(saved));
  const [listener] = bg.chrome.webRequest.onAuthRequired.listeners;
  const answer = (details) => new Promise((resolve) => listener(details, (r) => resolve(JSON.parse(JSON.stringify(r)))));
  const base = { url: 'http://nas.example.com/reboot', challenger: { host: HOST, port: 80 }, isProxy: false };
  assert.deepEqual(await answer({ ...base, requestId: '1', type: 'sub_frame', method: 'GET', initiator: 'https://portal.example.com' }), {});
  const direct = await answer({ ...base, requestId: '2', type: 'main_frame', method: 'GET' });
  assert.equal(direct.authCredentials.username, 'admin');
});

test('帳密視窗：總開關或這個網站的自動填入關掉，就讓視窗照常跳', async () => {
  for (const [what, msg, answered] of [
    ['都開著', { type: 'settings.set', patch: { autoFill: true } }, true],
    ['總開關關掉', { type: 'settings.set', patch: { autoFill: false } }, false],
    ['這個網站關掉', { type: 'autoFill.setSite', host: HOST, enabled: false }, false],
    ['別的網站關掉', { type: 'autoFill.setSite', host: 'other.example.com', enabled: false }, true],
  ]) {
    const bg = loadBackground();
    await bg.settle();
    await bg.send({ type: 'entries.save', entry: { url: 'http://' + HOST, username: 'admin', password: 'Test-Only-nas' } }, OPTIONS);
    const res = await bg.send(msg, OPTIONS);
    assert.ok(res.ok, res.error);
    const [listener] = bg.chrome.webRequest.onAuthRequired.listeners;
    const reply = await new Promise((resolve) => listener({ url: 'http://' + HOST + '/', challenger: { host: HOST }, requestId: '1', type: 'main_frame', method: 'GET' }, resolve));
    assert.equal(!!reply.authCredentials, answered, what);
  }
});
