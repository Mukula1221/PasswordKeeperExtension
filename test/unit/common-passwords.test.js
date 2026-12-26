// 整理常見密碼清單的工具（tools/common-passwords.js）。不連網，用假的清單測。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./load-background');
const { buildLists, describeChange, parse, render } = require('../../tools/common-passwords');

const FILE = path.join(ROOT, 'src', 'options', 'common-passwords.js');

test('整理：單字另外放，健檢的規則抓得到的不放，轉成小寫、排好、不重複', () => {
  const { count, words, list } = buildLists(['password\r\nDragon\r\nq9x7z2k8\r\nPassword2024\r\nqwer1234\r\n12345678', 'dragon\nQ9X7Z2K8\nabc\nv8k3!m2q']);
  assert.deepEqual(words, ['dragon', 'password']);
  assert.deepEqual(list, ['q9x7z2k8', 'v8k3!m2q']);
  assert.equal(count, 8, '大小寫不同的算同一筆');
});

test('整理：像 email、電話、證號的可能是真人的，不收。空白和英文以外的字也不收', () => {
  const { count, list } = buildLists(['someone@example.test\nk7x0912000000\nq9 x7z2k8\nпароль7x9k\nq9x7z2k8']);
  assert.deepEqual(list, ['q9x7z2k8']);
  assert.equal(count, 1);
});

test('寫成檔案再讀回來一樣，密碼裡有引號、反斜線、${ 也不會壞', () => {
  const lists = { count: 3, words: ['dragon'], list: ['"\'`${x}\\n1', '</script>9', 'q9x7z2k8'] };
  const back = parse(render(lists, '2026-12-27'));
  assert.deepEqual({ ...back, words: [...back.words], list: [...back.list] }, { date: '2026-12-27', ...lists });
});

test('比對：說得出多幾筆、少幾筆，一樣就是空的', () => {
  const before = { words: ['dragon', 'tiger'], list: ['q9x7z2k8'] };
  assert.equal(describeChange(before, before), '');
  assert.equal(describeChange(before, { words: ['dragon'], list: ['q9x7z2k8', 'v8k3!m2q', 'z1y2x3w4'] }), '多 2 筆，少 1 筆');
});

// 改了工具裡的來源說明、或手動改了清單檔，忘記重跑的話會抓到
test('清單檔跟工具產生的一樣，沒有人手動改過', () => {
  const source = fs.readFileSync(FILE, 'utf8');
  const { date, count, words, list } = parse(source);
  assert.equal(render({ count, words, list }, date), source);
});
