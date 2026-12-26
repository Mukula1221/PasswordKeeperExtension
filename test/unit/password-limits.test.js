// 從網頁上的字讀出網站對密碼的限制。要讀哪些字、離哪個欄位近，由 e2e 在真的網頁上測，這裡只測看不看得懂。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('./load-background');

function loadLimits() {
  const file = path.join(ROOT, 'src', 'content', 'password-limits.js');
  const sandbox = { PK: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  return sandbox.PK.passwordLimits;
}

const { limitsFromTexts } = loadLimits();
// 只比有列出來的那幾項，沒列的要是沒讀到
const KEYS = ['min', 'max', 'symbols'];
function wrong(cases) {
  return cases
    .map(([text, want]) => {
      const got = limitsFromTexts([].concat(text));
      return [text, Object.fromEntries(KEYS.filter((k) => got[k] !== undefined).map((k) => [k, got[k]])), want];
    })
    .filter(([, got, want]) => KEYS.some((k) => got[k] !== want[k]));
}

test('長度的範圍', () => {
  assert.deepEqual(wrong([
    ['6 ~ 15 字', { min: 6, max: 15 }],
    ['密碼長度 6～12 碼', { min: 6, max: 12 }],
    ['請輸入 8-16 個字元', { min: 8, max: 16 }],
    ['８～２０碼', { min: 8, max: 20 }],
    ['長度為8到12位', { min: 8, max: 12 }],
    ['密碼長度：8-12', { min: 8, max: 12 }],
    ['Between 8 and 20 characters', { min: 8, max: 20 }],
    ['8–64 characters', { min: 8, max: 64 }],
    ['Must be 8 to 12 characters long.', { min: 8, max: 12 }],
    ['8-14 alphanumeric characters', { min: 8, max: 14, symbols: '' }],
    ['8文字以上16文字以内', { min: 8, max: 16 }],
    ['8〜16文字', { min: 8, max: 16 }],
    ['8~16자', { min: 8, max: 16 }],
    ['8 碼以上，12 碼以下', { min: 8, max: 12 }],
    ['8 bis 20 Zeichen', { min: 8, max: 20 }],
    ['от 8 до 20 символов', { min: 8, max: 20 }],
    ['8-20 ตัวอักษร', { min: 8, max: 20 }],
  ]), []);
});

test('只寫上限或只寫下限', () => {
  assert.deepEqual(wrong([
    ['最多 12 個字元', { max: 12 }],
    ['不可超過12碼', { max: 12 }],
    ['密碼長度不得超過 10 碼', { max: 10 }],
    ['12 碼以內', { max: 12 }],
    ['密碼長度上限為 16', { max: 16 }],
    ['Maximum 16 characters', { max: 16 }],
    ['Maximum length: 16', { max: 16 }],
    ['No more than 20 characters', { max: 20 }],
    ['up to 12 characters', { max: 12 }],
    ['16 characters or less', { max: 16 }],
    ['Password must not exceed 14 characters', { max: 14 }],
    ['至少 8 碼', { min: 8 }],
    ['至少需要 8 個字元', { min: 8 }],
    ['8 碼以上', { min: 8 }],
    ['不得少於 10 碼', { min: 10 }],
    ['At least 10 characters', { min: 10 }],
    ['Minimum 12 characters', { min: 12 }],
    ['8+ characters', { min: 8 }],
    ['8 or more characters', { min: 8 }],
    ['少なくとも 8 文字', { min: 8 }],
    ['최소 10자', { min: 10 }],
    ['Mindestens 10 Zeichen', { min: 10 }],
    ['Höchstens 16 Zeichen', { max: 16 }],
    ['maximal 16 Zeichen', { max: 16 }],
    ['не менее 8 символов', { min: 8 }],
    ['не более 16 символов', { max: 16 }],
    ['อย่างน้อย 8 ตัวอักษร', { min: 8 }],
    ['ไม่เกิน 16 ตัวอักษร', { max: 16 }],
  ]), []);
});

const WITHOUT_TAGS = '!"#$%\'()*+,-./:;=?@[\\]^_`{|}~';

test('常見的網站和框架實際會寫的說明、錯誤訊息', () => {
  assert.deepEqual(wrong([
    // Rails、Laravel、ASP.NET Identity 內建的
    ['Password is too long (maximum is 72 characters)', { max: 72 }],
    ['Password is too short (minimum is 8 characters)', { min: 8 }],
    ['The password may not be greater than 20 characters.', { max: 20 }],
    ['The password must be at least 8 characters.', { min: 8 }],
    ['The Password must be at least 6 and at max 100 characters long.', { max: 100 }],
    ["Your password can't be longer than 16 characters", { max: 16 }],
    ['Password cannot be more than 20 characters', { max: 20 }],
    ['Use 8 or more characters with a mix of letters, numbers & symbols', { min: 8 }],
    ['zwischen 8 und 20 Zeichen', { min: 8, max: 20 }],
    ['8 oder mehr Zeichen', { min: 8 }],
    ['8 и более символов', { min: 8 }],
    ['8 ตัวอักษรขึ้นไป', { min: 8 }],
    ['16文字まで', { max: 16 }],
    ['8文字以上32文字以下で入力してください', { min: 8, max: 32 }],
    ['8자 이상 16자 이하', { min: 8, max: 16 }],
    ['密碼長度須介於 8 與 20 碼之間', { min: 8, max: 20 }],
    ['密碼長度必須介於 8 到 20 之間', { min: 8, max: 20 }],
    ['8 至 16 個半形字元', { min: 8, max: 16 }],
    ['6-12 alphanumeric', { min: 6, max: 12, symbols: '' }],
    ['密碼長度不可大於 12 碼', { max: 12 }],
    ['不得多於 12 個字元', { max: 12 }],
    ['不要超過 12 碼', { max: 12 }],
    ['密碼超過 12 碼', { max: 12 }],
    ['密碼少於 8 碼', { min: 8 }],
    ['不可小於 8 碼', { min: 8 }],
    ['密碼須為6至12碼英數字混合，英文字母大小寫視為不同', { min: 6, max: 12, symbols: '' }],
    ['密碼需為8-12碼，且不可為連續3碼以上相同之英數字', { min: 8, max: 12, symbols: '' }],
    ['最少8個字元，最多15個字元', { min: 8, max: 15 }],
    ['您的密碼已超過90天未變更，請輸入8碼以上', { min: 8 }],
  ]), []);
});

test('「要超過幾碼」說的是下限，不能當成上限', () => {
  assert.deepEqual(wrong([
    ['密碼長度需大於 8 碼', { min: 8 }],
    ['密碼長度必須超過 8 碼', { min: 8 }],
    ['Must exceed 8 characters', { min: 8 }],
    ['Password must be longer than 8 characters', { min: 8 }],
    ['Password should be more than 10 characters', { min: 10 }],
  ]), []);
});

test('可以用哪些字', () => {
  assert.deepEqual(wrong([
    ['6-12碼英數字', { min: 6, max: 12, symbols: '' }],
    ['密碼需為 8 至 12 碼之英文及數字', { min: 8, max: 12, symbols: '' }],
    ['限英文字母與數字', { symbols: '' }],
    ['半角英数字8〜16文字', { min: 8, max: 16, symbols: '' }],
    ['영문, 숫자 조합 8~16자', { min: 8, max: 16, symbols: '' }],
    ['Letters and numbers only', { symbols: '' }],
    ['不可包含特殊符號', { symbols: '' }],
    ['特殊字元不可使用', { symbols: '' }],
    ['No special characters', { symbols: '' }],
    ['記号は使用できません', { symbols: '' }],
    ['특수문자 사용 불가', { symbols: '' }],
    ['8-16 Zeichen, nur Buchstaben und Zahlen', { min: 8, max: 16, symbols: '' }],
    ['Keine Sonderzeichen', { symbols: '' }],
    ['Sonderzeichen sind nicht erlaubt', { symbols: '' }],
    ['только буквы и цифры', { symbols: '' }],
    ['без специальных символов', { symbols: '' }],
    ['ห้ามใช้อักขระพิเศษ', { symbols: '' }],
    ['ใช้ได้เฉพาะตัวอักษรและตัวเลข', { symbols: '' }],
    ['Special characters are not allowed', { symbols: '' }],
    ['特殊符號僅限 !@#$%', { symbols: '!@#$%' }],
    ['可使用的符號：! @ # $ % ^ & *', { symbols: '!@#$%^&*' }],
    ['special characters (!@#$%^&*)', { symbols: '!@#$%^&*' }],
    ['one of these symbols: !, @, #, $', { symbols: '!@#$' }],
    ['特殊符號請勿使用', { symbols: '' }],
    ['請避免使用特殊符號', { symbols: '' }],
    ['除特殊符號外皆可使用', { symbols: '' }],
    // 列出來的是不收的符號
    ['特殊符號 !@#$%^&*.,; 除外', { symbols: '' }],
    ['可使用特殊符號，除 < > & 外', { symbols: WITHOUT_TAGS }],
    ['Special characters are allowed (except <, >, &)', { symbols: WITHOUT_TAGS }],
    ['需包含特殊符號，但不可使用 < > &', { symbols: WITHOUT_TAGS }],
    // 要有符號，或沒提到符號限制的，照使用者的選項
    ['需包含大小寫英文、數字及特殊符號', {}],
    ['8-20 characters with letters, numbers and symbols', { min: 8, max: 20 }],
    ['不可與帳號相同，需含特殊符號', {}],
    ['不可與帳號相同，包含特殊符號', {}],
    ['Mindestens ein Sonderzeichen', {}],
    ['хотя бы один специальный символ', {}],
    ['ต้องมีอักขระพิเศษอย่างน้อย 1 ตัว', {}],
    // ASP.NET Identity 內建的錯誤訊息，「非英數字」是要有符號
    ['Passwords must have at least one non alphanumeric character.', {}],
    ['密碼必須至少有一個非英數字元', {}],
    ['密码必须至少包含一个非字母数字字符', {}],
    // 「不可超過」說的是長度，不是符號
    ['密碼不可超過 12 碼，包含英文、數字、特殊符號', { max: 12 }],
    ['Must not exceed 12 characters and contain a special character', { max: 12 }],
    ['No more than 12 characters, including a symbol', { max: 12 }],
    ['ไม่เกิน 16 ตัวอักษร มีอักขระพิเศษ', { max: 16 }],
    ['Darf nicht dem Benutzernamen entsprechen und muss ein Sonderzeichen enthalten', {}],
    ['Не должен совпадать с логином, должен содержать спецсимвол', {}],
    ['не более 16 символов, включая специальные символы', { max: 16 }],
    // 列成好幾行的，一行只寫一個條件
    [['8–20 characters', 'Letters and numbers', 'At least one special character'], { min: 8, max: 20 }],
    [['8-20 碼', '不可使用特殊符號'], { min: 8, max: 20, symbols: '' }],
    [['不可全為特殊符號', '需包含特殊符號'], {}],
    // 列出來的是不收的，別的符號可以用
    [['需包含至少一個特殊符號', '不可包含下列符號：\' " < > &'], { symbols: '!#$%()*+,-./:;=?@[\\]^_`{|}~' }],
    [['At least one special character', 'Symbols < > & are not allowed'], { symbols: WITHOUT_TAGS }],
    // 沒說一定要有符號的，分不出是舉例還是只有那幾個，都不放
    ['不可使用特殊符號 !@#$%', { symbols: '' }],
  ]), []);
});

test('要求一定要有的字，使用者沒勾也要放', () => {
  const needs = (text) => {
    const { upper, digits, symbol } = limitsFromTexts([text]);
    return [!!upper, !!digits, !!symbol];
  };
  assert.deepEqual(needs('需包含大小寫英文、數字及特殊符號'), [true, true, true]);
  assert.deepEqual(needs('At least one uppercase letter and one number'), [true, true, false]);
  assert.deepEqual(needs('6-12 碼英數字'), [false, true, false]);
  assert.deepEqual(needs('Passwords must have at least one non alphanumeric character.'), [false, false, true]);
  assert.deepEqual(needs('密碼必須至少有一個非英數字元'), [false, false, true]);
  assert.deepEqual(needs('Mindestens ein Großbuchstabe und eine Ziffer'), [true, true, false]);
  assert.deepEqual(needs('不可使用特殊符號'), [false, false, false]);
  assert.deepEqual(needs('請牢記您的密碼'), [false, false, false]);
});

test('不是密碼限制的不能讀到', () => {
  assert.deepEqual(wrong([
    ['優惠期間 6-12 個月', {}],
    ['適合 6-12 歲', {}],
    ['2026-12-27', {}],
    ['客服電話 02-1234-5678', {}],
    ['運費 60-120 元', {}],
    ['手機號碼 10 碼', {}],
    ['密碼輸入錯誤 3 次會鎖定', {}],
    ['密碼 90 天要換一次', {}],
    ['最多可登入 5 次', {}],
    ['至少包含 1 個大寫字母', {}],
    ['No more than 2 identical characters in a row', {}],
    ['不可有 3 個以上連續相同的字元', {}],
    ['第 8 到 12 頁', {}],
    ['', {}],
  ]), []);
});

test('同一段有帳號也有密碼的，讀密碼的那一段', () => {
  assert.deepEqual(wrong([
    ['帳號：4～10 碼；密碼：8～16 碼', { min: 8, max: 16 }],
    ['密碼：8～16 碼；帳號：4～10 碼', { min: 8, max: 16 }],
    ['請輸入 8～16 碼的密碼', { min: 8, max: 16 }],
  ]), []);
});

test('從文字讀到的上限，最短只縮到 8 碼，太短的當作讀錯', () => {
  assert.deepEqual(wrong([
    ['密碼 4～6 碼', { min: 4, max: 8 }],
    ['密碼 6～7 碼', { min: 6, max: 8 }],
    ['最多 3 個字元', {}],
  ]), []);
});

test('兩段文字寫的不一樣時取比較嚴的，兜不起來就用前面那一段', () => {
  assert.deepEqual(wrong([
    [['8-20 碼', '密碼長度不可超過 12 碼'], { min: 8, max: 12 }],
    [['6～12 碼', '8～16 碼'], { min: 8, max: 12 }],
    [['8～10 碼', '12～16 碼'], { min: 8, max: 10 }],
  ]), []);
});
