// 從按鈕上的字看出使用者按的是登入、離開，還是跟登入無關。
// 按了哪個元素、要不要算登入，由 e2e 在真的網頁上測，這裡只測字。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('./load-background');

function loadLoginPress() {
  const file = path.join(ROOT, 'src', 'content', 'login-press.js');
  const sandbox = { PK: { clickTarget: { clickableOf: (node) => node, elementText: () => '' } } };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  return sandbox.PK.loginPress;
}

// 分錯的字和實際分到哪一類，一次全部列出來
function wrongKinds(texts, kind) {
  const { wordKind } = loadLoginPress();
  return texts.map((text) => [text, wordKind(text)]).filter(([, actual]) => actual !== kind);
}

const CASES = {
  ignore: ['重填', '取 消', '顯示密碼', '隱藏', 'Reset', 'Cancel', 'Show password', 'キャンセル', 'パスワードを表示', '취소', 'Abbrechen', 'Отмена', 'ยกเลิก',
    '關 閉', '关闭', 'Close', '閉じる', '닫기', 'Schließen', 'Закрыть', 'ปิด', 'x', 'X', '×', '✕', '✖', '✗'],
  leave: ['忘記密碼？', '忘記帳號或密碼', '無法登入？', 'Forgot password?', "Can't log in?", 'Can’t log in?', 'Trouble signing in?', 'Need help signing in?', 'パスワードをお忘れですか？', '비밀번호를 잊으셨나요?', 'Passwort vergessen?', 'Забыли пароль?', 'ลืมรหัสผ่าน',
    '找回密碼', '找回密码', '查詢密碼', '查询密码', '密碼查詢', '密码查询', '補發密碼', '补发密码', '密碼補發', '密码补发',
    'Lost your password?', 'Lost password', 'Recover your account', 'Recover password', 'Password recovery', 'Account recovery', 'パスワードの再発行', 'Восстановить пароль', 'กู้คืนรหัสผ่าน'],
  login: ['登入', '登 入', '會員登入', '登入系統', '進入系統', '送出', '下一步', 'Login', 'Log In', 'SIGN IN', 'Sign in →', 'Next', 'ログイン', '로그인', 'Anmelden', 'Войти', 'เข้าสู่ระบบ'],
  mentions: ['簡訊登入', 'QR Code 登入', '使用 Google 登入', 'Sign in with SMS', 'Log in to HR portal'],
  // 「重設密碼」常常是重設頁的送出按鈕，不算離開
  other: ['註冊', '換成英文', 'English', '我的訂單', 'Help', '重設密碼', 'Reset password'],
  '': ['', '   ', '\n'],
};

for (const [kind, texts] of Object.entries(CASES)) {
  test('按鈕上的字：' + (kind || '沒有字'), () => {
    assert.deepEqual(wrongKinds(texts, kind), []);
  });
}

// 連結上只有箭頭時，跟沒有文字的圖示一樣分不出是什麼，要當成登入，不能當成要去別的網頁
test('按鈕上的字：只有符號或圖示字型的字，當作沒有字', () => {
  assert.deepEqual(wrongKinds(['→', '»', ' > ', ''], ''), []);
});

// 小管家自己按的，認得的字比使用者按的時候少。多放一個字，就會替使用者按下以前不會按的按鈕
test('自動填完按登入：會按哪些字的按鈕，不按哪些', () => {
  const { AUTO_SUBMIT_WORDS } = loadLoginPress();
  const pressed = ['登入', '會員登入', '登錄', 'Login', 'LOG IN', 'Sign in', 'SignIn', 'Submit', '進入', '確定', '下一步', 'Next', 'Continue', 'ログイン', 'サインイン', '送信', '次へ'];
  const left = ['', '送出', '提交', '確認', '繼續', '登录', '登陸', 'Log-in', 'Sign-in', '로그인', 'Anmelden', 'Войти', 'เข้าสู่ระบบ', 'Go', 'OK', '註冊', '取消', '忘記密碼？'];
  assert.deepEqual(pressed.filter((text) => !AUTO_SUBMIT_WORDS.test(text)), [], '應該要按');
  assert.deepEqual(left.filter((text) => AUTO_SUBMIT_WORDS.test(text)), [], '不應該按');
});
