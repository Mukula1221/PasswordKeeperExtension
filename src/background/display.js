'use strict';
// 管理頁選的介面語言和色系：檢查過再存。跟著瀏覽器、跟著系統的不存。
(() => {
  const PK = (globalThis.PK ??= {});
  const { i18nLocales, t } = PK.i18n;

  // 要跟 shared/theme.js 的 THEMES 一樣
  const THEMES = ['white', 'dark', 'teal', 'midnight', 'rose', 'amber', 'violet', 'wisteria'];

  const isLanguage = (value) => value === 'auto' || i18nLocales().includes(value);
  const isTheme = (value) => value === 'system' || THEMES.includes(value);

  async function store(key, value) {
    if (value == null) await chrome.storage.local.remove(key);
    else await chrome.storage.local.set({ [key]: value });
    // 備份檔會帶語言和色系
    PK.autoBackup.refreshAutoBackupReadyLater();
  }

  async function setLanguage(language) {
    if (!isLanguage(language)) throw new Error(t('bg_language_invalid'));
    await store('uiLanguage', language === 'auto' ? null : language);
    // storage 的變更通知會晚一點才到，這裡先換好，管理頁重新整理後的第一個訊息就會是新語言
    await PK.locale.reloadLocale();
  }

  async function setTheme(theme) {
    if (!isTheme(theme)) throw new Error(t('bg_theme_invalid'));
    await store('uiTheme', theme === 'system' ? null : theme);
  }

  async function displayChoice() {
    const { uiLanguage, uiTheme } = await chrome.storage.local.get(['uiLanguage', 'uiTheme']);
    return { language: uiLanguage || 'auto', theme: uiTheme || 'system' };
  }

  PK.display = { displayChoice, isLanguage, isTheme, setLanguage, setTheme };
})();
