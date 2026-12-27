'use strict';
// 交給網頁（content.js）的帳號資料。只留填入要用的欄位，備註和舊密碼不離開背景程式。
(() => {
  const PK = (globalThis.PK ??= {});

  function toPageEntry(entry) {
    return {
      id: entry.id,
      host: entry.host,
      username: entry.username,
      password: entry.password,
      insecure: entry.insecure === true,
      // 登入時要選的下拉選單和答案，大部分帳號沒有
      ...(entry.extra ? { extra: entry.extra } : {}),
      // 三欄以上的登入框每一欄填什麼，見 background/entry-form.js
      ...(entry.form ? { form: PK.entryForm.forPage(entry.form) } : {}),
    };
  }

  PK.pageEntry = { toPageEntry };
})();
