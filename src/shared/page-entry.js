'use strict';
// 交給網頁（content.js）的帳號資料。只留填入要用的五個欄位，備註和舊密碼不離開背景程式。
(() => {
  const PK = (globalThis.PK ??= {});

  function toPageEntry(entry) {
    return {
      id: entry.id,
      host: entry.host,
      username: entry.username,
      password: entry.password,
      insecure: entry.insecure === true,
    };
  }

  PK.pageEntry = { toPageEntry };
})();
