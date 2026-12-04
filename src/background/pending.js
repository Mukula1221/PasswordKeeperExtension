'use strict';
// 剛送出登入、還沒決定要不要存的帳密。每個分頁一筆，放 2 分鐘。
(() => {
  const PK = (globalThis.PK ??= {});
  const { baseDomain } = PK.domain;

  // 登入送出後，「要不要儲存」的提示最多等這麼久；超過就當作使用者不想存。
  const PENDING_TTL_MS = 2 * 60 * 1000;

  // 存在 storage.session（只在記憶體，關瀏覽器就清掉），用分頁 id 當 key。
  // 登入表單送出後通常會跳頁，舊頁面的腳本已經死了，所以要靠背景程式把資料傳給新頁面。

  function pendingKey(tabId) {
    return 'pending:' + tabId;
  }

  // 不排隊的讀取，只給已經在佇列工作裡的程式用。
  // 在佇列裡面呼叫 getPending 會排到自己後面，永遠等不到。
  async function readPending(tabId) {
    const key = pendingKey(tabId);
    const p = (await chrome.storage.session.get(key))[key];
    if (!p) return null;
    if (Date.now() - p.at > PENDING_TTL_MS) {
      await chrome.storage.session.remove(key);
      return null;
    }
    return p;
  }

  // 暫存的讀、寫、清除全部排隊一次一個。上鎖時的 clearAllPending 排在後面，
  // 上鎖當下才到的 setPending 就不會在清完之後又寫進去。
  // 讀也要排，不然登入後的網頁來問時，前一頁的帳密可能還沒寫完，會被回答「沒有」。
  let writeQueue = Promise.resolve();

  function queued(job) {
    const run = writeQueue.then(job);
    writeQueue = run.catch(() => {
      // 失敗的那次已經往外拋給呼叫者了，這裡只是不要讓佇列卡住。
    });
    return run;
  }

  function getPending(tabId) {
    if (tabId == null) return Promise.resolve(null);
    return queued(() => readPending(tabId));
  }

  // 看和刪在同一個工作裡，中間不會有別的寫入插進來。回傳有沒有刪。
  function clearPendingIf(tabId, matches) {
    if (tabId == null) return Promise.resolve(false);
    return queued(async () => {
      const p = await readPending(tabId);
      if (!p || !matches(p)) return false;
      await chrome.storage.session.remove(pendingKey(tabId));
      return true;
    });
  }

  function setPending(tabId, data) {
    if (tabId == null) return Promise.resolve(null);
    return queued(async () => {
      // 加密的保護方式鎖著時 vault 解不開，也不該把帳密放在記憶體裡。要在佇列裡、寫入前才判斷。
      if (PK.lock.isEncryptedMode((await PK.settings.getSettings()).lock.mode) && (await PK.lock.isLocked())) return null;
      let old = await readPending(tabId);
      // 兩段式登入（第一頁打帳號、第二頁才打密碼）要把兩頁的資料合併成一筆。
      // 換到別的網站不能合併，不然 A 站的帳號會配到 B 站的密碼。
      // 同主網域但不同主機（例如 xxx.github.io）是不同人的網站，前一筆已經有密碼就不能帶過去，最多帶帳號。
      if (old && baseDomain(old.host) !== baseDomain(data.host)) old = null;
      else if (old && old.host !== data.host) old = old.password ? null : { username: old.username };
      const merged = { ...(old || {}), at: Date.now() };
      // submitUrl 是按下登入時的網址（不含查詢字串），新頁面用它判斷是不是登入失敗被退回同一頁
      for (const k of ['host', 'origin', 'username', 'password', 'submitUrl']) {
        if (data[k] != null && data[k] !== '') merged[k] = data[k];
      }
      await chrome.storage.session.set({ [pendingKey(tabId)]: merged });
      return merged;
    });
  }

  function clearPending(tabId) {
    if (tabId == null) return Promise.resolve();
    return queued(() => chrome.storage.session.remove(pendingKey(tabId)));
  }

  // 加密的保護方式上鎖時用：把所有分頁的暫存帳密清掉，session 裡其他資料不動。
  function clearAllPending() {
    return queued(async () => {
      const all = await chrome.storage.session.get(null);
      const keys = Object.keys(all).filter((k) => k.startsWith('pending:'));
      if (keys.length) await chrome.storage.session.remove(keys);
    });
  }

  // 決定要不要跳「儲存密碼？」：已經存過一模一樣的就不問，帳號相同但密碼不同就問要不要更新。
  async function pendingDecision(tabId) {
    const p = await getPending(tabId);
    if (!p || !p.password || !p.host) return { pending: null, mode: null };
    // 只鎖畫面時不跳儲存提示，暫存留著，解鎖後下一頁再問。加密的保護方式上鎖時暫存會清掉，鎖著也不存。
    if (await PK.lock.isLocked()) return { pending: null, mode: null };
    const settings = await PK.settings.getSettings();
    if (settings.neverSave.includes(p.host)) {
      await clearPending(tabId);
      return { pending: null, mode: null };
    }
    const entries = await PK.vault.loadEntries();
    let existing = PK.entries.findExisting(entries, p.host, p.username || '');
    // 改密碼的表單通常沒有帳號欄。這個網站只存了一組帳號的話，就當作是要更新那一組。
    if (!existing && !p.username) {
      const candidates = PK.entries.rankEntries(entries, p.host);
      if (candidates.length === 1) existing = candidates[0];
    }
    if (existing && existing.password === p.password) {
      await clearPending(tabId);
      await PK.vault.touchEntry(existing.id);
      return { pending: null, mode: null };
    }
    const { at, ...pending } = p;
    return {
      pending,
      mode: existing ? 'update' : 'new',
      existingId: existing ? existing.id : null,
      existingUsername: existing ? existing.username : null,
    };
  }

  PK.pending = { clearAllPending, clearPending, clearPendingIf, getPending, pendingDecision, setPending };
})();
