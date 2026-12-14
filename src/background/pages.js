'use strict';
// 背景程式主動送訊息給網頁裡的 content.js。
(() => {
  const PK = (globalThis.PK ??= {});

  async function notifyPages(message) {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id == null) continue;
      chrome.tabs.sendMessage(tab.id, message).catch(() => {
        // 沒有 content.js 的分頁（瀏覽器自己的頁面）會失敗，不用理
      });
    }
  }

  // content.js 讀不到 storage.local，也收不到變更通知，在管理頁換了語言或色系要告訴它
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(changes.uiLanguage || changes.uiTheme)) return;
    notifyPages({ type: 'displayChanged' }).catch((err) => console.warn('[密碼小管家] 通知不到網頁換語言或色系', err)); // i18n-ignore：給開發者看的
  });

  PK.pages = { notifyPages };
})();
