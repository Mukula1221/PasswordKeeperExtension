// 小視窗和快捷鍵的「填入」：帳密先只給最外層的網頁，沒填到密碼才讓同網站的 iframe 拿一次性代號來領。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS, POPUP, page } = require('./load-background');

const SITE = 'https://www.example.com/login';
const SAME_SITE_FRAME = page('https://login.example.com/form', 7, 3);
const OTHER_SITE_FRAME = page('https://ads.example.net/x', 7, 4);
const PASSWORD = 'Test-Only-pass';

// answers：最外層怎麼回，onOffer：iframe 收到代號時做什麼
async function setUp({ top = { ok: true, error: null }, onOffer = async () => undefined, url = SITE } = {}) {
  const bg = loadBackground();
  await bg.settle();
  const sent = [];
  const tab = { id: 7, url, incognito: false };
  bg.chrome.tabs.get = async (id) => {
    assert.equal(id, 7);
    return { ...tab };
  };
  bg.chrome.tabs.sendMessage = async (id, msg, options) => {
    if (msg.type !== 'fill' && msg.type !== 'fillOffer') return undefined;
    sent.push({ id, msg: structuredClone(msg), options: options && structuredClone(options) });
    if (msg.type === 'fillOffer') return onOffer(msg.token, bg);
    if (top instanceof Error) throw top;
    return top;
  };
  const saved = await bg.send({ type: 'entries.save', entry: { host: 'www.example.com', origin: 'https://www.example.com', username: 'u', password: PASSWORD } }, OPTIONS);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const [entry] = await bg.run('loadEntries()');
  return { bg, sent, tab, fill: (what = { id: entry.id }) => bg.send({ type: 'fill.page', tabId: 7, ...what }, POPUP) };
}

const claim = (bg, token, sender) => bg.send({ type: 'fill.claim', token }, sender);

test('填入：最外層填到密碼就結束，只送給最外層', async () => {
  const { sent, fill } = await setUp();
  assert.equal((await fill()).ok, true);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].options, { frameId: 0 });
  assert.equal(sent[0].msg.entry.password, PASSWORD);
  assert.equal('note' in sent[0].msg.entry, false, '只給填入要用的欄位');
});

test('填入：最外層沒有登入框，同網站的 iframe 拿代號領得到，給每個 iframe 的訊息裡沒有帳密', async () => {
  const claimed = [];
  const { sent, fill } = await setUp({
    top: { ok: false, error: 'no fields' },
    onOffer: async (token, bg) => {
      // 別的網站先來領，被拒絕之後同網站的還領得到
      claimed.push(await claim(bg, token, OTHER_SITE_FRAME), await claim(bg, token, SAME_SITE_FRAME));
      return { ok: true, error: null };
    },
  });
  assert.equal((await fill()).ok, true);
  assert.deepEqual(Object.keys(sent[1].msg).sort(), ['token', 'type']);
  assert.equal(claimed[0].ok, false);
  assert.equal(claimed[0].data, undefined);
  assert.equal(claimed[1].ok, true);
  assert.equal(claimed[1].data.entry.password, PASSWORD);
});

test('填入：共用網域底下別人的 iframe 領不到', async () => {
  let stolen = null;
  const { bg, tab, fill } = await setUp({
    url: 'https://victim.azurewebsites.net/',
    top: { ok: false, error: 'no fields' },
    onOffer: async (token, bg2) => {
      stolen = await claim(bg2, token, page('https://evil.azurewebsites.net/ad', 7, 3));
    },
  });
  const saved = await bg.send({ type: 'entries.save', entry: { host: 'victim.azurewebsites.net', origin: tab.url, username: 'v', password: PASSWORD } }, OPTIONS);
  assert.equal((await fill({ id: saved.data.entry.id })).ok, false);
  assert.equal(stolen.ok, false, JSON.stringify(stolen));
  assert.equal(stolen.data, undefined);
});

test('填入：最外層只填到帳號，也問同網站的 iframe；iframe 沒回應時照樣算成功', async () => {
  const { sent, fill } = await setUp({ top: { ok: true, error: null, noPassword: true } });
  assert.equal((await fill()).ok, true);
  assert.deepEqual(sent.map((x) => x.msg.type), ['fill', 'fillOffer']);
});

test('填入：哪裡都沒有登入框，說明原因', async () => {
  const { fill } = await setUp({ top: { ok: false, error: 'no fields' } });
  const res = await fill();
  assert.equal(res.ok, false);
  assert.equal(res.error, 'no fields');
});

test('填入：代號不對、別的分頁、過期、鎖上之後都領不到', async () => {
  let token = '';
  const { bg, fill } = await setUp({
    top: { ok: false, error: 'no fields' },
    onOffer: async (value) => {
      token = value;
    },
  });
  await fill();
  const refused = async (value, sender, reason) => {
    const res = await claim(bg, value, sender);
    assert.equal(res.ok, false, reason);
    assert.equal(res.data, undefined, reason);
  };
  await refused('x' + token, SAME_SITE_FRAME, '代號不對');
  await refused(undefined, SAME_SITE_FRAME, '沒帶代號');
  await refused(token, page('https://login.example.com/form', 8, 3), '別的分頁');
  await refused(token, page('https://example.com.evil.example/form', 7, 3), '名字很像的網站');
  assert.equal((await claim(bg, token, SAME_SITE_FRAME)).ok, true, '還沒過期時領得到');

  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'screen' } } });
  await bg.run('setLocked(true)');
  await refused(token, SAME_SITE_FRAME, '鎖上之後');
  await bg.run('setLocked(false)');

  // 背景程式跑在自己的環境裡，要改那裡的時鐘
  bg.run('(() => { const now = Date.now; Date.now = () => now() + 2500; })()');
  await refused(token, SAME_SITE_FRAME, '過期');
});

test('填入：沒有人按過「填入」，網頁自己來領也領不到', async () => {
  const { bg } = await setUp();
  for (const token of [undefined, null, '']) assert.equal((await claim(bg, token, SAME_SITE_FRAME)).ok, false);
});

test('填入：分頁已經換到別的網站，什麼都不送', async () => {
  const { bg, sent, tab, fill } = await setUp();
  tab.url = 'https://evil.example/';
  const res = await fill();
  assert.equal(res.ok, false);
  assert.equal(res.error, bg.text('bg_site_not_allowed'));
  assert.deepEqual(sent, []);
});

test('填入：分頁裡沒有小管家的程式，請使用者重新整理', async () => {
  const { bg, fill } = await setUp({ top: new Error('Could not establish connection. Receiving end does not exist.') });
  assert.equal((await fill()).error, bg.text('pop_page_not_ready'));
});

test('填入：網頁裡的程式不能叫背景程式填入', async () => {
  const { bg, sent } = await setUp();
  const [entry] = await bg.run('loadEntries()');
  const res = await bg.send({ type: 'fill.page', tabId: 7, id: entry.id }, page(SITE));
  assert.equal(res.ok, false);
  assert.deepEqual(sent, []);
});

test('填入產生的密碼：走同一條路，別的網站的 iframe 領不到', async () => {
  let claims = null;
  const { sent, fill } = await setUp({
    top: { ok: false, error: 'no fields' },
    onOffer: async (token, bg) => {
      claims = [await claim(bg, token, OTHER_SITE_FRAME), await claim(bg, token, SAME_SITE_FRAME)];
      return { ok: true, error: null };
    },
  });
  assert.equal((await fill({ generatedPassword: 'Test-Only-made-1' })).ok, true);
  assert.deepEqual(sent[0].msg, { type: 'fill', generatedPassword: 'Test-Only-made-1' });
  assert.equal(claims[0].ok, false);
  assert.deepEqual(claims[1].data, { generatedPassword: 'Test-Only-made-1' });
});
