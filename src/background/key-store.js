'use strict';
// 沒加密時，解開密碼資料（vault）的金鑰放在這裡的 IndexedDB。
// 網頁裡的 content.js 打開的是網頁自己的 IndexedDB，碰不到這一個。storage.local 它讀得到（Firefox 關不掉），所以金鑰不能放那裡。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;

  const DB_NAME = 'password-keeper';
  const STORE = 'keys';
  const VAULT_KEY = 'vault';

  // Firefox 設成永遠使用私密瀏覽時，背景程式也算在私密視窗裡，IndexedDB 一律打不開，只能照 1.22.3 以前放 storage.local 的 keyB64
  const separate = !PK.platform.inPrivateContext();

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // 等整個交易完成才算數，不是等單一個請求。strict 是寫進硬碟才算完成：搬金鑰時，舊的要等新的真的存好才能刪。
  async function inStore(mode, fn) {
    let db = null;
    try {
      db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode, { durability: 'strict' });
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error);
      });
    } catch (err) {
      // 瀏覽器給的是英文的內部錯誤，畫面上要寫看得懂的，也要講明不要清掉資料
      throw new Error(t('bg_key_store_failed'), { cause: err });
    } finally {
      if (db) db.close();
    }
  }

  // 沒存過是 undefined
  async function loadKey() {
    if (!separate) return (await chrome.storage.local.get('keyB64')).keyB64;
    return inStore('readonly', (store) => store.get(VAULT_KEY));
  }

  async function saveKey(keyB64) {
    if (!separate) return chrome.storage.local.set({ keyB64 });
    await inStore('readwrite', (store) => store.put(keyB64, VAULT_KEY));
  }

  async function removeKey() {
    if (!separate) return chrome.storage.local.remove('keyB64');
    await inStore('readwrite', (store) => store.delete(VAULT_KEY));
  }

  // 硬碟快滿時，瀏覽器會清掉網站的 IndexedDB，金鑰沒了密碼就解不開。
  // Edge、Chrome 有 unlimitedStorage 權限就不清，service worker 也沒有 persist()。Firefox 有了權限還要自己開口。
  const storageManager = globalThis.navigator && navigator.storage;
  if (separate && storageManager && storageManager.persist) {
    storageManager.persist().then(
      (kept) => {
        if (!kept) console.warn('[密碼小管家] 瀏覽器不保證留著金鑰，硬碟快滿時可能被清掉'); // i18n-ignore：給開發者看的
      },
      (err) => console.warn('[密碼小管家] 問不到瀏覽器會不會留著金鑰', err) // i18n-ignore：給開發者看的
    );
  }

  // 網頁裡的 content.js 預設讀得到、也改得了整個 storage.local，裡面有 vault 和所有設定。設定不會留到下次開瀏覽器，每次啟動都要設。
  // Firefox 沒有這個功能，Edge、Chrome 140 版以前也沒有，所以金鑰還是不能放 storage.local。
  if (typeof chrome.storage.local.setAccessLevel === 'function') {
    chrome.storage.local
      .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
      .catch((err) => console.warn('[密碼小管家] 沒辦法限制網頁讀 storage.local', err)); // i18n-ignore：給開發者看的
  }

  PK.keyStore = { loadKey, removeKey, saveKey, separate };
})();
