// 管理頁勾選幾筆一起移到回收桶（entries.deleteMany）。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS, page } = require('./load-background');

async function ok(bg, msg, sender = OPTIONS) {
  const res = await bg.send(msg, sender);
  assert.equal(res.ok, true, msg.type + ' 應該成功，結果：' + JSON.stringify(res));
  return res.data;
}

async function save(bg, username) {
  return (await ok(bg, { type: 'entries.save', entry: { url: 'https://example.com/login', username, password: 'pw-' + username } })).entry;
}

const usernames = (list) => [...list].map((e) => e.username).sort();

test('批次移到回收桶：勾的進回收桶，沒勾的留著，回傳筆數', async () => {
  const bg = loadBackground();
  const a = await save(bg, 'a');
  await save(bg, 'b');
  const c = await save(bg, 'c');
  assert.equal(await ok(bg, { type: 'entries.deleteMany', ids: [a.id, c.id] }), 2);
  assert.deepEqual(usernames(await ok(bg, { type: 'entries.all' })), ['b']);
  const trash = await ok(bg, { type: 'trash.list' });
  assert.deepEqual(usernames(trash), ['a', 'c']);
  assert.equal(typeof trash[0].deletedAt, 'number');
  assert.equal(trash[0].deletedAt, trash[1].deletedAt, '同一批刪的時間要一樣');
});

test('批次移到回收桶：找不到的 id 跳過，不報錯', async () => {
  const bg = loadBackground();
  const a = await save(bg, 'a');
  assert.equal(await ok(bg, { type: 'entries.deleteMany', ids: ['nope', a.id] }), 1);
  // 連按兩下時第二次送的 id 都已經不在清單裡
  assert.equal(await ok(bg, { type: 'entries.deleteMany', ids: ['nope', a.id] }), 0);
  assert.deepEqual(usernames(await ok(bg, { type: 'trash.list' })), ['a']);
});

test('批次移到回收桶：網頁送來一律拒絕', async () => {
  const bg = loadBackground();
  const a = await save(bg, 'a');
  const res = await bg.send({ type: 'entries.deleteMany', ids: [a.id] }, page('https://evil.example/login'));
  assert.equal(res.ok, false);
  assert.equal(res.error, bg.text('bg_extension_page_only'));
  assert.deepEqual(usernames(await ok(bg, { type: 'entries.all' })), ['a']);
});
