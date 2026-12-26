// 登入時選了下拉選單才出現的欄位（例如論壇的安全提問和答案）：跟著帳號存、要不要問、備份檔帶回來時的檢查。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS, page } = require('./load-background');

const EXTRA = { select: 'questionid', value: '1', label: '母親的名字', field: 'answer', answer: 'Test-Only-answer' };
const SITE = 'https://forum.example';
const login = (extra) => ({ type: 'pending.set', host: 'forum.example', origin: SITE, username: 'alice', password: 'Test-Only-pass', submitUrl: SITE + '/login', ...extra });

async function fresh() {
  const bg = loadBackground();
  await bg.settle();
  return bg;
}
const entries = (bg) => bg.run('loadEntries()');
const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
const ask = async (bg) => plain((await bg.send({ type: 'pending.get' }, page(SITE + '/home'))).data);
const savedAs = (bg, extra, more) => bg.send({ type: 'entries.save', entry: { url: SITE, username: 'alice', password: 'Test-Only-pass', ...(extra ? { extra } : {}), ...more } }, OPTIONS);

test('登入時帶著選單和答案，存帳號時一起存，答案不交給來問的網頁', async () => {
  const bg = await fresh();
  await bg.send(login({ extra: EXTRA }), page(SITE + '/login'));
  const decision = await ask(bg);
  assert.equal(decision.mode, 'new');
  assert.equal(decision.withExtra, true);
  assert.ok(!JSON.stringify(decision).includes(EXTRA.answer), JSON.stringify(decision));
  await bg.send({ type: 'entries.save', entry: { host: 'forum.example', username: 'alice', password: 'Test-Only-pass' } }, page(SITE + '/home'));
  assert.deepEqual(plain((await entries(bg))[0].extra), EXTRA);
});

test('網頁自己送來的選單和答案不收，只存背景程式記著的', async () => {
  const bg = await fresh();
  await bg.send(login(), page(SITE + '/login'));
  await bg.send({ type: 'entries.save', entry: { host: 'forum.example', username: 'alice', password: 'Test-Only-pass', extra: EXTRA } }, page(SITE + '/home'));
  assert.equal((await entries(bg))[0].extra, undefined);
});

test('密碼一樣、答案是新的，要問；存好之後再用同一個答案登入，不問', async () => {
  const bg = await fresh();
  await savedAs(bg);
  await bg.send(login({ extra: EXTRA }), page(SITE + '/login'));
  const decision = await ask(bg);
  assert.equal(decision.mode, 'update');
  assert.equal(decision.onlyExtra, true);
  await bg.send({ type: 'entries.save', id: decision.existingId, entry: { host: 'forum.example', username: 'alice', password: 'Test-Only-pass' } }, page(SITE + '/home'));
  const [saved] = await entries(bg);
  assert.deepEqual(plain(saved.extra), EXTRA);
  assert.equal(saved.history.length, 0, '密碼沒換，不能多一筆舊密碼');
  await bg.send({ type: 'pending.clear' }, page(SITE + '/home'));
  await bg.send(login({ extra: EXTRA }), page(SITE + '/login'));
  assert.equal((await ask(bg)).pending, null);
});

test('這次登入沒選選單，存著的答案留著，也不問', async () => {
  const bg = await fresh();
  await savedAs(bg, EXTRA);
  await bg.send(login(), page(SITE + '/login'));
  assert.equal((await ask(bg)).pending, null);
  assert.deepEqual(plain((await entries(bg))[0].extra), EXTRA);
});

test('先選了選單登入一次，又改成不選再登入，不留前一次的答案', async () => {
  const bg = await fresh();
  await bg.send(login({ extra: EXTRA }), page(SITE + '/login'));
  await bg.send(login({ password: 'Test-Only-next' }), page(SITE + '/login'));
  assert.equal((await ask(bg)).withExtra, false);
});

test('內容不完整、不是文字、太長的不收', async () => {
  const bg = await fresh();
  const bad = [{ ...EXTRA, answer: '' }, { ...EXTRA, select: '' }, { ...EXTRA, field: 5 }, { ...EXTRA, value: null }, { ...EXTRA, answer: 'x'.repeat(1001) }, 'answer', []];
  for (const extra of bad) {
    await savedAs(bg, extra);
    assert.equal((await entries(bg))[0].extra, undefined, JSON.stringify(extra).slice(0, 80));
  }
  await savedAs(bg, { ...EXTRA, evil: 'x' });
  assert.deepEqual(plain((await entries(bg))[0].extra), EXTRA, '多的欄位要拿掉');
});

test('改備註、改密碼時，選單和答案留著', async () => {
  const bg = await fresh();
  await savedAs(bg, EXTRA);
  const [{ id }] = await entries(bg);
  await bg.send({ type: 'entries.save', id, entry: { url: SITE, username: 'alice', password: 'Test-Only-new', note: '備註' } }, OPTIONS);
  assert.deepEqual(plain((await entries(bg))[0].extra), EXTRA);
});

test('管理頁可以只移除選單和答案，網頁不能', async () => {
  const bg = await fresh();
  await savedAs(bg, EXTRA);
  const [{ id }] = await entries(bg);
  assert.equal((await bg.send({ type: 'entries.removeExtra', id }, page(SITE + '/home'))).ok, false);
  assert.equal((await bg.send({ type: 'entries.removeExtra', id }, OPTIONS)).ok, true);
  const [saved] = await entries(bg);
  assert.equal(saved.extra, undefined);
  assert.equal(saved.password, 'Test-Only-pass');
});

test('填入時網頁拿得到選單和答案，沒有的帳號不多一個欄位', async () => {
  const bg = await fresh();
  await savedAs(bg, EXTRA);
  await savedAs(bg, null, { username: 'bob' });
  const { data } = await bg.send({ type: 'entries.forHost' }, page(SITE + '/login'));
  assert.deepEqual(plain(data.entries.find((e) => e.username === 'alice').extra), EXTRA);
  assert.ok(!('extra' in data.entries.find((e) => e.username === 'bob')));
});

test('從備份還原：這邊沒有的補上，這邊比較新的不蓋掉', async () => {
  const bg = await fresh();
  const old = Date.now() - 1000 * 60;
  const row = (extra, updatedAt) => JSON.stringify([{ host: 'forum.example', origin: SITE, username: 'alice', password: 'Test-Only-pass', updatedAt, extra }]);
  const restore = (json) => bg.run(`modifyEntries((entries) => mergeRows(entries, ${json}, { restoring: true }))`);
  await savedAs(bg);
  await restore(row(EXTRA, old));
  assert.deepEqual(plain((await entries(bg))[0].extra), EXTRA, '這邊沒有的補上');
  await restore(row({ ...EXTRA, answer: 'Test-Only-old' }, old));
  assert.deepEqual(plain((await entries(bg))[0].extra), EXTRA, '檔案比較舊，不能蓋掉');
});
