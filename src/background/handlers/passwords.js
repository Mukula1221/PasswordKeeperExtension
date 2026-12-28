'use strict';
// 產生密碼、最近產生的密碼、外洩檢查、複製後自動清除剪貼簿。
(() => {
  const PK = (globalThis.PK ??= {});

  PK.passwordHandlers = {
    // options 有給就用給的（popup 會順便存起來），沒給就用設定裡存的。
    // content.js 只能用存好的設定，不然網頁可以把設定偷改成很短的密碼。
    // limits 是 content.js 讀到的網站限制，只影響這一次，也不會存起來。
    async 'password.generate'({ options, save, limits }, sender) {
      const own = PK.callers.fromExtensionPage(sender);
      const result = PK.generator.generatePassword((own && options) || (await PK.settings.getSettings()).generator, own ? undefined : limits);
      if (own && save && options) await PK.settings.setSettings({ generator: result.options });
      // 網頁上的「產生強密碼」一叫就會填進欄位，算用到了，記進產生紀錄。網站用 content.js 所在的網址算。
      // 鎖著時讀寫不了紀錄，這次就不記
      if (!own && !(await PK.lock.isLocked())) await PK.generator.noteGenerated(result.password, PK.callers.callerHost('', sender));
      return result;
    },

    // 小視窗按了「複製」或「填入頁面」，把那組記進產生紀錄
    async 'generated.note'({ password, host }) {
      await PK.generator.noteGenerated(String(password || ''), String(host || ''));
      return true;
    },

    async 'generated.list'() {
      return PK.generator.listGenerated();
    },

    // id 沒給就全部清掉
    async 'generated.delete'({ id }) {
      return PK.generator.deleteGenerated(id ? String(id) : '');
    },

    async 'breach.check'() {
      return PK.breach.checkBreaches();
    },

    async 'clipboard.copied'({ text }) {
      return PK.clipboard.noteCopied(text);
    },
  };
})();
