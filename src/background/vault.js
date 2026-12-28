'use strict';
// 密碼庫（vault）：加密存在 storage.local 的帳號資料。所有寫入都排進同一個佇列，才不會互相蓋掉。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { b64ToBytes, bytesToB64 } = PK.bytes;
  const { decrypt, encrypt, importKey } = PK.crypto;
  const { DAY_MS } = PK.limits;

  // vault 的金鑰放在哪，看保護方式：
  // 沒加密（off、screen）：金鑰放 IndexedDB，見 key-store.js。1.22.3 以前放 storage.local 的 keyB64，見 moveOldKey。
  // 加密（password、hello）：storage.local 只有加密過的 vaultKeyLock。解鎖後的金鑰放 storage.session 的 vaultKey，
  // storage.session 只在記憶體，瀏覽器關掉、擴充功能更新或重新載入就清掉，所以那時候要重新解鎖。
  // 服務工作者閒置幾十秒就會被瀏覽器關掉，所以沒加密的金鑰只當暫存，每次重開都從 IndexedDB 再讀。
  let keyPromise = null;

  // 換金鑰、清掉資料之後，記著的舊金鑰要丟掉。e2e 清資料時也會叫。
  function forgetCachedKey() {
    keyPromise = null;
  }

  // 這把金鑰解不解得開現在的 vault。還沒存過密碼就沒有 vault，哪一把都能用。
  async function opensVault(keyB64, vault) {
    if (!keyB64) return false;
    if (!vault) return true;
    try {
      await decrypt(await importKey(b64ToBytes(keyB64)), vault);
      return true;
    } catch {
      // 解不開、或金鑰本身壞掉，都算不是這一把
      return false;
    }
  }

  // 把 1.22.3 以前放在 storage.local 的金鑰搬到 IndexedDB。隨時可能被中斷，所以先複製，核對過才刪舊的，沒做完下次啟動再從頭做。
  // 舊的刪掉就代表搬完，不另外記標誌：換回 1.22.3 用過的話，舊版會自己產生一把錯的 keyB64，只能看哪一把解得開。
  async function moveOldKey() {
    const { keyB64, vault, vaultKeyLock } = await chrome.storage.local.get(['keyB64', 'vault', 'vaultKeyLock']);
    if (vaultKeyLock) {
      // 換成加密的途中瀏覽器關掉，沒加密的金鑰會留著
      await PK.keyStore.removeKey();
      if (keyB64) await chrome.storage.local.remove('keyB64');
      return;
    }
    if (!keyB64 || !PK.keyStore.separate) return;
    if (!(await opensVault(await PK.keyStore.loadKey(), vault))) {
      // 兩把都解不開就都留著，loadVault 會說密碼資料解不開
      if (!(await opensVault(keyB64, vault))) return;
      await PK.keyStore.saveKey(keyB64);
      if (!(await opensVault(await PK.keyStore.loadKey(), vault))) throw new Error(t('bg_key_store_failed'));
    }
    await chrome.storage.local.remove('keyB64');
  }

  let moving = null;

  // 讀寫金鑰之前都要先等這裡。失敗的話下一次再試，不然 IndexedDB 一時打不開，要等背景程式重開才讀得到密碼。
  function oldKeyMoved() {
    moving ??= moveOldKey().catch((err) => {
      moving = null;
      throw err;
    });
    return moving;
  }

  // 沒加密時的金鑰，沒存過是 undefined
  async function plainKey() {
    try {
      await oldKeyMoved();
    } catch (err) {
      // 搬不過去時舊金鑰還在原本的地方，照 1.22.3 的方式用，密碼才讀得到。下次啟動再搬。
      const { keyB64, vault } = await chrome.storage.local.get(['keyB64', 'vault']);
      if (await opensVault(keyB64, vault)) return keyB64;
      throw err;
    }
    return PK.keyStore.loadKey();
  }

  async function getKey() {
    const { vaultKeyLock } = await chrome.storage.local.get('vaultKeyLock');
    if (vaultKeyLock) {
      const { vaultKey } = await chrome.storage.session.get('vaultKey');
      if (!vaultKey) throw PK.lock.lockedError();
      return importKey(b64ToBytes(vaultKey));
    }
    if (!keyPromise) {
      keyPromise = (async () => {
        const keyB64 = await plainKey();
        if (keyB64) return importKey(b64ToBytes(keyB64));
        // 有密碼資料卻沒有金鑰，產生新的也解不開
        const { vault } = await chrome.storage.local.get('vault');
        if (vault) throw new Error(PK.keyStore.separate ? t('bg_vault_unreadable') : t('bg_key_private'));
        const raw = crypto.getRandomValues(new Uint8Array(32));
        await PK.keyStore.saveKey(bytesToB64(raw));
        return importKey(raw);
      })().catch((err) => {
        keyPromise = null;
        throw err;
      });
    }
    return keyPromise;
  }

  // 目前 vault 金鑰的原始值（base64）。換保護方式時要拿原始值重新加密，鎖住時拿不到。
  async function currentVaultKeyB64() {
    const { vaultKeyLock } = await chrome.storage.local.get('vaultKeyLock');
    if (vaultKeyLock) {
      const { vaultKey } = await chrome.storage.session.get('vaultKey');
      if (!vaultKey) throw PK.lock.lockedError();
      return vaultKey;
    }
    // 還沒存過任何密碼時 getKey 會先產生一把
    await getKey();
    return PK.keyStore.loadKey();
  }

  const HISTORY_MAX = 5;

  // vault 解密後的樣子：{ entries: [帳號...], trash: [刪掉的帳號...], meta: {} }
  // 1.14 以前 meta 裡放自動備份密碼 autoBackupPassword，升級時會換成 autoBackupKey 再刪掉，見 migrateAutoBackupPassword。
  async function loadVault() {
    const { vault } = await chrome.storage.local.get('vault');
    if (!vault) return { entries: [], trash: [], meta: {} };
    // 鎖住拿不到金鑰時照原樣往外丟，呼叫的地方才分得出是鎖住、不是資料壞了
    const key = await getKey();
    let text;
    try {
      text = await decrypt(key, vault);
    } catch (err) {
      console.error('[密碼小管家] 解密失敗', err); // i18n-ignore：給開發者看的
      throw new Error(t('bg_vault_unreadable'));
    }
    const parsed = JSON.parse(text);
    // 1.1 以前整個 vault 就是一個帳號陣列，讀到舊格式就轉成新的
    if (Array.isArray(parsed)) return { entries: parsed, trash: [], meta: {} };
    return { entries: parsed.entries || [], trash: parsed.trash || [], meta: parsed.meta || {} };
  }

  async function storeVault(vault) {
    const payload = await encrypt(await getKey(), JSON.stringify(vault));
    await chrome.storage.local.set({ vault: payload });
  }

  async function loadEntries() {
    return (await loadVault()).entries;
  }

  // 兩個分頁同時存密碼時，後寫的會把先寫的蓋掉，所以寫入全部排隊一次一個。
  // 每次寫入都要把整包重新加密，帳號多時很慢。mutator 看過之後沒有要改的，叫第二個參數 unchanged() 就不寫。
  const writes = PK.queue.createQueue();

  function modifyVault(mutator) {
    return writes.run(async () => {
      const vault = await loadVault();
      // 順便把回收桶裡放超過保留天數的清掉
      const cutoff = Date.now() - (await PK.settings.getSettings()).trashDays * DAY_MS;
      const kept = vault.trash.filter((t) => (t.deletedAt || 0) > cutoff);
      let changed = true;
      const expired = kept.length < vault.trash.length;
      vault.trash = kept;
      const result = await mutator(vault, () => {
        changed = false;
      });
      const write = changed || expired;
      if (write) await storeVault(vault);
      // 上次可能準備失敗，沒寫入也要檢查
      await PK.autoBackup.refreshAutoBackupReady(vault, { onlyIfOutdated: !write });
      return result;
    });
  }

  // 排在寫入佇列的最後面。失敗的錯誤只拋給呼叫者，不會讓後面排的工作（包括解鎖）跟著失敗。
  const queueAfterWrites = (fn) => writes.run(fn);

  // 換 vault 金鑰或換金鑰的存法：用 newKeyB64 重新加密 vault，跟 items 一起寫進 storage.local，再刪掉 removeKeys。
  // items 有 vaultKeyLock 就是換成加密的，沒有的話 newKeyB64 放進 IndexedDB。
  // 要排進寫入佇列，不然換到一半有別的寫入，會把用舊金鑰加密的 vault 寫回去。
  function replaceVaultKey(newKeyB64, items, removeKeys) {
    return writes.run(async () => {
      // 有加密時 loadVault 不會等搬金鑰，搬到一半會把下面剛存的金鑰刪掉
      await oldKeyMoved();
      const vault = await loadVault();
      const payload = await encrypt(await importKey(b64ToBytes(newKeyB64)), JSON.stringify(vault));
      // 先放好新金鑰再寫 vault：寫進去之後馬上有人讀，才拿得到對的金鑰
      if (items.vaultKeyLock) await chrome.storage.session.set({ vaultKey: newKeyB64 });
      else await PK.keyStore.saveKey(newKeyB64);
      await chrome.storage.local.set({ ...items, vault: payload });
      if (removeKeys.length) await chrome.storage.local.remove(removeKeys);
      forgetCachedKey();
      if (items.vaultKeyLock) {
        // 已經換成加密的了，這裡失敗不能說沒換成功。留下的舊金鑰解不開新的 vault，下次啟動 moveOldKey 會再刪。
        await PK.keyStore.removeKey().catch((err) => console.error('[密碼小管家] 刪不掉加密前的舊金鑰，下次啟動再刪', err)); // i18n-ignore：給開發者看的
      }
    });
  }

  function modifyEntries(mutator) {
    return modifyVault((vault) => mutator(vault.entries));
  }

  // 密碼換了就把舊的留在歷史裡，最多 5 筆。網站那邊其實沒改成功的時候，才救得回舊密碼。
  function applyPassword(target, newPassword, now) {
    if (target.password === newPassword) return false;
    target.history = [{ password: target.password, changedAt: now }, ...(target.history || [])].slice(0, HISTORY_MAX);
    target.password = newPassword;
    target.passwordChangedAt = now;
    return true;
  }

  function newEntry(data, now, extra) {
    return {
      id: crypto.randomUUID(),
      note: '',
      history: [],
      ...data,
      createdAt: now,
      updatedAt: now,
      lastUsedAt: now,
      passwordChangedAt: now,
      ...(extra || {}),
    };
  }

  // 忘了自訂密碼、系統驗證壞了：vault 解不開，只能整個清掉，再用備份檔匯入。設定和自動備份的金鑰留著。
  function resetVault() {
    return writes.run(async () => {
      await chrome.storage.local.remove(['vault', 'vaultKeyLock', 'keyB64', 'webauthn', 'autoBackupReady']);
      await PK.keyStore.removeKey();
      await chrome.storage.session.remove(['vaultKey', 'locked']);
      forgetCachedKey();
      await PK.settings.updateSettings((settings) => ({ lock: { ...settings.lock, mode: 'off', enabled: false } }));
    });
  }

  // 剛用過、又已經排在那個網站最前面的帳號，隔這麼久才再記一次時間
  const TOUCH_GAP_MS = 5 * 60 * 1000;

  // 記下「上次使用」。每次自動填入都會叫，不能每次都重寫整包
  async function touchEntry(id) {
    await modifyVault(({ entries }, unchanged) => {
      const now = Date.now();
      const entry = entries.find((e) => e.id === id);
      const justUsed = !!entry && Math.abs(now - (entry.lastUsedAt || 0)) < TOUCH_GAP_MS && PK.entries.rankEntries(entries, entry.host)[0] === entry;
      if (!entry || justUsed) unchanged();
      else entry.lastUsedAt = now;
    });
  }

  // 不等第一次讀密碼才搬，金鑰留在 storage.local 的時間越短越好
  oldKeyMoved().catch((err) => console.error('[密碼小管家] 搬金鑰失敗，下次讀密碼時再試', err)); // i18n-ignore：給開發者看的

  PK.vault = { HISTORY_MAX, applyPassword, currentVaultKeyB64, forgetCachedKey, loadEntries, loadVault, modifyEntries, modifyVault, newEntry, oldKeyMoved, queueAfterWrites, replaceVaultKey, resetVault, touchEntry };
})();
