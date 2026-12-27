'use strict';
// 剛送出登入、還沒決定要不要存的帳密。每個分頁一筆，放 2 分鐘。
(() => {
  const PK = (globalThis.PK ??= {});
  const { baseDomain } = PK.domain;

  // 登入送出後，「要不要儲存」的提示最多等這麼久；超過就當作使用者不想存。
  const PENDING_TTL_MS = 2 * 60 * 1000;

  // 一次性密碼多半是 6 或 8 位數字，簡訊的有些只有 4 位，前後放寬一點
  const CODE_SHAPE = /^\d{4,10}$/;

  // 存在 storage.session（只在記憶體，關瀏覽器就清掉），用分頁 id 當 key。
  // 登入表單送出後通常會跳頁，舊頁面的腳本已經死了，所以要靠背景程式把資料傳給新頁面。

  function pendingKey(tabId) {
    return 'pending:' + tabId;
  }

  // 剛送出的是哪個登入框，裡面沒有帳密。跟帳密分開放：帳密存好就刪，這個要留著，下一頁才分得出要打的是不是一次性密碼
  function lastFormKey(tabId) {
    return 'lastForm:' + tabId;
  }

  async function readFresh(key) {
    const p = (await chrome.storage.session.get(key))[key];
    if (!p) return null;
    if (Date.now() - p.at > PENDING_TTL_MS) {
      await chrome.storage.session.remove(key);
      return null;
    }
    return p;
  }

  // 不排隊的讀取，只給已經在佇列工作裡的程式用。
  // 在佇列裡面呼叫 getPending 會排到自己後面，永遠等不到。
  const readPending = (tabId) => readFresh(pendingKey(tabId));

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

  // 這個分頁剛送出的登入框（content/fields.js 的 formKey），只告訴同一個主網域的網頁。沒有登入過是空的
  function lastForm(tabId, host) {
    if (tabId == null || isFull(tabId)) return Promise.resolve('');
    return queued(tabId, async () => {
      const last = await readFresh(lastFormKey(tabId));
      return last && baseDomain(last.host) === baseDomain(host) ? last.form : '';
    });
  }

  // 加密的保護方式鎖著時 vault 解不開，也不該把帳密放在記憶體裡。要在佇列裡、寫入前才判斷。
  async function mustNotKeep() {
    return PK.lock.isEncryptedMode((await PK.settings.getSettings()).lock.mode) && (await PK.lock.isLocked());
  }

  // 看和刪在同一個工作裡。分成兩步的話，新網頁剛好在中間來問，會拿到要丟掉的帳密。回傳有沒有刪，排滿時不刪。
  function dropIf(tabId, matches, drop) {
    if (tabId == null || isFull(tabId)) return Promise.resolve(false);
    return queued(tabId, async () => {
      const p = await readPending(tabId);
      if (!p || !matches(p)) return false;
      await drop(p);
      return true;
    });
  }

  // 帳密用不到了：存好、按了「不用」，或本來就存過
  function finishPendingIf(tabId, matches) {
    return dropIf(tabId, matches, () => chrome.storage.session.remove(pendingKey(tabId)));
  }

  // 使用者不登入了，也就不算剛登入過。
  // keepUsername 是只丟密碼，留著兩段式登入第一步打的帳號。時間照原本的算，不會因為離開又多放 2 分鐘。
  function clearPendingIf(tabId, matches, keepUsername = false) {
    return dropIf(tabId, matches, async ({ host, origin, username, submitUrl, at }) => {
      const keep = keepUsername && username && !(await mustNotKeep());
      if (keep) await chrome.storage.session.set({ [pendingKey(tabId)]: { host, origin, username, submitUrl, at } });
      await chrome.storage.session.remove(keep ? lastFormKey(tabId) : [pendingKey(tabId), lastFormKey(tabId)]);
    });
  }

  // 只鎖畫面時讀不到帳號，當作沒有存過
  async function savedEntries() {
    if (await PK.lock.isLocked()) return [];
    return PK.vault.loadEntries();
  }

  // 回傳合併後的那一筆，沒有存就是 null
  function setPending(tabId, data) {
    if (tabId == null || isFull(tabId)) return Promise.resolve(null);
    return queued(tabId, async () => {
      if (await mustNotKeep()) return null;
      if (data.fields) {
        const saved = await savedEntries();
        if (PK.entryForm.isPasswordChange(saved, data)) return null;
        data = PK.entryForm.asSaved(saved, data);
      }
      let old = await readPending(tabId);
      // 登入完的下一頁只打了一串數字，是一次性密碼，不能當成登入密碼。前一組的密碼也全是數字時分不出來，照舊當成重打的
      if (data.afterLogin && CODE_SHAPE.test(data.password) && !(old && /^\d+$/.test(old.password))) return old;
      // 兩段式登入（第一頁打帳號、第二頁才打密碼）要把兩頁的資料合併成一筆。
      // 換到別的網站不能合併，不然 A 站的帳號會配到 B 站的密碼。
      // 同主網域但不同主機，或同一台主機但不同來源（http、https、連接埠不同），
      // 可能是不同的服務，前一筆已經有密碼就不能帶過去，最多帶帳號。
      if (old && baseDomain(old.host) !== baseDomain(data.host)) old = null;
      else if (old && (old.host !== data.host || old.origin !== data.origin)) old = old.password ? null : { username: old.username };
      // 只打了另一個帳號，是換帳號登入的第一步，前一個帳號的密碼不能配過來
      else if (old && !data.password && data.username !== old.username) old = null;
      const merged = { ...(old || {}), at: Date.now() };
      // submitUrl 是按下登入時的網址（不含查詢字串），新頁面用它判斷是不是登入失敗被退回同一頁
      // signup 是註冊、改密碼的表單送出的。false 也要蓋過去，註冊之後又登入一次就算登入
      for (const k of ['host', 'origin', 'username', 'password', 'submitUrl', 'signup', 'form']) {
        if (data[k] != null && data[k] !== '') merged[k] = data[k];
      }
      // 跟著密碼走：這次登入沒選選單的，不能留前一次的
      if (data.password) {
        if (data.extra) merged.extra = data.extra;
        else delete merged.extra;
        if (data.fields) merged.fields = data.fields;
        else delete merged.fields;
      }
      const items = { [pendingKey(tabId)]: merged };
      if (data.password) items[lastFormKey(tabId)] = { host: data.host, form: data.form || '', at: merged.at };
      // 只打了帳號，還沒登入
      else if (!merged.password) await chrome.storage.session.remove(lastFormKey(tabId));
      await chrome.storage.session.set(items);
      // 一直停在同一頁的話不會有人來問，過期了也沒人刪，所以排好時間來清
      await chrome.alarms.create(pendingKey(tabId), { when: merged.at + PENDING_TTL_MS + 1000 });
      return merged;
    });
  }

  // 分頁關掉時用，排滿了也要清。網頁叫的清除用 clearPendingIf
  function clearPending(tabId) {
    if (tabId == null) return Promise.resolve();
    return queued(tabId, () => chrome.storage.session.remove([pendingKey(tabId), lastFormKey(tabId)]));
  }

  // 加密的保護方式上鎖時用：把所有分頁的暫存帳密清掉，session 裡其他資料不動。
  // 先等每個分頁現在排著的做完，上鎖前就開始的寫入才不會落在清除之後。上鎖之後才開始的，setPending 看到鎖著就不寫。
  async function clearAllPending() {
    await Promise.all([...queues.values()].map((queue) => queue.last));
    const all = await chrome.storage.session.get(null);
    const keys = Object.keys(all).filter((k) => /^(pending|lastForm):/.test(k));
    if (keys.length) await chrome.storage.session.remove(keys);
  }

  // 像驗證碼的欄位打的跟上次不一樣，不再記，不用問使用者
  async function dropCodes(existing, form) {
    if (!form || !existing.form) return;
    const indexes = PK.entryForm.dropped(existing.form, form);
    if (!indexes.length) return;
    await PK.vault.modifyEntries((entries) => {
      const entry = entries.find((e) => e.id === existing.id);
      if (!entry || !entry.form) return false;
      entry.form = PK.entryForm.withoutValue(entry.form, indexes);
      entry.updatedAt = Date.now();
      return true;
    });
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
      await finishPendingIf(tabId, stillSame);
      return { pending: null, mode: null };
    }
    const entries = await PK.vault.loadEntries();
    let existing = PK.entries.findExisting(entries, p.host, p.username || '');
    // 改密碼的表單通常沒有帳號欄。這個網站只存了一組帳號的話，就當作是要更新那一組。
    if (!existing && !p.username) {
      const candidates = PK.entries.rankEntries(entries, p.host);
      if (candidates.length === 1) existing = candidates[0];
    }
    // 1.28.0 以前把網銀的使用者代號、身分證字號存成密碼的，改成對的，不多存一筆
    const wrong = !existing || PK.entryForm.misread(existing, p.username, p.fields) ? entries.find((e) => e.host === p.host && PK.entryForm.misread(e, p.username, p.fields)) : null;
    if (wrong) existing = wrong;
    const samePassword = !!existing && existing.password === p.password;
    const withExtra = !!p.extra && !(existing && PK.entries.sameExtra(existing.extra, p.extra));
    const form = p.fields && PK.entryForm.settle(existing && existing.form, p.fields);
    const withForm = !!form && !PK.entryForm.sameForm(existing && existing.form, form);
    if (samePassword && !withExtra && !withForm) {
      await dropCodes(existing, form);
      await finishPendingIf(tabId, stillSame);
      await PK.vault.touchEntry(existing.id);
      return { pending: null, mode: null };
    }
    const mode = existing ? 'update' : 'new';
    // 要改對的那一筆，帳號也是錯的，當作原本就是這次打的帳號，按「更新」才會改到同一筆
    const existingUsername = wrong ? p.username : existing ? existing.username : null;
    // withExtra 是有新的選單和答案要存，withForm 是有新的其他欄位，onlyExtra 是密碼沒換、只多了這些。
    // 答案和其他欄位的內容不給網頁，存的時候用這裡記著的。also 是還會記哪幾欄
    const about = {
      mode,
      existingUsername,
      withExtra,
      withForm,
      onlyExtra: samePassword,
      also: withForm ? PK.entryForm.alsoSaves(form) : [],
      hideUsername: !!form && form.hideUsername,
      // 登入失敗又看到同一個登入框時，網頁要知道那不是註冊
      manyFields: !!form,
    };
    if (!askerOrigin || askerOrigin !== p.origin) {
      return { pending: { host: p.host, origin: p.origin, username: p.username }, ...about };
    }
    const { at, signup, form: box, extra, fields, ...pending } = p;
    // 登入框又出現就是登入失敗，網頁要用 form 比對。註冊的不給：註冊完常常到登入頁，欄位名稱又一樣
    if (!signup) pending.form = box;
    return { pending, ...about, existingId: existing ? existing.id : null };
  }

  // 時間到了讀一次，過期的 readFresh 會刪
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (!alarm.name.startsWith('pending:')) return;
    const tabId = Number(alarm.name.slice('pending:'.length));
    Promise.all([getPending(tabId), lastForm(tabId, '')]).catch((err) => console.warn('[密碼小管家] 清不掉過期的暫存帳密', err)); // i18n-ignore：給開發者看的
  });

  PK.pending = { clearAllPending, clearPending, clearPendingIf, finishPendingIf, getPending, lastForm, pendingDecision, setPending };

  PK.lock.finishInterruptedLock().catch((err) => console.error('[密碼小管家] 補刪金鑰失敗', err)); // i18n-ignore：給開發者看的
})();
