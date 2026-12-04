// 在 GitHub Actions 上，沒過的案例要列在摘要頁。換行和特殊字元要照 GitHub 的規則換掉，不然訊息會被切斷。
const test = require('node:test');
const assert = require('node:assert/strict');
const { reportFailure } = require('../e2e/lib');

function printed(env, fn) {
  const before = process.env.GITHUB_ACTIONS;
  const real = console.log;
  const lines = [];
  if (env === undefined) delete process.env.GITHUB_ACTIONS;
  else process.env.GITHUB_ACTIONS = env;
  console.log = (line) => lines.push(line);
  try {
    fn();
  } finally {
    console.log = real;
    if (before === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = before;
  }
  return lines;
}

test('在 GitHub 上把沒過的案例印成 ::error，特殊字元換掉', () => {
  assert.deepEqual(printed('true', () => reportFailure('間隔：a,b', '50%\r\n沒過: x')), ['::error title=間隔：a%2Cb::50%25%0D%0A沒過: x']);
});

test('不是在 GitHub 上就什麼都不印', () => {
  assert.deepEqual(printed(undefined, () => reportFailure('a', 'b')), []);
});
