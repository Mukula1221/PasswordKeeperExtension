'use strict';
// 第一次安裝時打開引導頁（src/welcome/）。更新版本不開，已經用過的也不開。
(() => {
  const PK = (globalThis.PK ??= {});

  // 有的瀏覽器重新載入擴充功能也算第一次安裝，資料還在，所以要看有沒有用過。
  // 先看保護方式：鎖著的時候讀帳號會丟錯誤
  async function neverUsed() {
    if ((await PK.settings.getSettings()).lock.mode !== 'off') return false;
    if ((await PK.autoBackup.autoBackupInfo()).hasPassword) return false;
    return !(await PK.vault.loadEntries()).length;
  }

  async function openIfNew() {
    const { inPrivateContext, privateBlocked } = PK.platform;
    if (privateBlocked(inPrivateContext()) || !(await neverUsed())) return false;
    await chrome.tabs.create({ url: chrome.runtime.getURL('src/welcome/welcome.html') });
    return true;
  }

  chrome.runtime.onInstalled.addListener(({ reason }) => {
    if (reason !== 'install') return;
    openIfNew().catch((err) => console.warn('[密碼小管家] 打不開引導頁', err)); // i18n-ignore：給開發者看的
  });

  PK.welcome = { openIfNew };
})();
