// 自動備份：時間到了沒、錯過的補不補、沒改過就不存、失敗要記下來。算錯的話不會有任何提示，使用者要用備份時才發現沒有。
// 備份檔裡有什麼在 backup-restore.test.js，鎖著時用的內容在 no-extra-writes.test.js。執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS } = require('./load-background');

// 自動備份照這台電腦的時區算，這裡也是
const at = (text) => new Date(text).getTime();
const ALARM = 'auto-backup';

async function ok(bg, msg) {
  const res = await bg.send(msg, OPTIONS);
  assert.equal(res.ok, true, msg.type + ' ' + JSON.stringify(res));
  return res.data;
}
const changeAccount = (bg) => ok(bg, { type: 'entries.save', entry: { url: 'https://a.example', username: 'u', password: 'Test-Only-' + bg.run('Date.now()') } });
const settingsOf = async (bg) => JSON.parse(JSON.stringify(await bg.run('getSettings()')));

// now 的時候設好自動備份。預設是每天 12:00。saved 是存出去的檔名
async function setUp(now, options) {
  const bg = loadBackground();
  await bg.settle();
  bg.setNow(at(now));
  bg.pk().backup.BACKUP_ITERATIONS = 1000;
  const saved = [];
  bg.pk().backupFiles.saveFile = async ({ filename }) => {
    saved.push(filename);
    return { id: saved.length, path: 'C:\\fake\\' + filename };
  };
  await changeAccount(bg);
  await ok(bg, { type: 'autoBackup.set', password: 'Test-Only-backup', enabled: true, ...options });
  return { bg, saved };
}

// 背景程式在 time 醒來檢查一次。有備份回傳 true，沒有就回傳原因
async function wake(bg, time) {
  bg.setNow(at(time));
  const { ran, reason } = await bg.run('runAutoBackup(false)');
  return ran || reason;
}

// 每次醒來之前都改過帳號，結果只看時間
async function wakes(bg, times) {
  const results = [];
  for (const [time] of times) {
    bg.setNow(at(time) - 1000);
    await changeAccount(bg);
    results.push([time, await wake(bg, time)]);
  }
  assert.deepEqual(results, times);
}

test('每天：到了指定時間才備份，一天一次。電腦沒開錯過好幾天，開機補一次', async () => {
  const { bg } = await setUp('2026-12-21T09:00');
  await wakes(bg, [
    ['2026-12-21T11:59', 'not-due'],
    ['2026-12-21T12:00', true],
    ['2026-12-21T23:59', 'not-due'],
    ['2026-12-22T11:59', 'not-due'],
    ['2026-12-22T12:00', true],
    ['2026-12-26T08:00', true],
    ['2026-12-26T11:59', 'not-due'],
    ['2026-12-26T12:00', true],
  ]);
});

test('每週：到了那一天的指定時間才備份，錯過的補一次', async () => {
  // 21 日是星期一，3 是星期三
  const { bg } = await setUp('2026-12-21T09:00', { every: 'week', weekday: 3, time: '08:30' });
  await wakes(bg, [
    ['2026-12-22T08:30', 'not-due'],
    ['2026-12-23T08:29', 'not-due'],
    ['2026-12-23T08:30', true],
    ['2026-12-24T08:30', 'not-due'],
    ['2026-12-30T08:29', 'not-due'],
    ['2026-12-30T08:30', true],
    ['2027-01-08T10:00', true],
    ['2027-01-09T10:00', 'not-due'],
  ]);
});

test('剛打開、剛改時間：今天已經過了的不補，等下一次。只改資料夾的，錯過的照樣補', async () => {
  const { bg } = await setUp('2026-12-21T18:00');
  await wakes(bg, [['2026-12-21T18:01', 'not-due'], ['2026-12-22T12:00', true]]);
  bg.setNow(at('2026-12-22T15:00'));
  await ok(bg, { type: 'autoBackup.set', time: '14:00' });
  await wakes(bg, [['2026-12-22T15:01', 'not-due'], ['2026-12-23T14:00', true]]);
  bg.setNow(at('2026-12-24T15:00'));
  await ok(bg, { type: 'autoBackup.set', folder: 'other-folder' });
  await wakes(bg, [['2026-12-24T15:01', true]]);
});

test('畫面上的下次備份時間，跟排給瀏覽器的計時器一樣', async () => {
  for (const [now, options, next] of [
    ['2026-12-21T09:00', {}, '2026-12-21T12:00'],
    ['2026-12-21T12:00', {}, '2026-12-22T12:00'],
    ['2026-12-31T20:00', { time: '19:59' }, '2027-01-01T19:59'],
    ['2026-12-21T09:00', { every: 'week', weekday: 3 }, '2026-12-23T12:00'],
    ['2026-12-23T11:59', { every: 'week', weekday: 3 }, '2026-12-23T12:00'],
    ['2026-12-23T12:00', { every: 'week', weekday: 3 }, '2026-12-30T12:00'],
    ['2026-12-21T09:00', { every: 'week', weekday: 0 }, '2026-12-27T12:00'],
  ]) {
    const { bg } = await setUp(now, options);
    const { nextAt } = await ok(bg, { type: 'autoBackup.get' });
    assert.deepEqual([nextAt, bg.chrome.alarms.active.get(ALARM).scheduledTime], [at(next), at(next)], now + ' ' + JSON.stringify(options));
  }
});

// 重排的話倒數會從頭來。瀏覽器一直開著、背景程式常常醒來時，就永遠等不到時間
test('背景程式重新醒來，已經排在對的時間就不重排。關掉自動備份就不排', async () => {
  const { bg } = await setUp('2026-12-21T09:00');
  const again = loadBackground({ local: bg.chrome.storage.local.data, key: bg.idb.data.get('vault') });
  again.setNow(at('2026-12-21T09:05'));
  // 計時器是瀏覽器記的，背景程式重開還在
  const { alarms } = bg.chrome;
  again.chrome.alarms = alarms;
  alarms.created.length = 0;
  await again.settle();
  assert.equal(alarms.created.includes(ALARM), false);
  assert.equal(alarms.active.has(ALARM), true);

  assert.equal((await ok(again, { type: 'autoBackup.set', enabled: false })).nextAt, 0);
  assert.equal(alarms.active.has(ALARM), false);
  assert.equal(await wake(again, '2026-12-25T12:00'), 'not-due');
});

test('計時器響了就備份，再排下一次。背景程式剛醒來、發現錯過了也會補', async () => {
  const { bg, saved } = await setUp('2026-12-21T09:00');
  const ring = async (name) => {
    for (const listener of bg.chrome.alarms.onAlarm.listeners) listener({ name });
    await bg.settle();
  };
  bg.setNow(at('2026-12-21T12:00'));
  await ring('別的計時器');
  assert.equal(saved.length, 0);
  await ring(ALARM);
  assert.equal(saved.length, 1);
  assert.equal(bg.chrome.alarms.active.get(ALARM).scheduledTime, at('2026-12-22T12:00'));

  await changeAccount(bg);
  const again = loadBackground({ local: bg.chrome.storage.local.data, key: bg.idb.data.get('vault') });
  again.setNow(at('2026-12-23T08:00'));
  again.pk().backupFiles.saveFile = bg.pk().backupFiles.saveFile;
  await again.settle();
  assert.equal(saved.length, 2);
});

test('備份好了：存在設定的資料夾，記一筆紀錄。之後沒改過就不再存，改了才存', async () => {
  const { bg, saved } = await setUp('2026-12-21T09:00', { folder: 'my-backup' });
  assert.equal(await wake(bg, '2026-12-21T12:00'), true);
  assert.match(saved[0], /^my-backup\/.+\.pkbak$/);
  const first = await settingsOf(bg);
  const [log] = first.backupLog;
  assert.deepEqual([log.kind, log.count, log.path, log.downloadId], ['auto', 1, 'C:\\fake\\' + saved[0], 1]);
  assert.deepEqual([first.lastBackupAt, first.autoBackup.lastResult], [at('2026-12-21T12:00'), 'saved']);

  assert.equal(await wake(bg, '2026-12-22T12:00'), 'no-change');
  assert.equal((await settingsOf(bg)).autoBackup.lastResult, 'unchanged');
  await changeAccount(bg);
  assert.equal(await wake(bg, '2026-12-23T12:00'), true);
  assert.equal(saved.length, 2);
});

test('立即備份：還沒到時間、沒改過都照樣存，紀錄看得出是手動的', async () => {
  const { bg, saved } = await setUp('2026-12-21T09:00');
  await ok(bg, { type: 'autoBackup.runNow' });
  await ok(bg, { type: 'autoBackup.runNow' });
  assert.equal(saved.length, 2);
  assert.deepEqual((await settingsOf(bg)).backupLog.map((x) => x.kind).slice(0, 2), ['now', 'now']);
});

test('一個帳號都沒有：不存空的備份', async () => {
  const { bg, saved } = await setUp('2026-12-21T09:00');
  await ok(bg, { type: 'entries.deleteAll' });
  assert.equal(await wake(bg, '2026-12-21T12:00'), 'empty');
  assert.deepEqual(saved, []);
});

test('存檔失敗：記下原因，不算備份過，下一次時間到再試', async () => {
  const { bg } = await setUp('2026-12-21T09:00');
  const { backupFiles } = bg.pk();
  const save = backupFiles.saveFile;
  backupFiles.saveFile = async () => {
    throw new Error('測試用的失敗');
  };
  await assert.rejects(wake(bg, '2026-12-21T12:00'), /測試用的失敗/);
  const { autoBackup, backupLog, lastBackupAt } = await settingsOf(bg);
  assert.deepEqual([autoBackup.lastResult, autoBackup.lastError, lastBackupAt], ['failed', '測試用的失敗', 0]);
  assert.equal(backupLog.some((x) => x.kind === 'auto'), false);

  backupFiles.saveFile = save;
  assert.equal(await wake(bg, '2026-12-22T12:00'), true);
  assert.deepEqual((await settingsOf(bg)).autoBackup.lastError, '');
});

test('有加密、鎖著、又沒有事先準備好的內容：記成失敗，不能當成沒事', async () => {
  const { bg, saved } = await setUp('2026-12-21T09:00');
  const settings = await settingsOf(bg);
  await bg.chrome.storage.local.set({ settings: { ...settings, lock: { enabled: true, mode: 'password' } }, vaultKeyLock: { mode: 'password' } });
  const reason = bg.text('bg_auto_backup_not_ready');
  await assert.rejects(wake(bg, '2026-12-21T12:00'), { message: reason });
  const { autoBackup } = await settingsOf(bg);
  assert.deepEqual([autoBackup.lastResult, autoBackup.lastError, saved], ['failed', reason, []]);
});

test('時間、星期、密碼不合格的不收，原本的設定不變', async () => {
  const { bg } = await setUp('2026-12-21T09:00');
  const before = (await settingsOf(bg)).autoBackup;
  for (const [change, key] of [
    [{ time: '24:00' }, 'bg_time_format'],
    [{ time: '9:00' }, 'bg_time_format'],
    [{ time: '12:60' }, 'bg_time_format'],
    [{ weekday: 7 }, 'bg_weekday_invalid'],
    [{ weekday: -1 }, 'bg_weekday_invalid'],
    [{ weekday: 'x' }, 'bg_weekday_invalid'],
    [{ password: '1234567' }, 'bg_backup_password_too_short'],
  ]) {
    const res = await bg.send({ type: 'autoBackup.set', ...change }, OPTIONS);
    assert.deepEqual([res.ok, res.error], [false, bg.text(key)], JSON.stringify(change));
    assert.deepEqual((await settingsOf(bg)).autoBackup, before, JSON.stringify(change));
  }

  const none = loadBackground();
  await none.settle();
  const res = await none.send({ type: 'autoBackup.set', enabled: true }, OPTIONS);
  assert.deepEqual([res.ok, res.error], [false, none.text('bg_enable_needs_password')], '沒有備份密碼不能打開');
});
