// 密碼健檢的「太弱」。清單在 src/options/common-passwords.js，由 tools/common-passwords.js 產生。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCipheriv } = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, loadBackground, POPUP } = require('./load-background');

function loadWeak() {
  const sandbox = { PK: {}, URL };
  vm.createContext(sandbox);
  for (const f of ['src/shared/domain.js', 'src/options/common-passwords.js', 'src/options/weak-passwords.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, { filename: f });
  }
  return sandbox.PK;
}

const PK = loadWeak();
const { weakReason } = PK.weakPasswords;
const reasonOf = (password, username = 'someone@example.test', host = 'shop.example.test') => weakReason({ password, username, host });

// 判斷錯的一次全部列出來
function wrong(cases, want) {
  return cases.map((c) => [c, reasonOf(...[].concat(c))]).filter(([, got]) => got !== want);
}

test('不到 8 個字、只有一種字元', () => {
  assert.deepEqual(wrong(['', 'Ab1!', 'Kx8#mQ2'], 'short'), []);
  assert.deepEqual(wrong(['password', 'kxmqzwvt', '48291735', '!@#$%^&*'], 'classes'), []);
});

test('常見密碼清單裡的，大小寫、結尾多加的數字和符號不算', () => {
  assert.deepEqual(wrong(['a1b2c3d4', 'A1B2C3D4', 'a1b2c3d4!', 'A1b2c3d4#99', '1q2w3e4r', '1Q2w3e4r5t', '1q2w3e4r!!'], 'common'), []);
});

test('用了帳號或網站名稱', () => {
  assert.deepEqual(wrong([
    ['wendell0101', 'wendell'],
    ['Wendell840317!', 'wendell840317@example.test'],
    ['wang.ming99', 'wang.ming'],
    ['Shopee#2024', 'someone', 'www.shopee.tw'],
    ['gitlab@88', 'someone', 'gitlab.example.test'],
  ], 'personal'), []);
  // 剩下的夠長就算了
  assert.equal(reasonOf('wendellKx8#mQ2z', 'wendell'), '');
  // 帳號太短的不看
  assert.equal(reasonOf('ab#Kx8mQ', 'ab', '192.168.1.1'), '');
});

test('連續的鍵、連續或重複的字、日期', () => {
  assert.deepEqual(wrong(['Zx!123456', 'Tp#123456', 'Vb111111', 'Kq19850412', 'Kq1985-04-12', 'aaaa1111!', 'Kq9!Kq9!Kq9!', 'Poiuytr1!', '7ujm8ik,'], 'pattern'), []);
});

test('常見的單字加數字或符號，或換成長得像的字', () => {
  assert.deepEqual(wrong(['P@ssw0rd', 'p@ssw0rd!!', 'P@ssw0rd99', 'Taiwan2024', 'taiwan#88', 'Michael85!', '99dragon!', 'Sunsh1ne#7', 'Sunflower20!', 'michael19850412'], 'word'), []);
});

test('夠強的不能算太弱', () => {
  assert.deepEqual(wrong([
    'Kx8#mQ2z', 'xQ7bTz2pLm9R', 'correct-horse-battery-staple', 'Magnetism-Impound-Wolverine7', 'magnetism impound wolverine',
    // 單字以外還有別的英文字母
    'dragonXk9$', 'Same-pass-123', 'Intranet-pass-456', 'Test-Only-made-1234', '密碼小管家真好用2024',
  ], ''), []);
});

// 每次都一樣的亂數：用固定的金鑰加密一串 0。
// 真的隨機的話，幾十萬組裡會有一組剛好像單字或日期，這個測試就會偶爾無故變紅
function fixRandom(bg) {
  const stream = createCipheriv('aes-256-ctr', Buffer.alloc(32), Buffer.alloc(16));
  const getRandomValues = (array) => {
    new Uint8Array(array.buffer).set(stream.update(Buffer.alloc(array.byteLength)));
    return array;
  };
  bg.run('globalThis').crypto = { getRandomValues };
}

test('小管家自己產生的密碼不能算太弱', async () => {
  const bg = loadBackground();
  fixRandom(bg);
  const chars = { mode: 'chars', upper: true, lower: true, digits: true, symbols: true };
  const plans = [
    ['預設', chars, 1500],
    ['短一點的', { ...chars, symbols: false, minLength: 12, maxLength: 12 }, 1500],
    ['三個單字', { mode: 'words', words: 3, separator: '-', capitalize: true, addNumber: true }, 500],
    ['六個單字', { mode: 'words', words: 6, separator: ' ', capitalize: false, addNumber: false }, 500],
  ];
  for (const [name, options, times] of plans) {
    const flagged = [];
    const seen = new Set();
    for (let i = 0; i < times; i++) {
      const { password } = (await bg.send({ type: 'password.generate', options }, POPUP)).data;
      seen.add(password);
      if (reasonOf(password)) flagged.push([password, reasonOf(password)]);
    }
    assert.deepEqual(flagged, [], name);
    assert.equal(seen.size, times, name + '：每一組都要不一樣，不然這個測試沒測到東西');
  }
});

test('清單檔：都是小寫、排好、沒有重複，也沒有像 email 的', () => {
  const { date, count, sources, words, list } = PK.commonPasswords;
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(sources.length, 4);
  assert.ok(count > 100000, '四份合起來有幾筆不一樣的：' + count);
  const all = { words: words.split(' '), list: list.split(' ') };
  assert.deepEqual(all.words.filter((w) => !/^[a-z]{4,}$/.test(w)), []);
  assert.deepEqual(all.list.filter((p) => !/^[!-@[-~]{8,}$/.test(p) || /@[^@]+\.[a-z]{2,}/.test(p) || /\d{9,}/.test(p)), []);
  for (const [name, rows] of Object.entries(all)) {
    assert.ok(rows.length > 10000, name + ' 只有 ' + rows.length + ' 筆');
    assert.deepEqual(rows, [...new Set(rows)].sort(), name + ' 要排好、不重複');
  }
});
