'use strict';
// 帳號記住的登入框（form）：三欄以上的網站，每一欄叫什麼、填什麼。檢查網頁和備份檔給的內容，決定要不要再問一次。
// 哪一欄是什麼由 content/login-form.js 看。這裡只寫「這一欄填帳號」「這一欄填密碼」，帳號密碼的內容照舊在 username、password，
// 改密碼才不會有一份還是舊的。
(() => {
  const PK = (globalThis.PK ??= {});

  const FILLS = ['user', 'pass', 'value', 'none'];
  const MIN_FIELDS = 3;
  const MAX_FIELDS = 8;

  const isText = (value, max) => typeof value === 'string' && value.length <= max;

  function normalizeField(raw) {
    if (!raw || typeof raw !== 'object' || !FILLS.includes(raw.fill) || !isText(raw.name, 200) || !isText(raw.label, 40)) return null;
    const field = { name: raw.name, label: raw.label, secret: raw.secret === true, code: raw.code === true, fill: raw.fill };
    if (raw.fill !== 'value') return field;
    return raw.value && isText(raw.value, 1000) ? { ...field, value: raw.value } : null;
  }

  // 有一欄不對就整份不收，只收一半會填錯欄
  function normalizeForm(raw) {
    const list = raw && Array.isArray(raw.fields) ? raw.fields : [];
    if (list.length < MIN_FIELDS || list.length > MAX_FIELDS) return null;
    const fields = list.map(normalizeField);
    const count = (fill) => fields.filter((f) => f.fill === fill).length;
    if (fields.includes(null) || count('pass') !== 1 || count('user') > 1) return null;
    // 網站把帳號遮起來的，清單上只露頭尾，見 shared/account-name.js
    return { hideUsername: fields.some((f) => f.fill === 'user' && f.secret), fields };
  }

  // 不比名稱，有些網站每次開都換
  const sameShape = (a, b) => a.fields.length === b.fields.length && a.fields.every((f, i) => f.secret === b.fields[i].secret);

  const savedForms = (entries, host) => entries.filter((e) => e.host === host && e.form).map((e) => e.form);

  // 使用者調整過哪一欄是什麼的話，之後登入照調整的認，不照猜的。data 是 { host, username, password, fields }
  function asSaved(entries, data) {
    const saved = savedForms(entries, data.host).find((form) => sameShape(form, data.fields));
    if (!saved) return data;
    const typed = data.fields.fields.map((f) => (f.fill === 'user' ? data.username : f.fill === 'pass' ? data.password : f.value) || '');
    const at = (fill) => typed[saved.fields.findIndex((f) => f.fill === fill)] || '';
    const fields = data.fields.fields.map(({ value, ...f }, i) => {
      const fill = saved.fields[i].fill === 'value' && !typed[i] ? 'none' : saved.fields[i].fill;
      return fill === 'value' ? { ...f, fill, value: typed[i] } : { ...f, fill };
    });
    return { ...data, username: at('user'), password: at('pass'), fields: normalizeForm({ fields }) || data.fields };
  }

  // 改密碼頁沒有「再輸入一次」的，看起來跟網銀登入一樣，前面會打現在的密碼。
  // 只看記過登入框的帳號：1.28.0 以前存錯的網銀帳號，存的「密碼」就是使用者代號，也會符合
  function isPasswordChange(entries, data) {
    const before = [data.username, ...data.fields.fields.map((f) => f.value)].filter(Boolean);
    return entries.some((e) => e.host === data.host && e.form && before.includes(e.password));
  }

  // 1.28.0 以前把前面的欄位（使用者代號、身分證字號）存成密碼的
  function misread(entry, username, form) {
    return !entry.form && !!form && [username, ...form.fields.map((f) => f.value)].filter(Boolean).includes(entry.password);
  }

  // 名稱像驗證碼的，這次打的跟上次不一樣就是一次性的，不再記。使用者選過「不要填」的也不再記
  function settle(saved, next) {
    if (!saved || !sameShape(saved, next)) return next;
    const fields = next.fields.map((f, i) => {
      const old = saved.fields[i];
      const changed = f.code && old.fill === 'value' && old.value !== f.value;
      if (f.fill !== 'value' || (old.fill !== 'none' && !changed)) return f;
      const { value, ...rest } = f;
      return { ...rest, fill: 'none' };
    });
    return { ...next, fields };
  }

  // 沒有新的東西要記。這次空著的不算，使用者可能只是沒打
  function sameForm(saved, next) {
    if (!saved || !sameShape(saved, next)) return false;
    return next.fields.every((f, i) => f.fill === 'none' || (f.fill === saved.fields[i].fill && f.value === saved.fields[i].value));
  }

  // 有哪幾欄從記著變成不記
  const dropped = (saved, next) => next.fields.map((f, i) => i).filter((i) => next.fields[i].code && next.fields[i].fill === 'none' && saved.fields[i].fill === 'value');

  function withoutValue(form, indexes) {
    const fields = form.fields.map((f, i) => {
      if (!indexes.includes(i) || f.fill !== 'value') return f;
      const { value, ...rest } = f;
      return { ...rest, fill: 'none' };
    });
    return { ...form, fields };
  }

  // 問的時候要告訴使用者還會記哪幾欄，只給名稱
  const alsoSaves = (form) => form.fields.filter((f) => f.fill === 'value').map((f) => f.label);

  PK.entryForm = { alsoSaves, asSaved, dropped, isPasswordChange, misread, normalizeForm, sameForm, settle, withoutValue };
})();
