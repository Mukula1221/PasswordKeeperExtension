'use strict';
// 帳號記住的登入框（form）：三欄以上的網站，每一欄叫什麼、填什麼。檢查網頁和備份檔給的內容，決定要不要再問一次。
// 哪一欄是什麼由 content/login-form.js 看。這裡只寫「這一欄填帳號」「這一欄填密碼」，帳號密碼的內容照舊在 username、password，
// 改密碼才不會有一份還是舊的。
(() => {
  const PK = (globalThis.PK ??= {});

  const FILLS = ['user', 'pass', 'value', 'none'];
  const { FORM_FIELDS_MAX, FORM_FIELDS_MIN } = PK.limits;

  const isText = (value, max) => typeof value === 'string' && value.length <= max;

  function normalizeField(raw) {
    if (!raw || typeof raw !== 'object' || !FILLS.includes(raw.fill) || !isText(raw.name, 200) || !isText(raw.label, 40)) return null;
    const field = { name: raw.name, label: raw.label, secret: raw.secret === true, code: raw.code === true, fill: raw.fill };
    // once 是每次要使用者自己打的，next 見 reconcileField()
    if (raw.fill === 'none' && raw.once === true) return { ...field, once: true };
    if (raw.fill !== 'value') return field;
    if (!raw.value || !isText(raw.value, 1000)) return null;
    return { ...field, value: raw.value, ...(raw.next && isText(raw.next, 1000) ? { next: raw.next } : {}) };
  }

  // 有一欄不對就整份不收，只收一半會填錯欄
  function normalizeForm(raw) {
    const list = raw && Array.isArray(raw.fields) ? raw.fields : [];
    if (list.length < FORM_FIELDS_MIN || list.length > FORM_FIELDS_MAX) return null;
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
  // 只看記過登入框的帳號：1.28.0 以前存錯的網銀帳號，存的「密碼」就是使用者代號，也會符合。
  // 帳號欄打的是存過的帳號，就是登入。預設密碼常常就是員工編號，只比密碼的話，改了密碼也不會問要不要更新
  function isPasswordChange(entries, data) {
    const known = entries.filter((e) => e.host === data.host && e.form);
    const names = [data.username, asSaved(entries, data).username];
    if (known.some((e) => e.username && names.includes(e.username))) return false;
    const before = [data.username, ...data.fields.fields.map((f) => f.value)].filter(Boolean);
    return known.some((e) => before.includes(e.password));
  }

  // 1.28.0 以前把前面的欄位（使用者代號、身分證字號）存成密碼的。存錯的帳號也是錯的，帳號對的就不是
  function misread(entry, username, form) {
    return !entry.form && !!form && entry.username !== username && [username, ...form.fields.map((f) => f.value)].filter(Boolean).includes(entry.password);
  }

  // 其中一欄這次打了 now，記住的是 old。回傳要記成什麼。
  // 跟記住的不一樣時先放在 next 等下一次：又打一樣的就是換了，又不一樣就是驗證碼這種一次性的，記 once，之後都不填。
  // 看打的內容，不看欄位叫什麼
  function reconcileField(old, now) {
    const { value, ...field } = now;
    if (old.fill === 'none') return { ...field, fill: 'none', ...(old.once ? { once: true } : {}) };
    if (old.fill !== 'value' || value === old.value || value === old.next) return now;
    return old.next ? { ...field, fill: 'none', once: true } : { ...field, fill: 'value', value: old.value, next: value };
  }

  // 這次登入的登入框 now 跟記住的 saved 合起來。
  // form 是要記的，ask 是要不要問使用者，changed 是跟記住的有沒有不一樣
  function reconcile(saved, now) {
    if (!saved || !sameShape(saved, now)) return { form: now, ask: true, changed: true };
    const fields = now.fields.map((f, i) => {
      // 這次空著的，使用者可能只是沒打
      if (f.fill === 'none') return saved.fields[i];
      return f.fill === 'value' ? reconcileField(saved.fields[i], f) : f;
    });
    const same = (key) => fields.every((f, i) => f[key] === saved.fields[i][key]);
    const ask = !same('fill') ? fields.some((f, i) => f.fill !== saved.fields[i].fill && f.fill !== 'none') : fields.some((f, i) => f.fill === 'value' && f.value !== saved.fields[i].value);
    return { form: { ...now, fields }, ask, changed: !['fill', 'value', 'next', 'once'].every(same) };
  }

  // 使用者按「記住」存的 now。還在等下一次登入確認的那幾欄（見 reconcileField），網頁拿不到內容，沒改的話送來的是不要填，照舊留著
  function keepUnsure(saved, now) {
    if (!saved || !sameShape(saved, now)) return now;
    return { ...now, fields: now.fields.map((f, i) => (f.fill === 'none' && saved.fields[i].next ? saved.fields[i] : f)) };
  }

  function withoutValue(form, indexes) {
    const fields = form.fields.map((f, i) => {
      if (!indexes.includes(i) || f.fill !== 'value') return f;
      const { value, next, ...rest } = f;
      return { ...rest, fill: 'none', once: true };
    });
    return { ...form, fields };
  }

  // 交給網頁的。還不確定要填什麼的那幾欄先不填，內容也不給。wait 是要使用者自己打，自動登入不能空著按
  function forPage(form) {
    const fields = form.fields.map((f) => {
      if (f.once) return { ...f, wait: true };
      if (!f.next) return f;
      const { value, next, ...rest } = f;
      return { ...rest, fill: 'none', wait: true };
    });
    return { ...form, fields };
  }

  // 問的時候要告訴使用者還會記哪幾欄，只給名稱
  const alsoSaves = (form) => form.fields.filter((f) => f.fill === 'value').map((f) => f.label);

  PK.entryForm = { alsoSaves, asSaved, forPage, isPasswordChange, keepUnsure, misread, normalizeForm, reconcile, withoutValue };
})();
