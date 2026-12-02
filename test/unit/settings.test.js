// 設定的寫入要排隊：同時進來的寫入不能互相蓋掉。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS } = require('./load-background');

async function fresh() {
  const bg = loadBackground();
  await bg.settle();
  return bg;
}

test('同時改兩個不同的設定，兩個都要留下來', async () => {
  const bg = await fresh();
  await Promise.all([bg.run('setSettings({ backupReminderDays: 7 })'), bg.run('setSettings({ clipboardClearSeconds: 60 })')]);
  const s = await bg.run('getSettings()');
  assert.equal(s.backupReminderDays, 7);
  assert.equal(s.clipboardClearSeconds, 60);
});

test('同時新增兩個「永遠不問」的網站，兩個都要留下來', async () => {
  const bg = await fresh();
  // 先存一筆：storage 裡沒有 neverSave 時，兩個請求會共用預設值的同一個陣列，舊寫法碰巧不會蓋掉
  await bg.run("setSettings({ neverSave: ['seed.example'] })");
  const res = await Promise.all(['a.example', 'b.example'].map((host) => bg.send({ type: 'neverSave.add', host }, OPTIONS)));
  assert.ok(res.every((r) => r.ok), JSON.stringify(res));
  assert.deepEqual([...(await bg.run('getSettings()')).neverSave].sort(), ['a.example', 'b.example', 'seed.example']);
});

test('新增備份紀錄的同時刪掉另一筆：新增的留下來，刪的不見', async () => {
  const bg = await fresh();
  await bg.run(`appendBackupLog({ kind: 'manual', path: 'old.pkbak', count: 1 })`);
  const oldId = (await bg.run('getSettings()')).backupLog[0].id;
  await Promise.all([bg.run(`appendBackupLog({ kind: 'auto', path: 'new.pkbak', count: 2 })`), bg.run(`deleteBackupLog([${JSON.stringify(oldId)}], false)`)]);
  assert.deepEqual([...(await bg.run('getSettings()')).backupLog].map((x) => x.path), ['new.pkbak']);
});

test('一個寫入失敗之後，下一個寫入照常完成', async () => {
  const bg = await fresh();
  const failed = bg.run(`updateSettings(() => { throw new Error('boom'); })`);
  const next = bg.run('setSettings({ backupReminderDays: 9 })');
  await assert.rejects(failed, /boom/);
  await next;
  assert.equal((await bg.run('getSettings()')).backupReminderDays, 9);
});
