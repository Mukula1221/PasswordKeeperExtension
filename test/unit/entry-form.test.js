// 三欄以上的登入框跟著帳號存：什麼時候問、什麼時候不再問、以前存錯的怎麼改對、網頁給的要檢查過才收。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS, page } = require('./load-background');

const SITE = 'https://bank.example';
const HOST = 'bank.example';
const field = (name, fill, value, more) => ({ name, label: name, secret: fill !== 'value', code: false, fill, ...(value ? { value } : {}), ...more });
// 身分證字號、使用者代號、密碼
const bankForm = (id = 'ID-1') => ({ fields: [field('CustID', 'value', id), field('UserId', 'user'), field('UserPswd', 'pass')] });
const login = (more) => ({ type: 'pending.set', host: HOST, username: 'code-1', password: 'Test-Only-pw', submitUrl: SITE + '/login', form: 'UserId\nUserPswd', fields: bankForm(), ...more });

async function fresh() {
  const bg = loadBackground();
  await bg.settle();
  return bg;
}
const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
const entries = async (bg) => plain(await bg.run('loadEntries()'));
const HOME = page(SITE + '/home');
const doLogin = (bg, more) => bg.send(login(more), page(SITE + '/login'));
const ask = async (bg) => plain((await bg.send({ type: 'pending.get' }, HOME)).data);
const seed = (bg, entry) => bg.send({ type: 'entries.save', entry: { url: SITE, ...entry } }, OPTIONS);
// 按「儲存」「更新」，跟 content.js 送的一樣
async function save(bg, decision, username = decision.pending.username) {
  const id = decision.mode === 'update' && username === (decision.existingUsername || '') ? decision.existingId : undefined;
  const res = await bg.send({ type: 'entries.save', id, entry: { host: HOST, username, password: decision.pending.password } }, HOME);
  assert.ok(res.ok, res.error);
  await bg.send({ type: 'pending.clear' }, HOME);
}

test('第一次登入：問的時候說還會記哪幾欄，內容不交給來問的網頁，存好之後不再問', async () => {
  const bg = await fresh();
  await doLogin(bg);
  const decision = await ask(bg);
  assert.equal(decision.mode, 'new');
  assert.deepEqual(decision.also, ['CustID']);
  assert.equal(decision.hideUsername, true);
  assert.equal(decision.manyFields, true);
  assert.ok(!JSON.stringify(decision).includes('ID-1'), JSON.stringify(decision));
  await save(bg, decision);
  const [saved] = await entries(bg);
  assert.deepEqual([saved.username, saved.password], ['code-1', 'Test-Only-pw']);
  assert.deepEqual(saved.form, { hideUsername: true, ...bankForm() });
  await doLogin(bg);
  assert.equal((await ask(bg)).pending, null, '一樣的不再問');
});

test('早就存過的帳號多了公司代碼：問要不要記，密碼沒換不多一筆舊密碼', async () => {
  const bg = await fresh();
  const hr = { fields: [field('company', 'value', 'CO-1'), field('id', 'user', '', { secret: false }), field('pw', 'pass')] };
  await seed(bg, { username: 'E1', password: 'Test-Only-pw' });
  await doLogin(bg, { username: 'E1', fields: hr });
  const decision = await ask(bg);
  assert.deepEqual([decision.mode, decision.withForm, decision.onlyExtra, decision.hideUsername], ['update', true, true, false]);
  await save(bg, decision);
  const list = await entries(bg);
  assert.equal(list.length, 1);
  assert.equal(list[0].history.length, 0);
  assert.equal(list[0].form.fields[0].value, 'CO-1');
});

test('1.28.0 存錯的網銀帳號：登入一次就改對，只有一筆，存錯的那一串不留在舊密碼', async () => {
  for (const [why, wrong] of [
    ['使用者代號存成密碼', { username: 'ID-1', password: 'code-1' }],
    ['身分證字號存成密碼', { username: '', password: 'ID-1' }],
  ]) {
    const bg = await fresh();
    await seed(bg, { ...wrong, note: '備註' });
    await doLogin(bg);
    const decision = await ask(bg);
    assert.equal(decision.mode, 'update', why);
    await save(bg, decision);
    const list = await entries(bg);
    assert.equal(list.length, 1, why);
    assert.deepEqual([list[0].username, list[0].password, list[0].note], ['code-1', 'Test-Only-pw', '備註'], why);
    assert.deepEqual(list[0].history, [], why + '，舊密碼不能有');
  }
});

// 登入一次，回傳第一欄存成什麼、有沒有問
async function typeFirst(bg, value, { answer = true } = {}) {
  await doLogin(bg, { fields: bankForm(value) });
  const decision = await ask(bg);
  if (decision.pending && answer) await save(bg, decision);
  const { fill, value: saved, next, once } = (await entries(bg))[0].form.fields[0];
  return { asked: !!decision.pending, fill, saved, next, once };
}

test('其他欄位每次打的都不一樣，是驗證碼：第二次不問，第三次起不再記，也不問', async () => {
  const bg = await fresh();
  assert.deepEqual(await typeFirst(bg, '1111'), { asked: true, fill: 'value', saved: '1111', next: undefined, once: undefined });
  assert.deepEqual(await typeFirst(bg, '2222'), { asked: false, fill: 'value', saved: '1111', next: '2222', once: undefined });
  const { data } = await bg.send({ type: 'entries.forHost' }, page(SITE + '/login'));
  assert.equal(data.entries[0].form.fields[0].fill, 'none', '還不確定的時候先不填');
  assert.ok(!JSON.stringify(data).includes('1111') && !JSON.stringify(data).includes('2222'), '內容也不交給網頁');
  assert.deepEqual(await typeFirst(bg, '3333'), { asked: false, fill: 'none', saved: undefined, next: undefined, once: true });
  assert.deepEqual(await typeFirst(bg, '4444'), { asked: false, fill: 'none', saved: undefined, next: undefined, once: true });
});

test('其他欄位換了新的：連續兩次打一樣的才問；只打錯一次的不影響', async () => {
  const bg = await fresh();
  await typeFirst(bg, 'ID-1');
  assert.equal((await typeFirst(bg, 'ID-typo')).asked, false);
  assert.deepEqual(await typeFirst(bg, 'ID-1'), { asked: false, fill: 'value', saved: 'ID-1', next: undefined, once: undefined }, '打錯一次，改回來就沒事');
  await typeFirst(bg, 'ID-2');
  assert.deepEqual(await typeFirst(bg, 'ID-2'), { asked: true, fill: 'value', saved: 'ID-2', next: undefined, once: undefined });
});

test('這次空著的欄位，記住的留著，不問', async () => {
  const bg = await fresh();
  await typeFirst(bg, 'ID-1');
  await doLogin(bg, { fields: { fields: [field('CustID', 'none', '', { secret: false }), field('UserId', 'user'), field('UserPswd', 'pass')] } });
  assert.equal((await ask(bg)).pending, null);
  assert.equal((await entries(bg))[0].form.fields[0].value, 'ID-1');
});

test('使用者調整過哪一欄是什麼：之後登入照調整的，不改回去，也不問', async () => {
  const bg = await fresh();
  await doLogin(bg);
  await save(bg, await ask(bg));
  const [{ id }] = await entries(bg);
  // 改成第一欄是帳號，第二欄當其他欄位
  const mine = { fields: [field('CustID', 'user', '', { secret: false }), field('UserId', 'value', 'code-1', { secret: true }), field('UserPswd', 'pass')] };
  assert.ok((await bg.send({ type: 'entries.saveForm', id, form: mine }, page(SITE + '/login'))).ok);
  await seed(bg, { username: 'other', password: 'x' });
  await bg.run(`modifyEntries((entries) => { entries.find((e) => e.id === '${id}').username = 'ID-1'; return true; })`);
  await doLogin(bg);
  assert.equal((await ask(bg)).pending, null);
  const saved = (await entries(bg)).find((e) => e.id === id);
  assert.deepEqual([saved.username, saved.password, saved.form.hideUsername], ['ID-1', 'Test-Only-pw', false]);
});

test('其他欄位換過一次、還在等下一次確認時按「記住」：沒改的那一欄照舊留著，改了的照改的存', async () => {
  const site = page(SITE + '/login');
  for (const changed of [false, true]) {
    const bg = await fresh();
    await doLogin(bg);
    await save(bg, await ask(bg));
    await doLogin(bg, { fields: bankForm('ID-2') });
    assert.equal((await ask(bg)).pending, null, '先不問');
    const [{ id, form: before }] = await entries(bg);
    assert.deepEqual([before.fields[0].value, before.fields[0].next], ['ID-1', 'ID-2']);
    // 網頁拿不到這一欄的內容，沒改就跟「不要填」送一樣的
    const { data } = await bg.send({ type: 'entries.forHost' }, site);
    assert.equal(plain(data.entries[0].form.fields[0]).value, undefined);
    const mine = { fields: [changed ? field('CustID', 'value', 'ID-3') : field('CustID', 'none', '', { secret: false, once: true }), ...bankForm().fields.slice(1)] };
    assert.ok((await bg.send({ type: 'entries.saveForm', id, form: mine }, site)).ok);
    const [{ form }] = await entries(bg);
    assert.deepEqual([form.fields[0].value, form.fields[0].next], changed ? ['ID-3', undefined] : ['ID-1', 'ID-2']);
  }
});

test('改密碼頁沒有「再輸入一次」，前面打的是存著的密碼：不當成登入', async () => {
  const bg = await fresh();
  await doLogin(bg);
  await save(bg, await ask(bg));
  await doLogin(bg, { username: 'Test-Only-pw', password: 'Test-Only-new' });
  assert.equal((await ask(bg)).pending, null);
  assert.equal((await entries(bg))[0].password, 'Test-Only-pw');
});

test('網頁給的登入框不完整、太長、太多欄：整份不收，帳號密碼照存', async () => {
  const good = bankForm().fields;
  const bad = [
    null, 'x', { fields: 'x' }, { fields: good.slice(0, 2) }, { fields: [...good, ...good, ...good] },
    { fields: [field('a', 'value', 'x'.repeat(1001)), ...good.slice(1)] },
    { fields: [{ ...good[0], name: 5 }, ...good.slice(1)] },
    { fields: [{ ...good[0], fill: 'evil' }, ...good.slice(1)] },
    { fields: [good[0], good[1], good[1]] },
    { fields: [good[0], good[2], good[2]] },
  ];
  for (const fields of bad) {
    const bg = await fresh();
    await doLogin(bg, { fields });
    await save(bg, await ask(bg));
    const [saved] = await entries(bg);
    assert.deepEqual([saved.username, saved.password, saved.form], ['code-1', 'Test-Only-pw', undefined], JSON.stringify(fields).slice(0, 80));
  }
});

test('網頁只能改自己網站的帳號怎麼填，不能改密碼；移除欄位只有管理頁能做', async () => {
  const bg = await fresh();
  await doLogin(bg);
  await save(bg, await ask(bg));
  const [{ id }] = await entries(bg);
  const evil = { ...bankForm('EVIL'), password: 'EVIL' };
  assert.equal((await bg.send({ type: 'entries.saveForm', id, form: evil }, page('https://evil.example/login'))).ok, false, '別的網站');
  assert.equal((await bg.send({ type: 'entries.saveForm', id, form: evil }, page('http://bank.example/login'))).ok, false, '沒加密的同名網站');
  assert.equal((await bg.send({ type: 'entries.saveForm', id, form: { fields: [] } }, page(SITE + '/login'))).ok, false, '內容不對');
  assert.equal((await bg.send({ type: 'entries.removeField', id, index: 0 }, page(SITE + '/login'))).ok, false, '網頁不能移除');
  assert.equal((await entries(bg))[0].form.fields[0].value, 'ID-1');
  assert.ok((await bg.send({ type: 'entries.saveForm', id, form: evil }, page(SITE + '/login'))).ok);
  assert.equal((await entries(bg))[0].password, 'Test-Only-pw');
  assert.ok((await bg.send({ type: 'entries.removeField', id, index: 0 }, OPTIONS)).ok);
  const [saved] = await entries(bg);
  assert.deepEqual([saved.form.fields[0].fill, saved.form.fields[0].value, saved.form.fields[0].once, saved.password], ['none', undefined, true, 'Test-Only-pw'], '以後要自己打');
});

test('填入時網頁拿得到登入框，沒有的帳號不多一個欄位；改密碼、改備註時留著', async () => {
  const bg = await fresh();
  await doLogin(bg);
  await save(bg, await ask(bg));
  await seed(bg, { username: 'bob', password: 'x' });
  const [{ id }] = await entries(bg);
  await seed(bg, { username: 'nothing', password: 'x' });
  await bg.send({ type: 'entries.save', id, entry: { url: SITE, username: 'code-1', password: 'Test-Only-new', note: 'n' } }, OPTIONS);
  const { data } = await bg.send({ type: 'entries.forHost' }, page(SITE + '/login'));
  const mine = data.entries.find((e) => e.username === 'code-1');
  assert.deepEqual([mine.password, mine.form.fields[0].value], ['Test-Only-new', 'ID-1']);
  assert.ok(!('form' in data.entries.find((e) => e.username === 'bob')));
});

test('加密備份匯出再匯入，登入框一樣；這邊沒有的補上，這邊比較新的不蓋掉', async () => {
  const from = await fresh();
  await doLogin(from);
  await save(from, await ask(from));
  const { data } = await from.send({ type: 'backup.export', password: 'Test-Only-backup' }, OPTIONS);
  const to = await fresh();
  const res = await to.send({ type: 'backup.import', content: data.content, password: 'Test-Only-backup' }, OPTIONS);
  assert.ok(res.ok, res.error);
  assert.deepEqual((await entries(to))[0].form, (await entries(from))[0].form);

  const old = Date.now() - 60000;
  const row = (form) => JSON.stringify([{ host: HOST, origin: SITE, username: 'code-1', password: 'Test-Only-pw', updatedAt: old, form }]);
  const restore = (bg, json) => bg.run(`modifyEntries((entries) => mergeRows(entries, ${json}, { restoring: true }))`);
  await restore(to, row(bankForm('ID-old')));
  assert.equal((await entries(to))[0].form.fields[0].value, 'ID-1', '檔案比較舊，不能蓋掉');
  const empty = await fresh();
  await seed(empty, { username: 'code-1', password: 'Test-Only-pw' });
  await restore(empty, row(bankForm('ID-old')));
  assert.equal((await entries(empty))[0].form.fields[0].value, 'ID-old', '這邊沒有的補上');
});

test('密碼跟帳號或公司代碼一樣的，改了密碼之後登入照樣問要不要更新', async () => {
  const hr = (company) => ({ fields: [field('company', 'value', company), field('id', 'user', '', { secret: false }), field('pw', 'pass')] });
  for (const [what, company, first] of [['預設密碼就是員工編號', 'CO-1', 'E12345'], ['密碼跟公司代碼一樣', 'CO-1', 'CO-1'], ['都不一樣', 'CO-1', 'Test-Only-first']]) {
    const bg = await fresh();
    await doLogin(bg, { username: 'E12345', password: first, fields: hr(company) });
    await save(bg, await ask(bg));
    await doLogin(bg, { username: 'E12345', password: 'Test-Only-changed', fields: hr(company) });
    const decision = await ask(bg);
    assert.equal(decision.mode, 'update', what);
    await save(bg, decision);
    const [e, ...more] = await entries(bg);
    assert.deepEqual([e.password, e.history.map((h) => h.password), more.length], ['Test-Only-changed', [first], 0], what);
  }
});

test('1.28.0 就存好、密碼跟帳號一樣的：不算存錯，換密碼時舊的要留著', async () => {
  const bg = await fresh();
  await seed(bg, { username: 'E12345', password: 'E12345' });
  await doLogin(bg, { username: 'E12345', password: 'Test-Only-changed', fields: { fields: [field('company', 'value', 'CO-1'), field('id', 'user', '', { secret: false }), field('pw', 'pass')] } });
  await save(bg, await ask(bg));
  const [e] = await entries(bg);
  assert.deepEqual([e.password, e.history.map((h) => h.password)], ['Test-Only-changed', ['E12345']]);
});

test('1.28.0 存錯的網銀帳號，登入後跳到另一個子網域，按「更新」也只有一筆', async () => {
  const bg = await fresh();
  await seed(bg, { username: 'ID-1', password: 'code-1' });
  await doLogin(bg);
  const other = page('https://www.' + HOST + '/home');
  const decision = plain((await bg.send({ type: 'pending.get' }, other)).data);
  assert.deepEqual([decision.mode, decision.existingId, decision.pending.password], ['update', undefined, undefined]);
  const res = await bg.send({ type: 'entries.save', entry: { host: HOST, username: decision.pending.username } }, other);
  assert.equal(res.data.action, 'updated', JSON.stringify(res));
  const list = await entries(bg);
  assert.deepEqual(list.map((e) => [e.username, e.password, e.history.length]), [['code-1', 'Test-Only-pw', 0]]);
});
