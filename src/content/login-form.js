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

  // 只出現一次才算，兩欄一樣分不出是哪一欄
  function indexBy(key, fields, value) {
    const found = fields.flatMap((f, i) => (value && f[key] === value ? [i] : []));
    return found.length === 1 ? found[0] : -1;
  }

  // 記住的每一欄是網頁上的第幾欄，找不到的是 -1。先比名稱，沒有名稱或名稱每次都換的比提示文字。
  // 不能只比位置：三欄都遮起來的網銀，跟改密碼頁的「舊的、新的、再一次」長得一樣
  function find(form, fields) {
    return form.fields.map((f) => {
      const at = indexBy('name', fields, f.name);
      return at >= 0 ? at : indexBy('label', fields, f.label);
    });
  }

  // 要填的每一欄都找得到才算對得上，不然回傳 null。亂填比沒填麻煩
  function match(form, fields) {
    const at = find(form, fields);
    const needed = at.filter((_, i) => form.fields[i].fill !== 'none');
    return needed.includes(-1) || new Set(needed).size < needed.length ? null : at;
  }

  // 對不上，但是認得出其中幾欄，多半是網站改版
  const partly = (form, fields) => !match(form, fields) && find(form, fields).some((i, n) => i >= 0 && form.fields[n].fill !== 'none');

  PK.loginForm = { MAX_FIELDS, MIN_FIELDS, assign, describe, fieldsIn, find, match, partly };
})();
