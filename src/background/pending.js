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

  // 每個分頁各排一條佇列，不然一個網頁用程式一直送，別的分頁的自動填入都要等它
  const queues = new Map();
  // 一個分頁還沒做完的最多這麼多個，再來的不收。真人登入用不到這麼多
  const MAX_WAITING = 50;

  // 同一個分頁的讀、寫、清除全部排隊一次一個。
  // 讀也要排，不然登入後的網頁來問時，前一頁的帳密可能還沒寫完，會被回答「沒有」。
  function queued(tabId, job) {
    const queue = queues.get(tabId) || { last: Promise.resolve(), waiting: 0 };
    queues.set(tabId, queue);
    queue.waiting++;
    const run = queue.last.then(job);
    queue.last = run
      .catch(() => {
        // 失敗的那次已經往外拋給呼叫者了，這裡只是不要讓佇列卡住。
      })
      .then(() => {
        queue.waiting--;
        // 分頁關了就不會再來，不拿掉的話清單會一直長
        if (queue.waiting === 0) queues.delete(tabId);
      });
    return run;
  }

  function isFull(tabId) {
    const queue = queues.get(tabId);
    return !!queue && queue.waiting >= MAX_WAITING;
  }

  // 排滿時當作沒有
  function getPending(tabId) {
    if (tabId == null || isFull(tabId)) return Promise.resolve(null);
    return queued(tabId, () => readPending(tabId));
  }

  // 加密的保護方式鎖著時 vault 解不開，也不該把帳密放在記憶體裡。要在佇列裡、寫入前才判斷。
  async function mustNotKeep() {
    return PK.lock.isEncryptedMode((await PK.settings.getSettings()).lock.mode) && (await PK.lock.isLocked());
  }

  // 看和刪在同一個工作裡。分成兩步的話，新網頁剛好在中間來問，會拿到要丟掉的帳密。回傳有沒有刪，排滿時不刪。
  // keepUsername 是只丟密碼，留著兩段式登入第一步打的帳號。時間照原本的算，不會因為離開又多放 2 分鐘。
  function clearPendingIf(tabId, matches, keepUsername = false) {
    if (tabId == null || isFull(tabId)) return Promise.resolve(false);
    return queued(tabId, async () => {
      const p = await readPending(tabId);
      if (!p || !matches(p)) return false;
      const { host, origin, username, submitUrl, at } = p;
      if (keepUsername && username && !(await mustNotKeep())) await chrome.storage.session.set({ [pendingKey(tabId)]: { host, origin, username, submitUrl, at } });
      else await chrome.storage.session.remove(pendingKey(tabId));
      return true;
    });
  }

  // 回傳合併後的那一筆，沒有存就是 null
  function setPending(tabId, data) {
    if (tabId == null || isFull(tabId)) return Promise.resolve(null);
    return queued(tabId, async () => {
      if (await mustNotKeep()) return null;
      let old = await readPending(tabId);
      // 兩段式登入（第一頁打帳號、第二頁才打密碼）要把兩頁的資料合併成一筆。
      // 換到別的網站不能合併，不然 A 站的帳號會配到 B 站的密碼。
      // 同主網域但不同主機，或同一台主機但不同來源（http、https、連接埠不同），
      // 可能是不同的服務，前一筆已經有密碼就不能帶過去，最多帶帳號。
      if (old && baseDomain(old.host) !== baseDomain(data.host)) old = null;
      else if (old && (old.host !== data.host || old.origin !== data.origin)) old = old.password ? null : { username: old.username };
      const merged = { ...(old || {}), at: Date.now() };
      // submitUrl 是按下登入時的網址（不含查詢字串），新頁面用它判斷是不是登入失敗被退回同一頁
      // signup 是註冊、改密碼的表單送出的。false 也要蓋過去，註冊之後又登入一次就算登入
      for (const k of ['host', 'origin', 'username', 'password', 'submitUrl', 'signup']) {
        if (data[k] != null && data[k] !== '') merged[k] = data[k];
      }
      await chrome.storage.session.set({ [pendingKey(tabId)]: merged });
      // 一直停在同一頁的話不會有人來問，過期了也沒人刪，所以排好時間來清
      await chrome.alarms.create(pendingKey(tabId), { when: merged.at + PENDING_TTL_MS + 1000 });
      return merged;
    });
  }

  // 分頁關掉時用，排滿了也要清。網頁叫的清除用 clearPendingIf
  function clearPending(tabId) {
    if (tabId == null) return Promise.resolve();
    return queued(tabId, () => chrome.storage.session.remove(pendingKey(tabId)));
  }

  // 加密的保護方式上鎖時用：把所有分頁的暫存帳密清掉，session 裡其他資料不動。
  // 先等每個分頁現在排著的做完，上鎖前就開始的寫入才不會落在清除之後。上鎖之後才開始的，setPending 看到鎖著就不寫。
  async function clearAllPending() {
    await Promise.all([...queues.values()].map((queue) => queue.last));
    const all = await chrome.storage.session.get(null);
    const keys = Object.keys(all).filter((k) => k.startsWith('pending:'));
    if (keys.length) await chrome.storage.session.remove(keys);
  }

  // 決定要不要跳「儲存密碼？」：已經存過一模一樣的就不問，帳號相同但密碼不同就問要不要更新。
  // askerOrigin 是來問的網頁的來源。跟登入時不同來源的網頁只拿得到帳號和網站，不給密碼。
  async function pendingDecision(tabId, askerOrigin) {
    const p = await getPending(tabId);
    if (!p || !p.password || !p.host) return { pending: null, mode: null };
    // 只丟看過的那一組。中間同一個分頁又登入一次的話，新的那組要留著。
    const stillSame = (now) => now.at === p.at && now.password === p.password;
    // 只鎖畫面時不跳儲存提示，暫存留著，解鎖後下一頁再問。加密的保護方式上鎖時暫存會清掉，鎖著也不存。
    if (await PK.lock.isLocked()) return { pending: null, mode: null };
    const settings = await PK.settings.getSettings();
    if (settings.neverSave.includes(p.host)) {
      await clearPendingIf(tabId, stillSame);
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
      await clearPendingIf(tabId, stillSame);
      await PK.vault.touchEntry(existing.id);
      return { pending: null, mode: null };
    }
    const mode = existing ? 'update' : 'new';
    const existingUsername = existing ? existing.username : null;
    if (!askerOrigin || askerOrigin !== p.origin) {
      return { pending: { host: p.host, origin: p.origin, username: p.username }, mode, existingUsername };
    }
    const { at, signup, ...pending } = p;
    return { pending, mode, existingId: existing ? existing.id : null, existingUsername };
  }

  // 時間到了讀一次，過期的 readPending 會刪
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (!alarm.name.startsWith('pending:')) return;
    getPending(Number(alarm.name.slice('pending:'.length))).catch((err) => console.warn('[密碼小管家] 清不掉過期的暫存帳密', err)); // i18n-ignore：給開發者看的
  });

  PK.pending = { clearAllPending, clearPending, clearPendingIf, getPending, pendingDecision, setPending };

  PK.lock.finishInterruptedLock().catch((err) => console.error('[密碼小管家] 補刪金鑰失敗', err)); // i18n-ignore：給開發者看的
})();
