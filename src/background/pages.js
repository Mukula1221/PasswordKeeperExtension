'use strict';
// 背景程式主動送訊息給網頁裡的 content.js，包括小視窗和快捷鍵的「填入」。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { baseDomain, hostFromUrl } = PK.domain;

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

  const OFFER_MS = 2000;

  // 等 iframe 來領的那一份：{ token, tabId, site, what, until }
  let offer = null;

  // 把帳密填進分頁。tab 是決定要填哪一組時的分頁，what 是 { entry } 或 { generatedPassword }。
  // 分頁裡每個 iframe 都有 content.js，別的網站的也有，直接送給整個分頁的話，帳密會跑進它們的執行程序。
  // 所以帳密先只給最外層。沒填到密碼才問 iframe，問的時候只給一次性代號，同一個網站的才領得到。
  async function fillPage(tab, what) {
    const top = await chrome.tabs.sendMessage(tab.id, { type: 'fill', ...what }, { frameId: 0 });
    if (!top) return { ok: false, error: t('pop_page_no_response') };
    if (top.ok && !top.noPassword) return top;
    const mine = { token: crypto.randomUUID(), tabId: tab.id, site: baseDomain(hostFromUrl(tab.url)), what, until: Date.now() + OFFER_MS };
    offer = mine;
    setTimeout(() => {
      if (offer === mine) offer = null;
    }, OFFER_MS);
    const inner = await chrome.tabs.sendMessage(tab.id, { type: 'fillOffer', token: mine.token });
    return inner && inner.ok ? inner : top;
  }

  // sender 是瀏覽器填的，網頁改不了
  function claimFill(token, sender) {
    const fits =
      offer && token === offer.token && Date.now() < offer.until && sender.tab && sender.tab.id === offer.tabId && baseDomain(hostFromUrl(sender.url)) === offer.site;
    if (!fits) throw PK.callers.siteNotAllowed();
    return offer.what;
  }

  PK.pages = { claimFill, fillPage, notifyPages };
})();
