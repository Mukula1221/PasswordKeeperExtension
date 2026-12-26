// 從網頁上的字看出表單是註冊還是登入。看哪顆按鈕、哪個標題由 e2e 在真的網頁上測，這裡只測字。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('./load-background');

function loadSignupForm() {
  const file = path.join(ROOT, 'src', 'content', 'signup-form.js');
  const sandbox = { PK: { clickTarget: {}, contentFields: {}, loginPress: {} } };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  return sandbox.PK.signupForm;
}

const { buttonKind, pageKind, saysNewPassword } = loadSignupForm();

// 分錯的一次全部列出來
const wrongButtons = (texts, kind, host = 'shop.example.test') => texts.map((t) => [t, buttonKind(t, host)]).filter(([, got]) => got !== kind);

test('按鈕寫註冊', () => {
  assert.deepEqual(wrongButtons([
    '註冊', '註 冊', '註冊並同意', '同意並加入', '使用電子郵箱帳號註冊', '免費註冊', '立即註冊', '會員註冊', '註冊新帳號', '建立帳號', '建立新帳戶', '加入會員', '立即加入會員', '申請帳號',
    '注册', '立即注册', '创建账号', '加入会员',
    'Sign up', 'Sign Up for Free', 'SIGN UP →', 'Signup', 'Sign up with email', 'create account', 'CREATE YOUR ACCOUNT', 'Create a new account', 'Create free account', 'Register', 'Register now', 'Agree & Join', 'Join now', 'Join for free',
    '新規登録', '会員登録', '無料会員登録', 'アカウントを作成', 'アカウント作成', '登録する', '登録',
    '회원가입', '회원 가입', '가입하기', '계정 만들기',
    'Registrieren', 'Jetzt registrieren', 'Konto erstellen', 'Konto anlegen',
    'Зарегистрироваться', 'Создать аккаунт', 'Создать учётную запись',
    'สมัครสมาชิก', 'ลงทะเบียน', 'สร้างบัญชี',
  ], 'signup'), []);
});

test('按鈕寫登入', () => {
  assert.deepEqual(wrongButtons([
    '登入', '登 入', '會員登入', '登入系統', '登录', '登陸', 'Login', 'LOG IN', 'Log in to Sentry', 'Sign in', 'Sign in →', 'Log on', 'ログイン', 'サインイン', '로그인', 'Anmelden', 'Einloggen', 'Войти', 'Вход', 'เข้าสู่ระบบ',
  ], 'login'), []);
});

test('按鈕看不出是註冊還是登入', () => {
  assert.deepEqual(wrongButtons([
    '', '→', '繼續', '下一頁', '下一步', '送出', '確定', 'Next', 'Continue', 'Submit', 'OK', 'Get started', '免費試用',
    // 兩種都有
    '登入／註冊', '登入或註冊', 'Login or Register', 'Log in / Sign up', 'ログイン・新規登録',
    // 用別家的帳號
    '使用 Google 登入', '使用 Google 註冊', 'Sign in with Google', 'Sign up with Google', 'Sign up with Apple', 'Continue with Facebook', 'LINE 登入', 'Google アカウントで登録', 'Mit Google registrieren',
    // 換到另一頁的按鈕，不是這個表單的送出按鈕
    '改為登入', '返回登入', '已經有帳號？登入', '還沒有帳號？註冊', '沒有帳號？立即註冊', 'Back to login', 'Already have an account? Log in', "Don't have an account? Sign up", 'Sign up instead',
    // 不是帳號的事
    '顯示密碼', 'Toggle password visibility', 'Show and hide password', 'Redeem promo code', '加入購物車', '加入最愛', '加入會議', 'Join', 'Join meeting', 'Join Webinar', '設定新密碼並登入',
  ], ''), []);
});

test('按鈕上寫的是自己網站的名稱，不算別家的帳號', () => {
  assert.deepEqual(wrongButtons(['Sign in to GitHub', 'Sign in'], 'login', 'github.com'), []);
  assert.deepEqual(wrongButtons(['Join LinkedIn', '建立「Yahoo」帳號'], 'signup', 'www.linkedin.com.yahoo.com'), []);
});

const kindOf = (heading, title, route, form = '') => pageKind({ heading, title, route, form });

test('網址、標題、表單名稱：註冊頁', () => {
  const pages = [
    ['Create your account', 'Signup | Docker', '/signup'],
    ['Start with your free account today.', 'Create New Account | Sign up to Zoho', '/signup.html', 'signupform'],
    ['註冊', '註冊一個免費的Todoist帳戶', '/auth/signup'],
    ['註冊', '註冊會員 | 露天市集 | 全台最大的網路購物市集', '/user/register_profile.htm'],
    ['開始使用 GitLab', '註冊 · GitLab', '/users/sign_up', 'new_new_user'],
    ['立即免費加入 LinkedIn！', '註冊 | LinkedIn', '/signup', 'join-form'],
    ['建立「Yahoo」帳號', '建立帳號 | Yahoo', '/account/create'],
    ['建立您的免費MEGA帳戶', '註冊 - MEGA', '/register'],
    ['Create a new account', 'Sign up | Supabase Dashboard', '/dashboard/sign-up', 'sign-up-form'],
    ['', '會員專區', '/Member/Register.aspx'],
    ['', 'My shop', '/#/register'],
    ['新規会員登録', 'マイページ', '/mypage'],
  ];
  assert.deepEqual(pages.map((p) => [p[2], kindOf(...p)]).filter(([, got]) => got !== 'signup'), []);
});

test('網址、標題、表單名稱：登入頁、兩種都有、都沒有', () => {
  const wrong = (pages, want) => pages.map((p) => [p, kindOf(...p)]).filter(([, got]) => got !== want);
  assert.deepEqual(wrong([
    ['登入', '登入 LinkedIn | LinkedIn', '/login/'],
    ['Sign in to GitHub', 'Sign in to GitHub · GitHub', '/login'],
    ['Log in to PyPI', 'Log in · PyPI', '/account/login/', 'login-form'],
    ['Keep building on Render', 'Render Dashboard', '/login-next'],
    ['本站採用 WordPress 建置', 'WordPress.org 登入 | WordPress.org 繁體中文', '/', 'loginform'],
    ['Login Page', 'The Internet', '/login', 'login'],
    ['Welcome back', 'Sign in | Supabase Dashboard', '/dashboard/sign-in', 'sign-in-form'],
  ], 'login'), []);
  assert.deepEqual(wrong([
    ['建立帳號', '登入', '/login'],
    ['', '登入或註冊', '/auth'],
  ], 'mixed'), []);
  assert.deepEqual(wrong([
    ['帳號設定', '設定', '/settings/security'],
    ['請輸入密碼', '內部系統', '/'],
    // 說的是已經註冊過的帳號，不是要註冊
    ['請輸入您註冊的信箱和密碼', '會員專區', '/member'],
    ['已註冊會員請輸入密碼', '會員專區', '/member'],
    ['Enter your registered email', 'My shop', '/'],
    ['ご登録のメールアドレスとパスワード', 'マイページ', '/'],
    ['登録済みの方', 'マイページ', '/'],
    ['가입한 이메일과 비밀번호', '마이페이지', '/'],
    ['', 'Joint venture news', '/adjoint/registry-list'],
    ['', '', ''],
  ], ''), []);
});

test('密碼欄自己寫著是新密碼', () => {
  const wrong = (texts, want) => texts.filter((t) => saysNewPassword(t) !== want);
  assert.deepEqual(wrong([
    'Create a password', 'Create password', 'Choose a password', 'Set a password', 'New password', '建立密碼', '設定密碼', '設定新密碼', '新密碼', '請輸入新密碼', '自訂密碼', '设置密码',
    '新しいパスワード', 'パスワードを設定', '새 비밀번호', '비밀번호 설정', 'Neues Passwort', 'Passwort festlegen', 'Новый пароль', 'Придумайте пароль', 'รหัสผ่านใหม่', 'ตั้งรหัสผ่าน',
    'new_password', 'newPassword', 'new-pwd', 'txtNewPwd',
  ], true), []);
  assert.deepEqual(wrong([
    '', '密碼', 'Password', '目前密碼', '舊密碼', 'Current password', '請輸入您設定的密碼', 'password', 'userpass1', 'new_user[password]', 'login-password3', '登入密碼',
  ], false), []);
});
