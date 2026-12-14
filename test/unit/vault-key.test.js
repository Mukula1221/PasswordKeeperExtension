// 沒加密時，解開密碼資料（vault）的金鑰放在 IndexedDB。1.22.3 以前放在 storage.local 的 keyB64，啟動時要搬過去。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('crypto');
const { loadBackground, OPTIONS } = require('./load-background');

const MASTER = 'Test-Only-master-123';
const ENTRY = { host: 'a.example.com', origin: 'https://a.example.com', username: 'u', password: 'Test-Only-pass' };
const newKey = () => randomBytes(32).toString('base64');

// 用 key 加密、存了一筆帳號的 vault
async function vaultMadeWith(key) {
  const bg = loadBackground({ local: { keyB64: key } });
  await bg.settle();
  const res = await bg.send({ type: 'entries.save', entry: ENTRY }, OPTIONS);
  assert.equal(res.ok, true, JSON.stringify(res));
  return bg.chrome.storage.local.data.vault;
}

const readPassword = (bg) => bg.run('loadEntries()').then((list) => list[0].password, (err) => 'error: ' + err.message);

// 硬碟上現在的樣子
const onDisk = (bg) => ({ old: bg.chrome.storage.local.data.keyB64, moved: bg.idb.data.get('vault') });

async function restartWith(local, key) {
  const bg = loadBackground({ local, key });
  await bg.settle();
  return bg;
}

test('搬金鑰：從 1.22.3 升級，搬到 IndexedDB 再刪掉舊的', async () => {
  const key = newKey();
  const bg = await restartWith({ keyB64: key, vault: await vaultMadeWith(key) });
  assert.equal(await readPassword(bg), ENTRY.password);
  assert.deepEqual(onDisk(bg), { old: undefined, moved: key });
  assert.deepEqual(bg.idb.durability, ['strict'], '要等寫進硬碟才能刪舊的');
});

test('搬金鑰：複製完、還沒刪舊的就被中斷，重開後接著刪', async () => {
  const key = newKey();
  const bg = await restartWith({ keyB64: key, vault: await vaultMadeWith(key) }, key);
  assert.equal(await readPassword(bg), ENTRY.password);
  assert.deepEqual(onDisk(bg), { old: undefined, moved: key });
});

test('搬金鑰：換回 1.22.3 時產生的錯金鑰，不能蓋掉對的', async () => {
  const key = newKey();
  const bg = await restartWith({ keyB64: newKey(), vault: await vaultMadeWith(key) }, key);
  assert.equal(await readPassword(bg), ENTRY.password);
  assert.deepEqual(onDisk(bg), { old: undefined, moved: key });
});

test('搬金鑰：換回 1.22.3 清掉重來、存過新的密碼，升級後用新的那把', async () => {
  const key = newKey();
  const bg = await restartWith({ keyB64: key, vault: await vaultMadeWith(key) }, newKey());
  assert.equal(await readPassword(bg), ENTRY.password);
  assert.deepEqual(onDisk(bg), { old: undefined, moved: key });
});

test('搬金鑰：兩把都解不開時，兩邊都不動', async () => {
  const [old, moved] = [newKey(), newKey()];
  const bg = await restartWith({ keyB64: old, vault: await vaultMadeWith(newKey()) }, moved);
  assert.equal(await readPassword(bg), 'error: ' + bg.text('bg_vault_unreadable'));
  assert.deepEqual(onDisk(bg), { old, moved });
});

test('有密碼資料卻沒有金鑰：說解不開，不產生新的金鑰', async () => {
  const bg = await restartWith({ vault: await vaultMadeWith(newKey()) });
  assert.equal(await readPassword(bg), 'error: ' + bg.text('bg_vault_unreadable'));
  assert.deepEqual(onDisk(bg), { old: undefined, moved: undefined });
});

test('IndexedDB 一時打不開：舊金鑰留著，也不產生新的，恢復之後讀得到', async () => {
  const key = newKey();
  const bg = loadBackground({ local: { keyB64: key, vault: await vaultMadeWith(key) } });
  bg.idb.fail = true;
  await bg.settle();
  assert.match(await readPassword(bg), /^error: /);
  assert.deepEqual(onDisk(bg), { old: key, moved: undefined });
  bg.idb.fail = false;
  assert.equal(await readPassword(bg), ENTRY.password);
  assert.deepEqual(onDisk(bg), { old: undefined, moved: key });
});

test('新安裝：第一次存密碼時產生的金鑰只放在 IndexedDB', async () => {
  const bg = loadBackground();
  await bg.settle();
  assert.equal((await bg.send({ type: 'entries.save', entry: ENTRY }, OPTIONS)).ok, true);
  assert.equal(await readPassword(bg), ENTRY.password);
  assert.equal(onDisk(bg).old, undefined);
  assert.match(onDisk(bg).moved, /^[A-Za-z0-9+/]{43}=$/);
});

test('有加密的保護方式：啟動時清掉留在兩邊的沒加密金鑰', async () => {
  const key = newKey();
  const bg = await restartWith({ keyB64: key, vaultKeyLock: { mode: 'password' }, settings: { lock: { enabled: true, mode: 'password' } } }, key);
  assert.deepEqual(onDisk(bg), { old: undefined, moved: undefined });
});

test('換成自訂密碼加密再換回關閉：金鑰跟著刪掉、放回 IndexedDB，密碼都讀得到', async () => {
  const bg = loadBackground();
  await bg.settle();
  await bg.send({ type: 'entries.save', entry: ENTRY }, OPTIONS);
  const before = onDisk(bg).moved;
  bg.pk().backup.BACKUP_ITERATIONS = 1000;
  assert.equal((await bg.send({ type: 'autoBackup.set', password: 'Test-Only-backup-123' }, OPTIONS)).ok, true);

  const on = await bg.send({ type: 'lock.setMode', mode: 'password', setup: { password: MASTER } }, OPTIONS);
  assert.equal(on.ok, true, JSON.stringify(on));
  assert.deepEqual(onDisk(bg), { old: undefined, moved: undefined });
  assert.equal(await readPassword(bg), ENTRY.password);

  const off = await bg.send({ type: 'lock.setMode', mode: 'off', proof: { password: MASTER } }, OPTIONS);
  assert.equal(off.ok, true, JSON.stringify(off));
  assert.equal(onDisk(bg).old, undefined);
  assert.ok(onDisk(bg).moved && onDisk(bg).moved !== before, '要放回 IndexedDB，而且不是加密之前的那一把');
  assert.equal(await readPassword(bg), ENTRY.password);
});

test('清掉重來：IndexedDB 的金鑰也刪掉', async () => {
  const key = newKey();
  const bg = await restartWith({ vault: await vaultMadeWith(key) }, key);
  await bg.run('resetVault()');
  assert.deepEqual(onDisk(bg), { old: undefined, moved: undefined });
});
