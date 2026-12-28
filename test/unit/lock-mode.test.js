// 換工具鎖定的保護方式：什麼時候要先驗身分、哪些要求不收，拒絕時什麼都不能動。
// 換到一半鎖上的情形在 lock.test.js，系統驗證的結果怎麼核對在 webauthn.test.js。執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS } = require('./load-background');

const MASTER = 'Test-Only-master';
const NEW_MASTER = 'Test-Only-master-2';
const setMode = (bg, request) => bg.send({ type: 'lock.setMode', ...request }, OPTIONS);
const unlock = async (bg, password) => (await bg.send({ type: 'lock.unlockPassword', password }, OPTIONS)).ok;
const passwords = async (bg) => (await bg.send({ type: 'entries.all' }, OPTIONS)).data.map((e) => e.password);

// 存了一筆帳號、保護方式是 mode 的背景程式
async function inMode(mode, { backupPassword = true } = {}) {
  const bg = loadBackground();
  await bg.settle();
  bg.pk().backup.BACKUP_ITERATIONS = 1000;
  const { local, session } = bg.chrome.storage;
  await bg.send({ type: 'entries.save', entry: { url: 'https://a.example', username: 'u', password: 'Test-Only-pass' } }, OPTIONS);
  if (backupPassword) await bg.send({ type: 'autoBackup.set', password: 'Test-Only-backup' }, OPTIONS);
  if (mode === 'password') {
    const res = await setMode(bg, { mode, setup: { password: MASTER } });
    assert.ok(res.ok, res.error);
  }
  if (mode === 'screen') await local.set({ settings: { lock: { enabled: true, mode } }, webauthn: { id: 'x' } });
  if (mode === 'hello') {
    await local.set({ settings: { lock: { enabled: true, mode } }, webauthn: { id: 'x' }, vaultKeyLock: { mode, hello: {} } });
    await session.set({ vaultKey: bg.idb.data.get('vault'), locked: false });
  }
  await bg.settle();
  return bg;
}

// 存著的每一樣東西
const everything = (bg) => structuredClone({ local: bg.chrome.storage.local.data, session: bg.chrome.storage.session.data, keys: [...bg.idb.data] });

test('哪些換法要先驗身分：關掉鎖定，和改自訂密碼', () => {
  const { needsProof } = loadBackground().pk().lockRules;
  const modes = ['off', 'screen', 'password', 'hello'];
  const asked = modes.flatMap((from) => modes.filter((to) => needsProof(from, to)).map((to) => from + ' → ' + to));
  assert.deepEqual(asked, ['screen → off', 'password → off', 'password → password', 'hello → off']);
});

test('沒驗過身分、內容不合格的都拒絕，說明原因，存著的東西一樣都不動', async () => {
  const hello = { credential: { id: 'k' }, assertion: { prf: 'x' }, prfSalt: 'x' };
  const without = (key) => ({ mode: 'hello', setup: { ...hello, [key]: undefined } });
  const wrong = { password: 'Test-Only-wrong' };
  for (const [what, from, request, key, ...subs] of [
    ['關掉自訂密碼加密，沒打密碼', 'password', { mode: 'off' }, 'bg_master_password_wrong'],
    ['關掉自訂密碼加密，打錯', 'password', { mode: 'off', proof: wrong }, 'bg_master_password_wrong'],
    ['改自訂密碼，舊的打錯', 'password', { mode: 'password', proof: wrong, setup: { password: NEW_MASTER } }, 'bg_master_password_wrong'],
    ['關掉只鎖畫面，沒有系統驗證', 'screen', { mode: 'off' }, 'bg_lock_needs_verify'],
    ['關掉系統驗證加密，沒有系統驗證', 'hello', { mode: 'off' }, 'bg_lock_needs_verify'],
    ['不認得的保護方式', 'off', { mode: 'nope' }, 'bg_lock_mode_unknown'],
    ['只鎖畫面沒有加密，不能新選', 'off', { mode: 'screen' }, 'bg_lock_mode_unknown'],
    ['有加密的不能退回只鎖畫面', 'password', { mode: 'screen', proof: { password: MASTER } }, 'bg_lock_mode_unknown'],
    ['自訂密碼只有 11 碼', 'off', { mode: 'password', setup: { password: '12345678901' } }, 'bg_master_password_too_short', 12],
    ['沒打自訂密碼', 'off', { mode: 'password' }, 'bg_master_password_too_short', 12],
    ['系統驗證沒有鑰匙', 'off', without('credential'), 'bg_hello_no_secret'],
    ['系統驗證沒有驗證結果', 'off', without('assertion'), 'bg_hello_no_secret'],
    ['系統驗證沒有秘密值', 'off', { mode: 'hello', setup: { ...hello, assertion: {} } }, 'bg_hello_no_secret'],
    ['系統驗證沒有 salt', 'off', without('prfSalt'), 'bg_hello_no_secret'],
  ]) {
    const bg = await inMode(from);
    const before = everything(bg);
    const res = await setMode(bg, request);
    assert.deepEqual([res.ok, res.error], [false, bg.text(key, ...subs)], what);
    await bg.settle();
    assert.deepEqual(everything(bg), before, what);
  }
});

// 加密之後忘了自訂密碼就只能靠備份救
test('還沒設自動備份密碼，不能選有加密的保護方式', async () => {
  const bg = await inMode('off', { backupPassword: false });
  const before = everything(bg);
  const res = await setMode(bg, { mode: 'password', setup: { password: MASTER } });
  assert.deepEqual([res.ok, res.error], [false, bg.text('bg_lock_needs_backup_password')]);
  assert.deepEqual(everything(bg), before);
});

test('換成自訂密碼加密：換一把新的金鑰，舊的金鑰和系統驗證的鑰匙都刪掉，12 碼就可以', async () => {
  for (const from of ['off', 'screen']) {
    const bg = await inMode(from);
    const oldKey = bg.idb.data.get('vault');
    const res = await setMode(bg, { mode: 'password', setup: { password: '123456789012' } });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.data.mode, 'password');
    // 舊的那把沒加密，可能還留在瀏覽器的資料檔裡
    assert.notEqual(bg.chrome.storage.session.data.vaultKey, oldKey, from);
    assert.deepEqual([bg.idb.data.get('vault'), bg.chrome.storage.local.data.webauthn], [undefined, undefined], from);
    assert.deepEqual(await passwords(bg), ['Test-Only-pass'], from);
    await bg.run('setLocked(true)');
    assert.equal(await unlock(bg, '123456789012'), true, from);
  }
});

test('改自訂密碼：新的解得開，舊的解不開，帳號都在', async () => {
  const bg = await inMode('password');
  assert.equal((await setMode(bg, { mode: 'password', proof: { password: MASTER }, setup: { password: NEW_MASTER } })).ok, true);
  await bg.run('setLocked(true)');
  assert.deepEqual([await unlock(bg, MASTER), await unlock(bg, NEW_MASTER)], [false, true]);
  assert.deepEqual(await passwords(bg), ['Test-Only-pass']);
});

// 1.15.0 以前選的，現在不能新選，但是改閒置分鐘數時會再送一次
test('原本就是只鎖畫面的：再選一次照舊，系統驗證的鑰匙留著，不然會解不開', async () => {
  const bg = await inMode('screen');
  const res = await setMode(bg, { mode: 'screen', idleMinutes: 5 });
  assert.deepEqual([res.ok, res.data.mode, res.data.idleMinutes, res.data.webauthn], [true, 'screen', 5, true]);
});

test('關掉鎖定：加密過的金鑰刪掉，記憶體裡的也不留，帳號都在', async () => {
  const bg = await inMode('password');
  const res = await setMode(bg, { mode: 'off', proof: { password: MASTER } });
  assert.deepEqual([res.ok, res.data.mode, res.data.enabled], [true, 'off', false]);
  assert.deepEqual([bg.chrome.storage.local.data.vaultKeyLock, bg.chrome.storage.session.data.vaultKey], [undefined, undefined]);
  assert.deepEqual(await passwords(bg), ['Test-Only-pass']);
});
