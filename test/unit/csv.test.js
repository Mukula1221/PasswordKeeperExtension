// CSV 的讀和寫（src/options/csv.js）：讀得懂各瀏覽器匯出的檔案，自己匯出的再讀回來要一樣。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('./load-background');

const sandbox = { TextDecoder };
const file = path.join(ROOT, 'src', 'options', 'csv.js');
vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
const { csvFrom, rowsFromCsv } = sandbox.PK.csv;
const read = (text) => JSON.parse(JSON.stringify(rowsFromCsv(text)));

test('匯出再讀回來，逗號、引號、換行、前後空白都一樣', () => {
  const entry = { host: 'a.example', origin: 'https://a.example:8443', username: 'wang, "ming"', password: ' p"w,1\n2 ', note: '第一行\r\n第二行' };
  const { problem, rows, source } = read(csvFrom([entry]));
  assert.equal(problem, '');
  assert.equal(source, 'Chrome / Edge');
  assert.deepEqual(rows, [{ url: entry.origin, username: entry.username, password: entry.password, note: entry.note }]);
});

test('Firefox 的檔案：時間一起帶，欄位順序不拘', () => {
  const text = 'url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged\n"https://b.example","u","p",,,"{x}","1000","2000","3000"\n';
  const { rows, source } = read(text);
  assert.equal(source, 'Firefox');
  assert.deepEqual(rows, [{ url: 'https://b.example', username: 'u', password: 'p', note: '', createdAt: 1000, lastUsedAt: 2000, passwordChangedAt: 3000 }]);
});

test('Safari 的檔案，和認不得的檔案', () => {
  assert.equal(read('Title,URL,Username,Password,Notes,OTPAuth\nc,https://c.example,u,p,n,\n').source, 'Safari');
  const other = read('login_uri,login_username,login_password\nhttps://d.example,u,p\n');
  assert.deepEqual([other.source, other.rows[0].password], ['', 'p']);
});

// Windows 上的瀏覽器用 CRLF 換行，用 Excel 存過的檔案開頭有 BOM
test('換行的寫法、檔頭的 BOM、結尾有沒有空行，讀出來都一樣', () => {
  const lines = ['url,username,password,httpRealm', 'https://a.example,u,p,', 'https://b.example,v,q,'];
  const want = { problem: '', source: 'Firefox', rows: [{ url: 'https://a.example', username: 'u', password: 'p', note: '' }, { url: 'https://b.example', username: 'v', password: 'q', note: '' }] };
  for (const text of [lines.join('\n'), lines.join('\n') + '\n', lines.join('\r\n') + '\r\n', lines.join('\r\n') + '\r\n\r\n', '\uFEFF' + lines.join('\r\n')]) {
    assert.deepEqual(read(text), want, JSON.stringify(text));
  }
});

test('空的檔案、只有標題、沒有密碼欄', () => {
  assert.equal(read('').problem, 'empty');
  assert.equal(read('name,url,username,password\n').problem, 'empty');
  assert.equal(read('name,url\na,https://a.example\n').problem, 'header');
});
