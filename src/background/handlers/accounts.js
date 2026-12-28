'use strict';
// 帳號的訊息：網頁和小視窗問這個網站有哪些帳號、管理頁列出全部、儲存、匯入、只拿掉其中一欄。
(() => {
  const PK = (globalThis.PK ??= {});
  const { baseDomain, insecureFill } = PK.domain;

  PK.accountHandlers = {
    async 'entries.forHost'({ host, url }, sender) {
      const settings = await PK.settings.getSettings();
      host = PK.callers.callerHost(host, sender);
      // 網頁的網址：content.js 用瀏覽器填的 sender.url，網頁改不了。小視窗用它帶來的分頁網址。
      const pageUrl = PK.callers.fromExtensionPage(sender) ? String(url || '') : String((sender && sender.url) || '');
      // autoFill 是這個網站實際要不要自動填，content.js 看這個。小視窗另外要知道總開關和這個網站自己的開關。
      const siteAutoFill = !settings.noAutoFillHosts.includes(host);
      const flags = {
        autoFill: settings.autoFill && siteAutoFill,
        autoFillMaster: settings.autoFill,
        siteAutoFill,
        autoSubmit: settings.autoSubmitHosts.includes(host),
      };
      // 網頁要知道這個分頁是不是剛登入過，才分得出密碼欄要打的是登入密碼還是一次性密碼
      if (!PK.callers.fromExtensionPage(sender)) flags.lastForm = await PK.pending.lastForm(sender.tab && sender.tab.id, host);
      if (await PK.lock.isLocked()) return { entries: [], autoFillEntry: null, ...flags, locked: true };
      const pending = sender.tab ? await PK.pending.getPending(sender.tab.id) : null;
      // insecure：網頁沒加密、帳號卻是在 https 存的。這種帳號不自動填，從清單或小視窗填要先問。
      const entries = PK.entries.rankEntries(await PK.vault.loadEntries(), host).map((e) => (insecureFill(pageUrl, e.origin) ? { ...e, insecure: true } : e));
      // 兩段式登入的第二頁只有密碼欄。第一頁打的帳號有存過就填那一組，沒存過就不能拿別組帳號的密碼來填。
      // 兩頁可能在不同的子網域。在別的網站打的帳號不算，不然打完帳號就到別的網站，那個網站會不自動填
      let autoFillEntry = entries[0] || null;
      if (pending && pending.username && !pending.password && baseDomain(pending.host) === baseDomain(host)) {
        autoFillEntry = entries.find((e) => e.username === pending.username) || null;
      }
      if (autoFillEntry && autoFillEntry.insecure) autoFillEntry = null;
      // 網頁只拿填入要用的欄位。小視窗要顯示備註，照舊拿整筆。
      if (!PK.callers.fromExtensionPage(sender)) {
        return { entries: entries.map(PK.pageEntry.toPageEntry), autoFillEntry: autoFillEntry && PK.pageEntry.toPageEntry(autoFillEntry), ...flags, locked: false };
      }
      return { entries, autoFillEntry, ...flags, locked: false };
    },

    async 'entries.all'() {
      const entries = await PK.vault.loadEntries();
      entries.sort((a, b) => a.host.localeCompare(b.host) || a.username.localeCompare(b.username));
      return entries;
    },

    // 網頁上的「要儲存嗎？」只能存 contentSaveSites 列的網站，origin 也用那裡記的，不收網頁給的。
    // ask 是管理頁的「新增」：已經存過就先不改，回報 exists 讓管理頁問使用者
    async 'entries.save'({ entry, id, ask }, sender) {
      let raw = entry || {};
      const fromPage = !PK.callers.fromExtensionPage(sender);
      const sites = fromPage ? await PK.callers.contentSaveSites(sender) : null;
      const host = sites ? PK.entries.normalizeInput(raw).host : null;
      if (sites) {
        const site = sites.find((s) => s.host === host);
        if (!site) throw PK.callers.siteNotAllowed();
        // 網頁只能送網站、帳號、密碼。不同來源的網頁送來的密碼不理，用背景程式記著的。
        raw = { host, username: raw.username, password: site.password || raw.password, origin: site.origin, extra: site.extra, form: site.form };
        // 暫存不見了（過期、被換掉）時，不能存成空密碼，也不能把存著的密碼換成空的
        if (!raw.password) throw PK.callers.siteNotAllowed();
      }
      if (ask && !fromPage && !id) {
        const { host: newHost, username } = PK.entries.normalizeInput(raw);
        const existing = PK.entries.findExisting(await PK.vault.loadEntries(), newHost, username);
        if (existing) return { action: 'exists', entry: existing };
      }
      const result = await PK.vault.modifyEntries((entries) => {
        // 用 id 更新時，那一筆原本也要是同一個網站的，不然網頁可以拿 id 改掉別的網站的帳號
        if (sites && id && entries.some((e) => e.id === id && e.host !== host)) throw PK.callers.siteNotAllowed();
        return PK.entries.upsert(entries, raw, id);
      });
      PK.badge.refreshActiveBadges();
      // 網頁只拿得到新增還是更新，加上網站和帳號。密碼、歷史密碼、備註不回給網頁
      if (!sites) return result;
      const { host: savedHost, origin, username } = result.entry;
      return { action: result.action, entry: { host: savedHost, origin, username } };
    },

    // 在網頁上按「填錯了？」調整的結果。只能改這個網頁拿得到的帳號，只收每一欄填什麼，帳號密碼不收
    async 'entries.saveForm'({ id, form }, sender) {
      const data = PK.entryForm.normalizeForm(form);
      const host = PK.callers.callerHost(null, sender);
      await PK.vault.modifyEntries((entries) => {
        const entry = PK.entries.rankEntries(entries, host).find((e) => e.id === id);
        if (!data || !entry || insecureFill(sender.url, entry.origin)) throw PK.callers.siteNotAllowed();
        entry.form = PK.entryForm.keepUnsure(entry.form, data);
        entry.updatedAt = Date.now();
        return true;
      });
      return true;
    },

    // 只拿掉登入時選的下拉選單和答案，帳號密碼不動
    async 'entries.removeExtra'({ id }) {
      return PK.vault.modifyEntries((entries) => {
        const entry = entries.find((e) => e.id === id);
        if (!entry || !entry.extra) return false;
        delete entry.extra;
        entry.updatedAt = Date.now();
        return true;
      });
    },

    // 不再記其中一欄，那一欄以後自己打
    async 'entries.removeField'({ id, index }) {
      return PK.vault.modifyEntries((entries) => {
        const entry = entries.find((e) => e.id === id);
        if (!entry || !entry.form) return false;
        entry.form = PK.entryForm.withoutValue(entry.form, [index]);
        entry.updatedAt = Date.now();
        return true;
      });
    },

    async 'entries.touch'({ id }) {
      await PK.vault.touchEntry(id);
      return true;
    },

    // rows: [{ url, username, password, note }]，管理頁從 CSV 讀出來的。
    // Firefox 匯出的檔案有時間，會多帶 createdAt、lastUsedAt、passwordChangedAt（毫秒）。
    async 'entries.import'({ rows }) {
      const stats = await PK.entries.importEntries(rows);
      PK.badge.refreshActiveBadges();
      return stats;
    },
  };
})();
