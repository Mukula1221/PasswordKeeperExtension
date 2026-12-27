'use strict';
// 帳號的比對、新增、更新和 CSV 匯入。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { hostFromUrl, originFromUrl } = PK.domain;

  // 找出目前網站的帳號，最近用過的排前面。
  // 只認完整網域相同：jira.example.com 和 gitlab.example.com 是不同系統，帳號不能混用，
  // 所以不做「同一個主網域也算」的比對。www.example.com 和 example.com 也因此算兩個網站。
  function rankEntries(entries, host) {
    host = (host || '').toLowerCase();
    if (!host) return [];
    return entries
      .filter((e) => (e.host || '').toLowerCase() === host)
      .sort((a, b) => {
        const byUse = (b.lastUsedAt || 0) - (a.lastUsedAt || 0);
        if (byUse !== 0) return byUse;
        return String(a.username).localeCompare(String(b.username));
      });
  }

  function findExisting(entries, host, username) {
    host = (host || '').toLowerCase();
    username = username || '';
    return entries.find((e) => e.host === host && e.username === username) || null;
  }

  const EXTRA_LIMITS = { select: 200, value: 200, label: 200, field: 200, answer: 1000 };

  // 登入時選的下拉選單，和選了才出現的欄位（見 content/extra-field.js）。網頁和備份檔給的都不能照收，不完整的當作沒有
  function normalizeExtra(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const extra = {};
    for (const [key, max] of Object.entries(EXTRA_LIMITS)) {
      if (typeof raw[key] !== 'string' || raw[key].length > max) return null;
      extra[key] = raw[key];
    }
    return extra.select && extra.field && extra.answer ? extra : null;
  }

  // label 是選項顯示的字，網站換語言就會變，不比
  function sameExtra(a, b) {
    return !!a && !!b && ['select', 'value', 'field', 'answer'].every((key) => a[key] === b[key]);
  }

  function normalizeInput(raw) {
    const data = {};
    let host = String(raw.host || '').trim().toLowerCase();
    let origin = String(raw.origin || '').trim();
    const url = String(raw.url || '').trim();
    if (url) {
      // 管理頁和 CSV 匯入給的是網址，不是 host。沒寫 http 開頭的也接受。
      // 寫了別的開頭的不收：Chrome 匯出的手機 App 密碼是 android:// 開頭，補上 https:// 會變成叫 android 的網站
      if (/^[a-z][a-z\d+.-]*:\/\//i.test(url) && !/^https?:\/\//i.test(url)) throw new Error(t('bg_url_scheme_unsupported'));
      const withScheme = /^https?:\/\//i.test(url) ? url : 'https://' + url;
      host = host || hostFromUrl(withScheme);
      origin = origin || originFromUrl(withScheme);
    }
    if (!host) throw new Error(t(url ? 'bg_site_invalid' : 'bg_site_required'));
    // 備份檔裡網站和網址是分開的兩欄，檔案可能是別人給的。兩欄對不上的話，畫面上寫的是銀行，按「開啟網站」卻連到別的地方
    if (hostFromUrl('https://' + host) !== host) throw new Error(t('bg_site_invalid'));
    data.host = host;
    data.origin = hostFromUrl(origin) === host ? originFromUrl(origin) : 'https://' + host;
    data.username = String(raw.username || '').trim();
    data.password = String(raw.password || '');
    if (raw.note != null) data.note = String(raw.note);
    const extra = normalizeExtra(raw.extra);
    if (extra) data.extra = extra;
    const form = PK.entryForm.normalizeForm(raw.form);
    if (form) data.form = form;
    return data;
  }

  function update(target, data, password, now) {
    const wrong = PK.entryForm.misread(target, data.username, data.form) ? target.password : null;
    if (data.form) data.form = PK.entryForm.reconcile(target.form, data.form).form;
    Object.assign(target, data, { updatedAt: now });
    PK.vault.applyPassword(target, password, now);
    // 存錯的那一串可能是身分證字號，不能留在舊密碼
    if (wrong) target.history = (target.history || []).filter((h) => h.password !== wrong);
  }

  // 「abc def」這種字，Edge、Chrome 照樣解析成 abc%20def。最後的點是合法的寫法
  const looksLikeSite = (host) => PK.clickRules.CLICK_RULE_HOST.test(host.replace(/\.$/, ''));

  function upsert(entries, raw, id) {
    const data = normalizeInput(raw);
    // 只擋新的。以前存過的要改得了，備份檔裡的也照樣匯入，見 mergeRows()
    if (!looksLikeSite(data.host) && !entries.some((e) => e.host === data.host)) throw new Error(t('bg_site_invalid'));
    const now = Date.now();
    const { password, ...rest } = data;
    let target = id ? entries.find((e) => e.id === id) : null;
    if (target) {
      const clash = entries.find((e) => e.id !== id && e.host === data.host && e.username === data.username);
      if (clash) throw new Error(t('bg_duplicate_account'));
      update(target, rest, password, now);
      return { entry: target, action: 'updated' };
    }
    // 登入後跳到別的來源的網頁不知道是哪一筆，存錯的網銀帳號要在這裡找，不然會多一筆
    target = findExisting(entries, data.host, data.username) || entries.find((e) => e.host === data.host && PK.entryForm.misread(e, data.username, data.form));
    if (target) {
      // 新增時備註留空，不是要清掉原本的
      if (!rest.note) delete rest.note;
      update(target, { ...rest, lastUsedAt: now }, password, now);
      return { entry: target, action: 'updated' };
    }
    const entry = PK.vault.newEntry(data, now);
    entries.push(entry);
    return { entry, action: 'added' };
  }

  // 檔案裡記的時間。格式不對、或比現在還晚的，改用 fallback
  function timeFrom(value, fallback, now) {
    return typeof value === 'number' && value > 0 && value <= now ? value : fallback;
  }

  function historyFrom(list, now) {
    return (Array.isArray(list) ? list : [])
      .filter((h) => h && typeof h.password === 'string')
      .map((h) => ({ password: h.password, changedAt: timeFrom(h.changedAt, now, now) }))
      .slice(0, PK.vault.HISTORY_MAX);
  }

  // 備份檔裡有原本的時間和舊密碼就沿用，CSV 沒有就用現在
  function entryFrom(data, row, now) {
    const createdAt = timeFrom(row.createdAt, now, now);
    return PK.vault.newEntry(data, now, {
      history: historyFrom(row.history, now),
      createdAt,
      updatedAt: timeFrom(row.updatedAt, now, now),
      lastUsedAt: timeFrom(row.lastUsedAt, 0, now),
      passwordChangedAt: timeFrom(row.passwordChangedAt, createdAt, now),
    });
  }

  // 兩邊都有的帳號，為什麼不用檔案裡的密碼：密碼一樣，或檔案的比較舊。要用就回傳空字串。
  // 檔案裡的密碼如果是這邊已經換掉的舊密碼，或檔案記的改密碼時間比這邊早，都算比較舊：
  // 和瀏覽器來回搬的時候，瀏覽器那份常常是舊的，不能把這邊的新密碼蓋回去。
  function whyKeep(existing, data, row) {
    if (existing.password === data.password) return 'same';
    const replaced = (existing.history || []).some((h) => h.password === data.password);
    const olderTime = row.passwordChangedAt && row.passwordChangedAt < (existing.passwordChangedAt || 0);
    return replaced || olderTime ? 'older' : '';
  }

  // 從完整備份還原時，兩邊都有的帳號：備註和網址用比較晚改的那邊，舊密碼兩邊合起來。回傳有沒有改到。
  function mergeExisting(existing, data, row, takePassword) {
    const now = Date.now();
    const look = () => JSON.stringify([existing.password, existing.note || '', existing.origin, existing.history || [], existing.extra || null, existing.form || null]);
    const before = look();
    if (timeFrom(row.updatedAt, 0, now) > (existing.updatedAt || 0)) {
      existing.origin = data.origin;
      // 備註沒有舊版可以救，檔案裡是空的就留著這邊寫的
      if (data.note) existing.note = data.note;
      if (data.extra) existing.extra = data.extra;
      if (data.form) existing.form = data.form;
    }
    if (data.extra && !existing.extra) existing.extra = data.extra;
    if (data.form && !existing.form) existing.form = data.form;
    if (takePassword) PK.vault.applyPassword(existing, data.password, timeFrom(row.passwordChangedAt, now, now));
    const seen = new Set([existing.password]);
    existing.history = [...(existing.history || []), ...historyFrom(row.history, now)]
      .sort((a, b) => b.changedAt - a.changedAt)
      .filter((h) => !seen.has(h.password) && seen.add(h.password))
      .slice(0, PK.vault.HISTORY_MAX);
    existing.lastUsedAt = Math.max(existing.lastUsedAt || 0, timeFrom(row.lastUsedAt, 0, now));
    if (look() === before) return false;
    // 用現在的時間，自動備份才看得出有變
    existing.updatedAt = now;
    return true;
  }

  // 匯入 CSV 或備份檔：同網站同帳號且密碼相同的略過，密碼不同的更新，其他新增。
  // skipped 是全部略過的筆數，same / older / invalid 是細分：密碼一樣、檔案的比較舊、不是網站或沒有密碼。
  // restoring 是從完整備份還原，見 mergeExisting()。ids 會記下檔案裡的編號對到 entries 的哪一筆。
  function mergeRows(entries, rows, { restoring = false, ids = new Map() } = {}) {
    const s = { added: 0, updated: 0, skipped: 0, same: 0, older: 0, invalid: 0 };
    const skip = (why) => {
      s[why]++;
      s.skipped++;
    };
    for (const row of rows || []) {
      let data;
      try {
        data = normalizeInput(row);
      } catch {
        skip('invalid');
        continue;
      }
      if (!data.password) {
        skip('invalid');
        continue;
      }
      const now = Date.now();
      const existing = entries.find((e) => e.host === data.host && e.username === data.username);
      if (!existing) {
        const entry = entryFrom(data, row, now);
        entries.push(entry);
        ids.set(row.id, entry.id);
        s.added++;
        continue;
      }
      ids.set(row.id, existing.id);
      const why = whyKeep(existing, data, row);
      if (restoring) {
        if (mergeExisting(existing, data, row, !why)) s.updated++;
        else skip(why);
        continue;
      }
      if (why) {
        skip(why);
        continue;
      }
      const { password, ...rest } = data;
      // 瀏覽器匯出的檔案常常沒有備註，空的備註不要把這邊寫的清掉
      if (!rest.note) delete rest.note;
      Object.assign(existing, rest, { updatedAt: now });
      PK.vault.applyPassword(existing, password, now);
      s.updated++;
    }
    return s;
  }

  function importEntries(rows) {
    return PK.vault.modifyEntries((entries) => mergeRows(entries, rows));
  }

  // 備份檔的回收桶合進這台的，新刪的在前面。同一個帳號、同一個時間刪的是同一筆，重複匯入不會變多
  function mergeTrash(trash, rows) {
    const now = Date.now();
    for (const row of rows) {
      let data;
      try {
        data = normalizeInput(row);
      } catch {
        continue;
      }
      if (!data.password || !(row.deletedAt > 0)) continue;
      const deletedAt = Math.min(row.deletedAt, now);
      if (trash.some((x) => x.host === data.host && x.username === data.username && x.deletedAt === deletedAt)) continue;
      trash.push({ ...entryFrom(data, row, now), deletedAt });
    }
    trash.sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
  }

  PK.entries = { findExisting, importEntries, mergeRows, mergeTrash, normalizeExtra, normalizeInput, rankEntries, sameExtra, upsert };
})();
