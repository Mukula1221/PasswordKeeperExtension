// 系統驗證（Windows Hello、Touch ID）解鎖：驗證結果要核對過才解鎖。
// 用 Node 做真的鑰匙和簽章，一次只弄壞一項，每一項都要擋得住。執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync, sign } = require('crypto');
const { loadBackground, OPTIONS } = require('./load-background');

const MINUTE = 60 * 1000;
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
// 內建的系統驗證給的是這兩種：ES256 和 RS256
const KEYS = { '-7': generateKeyPairSync('ec', { namedCurve: 'P-256' }), '-257': generateKeyPairSync('rsa', { modulusLength: 2048 }) };
const OTHER_KEY = generateKeyPairSync('ec', { namedCurve: 'P-256' });

// 只鎖畫面、鎖著的背景程式，登記的是 alg 那把鑰匙
async function locked(alg = '-7') {
  const publicKey = b64url(KEYS[alg].publicKey.export({ type: 'spki', format: 'der' }));
  const bg = loadBackground({
    local: { settings: { lock: { enabled: true, mode: 'screen' } }, webauthn: { id: 'my-key', alg: Number(alg), publicKey, transports: [] } },
    session: { locked: true },
  });
  await bg.settle();
  return bg;
}

const newChallenge = async (bg) => (await bg.send({ type: 'webauthn.challenge' }, OPTIONS)).data.challenge;

// 驗證器回的結果。change 是要弄壞的地方
function answer(challenge, { alg = '-7', id = 'my-key', type = 'webauthn.get', origin = 'chrome-extension://unittestextensionid', flags = 0x05, key = KEYS[alg].privateKey, tamper = (x) => x } = {}) {
  const clientData = Buffer.from(JSON.stringify({ type, origin, challenge }));
  // 32 bytes 的 RP ID 雜湊、1 byte 旗標、4 bytes 次數。旗標 0x01 是有人在、0x04 是驗過本人
  const authData = Buffer.concat([createHash('sha256').update('unittestextensionid').digest(), Buffer.from([flags, 0, 0, 0, 1])]);
  const signature = sign('sha256', Buffer.concat([authData, createHash('sha256').update(clientData).digest()]), key);
  return { type: 'webauthn.unlock', id, clientDataJSON: b64url(clientData), authenticatorData: b64url(tamper(authData)), signature: b64url(signature) };
}

test('驗證結果都對：解鎖，兩種簽章都認得', async () => {
  for (const alg of ['-7', '-257']) {
    const bg = await locked(alg);
    const res = await bg.send(answer(await newChallenge(bg), { alg }), OPTIONS);
    assert.equal(res.ok, true, alg + ' ' + JSON.stringify(res));
    assert.equal(await bg.run('isLocked()'), false, alg);
  }
});

test('有一項不對就不能解鎖', async () => {
  for (const [what, change, key] of [
    ['不是登記的那把鑰匙', { id: 'other-key' }, 'bg_webauthn_unknown_key'],
    ['別的鑰匙簽的', { key: OTHER_KEY.privateKey }, 'bg_webauthn_bad_signature'],
    ['簽完又被改過', { tamper: (data) => Buffer.concat([data.subarray(0, 36), Buffer.from([2])]) }, 'bg_webauthn_bad_signature'],
    ['只有按一下、沒有驗過本人', { flags: 0x01 }, 'bg_webauthn_no_user_verification'],
    ['內容不完整', { tamper: (data) => data.subarray(0, 36) }, 'bg_webauthn_no_user_verification'],
    ['是登記鑰匙的結果，不是驗證的', { type: 'webauthn.create' }, 'bg_webauthn_wrong_type'],
    ['在別的網站驗證的', { origin: 'https://evil.example' }, 'bg_webauthn_wrong_origin'],
  ]) {
    const bg = await locked();
    const res = await bg.send(answer(await newChallenge(bg), change), OPTIONS);
    assert.deepEqual([res.ok, res.error], [false, bg.text(key)], what);
    assert.equal(await bg.run('isLocked()'), true, what);
  }
});

test('關掉鎖定前的驗證也一樣要核對，過了才關，登記的鑰匙一起刪掉', async () => {
  for (const [change, closed] of [[{ key: OTHER_KEY.privateKey }, false], [{}, true]]) {
    const bg = await locked();
    await bg.run('setLocked(false)');
    const res = await bg.send({ type: 'lock.setMode', mode: 'off', proof: { assertion: answer(await newChallenge(bg), change) } }, OPTIONS);
    assert.equal(res.ok, closed, JSON.stringify(res));
    const { settings, webauthn } = bg.chrome.storage.local.data;
    assert.deepEqual([settings.lock.enabled, !!webauthn], [!closed, !closed]);
  }
});

test('自訂密碼加密只能用自訂密碼解開，系統驗證過了也不行', async () => {
  const bg = await locked();
  await bg.chrome.storage.local.set({ settings: { lock: { enabled: true, mode: 'password' } }, vaultKeyLock: { mode: 'password', password: {} } });
  const res = await bg.send(answer(await newChallenge(bg)), OPTIONS);
  assert.deepEqual([res.ok, res.error], [false, bg.text('bg_need_master_password')]);
  assert.equal(await bg.run('isLocked()'), true);
});

test('亂數要是我們發的、兩分鐘內、沒用過', async () => {
  const bg = await locked();
  const expired = bg.text('bg_webauthn_expired');
  assert.equal((await bg.send(answer(b64url(Buffer.alloc(32))), OPTIONS)).error, expired, '不是我們發的');

  const start = Date.now();
  bg.setNow(start);
  const late = await newChallenge(bg);
  bg.setNow(start + 2 * MINUTE + 1);
  assert.equal((await bg.send(answer(late), OPTIONS)).error, expired, '放太久');

  const once = answer(await newChallenge(bg));
  assert.equal((await bg.send(once, OPTIONS)).ok, true);
  await bg.run('setLocked(true)');
  assert.equal((await bg.send(once, OPTIONS)).error, expired, '同一份結果不能用第二次');
  assert.equal(await bg.run('isLocked()'), true);
});
