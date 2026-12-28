'use strict';
// 登入時的訊息：剛送出的帳密先暫存、登入後問要不要儲存、小視窗的「填入」。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { hostFromUrl, originFromUrl } = PK.domain;

  PK.loginHandlers = {
    // 之後存檔只認這裡記下的網站，所以 host、origin 用 content.js 所在的網址算
    async 'pending.set'(data, sender) {
      if (!sender.tab) return null;
      const merged = await PK.pending.setPending(sender.tab.id, {
        host: PK.callers.callerHost(data.host, sender),
        origin: PK.callers.fromExtensionPage(sender) ? data.origin : originFromUrl(sender.url),
        username: data.username,
        password: data.password,
        submitUrl: data.submitUrl,
        signup: data.signup === true,
        form: data.form,
        boxes: Number.isInteger(data.boxes) ? data.boxes : null,
        afterLogin: data.afterLogin === true,
        extra: PK.entries.normalizeExtra(data.extra),
        fields: PK.entryForm.normalizeForm(data.fields),
      });
      // 合併後的帳密不回給呼叫的網頁，同來源的 iframe 也不行
      return !!merged;
    },

    async 'pending.get'(_, sender) {
      if (!sender.tab) return { pending: null, mode: null };
      if (!PK.callers.fromTopFrame(sender)) return { pending: null, mode: null };
      return PK.pending.pendingDecision(sender.tab.id, originFromUrl(sender.url));
    },

    // 在 iframe 裡登入完，叫最外層的網頁來問要不要儲存。只有剛登入的那個 iframe 叫得動。
    // iframe 不能直接用 postMessage 叫最外層：網頁自己也發得出一樣的訊息，最外層分不出來
    async 'pending.ready'(_, sender) {
      if (!sender.tab) return false;
      const pending = await PK.pending.getPending(sender.tab.id);
      if (!pending || pending.origin !== originFromUrl(sender.url)) return false;
      chrome.tabs.sendMessage(sender.tab.id, { type: 'askToSave' }, { frameId: 0 }).catch(() => {
        // 分頁可能已經跳頁或關掉，不用理
      });
      return true;
    },

    // 登入框可能在 iframe 裡，在 iframe 裡點「忘記密碼」也要丟得掉，所以給了 page 時 iframe 也收。
    // 但不管是不是最上層，都要跟暫存同一個來源，不然別的網站可以一個一個猜登入頁的路徑。
    // 註冊、改密碼送出的不丟。註冊成功的網頁上常常另外有登入框，看起來跟登入失敗被退回來一樣。
    // 兩段式登入的第二步沒有帳號欄，content.js 會帶 keepUsername。帳號也丟掉的話，使用者回來打對密碼，存到的就沒有帳號。
    // forms 是那一頁看得到的登入框。登入失敗頁的網址常常跟登入頁不一樣，要靠登入框認。
    async 'pending.clear'({ page, forms, boxes, keepUsername }, sender) {
      if (!sender.tab) return true;
      if (page == null) return PK.callers.fromTopFrame(sender) ? PK.pending.finishPendingIf(sender.tab.id, () => true) : false;
      const askerOrigin = originFromUrl(sender.url);
      const sameForm = (p) => !!p.form && Array.isArray(forms) && forms.includes(p.form);
      // 回到同一頁但登入框變少了，是登入成功，見 content.js 的 boxCount()
      const stillThere = (p) => p.submitUrl === page && !(boxes < p.boxes);
      const fromHere = (p) => !p.signup && (stillThere(p) || sameForm(p)) && !!askerOrigin && askerOrigin === p.origin;
      return PK.pending.clearPendingIf(sender.tab.id, fromHere, keepUsername === true);
    },

    // 小視窗的「填入」和「填入頁面」。小視窗只給帳號的 id，帳密由背景程式讀。
    async 'fill.page'({ tabId, id, generatedPassword }) {
      const tab = await chrome.tabs.get(tabId);
      let what = { generatedPassword };
      if (id) {
        // 照分頁現在的網址找，小視窗開著時分頁換到別的網站就找不到
        const entry = PK.entries.rankEntries(await PK.vault.loadEntries(), hostFromUrl(tab.url || '')).find((e) => e.id === id);
        if (!entry) throw PK.callers.siteNotAllowed();
        what = { entry: PK.pageEntry.toPageEntry(entry) };
      }
      // 讀帳號的中間可能鎖上了，見 shortcut.js
      if (await PK.lock.isLocked()) throw PK.lock.lockedError();
      let result;
      try {
        result = await PK.pages.fillPage(tab, what);
      } catch (err) {
        // 擴充功能裝好之前就開著的分頁沒有 content.js，會走到這裡
        console.warn('[密碼小管家] 填入時網頁沒有回應', err); // i18n-ignore：給開發者看的
        throw new Error(t('pop_page_not_ready'));
      }
      if (!result.ok) throw new Error(result.error);
      return true;
    },

    async 'fill.claim'({ token }, sender) {
      return PK.pages.claimFill(token, sender);
    },
  };
})();
