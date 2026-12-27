'use strict';
// 帳號顯示成什麼。網站把帳號欄遮起來的（例如網銀的使用者代號）只露頭尾，其他照常顯示。
// 顯示帳號的地方都要用這裡的，不要直接寫 entry.username。
(() => {
  const PK = (globalThis.PK ??= {});

  // 中間固定四個點，看不出有多長。用 Array.from 拆字，emoji 才不會被切一半
  function mask(text) {
    const chars = Array.from(text || '');
    if (!chars.length) return '';
    const ends = chars.length >= 6 ? 2 : 0;
    return (ends ? chars.slice(0, 2) : chars.slice(0, 1)).join('') + '••••' + (ends ? chars.slice(-2).join('') : '');
  }

  const isHidden = (entry) => !!(entry.form && entry.form.hideUsername);
  const of = (entry) => (isHidden(entry) ? mask(entry.username) : entry.username || '');

  PK.accountName = { isHidden, mask, of };
})();
