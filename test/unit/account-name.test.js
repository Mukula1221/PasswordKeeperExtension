// 帳號顯示成什麼：網站遮起來的只露頭尾。執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('./load-background');

const file = path.join(ROOT, 'src', 'shared', 'account-name.js');
const sandbox = {};
vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
const { isHidden, mask, of } = sandbox.PK.accountName;

test('六個字以上露頭尾各兩個，五個字以下只露第一個，看不出有多長', () => {
  for (const [text, want] of [
    ['demo88user', 'de••••er'],
    ['abcdef', 'ab••••ef'],
    ['a'.repeat(40), 'aa••••aa'],
    ['abcde', 'a••••'],
    ['x', 'x••••'],
    ['', ''],
    ['王小明的帳號', '王小••••帳號'],
    ['😀😁😂🤣😃😄', '😀😁••••😃😄'],
  ]) assert.equal(mask(text), want, text);
});

test('只有網站遮起來的帳號才藏', () => {
  assert.equal(of({ username: 'demo88user' }), 'demo88user');
  assert.equal(of({ username: 'demo88user', form: { hideUsername: false, fields: [] } }), 'demo88user');
  assert.equal(of({ username: 'demo88user', form: { hideUsername: true, fields: [] } }), 'de••••er');
  assert.equal(of({ username: '' }), '');
  assert.equal(isHidden({ username: 'a' }), false);
});
