// 自動點選的網址比對，* 是任意字元。執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./load-background');

const { rulePathMatches } = loadBackground().pk().domain;
const SITE = 'https://a.example';

test('沒有 * 要整個一樣，大小寫不分；沒寫 ? 或 # 只比路徑', () => {
  for (const [pattern, path, want] of [
    ['/login', '/login', true],
    ['/login', '/Login', true],
    ['/login', '/login/2', false],
    ['/login', '/login?returnUrl=%2F', true],
    ['/login?a=1', '/login?a=1', true],
    ['/login?a=1', '/login?a=2', false],
    ['/#/login', '/#/login?x=1', true],
    ['/a.b', '/aXb', false],
  ]) assert.equal(rulePathMatches(pattern, SITE + path), want, pattern + ' ' + path);
  assert.equal(rulePathMatches('/login', '不是網址'), false);
});

test('* 可以在開頭、中間、結尾，也可以是空的，不能重疊', () => {
  for (const [pattern, path, want] of [
    ['*', '/anything', true],
    ['/a*', '/a', true],
    ['*b', '/a/b', true],
    ['/a*c', '/abc', true],
    ['/a*c', '/ac', true],
    ['/a*c', '/ab', false],
    ['/ab*bc', '/abc', false],
    ['/*/x/*', '/1/x/2', true],
    ['/*/x/*', '/1/y/2', false],
    ['/a**b', '/a1b', true],
    ['/*b*b', '/ab', false],
  ]) assert.equal(rulePathMatches(pattern, SITE + path), want, pattern + ' ' + path);
});

test('隨便組的一萬種，跟用正規表示式比的結果一樣', () => {
  // 固定的亂數，每次測的都一樣
  let seed = 7;
  const pick = (list) => list[(seed = (seed * 1103515245 + 12345) % 2147483648) % list.length];
  const make = (letters, length) => Array.from({ length }, () => pick(letters)).join('');
  const slow = (pattern, path) => new RegExp('^' + pattern.split('*').join('.*') + '$', 'i').test(path);
  for (let i = 0; i < 10000; i++) {
    const pattern = '/' + make(['a', 'b', '*'], pick([1, 2, 3, 4, 5]));
    const path = '/' + make(['a', 'b'], pick([0, 1, 2, 3, 4, 5, 6]));
    assert.equal(rulePathMatches(pattern, SITE + path), slow(pattern, path), pattern + ' ' + path);
  }
});

test('很多個 * 又對不上時，不能卡住網頁', () => {
  const started = Date.now();
  assert.equal(rulePathMatches('/' + '*a'.repeat(40) + '*z', SITE + '/' + 'a'.repeat(2000)), false);
  assert.ok(Date.now() - started < 200, (Date.now() - started) + ' 毫秒');
});
