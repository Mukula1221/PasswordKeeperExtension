// 完整備份：在 A 匯出、匯入 B，帳號、設定、回收桶、最近產生的密碼都要一樣。工具鎖定和自動備份跟電腦綁在一起，不帶。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS } = require('./load-background');

const PASSWORD = 'Test-Only-backup';
const DAY = 24 * 60 * 60 * 1000;
const plain = (value) => JSON.parse(JSON.stringify(value ?? null));

async function fresh({ clipboardAllowed = true } = {}) {
  const bg = loadBackground();
  await bg.settle();
  // 疊代次數用 1000，測試才不會跑太久
  bg.pk().backup.BACKUP_ITERATIONS = 1000;
  bg.chrome.permissions = { contains: async () => clipboardAllowed };
  return bg;
}
const ok = async (bg, msg) => {
  const res = await bg.send(msg, OPTIONS);
  assert.equal(res.ok, true, JSON.stringify([msg.type, res.error]));
  return res.data;
};
const saveEntry = (bg, host, username, extra) => ok(bg, { type: 'entries.save', entry: { host, origin: 'https://' + host, username, password: 'Test-Only-' + username, ...extra } });
const vaultOf = async (bg) => plain(await bg.run('loadVault()'));
const settingsOf = async (bg) => plain(await bg.run('getSettings()'));
const setSettings = (bg, patch) => bg.run(`setSettings(${JSON.stringify(patch)})`);
const exportFull = async (bg) => (await ok(bg, { type: 'backup.export', password: PASSWORD })).content;
const importFile = (bg, content) => ok(bg, { type: 'backup.import', password: PASSWORD, content });
const openFile = async (bg, content) => JSON.parse(await bg.run(`decryptBackup(${JSON.stringify(PASSWORD)}, ${content})`));

// 用 body 做一個打得開的備份檔，模擬舊版或別人給的檔案
async function fileOf(bg, body) {
  const salt = Buffer.alloc(16).toString('base64');
  const sealed = await bg.run(`deriveKey(${JSON.stringify(PASSWORD)}, b64ToBytes(${JSON.stringify(salt)}), 1000).then((key) => encrypt(key, ${JSON.stringify(JSON.stringify(body))}))`);
  return JSON.stringify({ format: 'pk-backup', version: 1, kdf: { salt, iterations: 1000 }, iv: sealed.iv, data: sealed.data });
}

// 每一項都設成跟預設值不一樣
const CARRIED = {
  autoFill: false,
  autoSubmitHosts: ['a.example'],
  noAutoFillHosts: ['b.example'],
  neverSave: ['never.example'],
  clickIntervalSec: 42,
  logoutPauseSec: 0,
  clipboardClearSeconds: 60,
  backupReminderDays: 7,
  trashDays: 90,
  updateCheck: false,
};
const GENERATOR = { mode: 'words', words: 8, separator: '.', capitalize: false, addNumber: false, minLength: 12, maxLength: 30, symbols: false, symbolSet: '!@' };
const RULES = [
  { id: 'r1', host: 'a.example', path: '/login', selector: '#go', text: '登入', when: 'afterFill', intervalSec: 30, onMissing: 'stop', enabled: false, createdAt: 1000 },
  { id: 'r2', host: 'a.example', path: '/ok', selector: '#ok', text: '我同意', when: 'onLoad', enabled: true, createdAt: 2000 },
];

// 每一種資料都設過一輪的 A
async function fullBrowser() {
  const bg = await fresh();
  await saveEntry(bg, 'a.example', 'alice', { note: '部門共用' });
  await saveEntry(bg, 'nas.example', 'bob', { origin: 'http://nas.example' });
  await saveEntry(bg, 'gone.example', 'carol');
  const entries = (await vaultOf(bg)).entries;
  const idOf = (username) => entries.find((e) => e.username === username).id;
  // 改過密碼才會有舊密碼
  await ok(bg, { type: 'entries.save', id: idOf('alice'), entry: { host: 'a.example', origin: 'https://a.example', username: 'alice', password: 'Test-Only-alice-2', note: '部門共用' } });
  await ok(bg, { type: 'entries.delete', id: idOf('carol') });
  await ok(bg, { type: 'generated.note', password: 'Test-Only-made-1', host: 'a.example' });
  await ok(bg, { type: 'generated.note', password: 'Test-Only-made-2', host: '' });
  await setSettings(bg, { ...CARRIED, generator: GENERATOR, clickRules: RULES, healthIgnoreHttp: [idOf('bob')] });
  await bg.chrome.storage.local.set({ uiLanguage: 'ja', uiTheme: 'midnight' });
  return bg;
}

// 帳號和規則匯入後會換編號，比的時候拿掉
const withoutId = (list) => list.map(({ id, ...rest }) => rest);
async function everything(bg) {
  const vault = await vaultOf(bg);
  const settings = await settingsOf(bg);
  const { uiLanguage, uiTheme } = plain(bg.chrome.storage.local.data);
  const names = Object.fromEntries(vault.entries.map((e) => [e.id, e.username]));
  return {
    entries: withoutId(vault.entries),
    trash: withoutId(vault.trash),
    generated: withoutId(vault.meta.generated || []),
    ...Object.fromEntries([...Object.keys(CARRIED), 'generator'].map((k) => [k, settings[k]])),
    clickRules: withoutId(settings.clickRules).map(({ createdAt, ...rest }) => rest),
    ignored: settings.healthIgnoreHttp.map((id) => names[id]),
    uiLanguage,
    uiTheme,
  };
}

test('A 每一種資料都設過，匯入空的 B，兩邊一樣', async () => {
  const a = await fullBrowser();
  const before = await everything(a);
  // 確定 A 真的每一項都不是空的，不然什麼都沒測到
  for (const [key, value] of Object.entries(before)) assert.notDeepEqual(value, Array.isArray(value) ? [] : undefined, key);
  assert.deepEqual(before.ignored, ['bob']);
  const b = await fresh();
  const stats = await importFile(b, await exportFull(a));
  assert.deepEqual(await everything(b), before);
  assert.deepEqual([stats.added, stats.updated, stats.skipped, stats.clickRules], [2, 0, 0, 2]);
});

test('自動備份存的檔案，跟手動匯出帶一樣的東西', async () => {
  const a = await fullBrowser();
  await ok(a, { type: 'autoBackup.set', password: PASSWORD });
  let saved = null;
  a.pk().backupFiles.saveFile = async ({ content }) => {
    saved = content;
    return { id: 1, path: 'C:\\test.pkbak' };
  };
  await ok(a, { type: 'autoBackup.runNow' });
  const [auto, manual] = [await openFile(a, saved), await openFile(a, await exportFull(a))];
  assert.deepEqual({ ...auto, exportedAt: 0 }, { ...manual, exportedAt: 0 });
});

test('加密的保護方式鎖著時，事先準備好的自動備份也帶一樣的東西，只換語言或色系也會重做', async () => {
  const a = await fullBrowser();
  await ok(a, { type: 'autoBackup.set', password: PASSWORD });
  await setSettings(a, { lock: { enabled: true, mode: 'password' } });
  const ready = async () => {
    await a.run('queueAfterWrites(() => {})');
    return openFile(a, a.chrome.storage.local.data.autoBackupReady.content);
  };
  await ok(a, { type: 'theme.set', theme: 'rose' });
  assert.equal((await ready()).settings.theme, 'rose');
  // 鎖著時不能手動匯出，直接叫匯出的函式來比
  const manual = await openFile(a, (await a.run(`exportBackup(${JSON.stringify(PASSWORD)})`)).content);
  assert.deepEqual({ ...(await ready()), exportedAt: 0 }, { ...manual, exportedAt: 0 });
});

test('挑幾筆給同事的檔案不帶設定、回收桶、最近產生的密碼，匯入時同事的設定不動', async () => {
  const a = await fullBrowser();
  const [first] = (await vaultOf(a)).entries;
  const { content, count } = await ok(a, { type: 'backup.export', password: PASSWORD, ids: [first.id] });
  const body = await openFile(a, content);
  assert.deepEqual(Object.keys(body).sort(), ['entries', 'exportedAt', 'neverSave']);
  assert.deepEqual([body.entries.map((e) => e.username), count], [[first.username], 1], '沒挑到的帳號不能在檔案裡');
  const b = await fresh();
  const before = await settingsOf(b);
  await importFile(b, content);
  assert.deepEqual(await settingsOf(b), before);
  assert.equal('uiTheme' in b.chrome.storage.local.data, false);
});

test('備份密碼太短、一筆都沒挑到：不給匯出，說明原因', async () => {
  const a = await fullBrowser();
  for (const [msg, key] of [
    [{ password: '1234567' }, 'bg_backup_password_too_short'],
    [{ password: PASSWORD, ids: [] }, 'bg_none_selected'],
    [{ password: PASSWORD, ids: ['已經刪掉的'] }, 'bg_none_selected'],
  ]) {
    const res = await a.send({ type: 'backup.export', ...msg }, OPTIONS);
    assert.deepEqual([res.ok, res.error], [false, a.text(key)]);
  }
  await ok(a, { type: 'backup.export', password: '12345678' });
});

test('備份檔裡沒有工具鎖定、自動備份和備份紀錄', async () => {
  const a = await fullBrowser();
  await setSettings(a, { lock: { enabled: true, mode: 'screen', idleMinutes: 5 }, backupLog: [{ id: 'x', path: 'C:\\Users\\someone\\a.pkbak' }], lastBackupAt: 123 });
  const body = await openFile(a, await exportFull(a));
  assert.doesNotMatch(JSON.stringify(body), /idleMinutes|someone|lastBackupAt|autoBackup/);
});

test('每一個設定都要決定帶不帶，新增設定時才不會漏掉', async () => {
  const bg = await fresh();
  const kept = ['autoBackup', 'backupLog', 'lastBackupAt', 'lock'];
  const carried = [...bg.pk().settings.BACKUP_SETTING_KEYS];
  assert.deepEqual([...kept, ...carried].sort(), Object.keys(bg.pk().settings.DEFAULT_SETTINGS).sort());
});

test('匯入兩次，結果跟匯入一次一樣', async () => {
  const content = await exportFull(await fullBrowser());
  const b = await fresh();
  await importFile(b, content);
  const once = await everything(b);
  const stats = await importFile(b, content);
  assert.deepEqual(await everything(b), once);
  assert.deepEqual([stats.added, stats.updated, stats.same, stats.clickRules], [0, 0, 2, 0]);
});

test('B 原本就有資料：B 多出來的都留著，只有一個值的換成檔案裡的', async () => {
  const content = await exportFull(await fullBrowser());
  const b = await fresh();
  await saveEntry(b, 'only-b.example', 'dave');
  await saveEntry(b, 'trash-b.example', 'erin');
  const erin = (await vaultOf(b)).entries.find((e) => e.username === 'erin').id;
  await ok(b, { type: 'entries.delete', id: erin });
  await ok(b, { type: 'generated.note', password: 'Test-Only-made-b', host: '' });
  const dave = (await vaultOf(b)).entries[0].id;
  const ruleB = { id: 'rb', host: 'only-b.example', path: '/', selector: '#b', text: 'B', when: 'onLoad', enabled: true, createdAt: 1 };
  // 同一顆按鈕，B 的設定不一樣，而且排在前面
  const sameRule = { ...RULES[1], id: 'rs', text: '舊的字', enabled: false };
  await setSettings(b, { autoSubmitHosts: ['only-b.example'], neverSave: ['never-b.example'], healthIgnoreHttp: [dave], clickRules: [ruleB, sameRule], backupReminderDays: 99 });
  await importFile(b, content);
  const now = await everything(b);
  assert.deepEqual(now.entries.map((e) => e.username).sort(), ['alice', 'bob', 'dave']);
  assert.deepEqual(now.trash.map((e) => e.username).sort(), ['carol', 'erin']);
  assert.deepEqual(now.generated.map((g) => g.password), ['Test-Only-made-b', 'Test-Only-made-2', 'Test-Only-made-1'], '新的在前面');
  assert.deepEqual([now.autoSubmitHosts.sort(), now.neverSave.sort(), now.ignored.sort()], [['a.example', 'only-b.example'], ['never-b.example', 'never.example'], ['bob', 'dave']]);
  assert.equal(now.backupReminderDays, 7);
  assert.deepEqual(now.clickRules.map((r) => [r.selector, r.text, r.enabled]), [['#go', '登入', false], ['#ok', '我同意', true], ['#b', 'B', true]], '順序照檔案，B 自己的排後面');
  assert.equal((await settingsOf(b)).clickRules[1].id, 'rs', '同一條規則沿用原本的編號');
});

// 兩邊都有 alice，時間差用 updatedAt、passwordChangedAt 排出來
const T0 = Date.now() - 100 * DAY;
const both = (extra) => ({ id: 'x', host: 'a.example', origin: 'https://a.example', username: 'alice', password: 'Test-Only-1', note: '', history: [], createdAt: T0, updatedAt: T0, lastUsedAt: T0, passwordChangedAt: T0, ...extra });
async function mergeAlice(mine, theirs) {
  const b = await fresh();
  await b.run(`modifyEntries((list) => { list.push(${JSON.stringify(both(mine))}); })`);
  const stats = await importFile(b, await fileOf(b, { entries: [both(theirs)], settings: {} }));
  const [entry] = (await vaultOf(b)).entries;
  return { entry, stats };
}

test('兩邊都有的帳號：密碼一樣，備註用比較晚改的那邊，檔案裡是空的就留著這台的', async () => {
  for (const [what, mine, theirs, note, updated] of [
    ['檔案的比較新', { note: '舊的' }, { note: '新的', updatedAt: T0 + DAY }, '新的', 1],
    ['這台的比較新', { note: '新的', updatedAt: T0 + DAY }, { note: '舊的' }, '新的', 0],
    ['檔案的比較新，但是空的', { note: '這台寫的' }, { note: '', updatedAt: T0 + DAY }, '這台寫的', 0],
  ]) {
    const { entry, stats } = await mergeAlice(mine, theirs);
    assert.deepEqual([entry.note, stats.updated, stats.same], [note, updated, 1 - updated], what);
  }
});

test('兩邊都有的帳號：比較晚改的密碼留著，舊密碼兩邊合起來', async () => {
  const old = (n, at) => ({ password: 'Test-Only-old-' + n, changedAt: T0 + at });
  // 檔案的比較晚改
  const newer = await mergeAlice({ history: [old('b', 1)] }, { password: 'Test-Only-2', passwordChangedAt: T0 + DAY, updatedAt: T0 + DAY, history: [{ password: 'Test-Only-1', changedAt: T0 + DAY }, old('a', 2)] });
  assert.equal(newer.entry.password, 'Test-Only-2');
  assert.deepEqual(newer.entry.history.map((h) => h.password), ['Test-Only-1', 'Test-Only-old-a', 'Test-Only-old-b']);
  assert.equal(newer.entry.passwordChangedAt, T0 + DAY, '改密碼的時間用檔案記的，健檢才不會當成剛改過');
  // 這台的比較晚改，檔案的備註卻比較新：密碼不能跟著退回去
  const older = await mergeAlice({ password: 'Test-Only-2', passwordChangedAt: T0 + DAY, updatedAt: T0 + DAY, history: [{ password: 'Test-Only-1', changedAt: T0 + DAY }] }, { note: '後來寫的', updatedAt: T0 + 2 * DAY });
  assert.deepEqual([older.entry.password, older.entry.note], ['Test-Only-2', '後來寫的']);
  assert.deepEqual(older.entry.history.map((h) => h.password), ['Test-Only-1']);
});

test('更新過的帳號，自動備份要看得出有變', async () => {
  const { entry } = await mergeAlice({ updatedAt: T0 + 5 * DAY }, { password: 'Test-Only-2', passwordChangedAt: T0 + DAY, updatedAt: T0 + DAY });
  assert.equal(entry.password, 'Test-Only-2');
  assert.ok(entry.updatedAt > T0 + 5 * DAY, '修改時間要變');
});

test('檔案的回收桶天數會清掉 B 回收桶裡的東西時，天數不改', async () => {
  for (const [days, want] of [[10, 30], [25, 25], [60, 60]]) {
    const b = await fresh();
    await b.run(`modifyVault((v) => { v.trash.push({ ...${JSON.stringify(both({}))}, deletedAt: Date.now() - 20 * ${DAY} }); })`);
    await importFile(b, await fileOf(b, { entries: [], settings: { trashDays: days } }));
    assert.equal((await settingsOf(b)).trashDays, want, String(days));
    assert.equal((await vaultOf(b)).trash.length, 1, '回收桶裡的要還在：' + days);
  }
});

test('檔案的回收桶天數比較長，裡面放得比較久的也救得回來', async () => {
  const b = await fresh();
  await importFile(b, await fileOf(b, { entries: [], settings: { trashDays: 90 }, trash: [both({ deletedAt: Date.now() - 60 * DAY })] }));
  assert.equal((await ok(b, { type: 'trash.list' })).length, 1);
});

test('清除剪貼簿：這台沒給過權限就不打開，並且說一聲', async () => {
  for (const [allowed, seconds, want, off] of [[true, 60, 60, false], [false, 60, 0, true], [false, 0, 0, false]]) {
    const b = await fresh({ clipboardAllowed: allowed });
    const stats = await importFile(b, await fileOf(b, { entries: [], settings: { clipboardClearSeconds: seconds } }));
    assert.deepEqual([(await settingsOf(b)).clipboardClearSeconds, stats.clipboardOff], [want, off], JSON.stringify([allowed, seconds]));
  }
});

test('格式不對的設定、回收桶、最近產生的密碼都略過，維持 B 原本的', async () => {
  const b = await fresh();
  await setSettings(b, { backupReminderDays: 9 });
  await b.chrome.storage.local.set({ uiTheme: 'rose' });
  const before = await everything(b);
  const bad = {
    autoFill: 'no', updateCheck: 1, backupReminderDays: 9999, trashDays: 0, clickIntervalSec: -1, logoutPauseSec: 'x', clipboardClearSeconds: 5,
    autoSubmitHosts: [7, null, 'evil.example/a.example', 'a.example:8443'], noAutoFillHosts: 'a.example', healthIgnoreHttp: [{}, 'nobody'],
    language: 'xx', theme: 'javascript', lock: { mode: 'off' }, autoBackup: { folder: '..' }, neverSave: ['x'],
  };
  const stats = await importFile(b, await fileOf(b, { entries: [], settings: bad, generator: 'x', clickRules: [null, 5, {}], trash: [null, {}, { host: 'a.example' }, 'x'], generated: [null, {}, { password: 5 }, 'x'] }));
  assert.deepEqual(await everything(b), before);
  assert.equal(stats.clickRules, 0);
  for (const body of [{ settings: 'x' }, { settings: [] }, { settings: null, trash: 'x', generated: {} }]) {
    await importFile(b, await fileOf(b, { entries: [], ...body }));
    assert.deepEqual(await everything(b), before, JSON.stringify(body));
  }
});

test('1.23.3 以前的檔案沒有設定，匯入跟以前一樣', async () => {
  const b = await fresh();
  await setSettings(b, { autoFill: false, clickRules: [{ ...RULES[1], text: '原本的字' }] });
  await b.chrome.storage.local.set({ uiLanguage: 'ko' });
  await b.run(`modifyEntries((list) => { list.push(${JSON.stringify(both({ note: '這台寫的' }))}); })`);
  const old = { entries: [both({ note: '檔案裡的', updatedAt: T0 + DAY })], neverSave: ['never.example'], generator: GENERATOR, clickRules: RULES };
  const stats = await importFile(b, await fileOf(b, old));
  const settings = await settingsOf(b);
  assert.deepEqual([stats.same, stats.clickRules], [1, 1]);
  assert.equal((await vaultOf(b)).entries[0].note, '這台寫的');
  assert.deepEqual([settings.autoFill, settings.neverSave, settings.clickRules.map((r) => r.text)], [false, ['never.example'], ['原本的字', '登入']]);
  assert.equal(b.chrome.storage.local.data.uiLanguage, 'ko');
});

test('語言和色系照檔案的換，檔案是跟著瀏覽器、跟著系統的也一樣', async () => {
  for (const [language, theme, want] of [['ko', 'rose', ['ko', 'rose']], ['auto', 'system', [undefined, undefined]]]) {
    const b = await fresh();
    await b.chrome.storage.local.set({ uiLanguage: 'ja', uiTheme: 'dark' });
    await importFile(b, await fileOf(b, { entries: [], settings: { language, theme } }));
    assert.deepEqual([b.chrome.storage.local.data.uiLanguage, b.chrome.storage.local.data.uiTheme], want);
  }
});

test('很舊的帳號沒有備註和舊密碼的欄位，匯入一樣的不能算成更新', async () => {
  const b = await fresh();
  const { note, history, ...old } = both({});
  await b.run(`modifyEntries((list) => { list.push(${JSON.stringify(old)}); })`);
  const stats = await importFile(b, await fileOf(b, { entries: [both({})], settings: {} }));
  assert.deepEqual([stats.same, stats.updated], [1, 0]);
});

test('自動備份的指紋：設定都是預設值時跟以前一樣，改了設定、語言或色系就會變', async () => {
  const bg = await fresh();
  await saveEntry(bg, 'a.example', 'alice');
  await ok(bg, { type: 'autoBackup.set', password: PASSWORD });
  bg.pk().backupFiles.saveFile = async () => ({ id: 1, path: 'C:\\test.pkbak' });
  const signature = async () => {
    await ok(bg, { type: 'autoBackup.runNow' });
    return (await settingsOf(bg)).autoBackup.lastSignature;
  };
  const first = await signature();
  assert.equal(first, await bg.run('loadEntries().then((list) => entriesSignature(list, []))'), '更新後不能多存一份');
  const seen = new Set([first]);
  for (const change of [
    () => setSettings(bg, { autoFill: false }),
    () => setSettings(bg, { neverSave: ['never.example'] }),
    () => ok(bg, { type: 'theme.set', theme: 'dark' }),
    () => ok(bg, { type: 'language.set', language: 'ja' }),
  ]) {
    await change();
    seen.add(await signature());
  }
  assert.equal(seen.size, 5);
});
