'use strict';
// 目前這個網頁（或 iframe）能不能用小管家、是不是別人框進來的，和怎麼叫背景程式。
// active 是 false 時什麼都不能做，content/ 裡會掛事件、畫東西的檔開頭都要看。
(() => {
  const PK = (globalThis.PK ??= {});
  const { baseDomain } = PK.domain;

  const HOST = location.hostname.toLowerCase();
  const ORIGIN = location.origin;
  const TAG = '[密碼小管家]'; // i18n-ignore：console 訊息的前綴，給開發者看的
  const IS_TOP = window.top === window;

  function canRun() {
    // 同一個環境載入第二次時不要重複掛事件
    if (PK.contentFrame) return false;
    if (!HOST || !/^https?:$/.test(location.protocol)) return false;
    // 不能在私密視窗用的瀏覽器，私密分頁裡什麼都不做：不填入、不問要不要儲存。見 platform.js 的 privateWindows
    if (PK.platform.privateBlocked(PK.platform.inPrivateContext())) return false;
    // sandbox 頁面（網站放使用者上傳內容的地方常這樣設）的來源是 null，跟網站本身不算同一個來源
    return self.origin !== 'null';
  }

  // 外面每一層都跟自己同一個來源。來源不同時讀外層的 location 會丟例外。
  function sameOriginParents() {
    try {
      for (let w = window.parent; ; w = w.parent) {
        if (w.location.origin !== location.origin) return false;
        if (w === window.top) return true;
      }
    } catch {
      return false;
    }
  }

  // 內嵌在別人網站裡的 iframe 不自動填，避免惡意網頁偷偷把登入頁框進來騙密碼。
  // 同一個網站自己的 iframe 可以填。
  function frameIsTrusted() {
    if (IS_TOP) return true;
    const ancestors = location.ancestorOrigins;
    // Firefox 147 以前沒有 ancestorOrigins。外層跟自己同一個來源時讀得到外層的網址，讀不到就當成別的網站
    if (!ancestors) return sameOriginParents();
    if (ancestors.length === 0) return false;
    const mine = baseDomain(HOST);
    for (let i = 0; i < ancestors.length; i++) {
      let h;
      try {
        h = new URL(ancestors[i]).hostname.toLowerCase();
      } catch {
        return false;
      }
      if (baseDomain(h) !== mine) return false;
    }
    return true;
  }

  // hash 開頭是 #/ 或 #! 的才是 SPA 的路由（/#/login），一般的 #段落 不算換頁
  function currentRoute() {
    const route = /^#[/!]/.test(location.hash) ? location.hash.split('?')[0] : '';
    return location.pathname + route;
  }

  // 叫背景程式做事，一定會回 { ok: true, data } 或 { ok: false, error }
  function send(msg) {
    return new Promise((resolve) => {
      // 擴充功能重新載入後，舊頁面裡的這支腳本就變孤兒，chrome.runtime.id 會是 undefined，叫了會丟例外。
      let alive = false;
      try {
        alive = !!(chrome.runtime && chrome.runtime.id);
      } catch {
        alive = false;
      }
      if (!alive) return resolve({ ok: false, error: PK.contentTexts.TEXT.errExtReloaded });
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
          resolve(res || { ok: false, error: PK.contentTexts.TEXT.errNoResponse });
        });
      } catch (err) {
        resolve({ ok: false, error: String(err) });
      }
    });
  }

  const active = canRun();
  PK.contentFrame = { HOST, IS_TOP, ORIGIN, TAG, TRUSTED: active && frameIsTrusted(), active, currentRoute, send };
})();
