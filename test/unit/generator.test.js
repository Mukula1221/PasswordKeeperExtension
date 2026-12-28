// 1.21.0 的產生器、產生紀錄、外洩密碼檢查。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('crypto');
const { loadBackground, OPTIONS, POPUP, page } = require('./load-background');

const SITE = page('https://shop.example.com/signup');

async function ok(bg, msg, sender) {
  const res = await bg.send(msg, sender);
  assert.equal(res.ok, true, msg.type + ' 應該成功，結果：' + JSON.stringify(res));
  return res.data;
}

const WORDS = { mode: 'words', words: 6, separator: '-', capitalize: true, addNumber: true };

// 單字裡有分隔符號或數字的話，產生出來的密碼看起來會多一個字，也分不出哪個數字是另外加的
test('單字表：每個字都只有小寫英文字母', () => {
  const bg = loadBackground();
  const odd = Array.from(bg.run('PK.wordlist')).filter((w) => !/^[a-z]+$/.test(w));
  assert.deepEqual(odd, []);
});

// 不洗牌的話，開頭永遠是小寫、大寫、數字、符號各一個
test('隨機字元：每一種字都可能排在第一個', () => {
  const { generatePassword } = loadBackground().pk().generator;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z\d]/];
  const firsts = Array.from({ length: 300 }, () => generatePassword().password[0]);
  assert.deepEqual(kinds.filter((re) => !firsts.some((c) => re.test(c))), []);
});

test('好記的密碼：照單字數、分隔符號產生，每個字都在單字表裡，只加一個數字', async () => {
  const bg = loadBackground();
  const list = new Set(bg.run('PK.wordlist'));
  assert.equal(list.size, 7772);
  for (let i = 0; i < 50; i++) {
    const { password } = await ok(bg, { type: 'password.generate', options: WORDS }, POPUP);
    const parts = password.split('-');
    assert.equal(parts.length, 6, password);
    assert.equal((password.match(/\d/g) || []).length, 1, '只能有一個數字：' + password);
    for (const p of parts) {
      const word = p.replace(/\d$/, '');
      assert.match(word, /^[A-Z]/, '字首要大寫：' + password);
      assert.ok(list.has(word.toLowerCase()), '不在單字表裡：' + word);
    }
  }
  const plain = await ok(bg, { type: 'password.generate', options: { ...WORDS, words: 4, separator: ' ', capitalize: false, addNumber: false } }, POPUP);
  const parts = plain.password.split(' ');
  assert.equal(parts.length, 4, plain.password);
  assert.ok(parts.every((p) => list.has(p)), plain.password);
});

test('好記的密碼：單字數超出範圍會修正，不認得的分隔符號和模式退回預設', async () => {
  const bg = loadBackground();
  const fix = (o) => bg.run('normalizeGeneratorOptions(' + JSON.stringify(o) + ')');
  assert.equal(fix({ mode: 'words', words: 1 }).words, 3);
  assert.equal(fix({ mode: 'words', words: 99 }).words, 20);
  assert.equal(fix({ mode: 'words', separator: '<script>' }).separator, '-');
  assert.equal(fix({ mode: 'evil' }).mode, 'chars');
  // 舊版存的設定沒有這幾個欄位，照預設值補上
  const old = fix({ minLength: 16, maxLength: 20, upper: true, lower: true, digits: true, symbols: false });
  assert.equal(old.mode, 'chars');
  assert.equal(old.words, 6);
});

test('產生紀錄：網頁上的「產生強密碼」會記，網站用網頁的網址算；網頁讀不到、也刪不了紀錄', async () => {
  const bg = loadBackground();
  await bg.settle();
  const { password } = await ok(bg, { type: 'password.generate' }, SITE);
  const list = await ok(bg, { type: 'generated.list' }, OPTIONS);
  assert.equal(list.length, 1);
  assert.equal(list[0].password, password);
  assert.equal(list[0].host, 'shop.example.com');
  for (const type of ['generated.list', 'generated.delete', 'generated.note']) {
    const res = await bg.send({ type, password: 'x' }, SITE);
    assert.equal(res.ok, false, type + ' 網頁不應該叫得到');
  }
  assert.equal((await ok(bg, { type: 'generated.list' }, OPTIONS)).length, 1);
});

test('產生紀錄：小視窗改選項重產不記，按了複製才記；同一組不重複記；最多 20 組；可以刪一組或全部清掉', async () => {
  const bg = loadBackground();
  await bg.settle();
  await ok(bg, { type: 'password.generate', options: WORDS, save: true }, POPUP);
  assert.equal((await ok(bg, { type: 'generated.list' }, POPUP)).length, 0, '小視窗產生時不記');
  await ok(bg, { type: 'generated.note', password: 'copied-1', host: 'a.example.com' }, POPUP);
  await ok(bg, { type: 'generated.note', password: 'copied-1', host: 'a.example.com' }, POPUP);
  assert.equal((await ok(bg, { type: 'generated.list' }, POPUP)).length, 1, '同一組按複製又按填入只記一次');
  for (let i = 2; i <= 25; i++) await ok(bg, { type: 'generated.note', password: 'copied-' + i }, POPUP);
  let list = await ok(bg, { type: 'generated.list' }, POPUP);
  assert.equal(list.length, 20);
  assert.equal(list[0].password, 'copied-25', '新的排前面');
  list = await ok(bg, { type: 'generated.delete', id: list[0].id }, POPUP);
  assert.equal(list.length, 19);
  assert.equal(list[0].password, 'copied-24');
  list = await ok(bg, { type: 'generated.delete' }, POPUP);
  assert.equal(list.length, 0);
});

test('好記的密碼：選 20 個單字就要有 20 個，超過 128 碼也不能少', async () => {
  const bg = loadBackground();
  for (const sender of [POPUP, SITE]) {
    await ok(bg, { type: 'password.generate', options: { ...WORDS, words: 20 }, save: true }, POPUP);
    for (let i = 0; i < 20; i++) {
      const { password } = await ok(bg, { type: 'password.generate', options: { ...WORDS, words: 20 } }, sender);
      assert.equal(password.split('-').length, 20, password.length + ' 碼');
    }
  }
});

// 網頁帶來的限制，產生 200 次每一次都要符合
async function allFit(bg, limits, fits) {
  for (let i = 0; i < 200; i++) {
    const { password } = await ok(bg, { type: 'password.generate', limits }, SITE);
    assert.ok(fits(password), JSON.stringify([limits, password]));
  }
}
const has = (re) => (p) => re.test(p);
const both = (...checks) => (p) => checks.every((c) => c(p));
const length = (min, max) => (p) => p.length >= min && p.length <= max;

test('網站的限制：長度和字元照網站的，沒有限制就照選項', async () => {
  const bg = loadBackground();
  await allFit(bg, undefined, both(length(16, 20), has(/[^A-Za-z\d]/)));
  await allFit(bg, { max: 128 }, length(16, 20));
  await allFit(bg, { max: 12 }, both(length(12, 12), has(/[^A-Za-z\d]/), has(/[a-z]/), has(/[A-Z]/), has(/\d/)));
  await allFit(bg, { min: 6, max: 18 }, length(16, 18));
  await allFit(bg, { min: 24 }, length(24, 24));
  await allFit(bg, { max: 12, symbols: '' }, both(length(12, 12), has(/^[A-Za-z\d]+$/)));
  await allFit(bg, { symbols: '!@' }, both(length(16, 20), has(/^[A-Za-z\d!@]+$/), has(/[!@]/)));
  // 網站收的符號，使用者的選項裡都沒有：用網站的
  await allFit(bg, { symbols: '~|' }, both(has(/^[A-Za-z\d~|]+$/), has(/[~|]/)));
});

test('網站的限制：使用者沒勾、網站一定要有的字也要放', async () => {
  const bg = loadBackground();
  await ok(bg, { type: 'password.generate', options: { minLength: 10, maxLength: 10, lower: true, upper: false, digits: false, symbols: false }, save: true }, POPUP);
  await allFit(bg, { upper: true, digits: true, symbol: true }, both(length(10, 10), has(/[A-Z]/), has(/\d/), has(/[^A-Za-z\d]/)));
  await allFit(bg, {}, has(/^[a-z]{10}$/));
  // 只勾符號，網站又不收符號，就用英文和數字
  await ok(bg, { type: 'password.generate', options: { lower: false, upper: false, digits: false, symbols: true, symbolSet: '#$' }, save: true }, POPUP);
  await allFit(bg, { symbols: '' }, has(/^[A-Za-z\d]+$/));
});

test('網站的限制：好記的密碼放不下或有不收的符號時，改用隨機字元', async () => {
  const bg = loadBackground();
  await ok(bg, { type: 'password.generate', options: WORDS, save: true }, POPUP);
  await allFit(bg, { max: 12 }, both(length(12, 12), has(/[A-Z]/), has(/\d/)));
  await allFit(bg, { symbols: '' }, has(/^[A-Za-z\d]+$/));
  // 上限不夠放 6 個單字就少幾個
  await allFit(bg, { max: 40 }, both(length(15, 40), has(/^[A-Z][a-z]+\d?(-[A-Z][a-z]+\d?){3,5}$/)));
  const { password } = await ok(bg, { type: 'password.generate', limits: { max: 128 } }, SITE);
  assert.equal(password.split('-').length, 6, '放得下就照舊');
  // 網站一定要有的字，好記的密碼加得上去就加
  await ok(bg, { type: 'password.generate', options: { ...WORDS, separator: ' ', capitalize: false, addNumber: false }, save: true }, POPUP);
  await allFit(bg, {}, has(/^[a-z]+( [a-z]+){5}$/));
  await allFit(bg, { upper: true, digits: true }, has(/^[A-Z][a-z]+( [A-Z][a-z]+\d?){5}$|^[A-Z][a-z]+\d( [A-Z][a-z]+){5}$/));
  await allFit(bg, { digits: true }, both(has(/\d/), has(/ /)));
  await allFit(bg, { symbol: true }, has(/^[a-z]+(-[a-z]+){5}$/));
  await allFit(bg, { symbol: true, symbols: '_!' }, has(/^[a-z]+(_[a-z]+){5}$/));
});

test('網站的限制只影響這一次，改不到存著的選項。亂給的不理', async () => {
  const bg = loadBackground();
  const before = (await ok(bg, { type: 'settings.get' }, OPTIONS)).generator;
  await allFit(bg, { max: 1 }, length(4, 4));
  for (const limits of ['x', null, [], 5, { max: '8' }, { max: -3 }, { max: 1e9, min: 1e9 }, { min: NaN }, { symbols: 7 }, { symbols: '你好 ' }, { upper: 'x' }]) {
    const { password } = await ok(bg, { type: 'password.generate', limits }, SITE);
    assert.ok(password.length >= 4 && password.length <= 128 && /^[!-~]+$/.test(password), JSON.stringify([limits, password]));
  }
  assert.deepEqual((await ok(bg, { type: 'settings.get' }, OPTIONS)).generator, before);
});

test('產生紀錄：完整備份會帶，挑幾筆給同事的不帶', async () => {
  const bg = loadBackground();
  await bg.settle();
  await ok(bg, { type: 'entries.save', entry: { url: 'https://a.example.com', username: 'u', password: 'saved-pass' } }, OPTIONS);
  await ok(bg, { type: 'generated.note', password: 'generated-only-pass' }, POPUP);
  const [entry] = await ok(bg, { type: 'entries.all' }, OPTIONS);
  for (const [ids, included] of [[undefined, true], [[entry.id], false]]) {
    const { content } = await ok(bg, { type: 'backup.export', password: 'backup-pass-123', ids }, OPTIONS);
    bg.run('(globalThis.__file = ' + content + ')');
    const text = await bg.run("decryptBackup('backup-pass-123', globalThis.__file)");
    assert.ok(text.includes('saved-pass'), '帳號要在備份裡');
    assert.equal(text.includes('generated-only-pass'), included, ids ? '挑幾筆的' : '完整備份');
  }
});

test('外洩檢查：只送雜湊值前 5 碼，在這裡比對，補位的假資料不算', async () => {
  const bg = loadBackground();
  await bg.settle();
  await ok(bg, { type: 'entries.save', entry: { url: 'https://a.example.com', username: 'u1', password: 'P@ssw0rd' } }, OPTIONS);
  await ok(bg, { type: 'entries.save', entry: { url: 'https://b.example.com', username: 'u2', password: 'not-breached-pass' } }, OPTIONS);
  const sha = (s) => createHash('sha1').update(s).digest('hex').toUpperCase();
  const hit = sha('P@ssw0rd');
  const miss = sha('not-breached-pass');
  const asked = [];
  bg.run(`(globalThis.fetch = async (url, init) => {
    globalThis.__asked.push({ url, padding: init.headers['Add-Padding'], credentials: init.credentials });
    const prefix = url.slice(-5);
    const body = prefix === ${JSON.stringify(hit.slice(0, 5))}
      ? ${JSON.stringify(hit.slice(5))} + ':42\\r\\n' + ${JSON.stringify(miss.slice(5))} + ':0\\r\\nFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:3'
      : ${JSON.stringify(miss.slice(5))} + ':0';
    return { ok: true, status: 200, text: async () => body };
  }, globalThis.__asked = [], true)`);
  const result = await ok(bg, { type: 'breach.check' }, OPTIONS);
  Object.assign(asked, bg.run('globalThis.__asked'));
  assert.equal(result.checked, 2);
  assert.equal(result.found.length, 1);
  assert.equal(result.found[0].count, 42);
  const urls = asked.map((a) => a.url).sort();
  assert.deepEqual(urls, ['https://api.pwnedpasswords.com/range/' + hit.slice(0, 5), 'https://api.pwnedpasswords.com/range/' + miss.slice(0, 5)].sort());
  for (const a of asked) {
    assert.equal(a.padding, 'true', '要加 Add-Padding');
    assert.equal(a.credentials, 'omit', '不帶 cookie');
    assert.ok(!a.url.includes('P@ssw0rd') && !a.url.includes(hit.slice(5)), '不能送出密碼或完整雜湊值');
  }
});

test('外洩檢查：網頁叫不到；連不上時回錯誤訊息', async () => {
  const bg = loadBackground();
  await bg.settle();
  await ok(bg, { type: 'entries.save', entry: { url: 'https://a.example.com', username: 'u', password: 'x-pass' } }, OPTIONS);
  const fromPage = await bg.send({ type: 'breach.check' }, page('https://a.example.com/'));
  assert.equal(fromPage.ok, false);
  bg.run("(globalThis.fetch = async () => ({ ok: false, status: 503, text: async () => '' }), true)");
  const res = await bg.send({ type: 'breach.check' }, OPTIONS);
  assert.equal(res.ok, false);
  assert.equal(res.error, bg.text('bg_breach_failed', 'HTTP 503'));
  // 沒有網路時瀏覽器丟的是 TypeError，訊息是英文的「Failed to fetch」
  bg.run("(globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); }, true)");
  const offline = await bg.send({ type: 'breach.check' }, OPTIONS);
  assert.equal(offline.error, bg.text('bg_breach_failed', bg.text('bg_breach_offline')));
});
