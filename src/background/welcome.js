'use strict';
// 第一次安裝時打開引導頁（src/welcome/）。更新版本不開，已經用過的也不開。
(() => {
  const PK = (globalThis.PK ??= {});

  // 是不是第一次安裝由瀏覽器判斷，萬一判斷錯，看得出用過的也不開，不打擾已經在用的人。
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
