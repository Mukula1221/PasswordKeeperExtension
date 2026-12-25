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

  // 等網頁來領的那一份：{ token, what, fits }。fits(sender) 看來領的是不是該拿的那一頁
  let offer = null;

  function makeOffer(what, fits) {
    offer = { token: crypto.randomUUID(), what, fits };
    return offer;
  }

  function dropOffer(mine) {
    if (offer === mine) offer = null;
  }

  // 把帳密填進分頁。tab 是決定要填哪一組時的分頁，what 是 { entry } 或 { generatedPassword }。
  // 帳密不直接送：分頁裡每個 iframe 都有 content.js，別的網站的也有，分頁也可能剛好換到別的網站。
  // 只送一次性代號，網頁拿來領的時候核對網址才給。先問最外層，沒填到密碼才問同一個網站的 iframe。
  async function fillPage(tab, what) {
    const host = hostFromUrl(tab.url);
    const sameTab = (sender) => !!sender.tab && sender.tab.id === tab.id;
    const forTop = makeOffer(what, (sender) => sameTab(sender) && hostFromUrl(sender.url) === host);
    let top;
    try {
      // 網頁忙的時候會晚一點才來領，所以不設時間，等到最外層回答為止
      top = await chrome.tabs.sendMessage(tab.id, { type: 'fill', token: forTop.token }, { frameId: 0 });
    } finally {
      dropOffer(forTop);
    }
    if (!top) return { ok: false, error: t('pop_page_no_response') };
    if (top.ok && !top.noPassword) return top;
    const until = Date.now() + OFFER_MS;
    const forFrames = makeOffer(what, (sender) => sameTab(sender) && Date.now() < until && baseDomain(hostFromUrl(sender.url)) === baseDomain(host));
    setTimeout(() => dropOffer(forFrames), OFFER_MS);
    const inner = await chrome.tabs.sendMessage(tab.id, { type: 'fillOffer', token: forFrames.token });
    return inner && inner.ok ? inner : top;
  }

  // sender 是瀏覽器填的，網頁改不了
  function claimFill(token, sender) {
    if (!offer || token !== offer.token || !offer.fits(sender)) throw PK.callers.siteNotAllowed();
    return offer.what;
  }

  PK.pages = { claimFill, fillPage, notifyPages };
})();
