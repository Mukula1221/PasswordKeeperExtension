// 新增一組已經存過的帳號：要先問，備註不能不見。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS, page } = require('./load-background');

const entries = async (bg) => JSON.parse(JSON.stringify(await bg.run('loadEntries()')));
const OLD = { url: 'https://a.example', username: 'u', password: 'Test-Only-1', note: '重要備註' };

async function seeded() {
  const bg = loadBackground();
  await bg.settle();
  await bg.send({ type: 'entries.save', entry: OLD }, OPTIONS);
  return bg;
}

test('要先問的時候，已經存過就只回報，不改；沒存過的直接新增', async () => {
  const bg = await seeded();
  const again = await bg.send({ type: 'entries.save', ask: true, entry: { ...OLD, url: 'A.example/login', password: 'Test-Only-2', note: '' } }, OPTIONS);
  assert.equal(again.data.action, 'exists');
  assert.equal(again.data.entry.username, 'u');
  const [kept, ...more] = await entries(bg);
  assert.deepEqual([kept.password, kept.note, more.length], ['Test-Only-1', '重要備註', 0]);
  const added = await bg.send({ type: 'entries.save', ask: true, entry: { ...OLD, username: 'v' } }, OPTIONS);
  assert.equal(added.data.action, 'added');
});

test('更新已經存過的：備註空白就留著原本的，有寫就換掉，原本的密碼進舊密碼', async () => {
  for (const [note, want] of [['', '重要備註'], ['新的', '新的']]) {
    const bg = await seeded();
    const res = await bg.send({ type: 'entries.save', entry: { ...OLD, password: 'Test-Only-2', note } }, OPTIONS);
    assert.equal(res.data.action, 'updated');
    const [e] = await entries(bg);
    assert.deepEqual([e.password, e.note, e.history[0].password], ['Test-Only-2', want, 'Test-Only-1']);
  }
});

test('按「修改」把備註清空，照樣要清掉；改自己那一筆不用問', async () => {
  const bg = await seeded();
  const [{ id }] = await entries(bg);
  const res = await bg.send({ type: 'entries.save', id, ask: true, entry: { ...OLD, note: '' } }, OPTIONS);
  assert.equal(res.data.action, 'updated');
  assert.equal((await entries(bg))[0].note, '');
});

test('改成跟另一筆一樣的網站和帳號：不能存，兩筆都不變', async () => {
  const bg = await seeded();
  await bg.send({ type: 'entries.save', entry: { ...OLD, username: 'v', password: 'Test-Only-v' } }, OPTIONS);
  const before = await entries(bg);
  const { id } = before.find((e) => e.username === 'v');
  const res = await bg.send({ type: 'entries.save', id, entry: { ...OLD, password: 'Test-Only-v2' } }, OPTIONS);
  assert.deepEqual([res.ok, res.error], [false, bg.text('bg_duplicate_account')]);
  assert.deepEqual(await entries(bg), before);
});

test('不像網站的字不能新增', async () => {
  const bg = await seeded();
  for (const url of ['abc def', 'wifi!', "it's.example", 'https://']) {
    const res = await bg.send({ type: 'entries.save', ask: true, entry: { url, username: 'u', password: 'Test-Only-1' } }, OPTIONS);
    assert.deepEqual([res.ok, res.error], [false, bg.text('bg_site_invalid')], url);
  }
  assert.equal((await entries(bg)).length, 1);
});

test('一般的網站、IP、內部主機名稱、中文網域照常新增', async () => {
  const bg = await seeded();
  for (const url of ['b.example', '192.168.1.1', 'http://[fe80::1]/', 'nas_01', 'http://localhost:8080', '中文.example', 'https://c.example./']) {
    const res = await bg.send({ type: 'entries.save', ask: true, entry: { url, username: 'u', password: 'Test-Only-1' } }, OPTIONS);
    assert.ok(res.ok, url + '：' + res.error);
  }
});

test('以前存過不像網站的，照樣改得了，也能從檔案匯入', async () => {
  const bg = await seeded();
  const wifi = { host: 'wifi!', origin: 'https://wifi!', username: 'u', password: 'Test-Only-1' };
  const stats = await bg.send({ type: 'entries.import', rows: [wifi] }, OPTIONS);
  assert.equal(stats.data.added, 1);
  const { id } = (await entries(bg)).find((e) => e.host === wifi.host);
  const res = await bg.send({ type: 'entries.save', id, ask: true, entry: { url: wifi.origin, username: 'u', password: 'Test-Only-2' } }, OPTIONS);
  assert.ok(res.ok, res.error);
  assert.equal((await entries(bg)).find((e) => e.id === id).password, 'Test-Only-2');
});

test('網頁送來的不能用「要先問」問出有沒有存過某個帳號', async () => {
  const bg = await seeded();
  const site = page('https://a.example/home');
  const res = await bg.send({ type: 'entries.save', ask: true, entry: { host: 'a.example', username: 'u', password: 'Test-Only-2' } }, site);
  assert.equal(res.data.action, 'updated');
});
