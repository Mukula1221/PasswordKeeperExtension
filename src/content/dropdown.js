'use strict';
// 點帳號、密碼欄時跳出的清單：選帳號、產生強密碼、「填錯了？」，和帳號欄右邊的小鎖頭。
(() => {
  const PK = (globalThis.PK ??= {});
  if (!PK.contentFrame.active) return;
  const { TRUSTED, send } = PK.contentFrame;
  const { FORM_FIELDS_MAX, FORM_FIELDS_MIN } = PK.limits;
  const { el, hiddenFromUser, logoMark, toast, ui, unsearchable, watchSeen } = PK.contentUi;
  const { fillSecret, isPasswordField, setValue } = PK.contentFields;
  const { forget: forgetPressed } = PK.typedLogin;
  const { limitsFor, shorter } = PK.passwordLimits;
  const { describe, fieldsIn, find } = PK.loginForm;
  const { ARM_MS, userMeant } = PK.userMeant;
  const { TEXT, formatText } = PK.contentTexts;

  // 開著的清單：{ el, anchor, items, picks, index, shownAt, seen }，沒開是 null
  let dropdown = null;
  let dropdownWatch = null;

  function closeDropdown() {
    if (dropdownWatch) dropdownWatch.disconnect();
    dropdownWatch = null;
    if (dropdown) {
      if (dropdown.seen) dropdown.seen.stop();
      dropdown.el.remove();
      dropdown = null;
    }
  }

  // 清單是點哪個欄位打開的，沒開是 null
  const dropdownAnchor = () => (dropdown ? dropdown.anchor : null);

  // 清單開著時盯著 html、body 和小管家的外框，樣式一被改就重新檢查清單還看不看得見，看不見就收掉。
  // 只改樣式表（例如加一個 <style>）不會觸發這裡，靠點下去時 userMeant() 的檢查擋。
  function watchDropdown() {
    dropdownWatch = new MutationObserver(() => {
      if (dropdown && hiddenFromUser(dropdown.el, null)) closeDropdown();
    });
    const options = { attributes: true, attributeFilter: ['style', 'class', 'hidden'] };
    for (const node of [document.documentElement, document.body, PK.contentUi.host()]) if (node) dropdownWatch.observe(node, options);
  }

  function setHighlight(index) {
    if (!dropdown || !dropdown.items.length) return;
    const n = dropdown.items.length;
    dropdown.index = ((index % n) + n) % n;
    dropdown.items.forEach((it, i) => it.classList.toggle('active', i === dropdown.index));
  }

  // 用方向鍵選到的要捲到看得見。不用 scrollIntoView，網頁會跟著捲，清單就收起來了
  function showHighlighted() {
    const item = dropdown.items[dropdown.index];
    const list = item && item.closest('.accounts');
    if (!list) return;
    const outer = list.getBoundingClientRect();
    const r = item.getBoundingClientRect();
    if (r.top < outer.top) list.scrollTop -= outer.top - r.top;
    else if (r.bottom > outer.bottom) list.scrollTop += r.bottom - outer.bottom;
  }

  // 用鍵盤選的：按 Enter 跟滑鼠點一樣，要先確認清單看得見
  function activateHighlighted(e) {
    if (!dropdown || dropdown.index < 0) return false;
    if (!userMeant(e, dropdown.el, dropdown.shownAt, closeDropdown, dropdown.seen)) return true;
    const pick = dropdown.picks[dropdown.index];
    closeDropdown();
    pick();
    return true;
  }

  // 上下鍵選、Enter 填、Esc 關。回傳這個鍵處理掉了沒，處理掉的網頁收不到，不然 Enter 會先把表單送出去
  function dropdownKey(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      setHighlight(dropdown.index < 0 && e.key === 'ArrowUp' ? -1 : dropdown.index + (e.key === 'ArrowDown' ? 1 : -1));
      showHighlighted();
    } else if (e.key === 'Enter' && dropdown.index >= 0) {
      activateHighlighted(e);
    } else if (e.key === 'Escape') {
      closeDropdown();
    } else {
      if (e.key === 'Tab') closeDropdown();
      return false;
    }
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  function placeDropdown(dd, anchor) {
    const root = ui();
    const r = anchor.getBoundingClientRect();
    dd.style.left = Math.max(0, r.left) + 'px';
    dd.style.top = r.bottom + 2 + 'px';
    dd.style.minWidth = Math.max(220, r.width) + 'px';
    root.appendChild(dd);
    // 下面放不下就往上開
    const h = dd.offsetHeight;
    if (r.bottom + 2 + h > window.innerHeight && r.top - h - 2 > 0) dd.style.top = r.top - h - 2 + 'px';
  }

  function showLockedHint(anchor) {
    closeDropdown();
    const dd = el('div', 'dropdown');
    dd.appendChild(el('div', 'head', TEXT.extName));
    dd.appendChild(el('div', 'item locked', TEXT.dropdownLocked));
    placeDropdown(dd, anchor);
    dropdown = { el: dd, anchor, items: [], picks: [], index: -1, shownAt: Date.now() };
  }

  // 畫一個清單。head 是最上面那行字，warn 時是要使用者確認的黃底問句。
  // choices 每一項是 { className, label, hint, onPick }。
  function showList(anchor, head, choices, { warn = false } = {}) {
    closeDropdown();
    const dd = el('div', 'dropdown');
    dd.appendChild(el('div', warn ? 'head warn' : 'head', head));
    const items = [];
    const picks = [];
    // 帳號放在可以捲的這一塊，「產生強密碼」「填錯了？」固定在上面和下面。
    // 高度見 ui.js：8 個剛好放得下，再多就露出半個，看得出下面還有
    const accounts = el('div', 'accounts');
    // 按到捲軸時，欄位不能失去焦點，不然清單會收起來
    accounts.addEventListener('mousedown', (e) => e.preventDefault());
    for (const choice of choices) {
      const item = el('div', choice.className ? 'item ' + choice.className : 'item');
      item.setAttribute('role', 'button');
      item.setAttribute('aria-label', choice.hint ? choice.label + ' ' + choice.hint : choice.label);
      if (choice.initial) item.appendChild(unsearchable(el('span', 'initial', choice.initial)));
      const texts = unsearchable(el('div', 'texts'));
      texts.appendChild(el('div', 'u', choice.label));
      if (choice.hint) texts.appendChild(el('div', 'h', choice.hint));
      item.appendChild(texts);
      // 按鍵名稱不翻譯，鍵盤上印的就是 Enter
      item.appendChild(el('span', 'key', 'Enter'));
      // mousedown 先擋掉，欄位才不會失去焦點
      item.addEventListener('mousedown', (e) => e.preventDefault());
      item.addEventListener('mouseenter', () => setHighlight(items.indexOf(item)));
      item.addEventListener('click', (e) => {
        if (!dropdown || dropdown.el !== dd || !userMeant(e, dd, dropdown.shownAt, closeDropdown, dropdown.seen)) return;
        closeDropdown();
        choice.onPick();
      });
      items.push(item);
      picks.push(choice.onPick);
      if (!choice.className && !accounts.parentNode) dd.appendChild(accounts);
      (choice.className ? dd : accounts).appendChild(item);
    }
    placeDropdown(dd, anchor);
    dropdown = { el: dd, anchor, items, picks, index: -1, shownAt: Date.now(), seen: watchSeen(dd, ARM_MS) };
    watchDropdown();
  }

  // 填之前要先問的情況：網頁沒加密、帳號卻是在 https 存的；或登入框在別的網站框進來的 iframe 裡。不用問就回空字串。
  function fillQuestion(entry) {
    if (entry.insecure) return TEXT.confirmInsecure;
    if (TRUSTED) return '';
    const outer = location.ancestorOrigins && location.ancestorOrigins.length ? location.ancestorOrigins[0] : '';
    return outer ? formatText(TEXT.confirmFrame, outer) : TEXT.confirmFrameUnknown;
  }

  function pickEntry(anchor, group, entry) {
    const question = fillQuestion(entry);
    if (!question) {
      PK.content.fillGroup(group, entry, true);
      return;
    }
    showList(
      anchor,
      question,
      [
        { label: TEXT.confirmFill, onPick: () => PK.content.fillGroup(group, entry, true) },
        { label: TEXT.cancel, onPick: () => {} },
      ],
      { warn: true }
    );
  }

  // 上限比這個長的，平常產生的密碼本來就放得下，不用說明
  const LONG_LIMIT = 32;

  // 讀到的限制寫在選單上，密碼比平常短時才知道原因
  function limitsHint({ max, symbols }) {
    const plain = symbols === '';
    if (max <= LONG_LIMIT) return formatText(plain ? TEXT.dropdownLimitMaxPlain : TEXT.dropdownLimitMax, max);
    return plain ? TEXT.dropdownLimitPlain : TEXT.dropdownGenerateHint;
  }

  // 清單最下面的「填錯了？」。三欄以上才有得換，要先看得出是在調整哪個帳號
  function wrongFillChoice(group, entries) {
    const count = group.pass ? fieldsIn(group.container).length : 0;
    if (count < FORM_FIELDS_MIN || count > FORM_FIELDS_MAX) return [];
    const id = PK.content.filledFrom.get(group.container);
    const entry = entries.find((e) => e.id === id) || (entries.length === 1 ? entries[0] : null);
    return entry ? [{ className: 'more', label: TEXT.wrongFill, onPick: () => openLabels(group, entry) }] : [];
  }

  // 欄位旁邊標出填了什麼，讓使用者換。按「記住」才存，按「取消」恢復原樣
  function openLabels(group, entry) {
    const inputs = fieldsIn(group.container);
    const pageFields = inputs.map((input) => describe(input));
    const saved = entry.form ? entry.form.fields : [];
    const dots = '••••••••';
    const choices = [
      { key: 'user', label: TEXT.bannerUsername, hint: PK.accountName.of(entry) },
      { key: 'pass', label: TEXT.bannerPassword, hint: dots },
      ...saved.flatMap((f, i) => (f.fill === 'value' ? [{ key: 'value' + i, label: f.label || TEXT.otherField, hint: dots }] : [])),
      { key: 'typed', label: TEXT.labelsTyped },
      { key: 'none', label: TEXT.labelsNone },
    ];
    const chosen = inputs.map(() => 'none');
    if (entry.form) find(entry.form, pageFields).forEach((at, i) => at >= 0 && (chosen[at] = saved[i].fill === 'value' ? 'value' + i : saved[i].fill));
    for (const [key, input] of [['user', group.user], ['pass', group.pass]]) {
      const at = inputs.indexOf(input);
      if (at >= 0 && !chosen.includes(key) && chosen[at] === 'none') chosen[at] = key;
    }
    // 存的時候空著也登入得了的，才可以一直空著。其他選「不要填」的，自動登入不能空著按
    const canBlank = inputs.map((_, i) => chosen[i] === 'none');
    if (entry.form) find(entry.form, pageFields).forEach((at, i) => at >= 0 && saved[i].wait && (canBlank[at] = false));
    const before = inputs.map((input) => input.value);
    const valueOf = (key) => (key === 'user' ? entry.username : key === 'pass' ? entry.password : saved[Number(key.slice(5))].value);

    PK.fieldLabels.open({
      inputs,
      names: pageFields.map((f) => f.label),
      choices,
      chosen,
      texts: { title: TEXT.labelsTitle, hint: TEXT.labelsHint, cancel: TEXT.cancel, save: TEXT.labelsSave },
      armMs: ARM_MS,
      meant: (e, box, shownAt, seen) => userMeant(e, box, shownAt, PK.fieldLabels.cancel, seen),
      onChange(now, changed) {
        forgetPressed();
        for (const i of changed) {
          fillSecret(inputs[i], now[i] === 'typed' || now[i] === 'none' ? '' : valueOf(now[i]));
          if (now[i] === 'typed') inputs[i].focus();
        }
      },
      async onSave(now) {
        const fields = pageFields.map(({ value, ...f }, i) => {
          if (now[i] === 'user' || now[i] === 'pass') return { ...f, fill: now[i] };
          const text = now[i] === 'typed' ? inputs[i].value.trim() : now[i] === 'none' ? '' : valueOf(now[i]);
          if (text) return { ...f, fill: 'value', value: text };
          return canBlank[i] ? { ...f, fill: 'none' } : { ...f, fill: 'none', once: true };
        });
        const res = await send({ type: 'entries.saveForm', id: entry.id, form: { fields } });
        if (!res.ok) {
          toast(formatText(TEXT.saveFailed, res.error));
          return;
        }
        PK.fieldLabels.close();
        PK.content.forgetEntries();
        toast(TEXT.labelsSaved);
      },
      onCancel() {
        inputs.forEach((input, i) => {
          if (input.isConnected && input.value !== before[i]) setValue(input, before[i]);
        });
      },
    });
  }

  function showGenerateList(anchor, group, accounts) {
    const limits = limitsFor(PK.content.newPasswordFields(group), group.container);
    const length = shorter(limits).max;
    const choices = [{ className: 'gen', label: TEXT.dropdownGenerate, hint: limitsHint(limits), onPick: () => PK.content.generateInto(group) }];
    // 網站的限制已經這麼短、又不收符號，兩項會產生一樣的
    if (limits.max !== length || limits.symbols !== '') {
      choices.push({ className: 'gen', label: TEXT.dropdownGenerateShort, hint: formatText(TEXT.dropdownGenerateShortHint, length), onPick: () => PK.content.generateInto(group, { short: true }) });
    }
    showList(anchor, TEXT.extName, [...choices, ...accounts]);
  }

  function showDropdown(anchor, group, entries, newPassword) {
    const accounts = entries.map((entry) => ({
      label: PK.accountName.of(entry) || TEXT.dropdownNoUsername,
      // 用 Array.from 拆字，emoji 這種兩個字元的字才不會被切一半
      initial: Array.from(entry.username || entry.host || '?')[0],
      onPick: () => pickEntry(anchor, group, entry),
    }));
    // 只有一個密碼欄的可能把登入頁認成註冊頁，所以存過的帳號也列出來
    const wrongFill = wrongFillChoice(group, entries);
    // 記過三欄登入框的網站改版之後會認成註冊頁，也要調整得到
    if (newPassword) showGenerateList(anchor, group, group.kind === 'signup' ? (entries.some((e) => e.form) ? wrongFill : []) : [...accounts, ...wrongFill]);
    else if (accounts.length) showList(anchor, TEXT.dropdownChooseAccount, [...accounts, ...wrongFill]);
  }

  // 帳號欄位右邊的小鎖頭：游標在欄位裡、這個網站有存帳號時出現。
  // 只是提示，pointer-events: none 讓點擊直接落在欄位上，網頁上不會多一個能被騙點的按鈕。
  // 密碼欄不放：很多網站在密碼欄右邊有自己的「顯示密碼」圖示，會疊在一起。

  let fieldIcon = null;

  function hideFieldIcon() {
    if (fieldIcon) fieldIcon.el.remove();
    fieldIcon = null;
  }

  function hideFieldIconOf(field) {
    if (fieldIcon && fieldIcon.field === field) hideFieldIcon();
  }

  function placeFieldIcon() {
    if (!fieldIcon) return;
    const r = fieldIcon.field.getBoundingClientRect();
    if (!fieldIcon.field.isConnected || r.width < 80 || r.height < 20) {
      hideFieldIcon();
      return;
    }
    const size = Math.min(24, r.height - 8);
    Object.assign(fieldIcon.el.style, {
      width: size + 'px',
      height: size + 'px',
      left: r.right - size - 6 + 'px',
      top: r.top + (r.height - size) / 2 + 'px',
    });
  }

  function showFieldIcon(field) {
    if (isPasswordField(field)) return;
    hideFieldIcon();
    const icon = logoMark('field-icon');
    ui().appendChild(icon);
    fieldIcon = { el: icon, field };
    placeFieldIcon();
  }

  window.addEventListener('scroll', placeFieldIcon, { capture: true, passive: true });
  window.addEventListener('resize', placeFieldIcon);

  document.addEventListener(
    'mousedown',
    (e) => {
      if (!dropdown) return;
      if (e.target === PK.contentUi.host() || e.target === dropdown.anchor) return;
      closeDropdown();
    },
    true
  );
  window.addEventListener('scroll', closeDropdown, { capture: true, passive: true });
  window.addEventListener('resize', closeDropdown);

  PK.dropdown = { closeDropdown, dropdownAnchor, dropdownKey, hideFieldIconOf, showDropdown, showFieldIcon, showLockedHint };
})();
