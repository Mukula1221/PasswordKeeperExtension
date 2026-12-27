'use strict';
// 有些網站登入時要先選下拉選單，選了才出現要填的欄位，例如論壇的安全提問和答案。看出是哪個選單、哪一欄，下次照樣選好、填好。
// 看的是「動選單的時候多出了哪個輸入欄」，不看問題寫什麼。不跟背景程式溝通。
(() => {
  const PK = (globalThis.PK ??= {});
  const { attrText, canFill, fillSecret, isPasswordField, isTextInput, isUsable, looksLikeCode, seenByUser, setValue, usableInputs } = PK.contentFields;

  // 有些網站選了之後要跟伺服器拿欄位，等這麼久還沒出現就不填
  const ANSWER_WAIT_MS = 5000;
  const ANSWER_TICK_MS = 100;

  // 有 name 就不看 id，論壇的 id 每次開都不一樣
  const nameOf = (el) => el.name || el.id;

  const shownInputs = (scope) => usableInputs(scope).filter((el) => (isTextInput(el) || el.type === 'password') && isUsable(el));

  // 選單第一次被動之前，畫面上有哪些輸入欄。值是 { at, inputs }
  const beforeChoice = new WeakMap();

  // 掛在 document 的 capture，比網頁自己的程式早跑，那時欄位還沒出現。
  // 只記第一次：換成別的問題時，答案欄已經在畫面上了
  function noteChoice(e) {
    const select = e.target;
    if (!(select instanceof HTMLSelectElement) || beforeChoice.has(select)) return;
    beforeChoice.set(select, { at: Date.now(), inputs: new Set(shownInputs(document)) });
  }
  for (const name of ['input', 'change']) document.addEventListener(name, noteChoice, true);

  // 帳號欄、密碼欄也可能動了選單之後才出現，例如選國碼、打手機，下一步才打密碼。那不是答案，帳號密碼另外存
  const isLoginField = (el, user) => el === user || isPasswordField(el);

  // 登入框裡選了哪個選單、帶出來的欄位打了什麼。user 是帳號欄，沒有就是 null。
  // 沒有、或多出來的不只一欄（看不出是哪個）就回傳 null
  function readExtra(container, user) {
    const selects = Array.from(container.querySelectorAll('select')).filter((s) => beforeChoice.has(s) && nameOf(s));
    selects.sort((a, b) => beforeChoice.get(b).at - beforeChoice.get(a).at);
    for (const select of selects) {
      // 驗證碼每次都不一樣，存了沒有用
      const added = shownInputs(container).filter((el) => !beforeChoice.get(select).inputs.has(el) && !isLoginField(el, user) && !looksLikeCode(attrText(el)));
      if (added.length !== 1) continue;
      const [field] = added;
      const option = select.selectedOptions[0];
      if (!option || !field.value || !nameOf(field)) return null;
      return { select: nameOf(select), value: select.value, label: option.text.trim(), field: nameOf(field), answer: field.value };
    }
    return null;
  }

  // 每個登入框最後一次填的：{ done, busy, undo }。done 是 Promise，填好是 true。undo 把選單和答案拿掉
  let fills = new WeakMap();

  function choose(select, value) {
    select.value = value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function chooseAndFill({ container, user }, extra, force, fill, allowed) {
    const select = Array.from(container.querySelectorAll('select')).find((s) => nameOf(s) === extra.select);
    // 這一頁沒有那個選單，沒有要填的
    if (!select) return true;
    if (select.value !== extra.value) {
      // 使用者自己選了別的就不動
      if (!force && beforeChoice.has(select)) return false;
      if (!Array.from(select.options).some((o) => o.value === extra.value)) return false;
      const before = select.value;
      choose(select, extra.value);
      fill.undo.push(() => select.value === extra.value && choose(select, before));
    }
    const until = Date.now() + ANSWER_WAIT_MS;
    for (;;) {
      if (!allowed() || select.value !== extra.value) return false;
      const field = shownInputs(container).find((el) => nameOf(el) === extra.field);
      // 1.27.0 會把帳號、密碼當成答案存起來，之後改了密碼還是舊的，不能填
      if (field && isLoginField(field, user)) return true;
      if (field && (force || seenByUser(field))) {
        if (!canFill(field, force)) return false;
        fillSecret(field, extra.answer);
        fill.undo.push(() => field.value === extra.answer && setValue(field, ''));
        return true;
      }
      if (Date.now() > until) return false;
      await new Promise((resolve) => setTimeout(resolve, ANSWER_TICK_MS));
    }
  }

  // group 是登入框（見 fields.js 的 detectGroups）。force 是使用者自己選要填的。allowed 回傳 false 就停，例如中間鎖上了
  function fillExtra(group, extra, { force, allowed }) {
    const { container } = group;
    const { undo = [] } = fills.get(container) || {};
    const fill = { busy: true, undo };
    fills.set(container, fill);
    // 中間又填了別的帳號，前一次的就停
    const stillMine = () => allowed() && fills.get(container) === fill;
    fill.done = chooseAndFill(group, extra, force, fill, stillMine).finally(() => {
      fill.busy = false;
    });
    return fill.done;
  }

  // 換成沒有答案的帳號時，拿掉前一個帳號填的。使用者改過的不動
  function undoExtra(container) {
    const fill = fills.get(container);
    fills.delete(container);
    if (fill) for (const undo of fill.undo.reverse()) undo();
  }

  // 鎖上時用，答案不能留在網頁的記憶體。欄位裡的由 clearFilledPasswords() 清
  function forgetExtra() {
    fills = new WeakMap();
  }

  // 選單和答案填好了沒，沒有要填的也算好了
  const extraFilled = (container) => (fills.has(container) ? fills.get(container).done : Promise.resolve(true));
  const isFillingExtra = (container) => fills.has(container) && fills.get(container).busy;

  PK.extraField = { extraFilled, fillExtra, forgetExtra, isFillingExtra, readExtra, undoExtra };
})();
