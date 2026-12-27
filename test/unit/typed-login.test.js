// 記下使用者按登入那一刻打的帳密：什麼時候用先記的、什麼時候用現在的、什麼時候作廢。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('./load-background');

const X = 'Test-Only-1';
// 網頁把密碼換成的字串。MD5 看得出是加密後的結果，ODD 看不出來
const MD5 = '0123456789abcdef0123456789abcdef';
const ODD = 'HASHED-0123456789';

// field 是登入框現在的值，other 是第二個登入框的，沒有就是 null。時間用假的，wait() 才會往前走。
// press(button) 是按下去那一刻，沒給 button 是按 Enter 或小管家自己按。type() 是真人在欄位裡打字。
// values()、otherValues() 是這時候要交給背景程式的。
function setup(t, start = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const file = path.join(ROOT, 'src', 'content', 'typed-login.js');
  const sandbox = { setTimeout, clearTimeout, Date };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  const { forget, forgetField, remember, valuesFor } = sandbox.PK.typedLogin;
  const box = {};
  const otherBox = {};
  const field = { username: '', password: '', ...start };
  const read = () => new Map([[box, { ...field }], ...(p.other ? [[otherBox, { ...p.other }]] : [])]);
  const p = {
    field,
    other: null,
    press: (button) => remember(read(), button),
    type: (key, text) => {
      field[key] = text;
      forgetField(box, key);
    },
    values: () => ({ ...valuesFor(box, { ...field }) }),
    otherValues: () => ({ ...valuesFor(otherBox, { ...p.other }) }),
    wait: (ms) => t.mock.timers.tick(ms),
    forget,
    forgetField,
  };
  return p;
}

test('沒記過就用現在的，沒記過的登入框也是', (t) => {
  const p = setup(t, { username: 'alice', password: X });
  assert.deepEqual(p.values(), { username: 'alice', password: X });
  p.press('登入');
  p.other = { username: 'bob', password: 'Test-Only-2' };
  assert.deepEqual(p.otherValues(), { username: 'bob', password: 'Test-Only-2' });
});

test('按下去之後值變了：只差最後一個字用現在的，其他用先記的', (t) => {
  for (const [then, now, want, why] of [
    ['', X, X, '那時是空的'],
    [X, '', X, '現在是空的'],
    [X, ODD, X, '整個換掉'],
    [X, X + '23', X, '多了兩個字'],
    [X, X.slice(0, -2), X, '少了兩個字'],
    [X, 'Test-Only-2', X, '一樣長，最後一個字不同'],
    [X, X + '2', X + '2', '多一個字'],
    [X, X.slice(0, -1), X.slice(0, -1), '少一個字'],
    ['', '', '', '都是空的'],
  ]) {
    // 帳號和密碼各自照規則挑，另一欄不受影響
    for (const [key, other] of [['username', 'password'], ['password', 'username']]) {
      const p = setup(t, { [key]: then, [other]: 'same' });
      p.press('登入');
      p.field[key] = now;
      assert.deepEqual(p.values(), { [key]: want, [other]: 'same' }, why + '（' + key + '）');
      t.mock.timers.reset();
    }
  }
});

test('選單的答案：按下去之後讀不到就用先記的，讀得到用現在的', (t) => {
  const p = setup(t, { username: 'alice', password: X, extra: { answer: 'first' } });
  p.press('登入');
  p.field.extra = null;
  assert.deepEqual(p.values().extra, { answer: 'first' }, '欄位被鎖起來');
  p.field.extra = { answer: 'second' };
  assert.deepEqual(p.values().extra, { answer: 'second' });
  p.field.extra = null;
  p.forget();
  assert.equal(p.values().extra, null, '作廢之後');
});

test('選單的答案：又按一次時沒有答案，不留前一次的，算同一次的照舊', (t) => {
  const p = setup(t, { username: 'alice', password: X, extra: { answer: 'first' } });
  p.press('登入');
  p.field.extra = null;
  p.wait(500);
  p.press('登入');
  assert.deepEqual(p.values().extra, { answer: 'first' }, '1 秒內同一顆按鈕');
  p.wait(1500);
  p.press('登入');
  assert.ok(!p.values().extra, '使用者改成不選問題再登入');
});

// ---- 算同一次 ----

test('1 秒內又按同一顆按鈕：算同一次，網頁換掉的不收，用先記的', (t) => {
  for (const ms of [500, 999]) {
    const p = setup(t, { username: 'alice', password: X });
    p.press('登入');
    p.field.password = ODD;
    p.wait(ms);
    p.press('登入');
    assert.equal(p.values().password, X, '隔 ' + ms + ' 毫秒');
    t.mock.timers.reset();
  }
});

test('Enter 之後 0.05 秒瀏覽器點登入按鈕：算同一次，用先記的', (t) => {
  // 網頁收到 Enter 就換掉密碼，或先清空
  for (const then of [ODD, '']) {
    const p = setup(t, { username: 'alice', password: X });
    p.press();
    p.field.password = then;
    p.wait(50);
    p.press('登入');
    assert.equal(p.values().password, X, JSON.stringify(then));
    t.mock.timers.reset();
  }
});

test('連按兩下 Enter，中間瀏覽器點了登入按鈕，網頁換掉的不收', (t) => {
  // 換上去的字串看不出是加密的
  const p = setup(t, { username: 'alice', password: X });
  p.press();
  p.field.password = ODD;
  p.wait(50);
  p.press('登入');
  p.wait(50);
  p.press();
  p.wait(50);
  p.press('登入');
  assert.equal(p.values().password, X);
});

test('小鍵盤一顆一顆按，每次多一個字，最後是完整的', (t) => {
  for (const gap of [150, 700, 1200]) {
    const p = setup(t, { username: 'alice', password: 'Test-Only-' });
    // 同一個數字連按也是一顆一顆算
    for (const key of ['1', '1', '1', '2', '3']) {
      p.press(key);
      p.field.password += key;
      assert.equal(p.values().password, p.field.password, '按到 ' + key + '，隔 ' + gap + ' 毫秒');
      p.wait(gap);
    }
    p.press('登入');
    p.field.password = ODD;
    assert.equal(p.values().password, 'Test-Only-11123', '隔 ' + gap + ' 毫秒');
    t.mock.timers.reset();
  }
});

// ---- 算新的一次，欄位裡是加密後的結果才沿用先記的 ----

// 加密後的結果，每一種規則剛好成立的和比較長的
const ENCRYPTED = [
  ['32 個十六進位', MD5],
  ['32 個大寫的十六進位', MD5.toUpperCase()],
  ['64 個十六進位', MD5 + MD5],
  ['24 個 base64，最後有兩個 =', 'aB3+'.repeat(5) + 'aB=='],
  ['44 個 base64，最後有一個 =', 'aB3/'.repeat(10) + 'aB3='],
  ['24 個網址用的 base64', 'aB3-'.repeat(5) + 'a_=='],
  ['64 個 base64，沒有 =', 'aB3+'.repeat(16)],
  ['64 個網址用的 base64，沒有 =', 'aB3_'.repeat(8) + 'aB3-'.repeat(8)],
  ['都是 *', '********'],
  ['都是圓點', '●●●●'],
];
// 差一點點的，還有網站和密碼工具會產生的密碼
const NOT_ENCRYPTED = [
  ['31 個十六進位', MD5.slice(1)],
  ['32 個，有一個不是十六進位', MD5.slice(1) + 'g'],
  ['23 個 base64，最後有兩個 =', 'aB3+'.repeat(5) + 'a=='],
  ['24 個 base64，最後有三個 =', 'aB3+'.repeat(5) + 'a==='],
  ['24 個 base64，沒有 =', 'aB3+'.repeat(6)],
  ['63 個 base64，沒有 =', 'aB3+'.repeat(15) + 'aB3'],
  ['64 個，有一個不是 base64', 'aB3+'.repeat(15) + 'aB3!'],
  ['* 裡面有一個字母', '****a***'],
  ['兩種符號', '*-*-*-*-'],
  ['都是同一個數字', '11111111'],
  ['都是同一個字母', 'aaaaaaaa'],
  ['24 個英文字母和數字', 'aB3dE6gH9jKlMnP2qRsT4vWx'],
  ['40 個英文字母和數字', 'aB3dE6gH9jKlMnP2qRsT4vWxYz5cD8fG1hJkLmN7'],
  ['用連字號接起來的英文單字', 'correct-horse-battery-staple'],
];

// 按登入之後那一欄變成 value，隔 1.5 秒再按一次，網頁又換掉。回傳要交給背景程式的
function afterSecondPress(t, key, value, start) {
  const p = setup(t, { username: 'alice', password: X, ...start });
  p.press('登入');
  p.field[key] = value;
  p.wait(1500);
  p.press('登入');
  p.field[key] = ODD;
  const got = p.values();
  t.mock.timers.reset();
  return got;
}

test('再按一次時，欄位裡是加密後的結果：使用者沒有重打，沿用先記的', (t) => {
  for (const [why, value] of ENCRYPTED) {
    assert.deepEqual(afterSecondPress(t, 'password', value), { username: 'alice', password: X }, why);
    assert.deepEqual(afterSecondPress(t, 'username', value), { username: 'alice', password: X }, why + '（帳號）');
  }
});

test('再按一次時，欄位裡不像加密後的結果：用現在的', (t) => {
  for (const [why, value] of NOT_ENCRYPTED) {
    assert.deepEqual(afterSecondPress(t, 'password', value), { username: 'alice', password: value }, why);
    assert.deepEqual(afterSecondPress(t, 'username', value), { username: value, password: X }, why + '（帳號）');
  }
});

test('先記的是空的，或先記的就像加密後的結果：用現在的', (t) => {
  for (const password of ['', MD5.toUpperCase()]) {
    assert.deepEqual(afterSecondPress(t, 'password', MD5, { password }), { username: 'alice', password: MD5 }, JSON.stringify(password));
  }
});

test('驗證碼一直打錯，網頁每次都再加密一次，中間還按了「換一張」：一直沿用最早打的', (t) => {
  const p = setup(t, { username: 'alice', password: X });
  p.press('登入');
  for (const [ms, next] of [[1000, MD5], [500, MD5.toUpperCase()], [20000, MD5 + MD5]]) {
    p.field.password = next;
    p.wait(ms);
    for (const button of ['換一張', '登入']) {
      p.press(button);
      assert.deepEqual(p.values(), { username: 'alice', password: X }, '隔 ' + ms + ' 毫秒按「' + button + '」');
      p.wait(300);
    }
  }
});

test('按下去超過 1 秒網頁才換掉，再按一次也沿用先記的', (t) => {
  const p = setup(t, { username: 'alice', password: X });
  p.press('登入');
  p.wait(1300);
  p.field.password = MD5;
  p.wait(2000);
  p.press('登入');
  assert.equal(p.values().password, X);
});

test('帳號和密碼分開看：密碼是加密後的結果沿用先記的，帳號變了用現在的', (t) => {
  const p = setup(t, { username: 'alice', password: X });
  p.press('登入');
  Object.assign(p.field, { username: 'bob', password: MD5 });
  p.wait(1500);
  p.press('登入');
  assert.deepEqual(p.values(), { username: 'bob', password: X });
});

// ---- 網頁替使用者換上的值，不是加密 ----

test('打了字、按「產生密碼」，0.5 秒後按註冊或按 Enter：用產生的', (t) => {
  for (const button of ['註冊', undefined]) {
    const p = setup(t, { username: 'alice', password: 'abc' });
    p.press('產生密碼');
    p.field.password = 'Test-Only-made-1';
    p.wait(500);
    p.press(button);
    p.field.password = ODD;
    assert.equal(p.values().password, 'Test-Only-made-1', button || 'Enter');
    t.mock.timers.reset();
  }
});

test('按 Enter 註冊被退回，馬上按「產生密碼」再按註冊：用產生的', (t) => {
  const p = setup(t, { username: 'alice', password: 'abc' });
  p.press();
  p.wait(50);
  p.press('註冊');
  p.wait(450);
  p.press('產生密碼');
  p.field.password = 'Test-Only-made-1';
  p.wait(300);
  p.press('註冊');
  assert.equal(p.values().password, 'Test-Only-made-1');
});

test('按了「產生密碼」，隔 1.5 秒再按一次或按註冊：用最後產生的', (t) => {
  for (const start of ['abc', '']) {
    for (const times of [1, 2]) {
      const p = setup(t, { username: 'alice', password: start });
      for (let i = 1; i <= times; i++) {
        p.press('產生密碼');
        p.field.password = 'Test-Only-made-' + i;
        p.wait(1500);
      }
      p.press('註冊');
      p.field.password = ODD;
      assert.equal(p.values().password, 'Test-Only-made-' + times, JSON.stringify([start, times]));
      t.mock.timers.reset();
    }
  }
});

test('螢幕鍵盤或產生密碼的小視窗，按「確定」才放進密碼欄，放了兩次：用第二次的', (t) => {
  // 中間登入失敗過也一樣
  for (const between of [[], ['登入']]) {
    const p = setup(t, { username: 'alice' });
    p.press('確定');
    p.field.password = '135790';
    p.wait(1500);
    for (const button of between) {
      p.press(button);
      p.wait(1500);
    }
    p.press('確定');
    p.field.password = '135799';
    p.wait(1500);
    p.press('登入');
    assert.equal(p.values().password, '135799', JSON.stringify(between));
    t.mock.timers.reset();
  }
});

test('登入失敗後網頁把帳號還原成預先帶好的 bob，再打 bob 的密碼登入：帳號是 bob', (t) => {
  const p = setup(t, { username: 'alice', password: 'Test-Only-wrong' });
  p.press('登入');
  Object.assign(p.field, { username: 'bob', password: '' });
  p.wait(1500);
  p.type('password', X);
  p.press('登入');
  assert.deepEqual(p.values(), { username: 'bob', password: X });
});

test('預先帶好 admin，按「訪客登入」換成 guest，再按登入：用 guest', (t) => {
  const p = setup(t, { username: 'admin', password: 'Test-Only-admin' });
  p.press('訪客登入');
  Object.assign(p.field, { username: 'guest', password: 'Test-Only-guest' });
  p.wait(1500);
  p.press('登入');
  assert.deepEqual(p.values(), { username: 'guest', password: 'Test-Only-guest' });
});

test('登入失敗後用網頁上的小鍵盤重打：用重打的', (t) => {
  // 網頁有沒有清空密碼欄都一樣。div 做的小鍵盤認不得，一次就變成重打的
  const p = setup(t, { username: 'alice', password: 'Test-Only-wrong' });
  p.press('登入');
  p.field.password = MD5;
  p.wait(1500);
  p.field.password = X;
  p.press('登入');
  assert.equal(p.values().password, X);
  // 按鈕做的小鍵盤，一顆一顆按。打滿就自己送出的網頁，用的是按下去這時候的值
  p.field.password = '';
  p.wait(1500);
  for (const key of ['1', '1', '2']) {
    p.press(key);
    p.field.password += key;
    assert.equal(p.values().password, p.field.password);
    p.wait(200);
  }
  p.press('登入');
  p.field.password = ODD;
  assert.equal(p.values().password, '112');
});

// ---- 又打了字，只作廢打字的那一欄 ----

test('帳號打錯，只改帳號再按登入：帳號用現在的，密碼沿用先記的', (t) => {
  for (const ms of [500, 1500]) {
    const p = setup(t, { username: 'alcie', password: X });
    p.press('登入');
    p.field.password = MD5;
    p.wait(ms);
    p.type('username', 'alice');
    assert.deepEqual(p.values(), { username: 'alice', password: X }, '還沒再按之前，隔 ' + ms + ' 毫秒');
    p.wait(3000);
    p.press('登入');
    p.field.username = ODD;
    assert.deepEqual(p.values(), { username: 'alice', password: X }, '再按之後，隔 ' + ms + ' 毫秒');
    t.mock.timers.reset();
  }
});

test('密碼打錯，只改密碼再按登入：密碼用現在的，帳號沿用先記的', (t) => {
  // 帳號也被網頁加密
  const p = setup(t, { username: 'alice', password: 'Test-Only-wrong' });
  p.press('登入');
  Object.assign(p.field, { username: MD5, password: MD5 });
  p.wait(1500);
  p.type('password', X);
  p.press('登入');
  p.field.password = ODD;
  assert.deepEqual(p.values(), { username: 'alice', password: X });
});

test('使用者打的密碼自己就像加密後的結果，照記', (t) => {
  const p = setup(t, { username: 'alice', password: X });
  p.press('登入');
  p.wait(1500);
  p.type('password', MD5);
  p.press('登入');
  p.field.password = ODD;
  assert.equal(p.values().password, MD5);
});

test('按了之後才出現的登入框，在裡面打字：先記的整個作廢', (t) => {
  const p = setup(t, { username: 'alice', password: X });
  p.press('登入');
  p.field.password = ODD;
  p.forgetField({}, 'password');
  assert.equal(p.values().password, ODD);
});

// 網頁自己按框外面的登入鈕時，content.js 挑第一個有密碼的框。失敗的那個先記的密碼還留著就會挑錯
test('兩個登入框，在一個登入失敗，改到另一個打字：失敗的那個先記的不留', (t) => {
  const p = setup(t);
  p.other = { username: 'bob', password: 'Test-Only-wrong' };
  p.press('登入');
  p.other = { username: 'bob', password: '' };
  p.wait(1500);
  assert.equal(p.otherValues().password, 'Test-Only-wrong');
  p.type('password', X);
  assert.equal(p.otherValues().password, '');
  assert.equal(p.values().password, X);
});

// ---- 到期、作廢 ----

test('30 秒到期之後用現在的，又按一次就重新算 30 秒', (t) => {
  const p = setup(t, { username: 'alice', password: X });
  p.press('登入');
  p.field.password = MD5;
  p.wait(29999);
  assert.equal(p.values().password, X);
  p.press('登入');
  p.wait(29999);
  assert.equal(p.values().password, X, '又按一次之後重新算');
  p.wait(1);
  assert.equal(p.values().password, MD5);
  p.press('登入');
  assert.equal(p.values().password, MD5, '到期之後再按，不會把先記的帶回來');
});

test('作廢之後用現在的，再按也不會把先記的帶回來', (t) => {
  const p = setup(t, { username: 'alice', password: X });
  p.press('登入');
  p.field.password = MD5;
  p.forget();
  assert.equal(p.values().password, MD5);
  p.wait(500);
  p.press('登入');
  assert.equal(p.values().password, MD5);
});
