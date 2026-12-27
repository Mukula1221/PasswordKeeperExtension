'use strict';
// 三欄以上的登入框，例如公司代碼、帳號、密碼，或網銀的身分證字號、使用者代號、密碼。看每一欄是什麼，下次打開對不對得上。
// 看的是遮起來的欄位、順序和打的內容，不看欄位寫什麼。不跟背景程式溝通。
(() => {
  const PK = (globalThis.PK ??= {});
  const { attrText, codeKind, isPasswordField, isTextInput, isUsable, usableInputs } = PK.contentFields;

  // 比這個多的是註冊、填資料的表單，不是登入。背景程式 entry-form.js 收的上限一樣
  const MAX_FIELDS = 8;
  // 一般的登入框是兩欄，照原本的方式處理
  const MIN_FIELDS = 3;

  const SEARCH = /search|query|keyword/i;
  const isSecret = (el) => el.type === 'password' || isPasswordField(el);

  // 登入框裡看得到、能打字的欄位。清楚寫著驗證碼的每次都不一樣，不算
  function fieldsIn(container) {
    return usableInputs(container).filter((el) => (isTextInput(el) || isSecret(el)) && isUsable(el) && codeKind(el) !== 'sure' && !SEARCH.test(attrText(el)));
  }

  // label 只用來顯示給使用者看，不拿來判斷
  function labelOf(el) {
    const text = (el.labels && el.labels[0] && el.labels[0].innerText) || el.placeholder || el.getAttribute('aria-label') || '';
    return text.replace(/\s+/g, ' ').trim().slice(0, 40);
  }

  // 有 name 就不看 id，有些網站每次開都換 id
  function describe(el, value) {
    return { name: (el.name || el.id || '').slice(0, 200), label: labelOf(el), secret: isSecret(el), code: codeKind(el) === 'maybe', value: value || '' };
  }

  // 送出時看打的內容，每一欄是什麼。不是三欄以上的登入就回傳 null，照原本的方式處理。
  // userIndex 是原本找到的帳號欄，只有一個遮起來的欄位時用。
  function assign(fields, userIndex = -1) {
    const typed = fields.filter((f) => f.value);
    if (typed.length < MIN_FIELDS || fields.length > MAX_FIELDS) return null;
    const secrets = typed.filter((f) => f.secret && !f.code);
    if (!secrets.length) return null;
    const pass = secrets[secrets.length - 1];
    let user = fields[userIndex];
    if (secrets.length > 1) {
      // 註冊和改密碼要「再輸入一次」，最後兩欄會一樣
      if (pass.value === secrets[secrets.length - 2].value) return null;
      // 看過的網銀，使用者代號都緊接在密碼前面
      user = typed[typed.indexOf(pass) - 1];
    }
    if (!user || user === pass || !user.value) return null;
    const fillOf = (f) => (f === user ? 'user' : f === pass ? 'pass' : f.value ? 'value' : 'none');
    return {
      username: user.value,
      password: pass.value,
      // 帳號和密碼不在這裡再放一份，之後改密碼才不會有一份還是舊的
      fields: fields.map((f) => {
        const { value, ...rest } = f;
        const fill = fillOf(f);
        return fill === 'value' ? { ...rest, fill, value } : { ...rest, fill };
      }),
    };
  }

  // 名稱只出現一次才算，兩欄同名分不出是哪一欄
  function indexByName(fields, name) {
    const found = fields.flatMap((f, i) => (name && f.name === name ? [i] : []));
    return found.length === 1 ? found[0] : -1;
  }

  // 記住的每一欄是網頁上的第幾欄，不用填又找不到的是 -1。對不上回傳 null，亂填比沒填麻煩。
  function match(form, fields) {
    const byName = form.fields.map((f) => indexByName(fields, f.name));
    if (form.fields.every((f, i) => f.fill === 'none' || byName[i] >= 0)) return byName;
    if (form.fields.length !== fields.length) return null;
    const samePlace = form.fields.every((f, i) => f.secret === fields[i].secret && (byName[i] < 0 || byName[i] === i));
    return samePlace ? fields.map((_, i) => i) : null;
  }

  PK.loginForm = { MIN_FIELDS, assign, describe, fieldsIn, match };
})();
