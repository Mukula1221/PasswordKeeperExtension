'use strict';
// 小管家本身的訊息：設定、介面語言和色系、檢查新版。
(() => {
  const PK = (globalThis.PK ??= {});
  const { browserLocale, chosenLocale, t } = PK.i18n;

  // 「改設定」只收管理頁會改的四個欄位。整包照收的話，網頁以外的程式送 { lock: ... } 就能關掉工具鎖定。
  // 有一個欄位不合格就整個丟錯，不存任何東西。
  function allowedSettingsPatch(patch) {
    const reject = (key) => new Error(t('bg_setting_not_allowed', key));
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw reject('patch');
    const allowed = ['autoFill', 'backupReminderDays', 'clipboardClearSeconds', 'healthIgnoreHttp'];
    const clean = {};
    for (const [key, value] of Object.entries(patch)) {
      if (!allowed.includes(key) || !PK.settings.SETTING_CHECKS[key](value)) throw reject(key);
      clean[key] = key === 'healthIgnoreHttp' ? [...new Set(value)] : value;
    }
    return clean;
  }

  PK.appHandlers = {
    async ping() {
      return 'pong';
    },

    // 網頁裡的 content.js 拿管理頁選的語言和色系。沒指定語言時 messages 是 null，照瀏覽器的語言。
    // 直接讀 storage，不用背景程式自己記的：剛換語言時，背景程式可能還在載入翻譯
    async 'display.current'() {
      const locale = await chosenLocale();
      const { uiTheme } = await chrome.storage.local.get('uiTheme');
      return { locale, messages: locale && locale !== browserLocale() ? await PK.locale.localeMessages(locale) : null, theme: uiTheme };
    },

    async 'settings.get'() {
      return PK.settings.getSettings();
    },

    async 'settings.set'({ patch }) {
      return PK.settings.setSettings(allowedSettingsPatch(patch));
    },

    // 管理頁右上角的語言選單。auto 是跟著瀏覽器，browserLocale 是瀏覽器挑的那一種。
    async 'language.get'() {
      return { language: (await chosenLocale()) || 'auto', browserLocale: browserLocale() };
    },

    // 鎖住時也能換：語言只是怎麼顯示，看不懂驗證畫面的人也要能換回看得懂的語言
    async 'language.set'({ language }) {
      await PK.display.setLanguage(language);
      return { language };
    },

    // 管理頁左側欄的色系選單。system 是跟著系統，存的時候拿掉 uiTheme。
    // 鎖住時也能換，理由跟語言一樣。
    async 'theme.set'({ theme }) {
      await PK.display.setTheme(theme);
      return { theme };
    },

    // 小視窗和管理頁問有沒有新版。版本號不是秘密，鎖住時也能問。
    async 'update.status'() {
      return PK.update.updateStatus();
    },

    // 管理頁的「立即檢查」。開發版也能按，只是不會自動檢查。
    async 'update.check'() {
      await PK.update.checkUpdate();
      return PK.update.updateStatus();
    },

    // 打開自動檢查時馬上看一次，不用等到明天
    async 'update.setAuto'({ enabled }) {
      await PK.settings.setSettings({ updateCheck: !!enabled });
      if (enabled) await PK.update.updateTick();
      return PK.update.updateStatus();
    },

    // 下載的網址用背景程式自己存的，畫面傳來的網址不收
    async 'update.download'() {
      const { latest } = await PK.update.updateStatus();
      if (!latest || !latest.zipUrl) throw new Error(t('bg_update_no_download'));
      return chrome.downloads.download({ url: latest.zipUrl });
    },
  };
})();
