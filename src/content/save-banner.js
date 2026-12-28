'use strict';
// 畫面上方的卡片，主要是「要儲存嗎？」。同一時間只有一張。
(() => {
  const PK = (globalThis.PK ??= {});
  if (!PK.contentFrame.active) return;
  const { send } = PK.contentFrame;
  const { uiLocale } = PK.i18n;
  const { PENDING_TTL_MS } = PK.limits;
  const { el, logoMark, toast, ui, unsearchable } = PK.contentUi;
  const { TEXT, formatText } = PK.contentTexts;
  const { userMeant } = PK.userMeant;

  let bannerEl = null;
  let bannerTimer = null;
  // 橫條上是哪一組，同一組不重畫
  let bannerFor = '';

  function closeBanner() {
    if (bannerEl) bannerEl.remove();
    bannerEl = null;
    bannerFor = '';
    clearTimeout(bannerTimer);
    PK.picker.clearPickBox();
  }

  // 同一時間只有一張卡片。asking 是問的是哪一組，見 isAsking()
  function openBanner(box, asking = '') {
    ui().appendChild(box);
    bannerEl = box;
    bannerFor = asking;
    // 卡片消失時，背景程式暫存的帳密也剛好過期
    bannerTimer = setTimeout(closeBanner, PENDING_TTL_MS);
  }

  // 正在問的是不是這一組。重畫的話「儲存」要重新等一下才按得下去，在「修改內容」改到一半的也會不見
  const isAsking = (asking) => !!bannerEl && bannerFor === asking;

  // 遮起來的輸入框，右邊多一顆「顯示」
  function withEye(input) {
    const wrap = el('div', 'pwwrap');
    const eye = el('button', null, TEXT.bannerShow);
    eye.type = 'button';
    eye.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      eye.textContent = show ? TEXT.bannerHide : TEXT.bannerShow;
    });
    wrap.appendChild(input);
    wrap.appendChild(eye);
    return wrap;
  }

  // 畫面上方正中間的細長橫條。帳號、密碼欄位收在「修改內容」裡，大部分人直接按「儲存」。
  function showSaveBanner({ pending, mode, existingId, existingUsername, withExtra, withForm, onlyExtra, also, hideUsername }, asking) {
    closeBanner();
    const updateTitle = withExtra ? TEXT.bannerUpdateExtraTitle : TEXT.bannerUpdateTitle;
    const saveTitle = withExtra ? TEXT.bannerSaveExtraTitle : TEXT.bannerSaveTitle;
    const onlyTitle = withForm ? TEXT.bannerFormTitle : TEXT.bannerExtraTitle;
    const title = onlyExtra ? onlyTitle : mode === 'update' ? updateTitle : saveTitle;
    // 改密碼表單沒有帳號欄時，pending.username 是空的，就顯示背景程式對到的那個帳號
    const shownUser = pending.username || existingUsername || '';
    const whoUser = hideUsername ? PK.accountName.mask(shownUser) : shownUser;
    const whoText = whoUser ? pending.host + ' · ' + whoUser : pending.host;
    const box = el('div', 'banner bar');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', title + ' ' + whoText);

    const top = el('div', 'bar-top');
    top.appendChild(logoMark('logo'));
    const text = el('div', 'bar-text');
    text.appendChild(el('div', 'bar-title', title));
    const sub = el('div', 'bar-sub');
    const who = el('span', 'who');
    who.appendChild(unsearchable(el('span', null, whoText)));
    // 被截成「…」時，滑鼠停在上面看得到全文。網頁上沒載入 tip.js，用瀏覽器內建的提示。
    who.addEventListener('mouseenter', () => {
      if (who.scrollWidth > who.clientWidth) who.title = who.textContent;
      else who.removeAttribute('title');
    });
    sub.appendChild(who);
    const edit = el('button', null, TEXT.bannerEdit);
    edit.type = 'button';
    edit.setAttribute('aria-expanded', 'false');
    sub.appendChild(edit);
    text.appendChild(sub);
    if (also && also.length) {
      const names = also.map((name) => name || TEXT.otherField);
      text.appendChild(el('div', 'bar-also', formatText(TEXT.bannerAlso, new Intl.ListFormat(uiLocale().replace('_', '-')).format(names))));
    }
    top.appendChild(text);

    const actions = el('div', 'bar-actions');
    const never = el('button', 'link', TEXT.bannerNever);
    const no = el('button', null, TEXT.bannerNo);
    const yes = el('button', 'primary', mode === 'update' ? TEXT.bannerUpdate : TEXT.save);
    actions.appendChild(never);
    actions.appendChild(no);
    actions.appendChild(yes);
    top.appendChild(actions);
    box.appendChild(top);

    const form = el('div', 'bar-form');
    form.hidden = true;
    const userField = el('div');
    const userLabel = el('label', null, TEXT.bannerUsername);
    const userInput = el('input');
    // 網站遮起來的帳號，這裡也先遮起來
    userInput.type = hideUsername ? 'password' : 'text';
    userInput.value = shownUser;
    userLabel.appendChild(hideUsername ? withEye(userInput) : userInput);
    userField.appendChild(userLabel);
    form.appendChild(userField);

    // 登入後跳到別的來源的網頁時，背景程式不把密碼交出來，橫條只能照記住的那組存
    const keepsPassword = typeof pending.password !== 'string';
    const pwField = el('div');
    let pwInput = null;
    if (keepsPassword) {
      pwField.appendChild(el('div', 'bar-note', TEXT.bannerPasswordKept));
    } else {
      const pwLabel = el('label', null, TEXT.bannerPassword);
      pwInput = el('input');
      pwInput.type = 'password';
      pwInput.value = pending.password;
      pwLabel.appendChild(withEye(pwInput));
      pwField.appendChild(pwLabel);
    }
    form.appendChild(pwField);
    box.appendChild(form);

    let shownAt = Date.now();
    function setFormOpen(open) {
      form.hidden = !open;
      edit.setAttribute('aria-expanded', String(open));
      // 橫條變高了，畫面跟剛出現時不一樣，重新等一下才收「儲存」，跟剛出現時一樣擋點擊劫持
      shownAt = Date.now();
    }
    edit.addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      setFormOpen(form.hidden);
      if (!form.hidden) userInput.focus();
    });
    never.addEventListener('click', async (e) => {
      if (!userMeant(e, box, shownAt, closeBanner)) return;
      const res = await send({ type: 'neverSave.add', host: pending.host });
      if (!res.ok) {
        toast(formatText(TEXT.saveFailed, res.error));
        return;
      }
      await send({ type: 'pending.clear' });
      closeBanner();
      toast(formatText(TEXT.bannerNeverDone, pending.host));
    });
    no.addEventListener('click', async () => {
      await send({ type: 'pending.clear' });
      closeBanner();
    });
    yes.addEventListener('click', async (e) => {
      if (!userMeant(e, box, shownAt, closeBanner)) return;
      // 密碼被清空就不送，背景程式也會擋，但使用者要看到問題在哪，把焦點放回密碼欄
      if (pwInput && !pwInput.value) {
        if (form.hidden) setFormOpen(true);
        pwInput.focus();
        return;
      }
      const username = userInput.value.trim();
      // 使用者在橫條上把帳號改掉了，那就是另一個帳號，要新增而不是蓋掉舊的
      const id = mode === 'update' && username === (existingUsername || '') ? existingId : undefined;
      yes.disabled = true;
      const entry = { host: pending.host, origin: pending.origin, username };
      if (pwInput) entry.password = pwInput.value;
      const res = await send({ type: 'entries.save', id, entry });
      if (!res.ok) {
        yes.disabled = false;
        toast(formatText(TEXT.saveFailed, res.error));
        return;
      }
      await send({ type: 'pending.clear' });
      PK.content.forgetEntries();
      closeBanner();
      const updated = !onlyExtra ? TEXT.passwordUpdated : withForm ? TEXT.formSaved : TEXT.extraSaved;
      toast(res.data.action === 'updated' ? updated : TEXT.passwordSaved);
    });

    openBanner(box, asking);
  }

  PK.saveBanner = { closeBanner, isAsking, openBanner, showSaveBanner };
})();
