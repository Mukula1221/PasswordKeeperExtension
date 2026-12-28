// 三欄以上的登入框：哪一欄是帳號、密碼、其他欄位，和下次打開時對不對得上。
// 網頁上找欄位由 e2e 在真的瀏覽器測，這裡測不碰網頁的規則。執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('./load-background');

function loadLoginForm() {
  const context = vm.createContext({ PK: { contentFields: {} } });
  for (const file of ['src/shared/limits.js', 'src/content/login-form.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
  return context.PK.loginForm;
}
const { assign, match, partly } = loadLoginForm();
const plain = (value) => JSON.parse(JSON.stringify(value ?? null));

// 寫法：'名稱/提示文字=打的字'，提示文字沒寫就跟名稱一樣。開頭 * 是遮起來的，? 是名稱有點像驗證碼
function field(text) {
  const [, marks, name, label = name, value] = text.match(/^([*?]*)([^=/]*)(?:\/([^=]*))?=(.*)$/);
  return { name, label, secret: marks.includes('*'), code: marks.includes('?'), value };
}
const fields = (...texts) => texts.map(field);
// 每一欄認成什麼，照網頁上的順序
const roles = (result) => (result ? result.fields.map((f) => f.fill).join() : null);

test('看過的登入頁：最後一個遮起來的是密碼，前面那一欄是帳號', () => {
  for (const [site, list, want, username, password] of [
    ['玉山', ['id=A1', '*userName=B2', '*pxssword=C3'], 'value,user,pass', 'B2', 'C3'],
    ['臺灣銀行', ['CustID=A1', '*UserId=B2', '*UserPswd=C3'], 'value,user,pass', 'B2', 'C3'],
    ['第一銀行', ['loginCustIdFake=A1', 'loginCustIdRptSeq=', '*usrId=B2', '*pwd=C3'], 'value,none,user,pass', 'B2', 'C3'],
    ['郵局', ['cifID=A1', '*userID_1_Input=B2', '*userPWD_1_Input=C3'], 'value,user,pass', 'B2', 'C3'],
    ['兆豐、台新', ['*=A1', '*=B2', '*=C3'], 'value,user,pass', 'B2', 'C3'],
  ]) {
    const got = assign(fields(...list));
    assert.equal(roles(got), want, site);
    assert.deepEqual([got.username, got.password], [username, password], site);
  }
});

test('只有一個遮起來的：帳號照原本找到的那一欄，其他的記起來', () => {
  const nueip = assign(fields('inputCompany=CO', 'inputID=E1', '*inputPassword=P'), 1);
  assert.equal(roles(nueip), 'value,user,pass');
  assert.deepEqual([nueip.username, nueip.password], ['E1', 'P']);
  assert.equal(roles(assign(fields('email=E1', 'store=S9', '*password=P'), 0)), 'user,value,pass', '帳號不在密碼前面');
  assert.equal(assign(fields('a=1', 'b=2', '*c=3'), -1), null, '找不到帳號欄就不記');
});

test('內容只放在其他欄位，帳號和密碼不重複存', () => {
  const got = plain(assign(fields('CustID=A1', '*UserId=B2', '*UserPswd=C3')));
  assert.deepEqual(got.fields, [
    { name: 'CustID', label: 'CustID', secret: false, code: false, fill: 'value', value: 'A1' },
    { name: 'UserId', label: 'UserId', secret: true, code: false, fill: 'user' },
    { name: 'UserPswd', label: 'UserPswd', secret: true, code: false, fill: 'pass' },
  ]);
});

test('註冊、改密碼、只有兩欄：不是三欄登入', () => {
  for (const [why, list] of [
    ['註冊，確認密碼一樣', ['email=a', '*password=P', '*confirm=P']],
    ['改密碼，新密碼打兩次', ['*old=O', '*new=N', '*again=N']],
    ['改密碼，只有舊的和新的', ['*old=O', '*new=N']],
    ['一般登入', ['user=a', '*password=P']],
    ['第三欄沒打', ['company=', 'user=a', '*password=P']],
    ['沒有密碼', ['a=1', 'b=2', 'c=3']],
    ['欄位太多，不像登入', ['a=1', 'b=2', 'c=3', 'd=4', 'e=5', 'f=6', 'g=7', 'h=8', '*p=9']],
  ]) assert.equal(assign(fields(...list), 0), null, why);
});

test('像驗證碼的遮起來欄位在最後面，不能當成密碼', () => {
  assert.equal(roles(assign(fields('user=a', '*password=P', '*?token=123456'), 0)), 'user,pass,value');
});

const FORM = plain(assign(fields('CustID=A1', '*UserId=B2', '*UserPswd=C3')));
// 兆豐、台新的欄位沒有名稱，只有提示文字
const NAMELESS = plain(assign(fields('*/身分證字號=A1', '*/使用者代號=B2', '*/使用者密碼=C3')));

test('下次打開：名稱對得上就照名稱，順序換了也一樣', () => {
  assert.deepEqual(plain(match(FORM, fields('CustID=', '*UserId=', '*UserPswd='))), [0, 1, 2]);
  assert.deepEqual(plain(match(FORM, fields('*UserId=', 'CustID=', 'other=', '*UserPswd='))), [1, 0, 3]);
});

test('下次打開：沒有名稱或名稱每次都換，提示文字一樣就對得上', () => {
  assert.deepEqual(plain(match(NAMELESS, fields('*/身分證字號=', '*/使用者代號=', '*/使用者密碼=', '/驗證碼='))), [0, 1, 2]);
  assert.deepEqual(plain(match(NAMELESS, fields('*r1/身分證字號=', '*r2/使用者代號=', '*r3/使用者密碼='))), [0, 1, 2]);
});

test('對不上的都不填：改密碼頁跟三欄都遮起來的網銀長得一樣，也不能填', () => {
  assert.equal(match(NAMELESS, fields('*/目前密碼=', '*/新密碼=', '*/再輸入一次=')), null, '改密碼頁');
  assert.equal(match(NAMELESS, fields('*/=', '*/=', '*/=')), null, '什麼都沒寫');
  assert.equal(match(NAMELESS, fields('*/身分證字號=', '*/使用者密碼=')), null, '少一欄');
  assert.equal(match(FORM, fields('user=', '*password=')), null, '同一個網站另一個兩欄的登入框');
  assert.equal(match(FORM, fields('CustID=', '*new=', '*UserPswd=')), null, '網站改了其中一欄');
});

test('看得出是網站改版才提示，改密碼頁不提示', () => {
  assert.equal(partly(FORM, fields('CustID=', '*new=', '*UserPswd=')), true);
  assert.equal(partly(FORM, fields('CustID=', '*UserId=', '*UserPswd=')), false, '對得上');
  assert.equal(partly(NAMELESS, fields('*/目前密碼=', '*/新密碼=', '*/再輸入一次=')), false);
});

test('下次打開：不用填的欄位不見了沒關係，名稱重複的不能靠名稱', () => {
  const first = plain(assign(fields('id=A1', 'seq=', '*u=B2', '*p=C3')));
  assert.deepEqual(plain(match(first, fields('id=', '*u=', '*p='))), [0, -1, 1, 2]);
  assert.equal(match(FORM, fields('CustID=', 'CustID=', '*UserId=', '*UserPswd=')), null);
});
