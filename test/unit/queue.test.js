// 排隊一次做一個（src/background/queue.js）：密碼庫、設定、暫存的帳密、自動備份都靠它，順序錯了會互相蓋掉。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./load-background');

const newQueue = () => loadBackground().run('createQueue()');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('一個做完才做下一個，慢的排前面也一樣', async () => {
  const queue = newQueue();
  const done = [];
  const slow = queue.run(async () => {
    await wait(20);
    done.push('慢的');
    return 1;
  });
  const fast = queue.run(async () => {
    done.push('快的');
    return 2;
  });
  assert.deepEqual([await slow, await fast], [1, 2]);
  assert.deepEqual(done, ['慢的', '快的']);
});

test('失敗只拋給叫它的地方，後面排的照跑，idle 不會失敗', async () => {
  const queue = newQueue();
  const failed = queue.run(async () => {
    throw new Error('測試用的失敗');
  });
  const next = queue.run(async () => '照跑');
  await assert.rejects(failed, /測試用的失敗/);
  assert.equal(await next, '照跑');
  await queue.idle();
});

test('兩個設定同時改，不會互相蓋掉', async () => {
  const bg = loadBackground();
  await bg.settle();
  const add = (host) => bg.run(`updateSettings(({ neverSave }) => ({ neverSave: [...neverSave, '${host}'] }))`);
  await Promise.all([add('a.example'), add('b.example'), add('c.example')]);
  assert.deepEqual([...(await bg.run('getSettings()')).neverSave], ['a.example', 'b.example', 'c.example']);
});
