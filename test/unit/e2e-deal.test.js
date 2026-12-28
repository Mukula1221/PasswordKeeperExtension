// 瀏覽器測試的案例怎麼分給好幾台機器、好幾個瀏覽器。分錯的話，有案例沒跑到，結果卻是全過。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
const { ROOT } = require('./load-background');
const { pickCases } = require('../e2e/deal');
const { Bidi } = require('../e2e/bidi');
const { Cdp } = require('../e2e/lib');
const { freePort, runShards } = require('../e2e/shards');

const NAMES = Array.from({ length: 100 }, (_, i) => '案例 ' + i);
const partsOf = (total) => Array.from({ length: total }, (_, i) => pickCases(NAMES, { shard: i + 1 + '/' + total }));

test('切成幾份都一樣：每個案例剛好在其中一份，每份的數量差不到一個', () => {
  for (const total of [1, 2, 9, 100]) {
    const parts = partsOf(total);
    assert.deepEqual(parts.flat().sort((a, b) => a - b), NAMES.map((_, i) => i), total + ' 份');
    const sizes = parts.map((p) => p.length);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, total + ' 份：' + sizes);
  }
});

test('只跑名稱含關鍵字的，沒給就全部', () => {
  assert.deepEqual(pickCases(NAMES, { only: '案例 9' }), [9, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99]);
  assert.equal(pickCases(NAMES).length, NAMES.length);
});

// GitHub 的設定寫錯時，份數會是空的。不報錯的話一個案例都沒跑，那一台卻是綠燈
test('份數寫錯、關鍵字一個都對不到：要報錯，不能什麼都沒跑就算過', () => {
  for (const shard of ['/9', '0/9', '10/9', '2', 'a/b', '1/0']) assert.throws(() => pickCases(NAMES, { shard }), /--shard/, shard);
  assert.throws(() => pickCases(NAMES, { only: '沒有這個' }), /沒有這個/);
});

test('GitHub 上的設定：每一份都有一台在跑，只有 Firefox 不切份', () => {
  const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'e2e.yml'), 'utf8');
  const parts = JSON.parse(yml.match(/^ +part: (\[.*\])$/m)[1]);
  const [, total] = yml.match(/--shard \$\{\{ matrix\.part \}\}\/(\d+)$/m);
  assert.deepEqual(parts, Array.from({ length: Number(total) }, (_, i) => i + 1));
  const excluded = [...yml.matchAll(/^ +- \{ browser: (\w+), part: (\d+) \}$/gm)].map(([, browser, part]) => [browser, Number(part)]);
  assert.deepEqual(excluded, parts.slice(1).map((part) => ['firefox', part]));
});

// 不馬上失敗的話，測試會一直等，在 GitHub 上要等到逾時
test('瀏覽器中途結束：還在等的和之後再叫的，都馬上失敗', async () => {
  // Edge、Chrome 走 pipe，Firefox 走 WebSocket
  const socket = Object.assign(new EventTarget(), { send() {} });
  for (const connection of [new Cdp(new PassThrough(), new PassThrough()), new Bidi(socket)]) {
    const waiting = connection.send('還在等的');
    connection.failAll(new Error('瀏覽器結束了'));
    await assert.rejects(waiting, /瀏覽器結束了/);
    await assert.rejects(connection.send('之後再叫的'), /瀏覽器結束了/);
  }
});

// 假的 run.js 照案例的名稱做事，不開瀏覽器
async function deal(names, { count = 2, only } = {}) {
  const lines = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-deal-'));
  Object.assign(process.env, { PK_FAKE_CASES: JSON.stringify(names), PK_FAKE_DIR: dir });
  try {
    const result = await runShards({ browser: 'edge', count, only, runner: path.join(__dirname, 'fake-e2e-run.js'), log: (line) => lines.push(line) });
    // 每個案例跑了幾次
    const times = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').length);
    return { ...result, times, text: lines.join('\n') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    delete process.env.PK_FAKE_CASES;
    delete process.env.PK_FAKE_DIR;
  }
}

test('同時跑：每個案例剛好跑一次，全過是 0', async () => {
  const { code, passed, text } = await deal(['a', 'b', 'c', 'd', 'e']);
  assert.equal(code, 0, text);
  assert.deepEqual(passed.sort(), ['a', 'b', 'c', 'd', 'e']);
  assert.match(text, /5 過、0 沒過，共 5/);
});

test('同時跑：有案例沒過是 1，印出是哪個、為什麼', async () => {
  const { code, passed, text } = await deal(['a', '沒過', 'c']);
  assert.equal(code, 1, text);
  assert.deepEqual(passed.sort(), ['a', 'c']);
  assert.match(text, /2 過、1 沒過，共 3/);
  assert.match(text, /FAIL 沒過 => 測試用的失敗/);
});

// 同時開好幾個瀏覽器時電腦比較擠，單獨跑才跟只開一個瀏覽器的 run.js 一樣
test('同時跑時沒過的，最後單獨重跑一次：過了就算過，但是要列出來', async () => {
  const { code, passed, text } = await deal(['a', '偶發', 'c']);
  assert.equal(code, 0, text);
  assert.deepEqual(passed.sort(), ['a', 'c', '偶發']);
  assert.match(text, /3 過、0 沒過，共 3/);
  assert.match(text, /單獨重跑就過.*偶發/);
});

test('單獨重跑還是沒過就算沒過。沒過的太多是真的壞了，不重跑', async () => {
  const one = await deal(['a', '沒過']);
  assert.deepEqual([one.code, one.times.sort()], [1, [1, 2]], one.text);
  const many = await deal(Array.from({ length: 11 }, (_, i) => '沒過 ' + i));
  assert.deepEqual([many.code, many.times], [1, Array(11).fill(1)], many.text);
});

test('同時跑：錯誤沒有訊息，照樣算沒過', async () => {
  const { code, passed } = await deal(['a', '沒過，沒有訊息']);
  assert.equal(code, 1);
  assert.deepEqual(passed, ['a']);
  assert.equal((await deal(['a', '只有結束代碼'])).code, 1);
});

test('同時跑：瀏覽器中途掛掉，剩下的由別的瀏覽器接著跑，掛掉時在跑的那個要說沒跑完', async () => {
  const { code, passed, text } = await deal(['掛掉', 'b', 'c', 'd']);
  assert.equal(code, 2, text);
  assert.deepEqual(passed.sort(), ['b', 'c', 'd']);
  assert.match(text, /3 過、0 沒過，共 4/);
  assert.match(text, /沒跑完：掛掉/);
});

test('同時跑：有一個瀏覽器開不起來，案例由別的跑完，還是要說出來', async () => {
  const { code, passed, text } = await deal(['a', '第 1 個開不起來']);
  assert.equal(code, 2, text);
  assert.equal(passed.length, 2);
  assert.match(text, /第 1 個瀏覽器跑不起來/);
});

test('連接埠被別的程式占住就換一個，run.js 另外用的那個（加 7）也算', async () => {
  const taken = net.createServer();
  await new Promise((resolve) => taken.listen(0, '127.0.0.1', resolve));
  const { port } = taken.address();
  try {
    for (const from of [port, port - 7]) assert.ok((await freePort(from)) > from, String(from - port));
  } finally {
    taken.close();
  }
});

test('同時跑：全部掛掉、關鍵字一個都對不到，都不能算過', async () => {
  // 兩個瀏覽器都掛掉，第三個案例沒有人領
  const dead = await deal(['掛掉', '掛掉', '掛掉']);
  assert.equal(dead.code, 2, dead.text);
  assert.match(dead.text, /沒跑完：掛掉、掛掉、掛掉/);
  const none = await deal(['a', 'b'], { only: 'z' });
  assert.equal(none.code, 2, none.text);
});

test('同時跑：只跑名稱含關鍵字的', async () => {
  const { code, passed, text } = await deal(['登入 1', '登出 1', '登入 2'], { only: '登入' });
  assert.equal(code, 0, text);
  assert.deepEqual(passed.sort(), ['登入 1', '登入 2']);
});
