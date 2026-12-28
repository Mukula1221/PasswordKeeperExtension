'use strict';
// 注入到每個網頁的腳本。做這幾件事：
// 1. 找出登入欄位（帳號、密碼）
// 2. 使用者按登入時把帳密交給背景程式暫存，跳頁後再問要不要儲存
// 3. 頁面一載入就把存過的帳密填進去
// 4. 點帳號或密碼欄時跳出帳號清單讓使用者選（可以用鍵盤操作）
// 5. 設新密碼的表單裡提供「產生強密碼」
// 6. 讓使用者選一顆按鈕，之後開到那一頁就自動點（自動點選）
// 所有畫面都畫在 shadow DOM 裡，網頁本身的 CSS 和 JS 碰不到（見 ui.js）。找欄位在 fields.js，自動點選找按鈕在 click-target.js，分辨按的是不是登入在 login-press.js，記住使用者打的帳密在 typed-login.js，看網站對新密碼的限制在 password-limits.js，分辨註冊頁和登入頁在 signup-form.js，選了下拉選單才出現的欄位在 extra-field.js，三欄以上的登入框在 login-form.js，填錯時欄位旁邊的標籤在 field-labels.js。
(() => {
  const PK = (globalThis.PK ??= {});
  // 同一個環境載入第二次時不要重複掛事件
  if (PK.contentLoaded) return;
  PK.contentLoaded = true;
  const { t, uiLocale, useLocale } = PK.i18n;
  const { baseDomain, rulePathMatches } = PK.domain;
  const { el, hiddenFromUser, logoMark, refreshShadowStyle, setTheme, toast, ui, unsearchable, watchSeen } = PK.contentUi;
  const { canFill, clearFilled, clearFilledPasswords, detectGroups, fillSecret, formKey, hasEmptyCode, isCodeField, isCodeStep, isPasswordField, isSearch, isTextInput, isUsable, isVisible, markCodeStep, notePassword, seenByUser, setValue, typeChanged, usableInputs } = PK.contentFields;
  const { CLICKABLE, clickableOf, elementText, findClickTarget, fireClick, selectorFor } = PK.clickTarget;
  const { AUTO_SUBMIT_WORDS, pressKind, submitCounts } = PK.loginPress;
  const { forget: forgetPressed, forgetField, forgetValue, remember, valuesFor } = PK.typedLogin;
  const { fieldLimits, limitsFor, shorter } = PK.passwordLimits;
  const { loginButton, marksNew, setsNewPassword, submitKind } = PK.signupForm;
  const { FORM_FIELDS_MAX, FORM_FIELDS_MIN, PENDING_TTL_MS } = PK.limits;
  const { assign, describe, fieldsIn, find, match, partly } = PK.loginForm;
  const { extraFilled, fillExtra, forgetExtra, isFillingExtra, readExtra, undoExtra } = PK.extraField;

  const HOST = location.hostname.toLowerCase();
  const ORIGIN = location.origin;
  if (!HOST || !/^https?:$/.test(location.protocol)) return;
  // 不能在私密視窗用的瀏覽器，私密分頁裡什麼都不做：不填入、不問要不要儲存。見 platform.js 的 privateWindows
  if (PK.platform.privateBlocked(PK.platform.inPrivateContext())) return;
  // sandbox 頁面（網站放使用者上傳內容的地方常這樣設）的來源是 null，跟網站本身不算同一個來源，什麼都不做
  if (self.origin === 'null') return;

  const TAG = '[密碼小管家]'; // i18n-ignore：console 訊息的前綴，給開發者看的
  const IS_TOP = window.top === window;

  // 擴充功能重新載入或更新後，舊頁面裡的這支腳本再叫 chrome.i18n 會丟例外，但網頁上的卡片、清單和計時器還在跑，所以文字先取好放著。
  // 管理頁換了語言時，loadChosenLanguage() 會用新的語言重取一次。
  // 要放網頁文字或錯誤訊息的，先把 $1 原樣留著，顯示時再用 formatText() 換成實際的值。
  function buildText() {
    return {
      errExtReloaded: t('cs_err_ext_reloaded'),
      errNoResponse: t('cs_err_no_response'),
      extName: t('ext_name'),
      save: t('cs_save'),
      cancel: t('cs_cancel'),

      bannerSaveTitle: t('cs_banner_save_title'),
      bannerUpdateTitle: t('cs_banner_update_title'),
      bannerUpdateExtraTitle: t('cs_banner_update_extra_title'),
      bannerSaveExtraTitle: t('cs_banner_save_extra_title'),
      bannerExtraTitle: t('cs_banner_extra_title'),
      bannerFormTitle: t('cs_banner_form_title'),
      bannerAlso: t('cs_banner_also', '$1'),
      otherField: t('cs_other_field'),
      formSaved: t('cs_form_saved'),
      formChanged: t('cs_form_changed'),
      wrongFill: t('cs_wrong_fill'),
      labelsTitle: t('cs_labels_title'),
      labelsHint: t('cs_labels_hint'),
      labelsSave: t('cs_labels_save'),
      labelsTyped: t('cs_labels_typed'),
      labelsNone: t('cs_labels_none'),
      labelsSaved: t('cs_labels_saved'),
      bannerUsername: t('cs_banner_username'),
      bannerPassword: t('cs_banner_password'),
      bannerShow: t('cs_banner_show'),
      bannerHide: t('cs_banner_hide'),
      bannerNever: t('cs_banner_never'),
      bannerNo: t('cs_banner_no'),
      bannerUpdate: t('cs_banner_update'),
      bannerNeverDone: t('cs_banner_never_done', '$1'),
      bannerEdit: t('cs_banner_edit'),
      bannerPasswordKept: t('cs_banner_password_kept'),
      saveFailed: t('cs_save_failed', '$1'),
      passwordUpdated: t('cs_password_updated'),
      passwordSaved: t('cs_password_saved'),
      extraSaved: t('cs_extra_saved'),

      generateFailed: t('cs_generate_failed', '$1'),
      generateNoField: t('cs_generate_no_field'),
      generateTooLong: t('cs_generate_too_long', '$1'),
      generateFilledCopied: t('cs_generate_filled_copied'),
      generateFilled: t('cs_generate_filled'),

      dropdownLocked: t('cs_dropdown_locked'),
      dropdownChooseAccount: t('cs_dropdown_choose_account', t('ext_name')),
      dropdownGenerate: t('cs_dropdown_generate'),
      dropdownGenerateHint: t('cs_dropdown_generate_hint'),
      dropdownGenerateShort: t('cs_dropdown_generate_short'),
      dropdownGenerateShortHint: t('cs_dropdown_generate_short_hint', '$1'),
      dropdownLimitMax: t('cs_dropdown_limit_max', '$1'),
      dropdownLimitMaxPlain: t('cs_dropdown_limit_max_plain', '$1'),
      dropdownLimitPlain: t('cs_dropdown_limit_plain'),
      dropdownNoUsername: t('cs_dropdown_no_username'),
      uiBlocked: t('cs_ui_blocked'),
      confirmInsecure: t('cs_confirm_insecure'),
      confirmFrame: t('cs_confirm_frame', '$1'),
      confirmFrameUnknown: t('cs_confirm_frame_unknown'),
      confirmFill: t('cs_confirm_fill'),
      fillInsecure: t('cs_fill_insecure'),

      clickCooldown: t('cs_click_cooldown'),
      clickAfterLogout: t('cs_click_after_logout'),
      clickMissedStop: t('cs_click_missed_stop', '$1'),
      clickButtonFallback: t('cs_click_button_fallback'),
      clickDone: t('cs_click_done', '$1'),
      clickNotFound: t('cs_click_not_found'),
      clickEmptyField: t('cs_click_empty_field'),

      pickHint: t('cs_pick_hint'),
      pickUntrustedFrame: t('cs_pick_untrusted_frame'),
      pickCardFailed: t('cs_pick_card_failed', '$1'),
      pickTitle: t('cs_pick_title'),
      pickButton: t('cs_pick_button'),
      pickNoText: t('cs_pick_no_text'),
      pickWhen: t('cs_pick_when'),
      pickNoteNoAccount: t('cs_pick_note_no_account'),
      pickNoteAutofillOff: t('cs_pick_note_autofill_off'),
      pickAfterFill: t('cs_pick_after_fill'),
      pickOnLoad: t('cs_pick_on_load'),
      pickSaved: t('cs_pick_saved'),

      fillNoFields: t('cs_fill_no_fields'),
      fillFailed: t('cs_fill_failed'),
    };
  }

  let TEXT = buildText();

  // 用函式當替換值，網頁文字裡有 $& 這種寫法時才不會被當成特殊符號
  function formatText(template, value) {
    return template.replace(/\$1/g, () => value);
  }

  // ---- 跟背景程式溝通 ----

  function send(msg) {
    return new Promise((resolve) => {
      // 擴充功能重新載入後，舊頁面裡的這支腳本就變孤兒，chrome.runtime.id 會是 undefined，叫了會丟例外。
      let alive = false;
      try {
        alive = !!(chrome.runtime && chrome.runtime.id);
      } catch {
        alive = false;
      }
      if (!alive) return resolve({ ok: false, error: TEXT.errExtReloaded });
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
          resolve(res || { ok: false, error: TEXT.errNoResponse });
        });
      } catch (err) {
        resolve({ ok: false, error: String(err) });
      }
    });
  }

  // ---- 管理頁選的介面語言和色系 ----

  // 選「跟著系統」時，系統切換深淺色，網頁上的畫面也跟著換。先照系統畫，問到使用者選的再換。
  let themeChoice = 'system';
  const applyTheme = () => setTheme(PK.theme.resolveTheme(themeChoice));
  applyTheme();
  PK.theme.onSystemChange(() => {
    if (themeChoice === 'system') applyTheme();
  });

  let displayAsked = 0;

  // 存在 storage.local，網頁裡讀不到（見 key-store.js），所以問背景程式。
  // 已經畫在網頁上的卡片不會重寫文字，下一次出現的就是新語言。
  async function loadDisplay() {
    const asked = ++displayAsked;
    const res = await send({ type: 'display.current' });
    if (!res.ok) throw new Error(res.error);
    // 連續換兩次時，先問的可能比較晚回（要載入翻譯檔），只用最後問的那一次
    if (asked !== displayAsked) return;
    useLocale(res.data.locale, res.data.messages);
    TEXT = buildText();
    refreshShadowStyle();
    themeChoice = PK.theme.normalizeChoice(res.data.theme);
    applyTheme();
  }

  // 拿不到就先照瀏覽器的語言和系統的深淺色，畫面還是看得懂
  const followDisplay = () =>
    loadDisplay().catch((err) => console.warn(TAG, '問不到指定的語言和色系，先照瀏覽器和系統', err)); // i18n-ignore：給開發者看的

  followDisplay();

  // 外面每一層都跟自己同一個來源。來源不同時讀外層的 location 會丟例外。
  function sameOriginParents() {
    try {
      for (let w = window.parent; ; w = w.parent) {
        if (w.location.origin !== location.origin) return false;
        if (w === window.top) return true;
      }
    } catch {
      return false;
    }
  }

  // 內嵌在別人網站裡的 iframe 不自動填，避免惡意網頁偷偷把登入頁框進來騙密碼。
  // 同一個網站自己的 iframe 可以填。
  function frameIsTrusted() {
    if (IS_TOP) return true;
    const ancestors = location.ancestorOrigins;
    // Firefox 147 以前沒有 ancestorOrigins。外層跟自己同一個來源時讀得到外層的網址，讀不到就當成別的網站
    if (!ancestors) return sameOriginParents();
    if (ancestors.length === 0) return false;
    const mine = baseDomain(HOST);
    for (let i = 0; i < ancestors.length; i++) {
      let h;
      try {
        h = new URL(ancestors[i]).hostname.toLowerCase();
      } catch {
        return false;
      }
      if (baseDomain(h) !== mine) return false;
    }
    return true;
  }
  const TRUSTED = frameIsTrusted();

  // ---- 填值 ----

  // 使用者按登入那一刻記的帳密（見 typed-login.js）要先作廢才填。
  // 填的時候會發 input 事件，有些網頁收到就自己送出，那時要交出去的是剛填的。
  function fillField(field, value) {
    forgetPressed();
    setValue(field, value);
  }

  // 每個登入框最後填的是哪個帳號，值是帳號的 id
  const filledFrom = new WeakMap();

  // 填三欄以上的其他欄位。這個帳號沒記的那幾欄，拿掉前一個帳號填的
  function fillOthers(box, form, force) {
    let did = false;
    box.els.forEach((el, i) => {
      const field = form && form.fields[i];
      if (!el || el === box.user || el === box.pass) return;
      if (!field || field.fill !== 'value') {
        clearFilled(el);
        return;
      }
      // 跟密碼一樣，看不見的、原本遮起來現在卻沒遮的，不自動填
      if (!force && (!seenByUser(el) || (field.secret && el.type !== 'password'))) return;
      if (!canFill(el, force)) return;
      forgetPressed();
      fillSecret(el, field.value);
      did = true;
    });
    return did;
  }

  function fillGroup(box, entry, force) {
    const known = entry.form && withForm(box, [entry.form]);
    // 有兩個以上遮起來的欄位，又對不上記住的，不知道哪一欄才是密碼
    if (entry.form && !known && box.kind === 'signup') {
      if (force) toast(TEXT.formChanged);
      return false;
    }
    // 看不見的、原本遮起來現在卻沒遮的，跟其他欄位一樣不自動填
    const hideUser = known && known.user && !force && (!seenByUser(known.user) || (entry.form.hideUsername && known.user.type !== 'password'));
    const group = known ? { ...known, user: hideUser ? null : known.user } : box;
    let did = known ? fillOthers(known, entry.form, force) : box.els ? fillOthers(box, null, force) : false;
    if (group.user && entry.username && canFill(group.user, force)) {
      fillField(group.user, entry.username);
      did = true;
    }
    if (group.pass && entry.password && canFill(group.pass, force)) {
      fillField(group.pass, entry.password);
      did = true;
    }
    if (group.pass && group.pass.value === entry.password) {
      const before = lockCount;
      if (entry.extra) fillExtra(group, entry.extra, { force, allowed: () => before === lockCount }).catch((err) => console.warn(TAG, err));
      else undoExtra(group.container);
    }
    if (did && entry.id) {
      filledFrom.set(box.container, entry.id);
      send({ type: 'entries.touch', id: entry.id });
    }
    return did;
  }

  // ---- 讀取這個網站的帳號（短暫快取，避免每次 focus 都去問背景程式）----

  let cache = null;
  // 收到 locked 就加一。等背景程式回覆的中間鎖上了，回來的帳密不能用，也不能存進 cache
  let lockCount = 0;
  // 這個網站的帳號記住的登入框，getEntries() 問到時更新。null 是還沒問過
  let savedForms = null;
  async function getEntries(fresh) {
    if (!fresh && cache && Date.now() - cache.at < 5000) return cache;
    const before = lockCount;
    const res = await send({ type: 'entries.forHost', host: HOST });
    if (before !== lockCount) return { entries: [], autoFillEntry: null, autoFill: false, autoSubmit: false, locked: true };
    if (!res.ok) {
      console.warn(TAG, res.error);
      savedForms = savedForms || [];
      return { entries: [], autoFillEntry: null, autoFill: false, autoSubmit: false, locked: false };
    }
    // res.data：entries、autoFillEntry、autoFill、autoSubmit、lastForm、locked
    cache = { at: Date.now(), ...res.data };
    savedForms = cache.entries.filter((e) => e.form).map((e) => e.form);
    return cache;
  }

  // 登入框跟記住的（見 login-form.js）對得上，就照記住的認帳號欄和密碼欄。對不上回傳 null。
  // 只記哪一欄是哪一個元素，不記內容
  function withForm(g, forms) {
    if (!g.pass) return null;
    const inputs = fieldsIn(g.container);
    if (inputs.length < FORM_FIELDS_MIN) return null;
    const fields = inputs.map((el) => describe(el));
    for (const form of forms) {
      const at = match(form, fields);
      if (!at) continue;
      const els = at.map((i) => inputs[i] || null);
      const [user, pass] = ['user', 'pass'].map((fill) => els[form.fields.findIndex((f) => f.fill === fill)] || null);
      const blank = els.filter((el, i) => el && form.fields[i].fill === 'none' && !form.fields[i].wait);
      return { ...g, kind: 'login', user, pass, passList: [pass], els, blank };
    }
    return null;
  }

  const findGroups = () => detectGroups().map((g) => withForm(g, savedForms || []) || g);

  // 有三欄以上的登入框，要先問過這個網站記住的，才分得出是登入還是註冊。回傳有沒有問，問過要重找
  async function knowForms(found) {
    if (savedForms || !found.some((g) => g.pass && fieldsIn(g.container).length >= FORM_FIELDS_MIN)) return false;
    await getEntries();
    return true;
  }

  // ---- 擋點擊劫持（clickjacking）----

  // 清單、卡片剛出現的這段時間不收點擊。網頁可能趁使用者正要點別的東西時，把清單叫到滑鼠底下。
  const ARM_MS = 500;

  // 使用者在小管家的畫面上按了東西：真人按的、畫面出現夠久、而且當下看得見，才照做。
  // 看不見時收掉畫面、跳提示。box 是那塊畫面，onHidden 收掉它。
  // 會填帳密的清單還要給 seen（watchSeen 的結果）：點下去之前也要一直看得見，不能剛剛還被蓋住。
  function userMeant(e, box, shownAt, onHidden, seen = null) {
    if (!e.isTrusted) return false;
    if (Date.now() - shownAt < ARM_MS) return false;
    // 鍵盤按 Enter、空白鍵觸發的 click，detail 是 0，沒有滑鼠位置
    const point = e.type === 'click' && e.detail > 0 ? { x: e.clientX, y: e.clientY } : null;
    const verdict = seen ? seen.verdict() : 'seen';
    if (verdict === 'early') return false;
    if (verdict === 'seen' && !hiddenFromUser(box, point)) return true;
    onHidden();
    toast(TEXT.uiBlocked);
    return false;
  }

  // ---- 「要儲存嗎？」卡片 ----

  let bannerEl = null;
  let bannerTimer = null;
  // 橫條上是哪一組，同一組不重畫
  let bannerFor = '';

  function closeBanner() {
    if (bannerEl) bannerEl.remove();
    bannerEl = null;
    bannerFor = '';
    clearTimeout(bannerTimer);
    clearPickBox();
  }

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
  function showSaveBanner({ pending, mode, existingId, existingUsername, withExtra, withForm, onlyExtra, also, hideUsername }) {
    const root = ui();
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
      cache = null;
      savedForms = null;
      closeBanner();
      const updated = !onlyExtra ? TEXT.passwordUpdated : withForm ? TEXT.formSaved : TEXT.extraSaved;
      toast(res.data.action === 'updated' ? updated : TEXT.passwordSaved);
    });

    root.appendChild(box);
    bannerEl = box;
    // 橫條消失時，背景程式暫存的帳密也剛好過期
    bannerTimer = setTimeout(closeBanner, PENDING_TTL_MS);
  }

  // loaded 是網頁剛載好時問的。同一頁裡換畫面時不傳，那時舊的登入框可能只是還沒收掉
  async function askToSave(loaded = false) {
    const before = lockCount;
    const res = await send({ type: 'pending.get' });
    // 等回覆的中間鎖上了，回來的密碼不能顯示
    if (before !== lockCount) return;
    if (!res.ok || !res.data || !res.data.pending) return;
    const p = res.data.pending;
    // 送出後又回到同一頁、登入表單還在，或到了別頁又看到同一個登入框，多半是密碼打錯被退回來，先不問。
    // 暫存的帳密留著，改對之後跳到別頁才問。
    // 副作用：登入成功後，同一個登入框還留在畫面上的網站會變成不問，那種網站要用小視窗手動新增。
    const samePage = p.submitUrl && p.submitUrl === location.origin + location.pathname;
    // 三欄以上的還沒記住之前會被認成註冊，要看是不是剛送出的那一個
    if (res.data.manyFields) await knowForms(findGroups());
    if (before !== lockCount) return;
    const isLogin = (g) => g.kind === 'login' || (res.data.manyFields && formKey(g) === p.form);
    const found = findGroups();
    const stillThere = samePage && !(boxCount(found) < p.boxes);
    const failed = (g) => isLogin(g) && !isCodeStep(g, p.form) && (stillThere || (loaded && formKey(g) === p.form && seenByUser(g.pass)));
    if (found.some(failed)) return;
    // 重畫的話「儲存」要重新等一下才按得下去，在「修改內容」改到一半的也會不見
    const asking = JSON.stringify([res.data.mode, p.host, p.origin, p.username, p.password, res.data.withExtra, res.data.withForm]);
    if (bannerFor === asking) return;
    showSaveBanner(res.data);
    bannerFor = asking;
  }

  // ---- 帳號清單（點欄位時跳出）----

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

  // 清單開著時盯著 html、body 和小管家的外框，樣式一被改就重新檢查清單還看不看得見，看不見就收掉。
  // 只改樣式表（例如加一個 <style>）不會觸發這裡，靠點下去時 userMeant() 的檢查擋。
  function watchDropdown() {
    dropdownWatch = new MutationObserver(() => {
      if (dropdown && hiddenFromUser(dropdown.el, null)) closeDropdown();
    });
    const options = { attributes: true, attributeFilter: ['style', 'class', 'hidden'] };
    for (const node of [document.documentElement, document.body, PK.contentUi.host()]) if (node) dropdownWatch.observe(node, options);
  }

  // 註冊、改密碼的表單，清單裡要給「產生強密碼」，送出後跳到登入頁也要問要不要儲存
  function isNewPasswordGroup(g) {
    // 對得上記住的登入框，一定是登入
    if (g.els) return hasGenerated(g);
    return g.kind === 'signup' || (!!g.pass && (hasGenerated(g) || setsNewPassword(g)));
  }

  // 填過小管家產生的密碼的欄位
  const generatedFields = new WeakSet();

  // 產生的密碼還在欄位裡，沒有被改掉。沒有人記得住，所以就算頁面看起來像登入頁，也當成在設新密碼
  function hasGenerated(g) {
    return g.passList.some((p) => generatedFields.has(p) && p.value !== '' && canFill(p, false));
  }

  // 「新密碼」和「確認密碼」欄。改密碼表單的「目前密碼」欄不算，產生的密碼不能填進去
  function newPasswordFields(group) {
    const marked = group.passList.filter(marksNew);
    if (marked.length) return marked;
    // 沒標 autocomplete 的話：三欄以上是「目前、新、確認」，取最後兩欄；兩欄以下全填
    return group.passList.length >= 3 ? group.passList.slice(-2) : group.passList;
  }

  function fillGenerated(group, password) {
    const fields = newPasswordFields(group);
    for (const p of fields) {
      fillField(p, password);
      generatedFields.add(p);
    }
    return fields.length > 0;
  }

  async function generateInto(group, { short = false } = {}) {
    // 選的時候重看一次。有些網站等游標進了欄位才顯示說明，開清單的時候還沒有
    const limits = limitsFor(newPasswordFields(group), group.container);
    const res = await send({ type: 'password.generate', limits: short ? shorter(limits) : limits });
    if (!res.ok) {
      toast(formatText(TEXT.generateFailed, res.error));
      return;
    }
    if (!fillGenerated(group, res.data.password)) {
      toast(TEXT.generateNoField);
      return;
    }
    // 順便複製一份，表單填不進去時還可以貼
    let copied = false;
    try {
      await navigator.clipboard.writeText(res.data.password);
      copied = true;
    } catch {
      copied = false;
    }
    // 設了自動清除剪貼簿的話，背景程式到時間會清掉
    if (copied) send({ type: 'clipboard.copied', text: res.data.password });
    toast(copied ? TEXT.generateFilledCopied : TEXT.generateFilled);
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
      fillGroup(group, entry, true);
      return;
    }
    showList(
      anchor,
      question,
      [
        { label: TEXT.confirmFill, onPick: () => fillGroup(group, entry, true) },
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
    const id = filledFrom.get(group.container);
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
        cache = null;
        savedForms = null;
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
    const limits = limitsFor(newPasswordFields(group), group.container);
    const length = shorter(limits).max;
    const choices = [{ className: 'gen', label: TEXT.dropdownGenerate, hint: limitsHint(limits), onPick: () => generateInto(group) }];
    // 網站的限制已經這麼短、又不收符號，兩項會產生一樣的
    if (limits.max !== length || limits.symbols !== '') {
      choices.push({ className: 'gen', label: TEXT.dropdownGenerateShort, hint: formatText(TEXT.dropdownGenerateShortHint, length), onPick: () => generateInto(group, { short: true }) });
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

  // ---- 帳號欄位右邊的小鎖頭：游標在欄位裡、這個網站有存帳號時出現 ----
  // 只是提示，pointer-events: none 讓點擊直接落在欄位上，網頁上不會多一個能被騙點的按鈕。
  // 密碼欄不放：很多網站在密碼欄右邊有自己的「顯示密碼」圖示，會疊在一起。

  let fieldIcon = null;

  function hideFieldIcon() {
    if (fieldIcon) fieldIcon.el.remove();
    fieldIcon = null;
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

  // 使用者打了幾次字，用來看等帳號的中間有沒有開始打
  let typedCount = 0;

  async function onFieldFocus(field, seen) {
    // 正在調整每一欄填什麼，清單會蓋住標籤
    if (PK.fieldLabels.isOpen()) return;
    const before = typedCount;
    const { entries, locked } = await getEntries();
    if (document.activeElement !== field || PK.fieldLabels.isOpen() || before !== typedCount) return;
    // 掛事件的時候可能還不知道這個網站記住的登入框
    const group = withForm(seen, savedForms || []) || seen;
    const newPassword = isNewPasswordGroup(group);
    // 掛事件的時候還不知道是一次性密碼欄，或是同一個欄位後來才換成一次性密碼欄
    if (isCodeField(field)) return;
    if (locked) {
      showFieldIcon(field);
      showLockedHint(field);
      return;
    }
    if (!newPassword && !entries.length) return;
    showFieldIcon(field);
    showDropdown(field, group, entries, newPassword);
  }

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

  // ---- 攔截登入動作 ----

  let groups = [];
  // 隔這麼近又要交同一組帳密，就不重送
  const RESEND_GAP_MS = 1500;
  let lastSent = { key: '', at: 0, signup: false, form: '' };
  let watchTimer = null;

  // 帳密在物件裡，capture() 的計時器也拿著同一個物件，所以清裡面的，不換一個新的
  function forgetSent() {
    Object.assign(lastSent, { key: '', at: 0, signup: false, form: '' });
  }

  function groupContaining(node) {
    if (!(node instanceof Node)) return null;
    return groups.find((g) => g.container === node || g.container.contains(node)) || null;
  }

  function readPassword(g) {
    if (g.passList.length >= 2) {
      // 註冊或改密碼表單：最後兩欄一樣就是新密碼，不然取第一欄
      const values = g.passList.map((p) => p.value);
      const [a, b] = values.slice(-2);
      return a && a === b ? a : values[0];
    }
    return g.pass ? g.pass.value : '';
  }

  function readGroup(g) {
    const values = readValues(g);
    return { username: g.user ? g.user.value.trim() : '', password: readPassword(g), extra: readExtra(g.container, g.user), ...(values ? { values } : {}) };
  }

  // 三欄以上的，每一欄現在的內容。只有兩欄的回傳 null
  function readValues(g) {
    const inputs = g.pass ? fieldsIn(g.container) : [];
    if (inputs.length < FORM_FIELDS_MIN) return null;
    return new Map(inputs.map((input) => [input, isPasswordField(input) ? input.value : input.value.trim()]));
  }

  // 三欄以上的登入，每一欄是什麼。不是的話回傳 null，照只有帳號和密碼的方式
  function readManyFields(g, { values, extra }) {
    if (!values || hasGenerated(g) || g.passList.some(marksNew)) return null;
    // 選單的答案另外記
    const inputs = [...values.keys()].filter((input) => !extra || (input.name || input.id) !== extra.field);
    const fields = inputs.map((input) => describe(input, values.get(input)));
    // 只有一個密碼欄的註冊頁也常常有好幾欄
    if (fields.filter((f) => f.secret).length < 2 && wasNewPassword(g)) return null;
    return assign(fields, inputs.indexOf(g.user));
  }

  // 有選單答案要填的，先記下填好的帳密，沒有就是 null。
  // 等答案欄出現要一點時間，這段時間使用者改過帳號密碼的話，就不替使用者按
  const filledBeforeAnswer = (g) => (g && isFillingExtra(g.container) ? readGroup(g) : null);

  function editedSince(filled, g) {
    if (!filled) return false;
    const { username, password } = readGroup(g);
    return username !== filled.username || password !== filled.password;
  }

  // 要交給背景程式的帳密：按下去那一刻記的和現在的，照 typed-login.js 的規則挑
  function valuesOf(g) {
    return valuesFor(g.container, readGroup(g));
  }

  // 真人按的時候記，小管家自己按之前也記。網頁自己點的不記，點之前可能已經把密碼換掉了
  function rememberPressed(button) {
    remember(new Map(groups.map((g) => [g.container, readGroup(g)])), button);
  }

  // 按的東西不在任何登入框裡時，當作是按給打了密碼的那個
  function typedGroup() {
    return groups.find((g) => valuesOf(g).password) || null;
  }

  // 跟按的東西對應的登入欄位在哪個表單，不在表單裡就是 null
  function loginFormOf(node) {
    const g = groupContaining(node) || typedGroup();
    const field = g && (g.pass || g.user);
    return field ? field.form : null;
  }

  // 按下去那一刻，各個登入框是不是在設新密碼。
  // 很多網站一按，按鈕就變成「處理中」，等到要記帳密的時候已經看不出是註冊
  const pressed = { at: 0, kinds: new WeakMap() };
  // 跟 typed-login.js 記帳密的時間一樣長，有些網站按了之後要等驗證碼才送出
  const PRESSED_MS = 30000;

  // 還沒打密碼的不用看，不會送出去。使用者每按一下網頁都會跑這裡，不能太慢
  function notePressed() {
    const typed = groups.filter((g) => readPassword(g));
    Object.assign(pressed, { at: Date.now(), kinds: new WeakMap(typed.map((g) => [g.container, isNewPasswordGroup(g)])) });
  }

  function wasNewPassword(g) {
    if (hasGenerated(g)) return true;
    const justPressed = Date.now() - pressed.at < PRESSED_MS;
    return justPressed && pressed.kinds.has(g.container) ? pressed.kinds.get(g.container) : isNewPasswordGroup(g);
  }

  function capture(g) {
    if (!g) return;
    // 沒人碰過的 iframe（例如廣告）不會有人在裡面登入，是網頁自己用程式送的，不能換掉使用者剛登入的那組
    if (!IS_TOP && !navigator.userActivation.hasBeenActive) return;
    const typed = valuesOf(g);
    const many = readManyFields(g, typed);
    const { username, password } = many || typed;
    if (!password && !(g.kind === 'useronly' && username)) return;
    const key = [username, password, ...(many ? many.fields.map((f) => f.value || '') : [])].join('\u0000');
    if (lastSent.key === key && Date.now() - lastSent.at < RESEND_GAP_MS) return;
    const signup = !many && wasNewPassword(g);
    const sent = { key, at: Date.now(), signup, form: formKey(g) };
    lastSent = sent;
    // 接下來可能原地換成打一次性密碼的畫面，要重新問背景程式才知道剛登入過
    cache = null;
    // 之後用不到了，帳密不要一直留在網頁的記憶體。signup 留著，leaveLogin() 要看
    setTimeout(() => {
      sent.key = '';
    }, RESEND_GAP_MS);
    send({
      type: 'pending.set',
      host: HOST,
      origin: ORIGIN,
      username,
      password: password || null,
      submitUrl: location.origin + location.pathname,
      signup,
      form: password ? formKey(g) : null,
      boxes: password ? Math.min(boxCount(groups), boxesAtFirst) : null,
      afterLogin: !g.user && afterLogin.has(g.pass),
      extra: password && !signup ? typed.extra : null,
      fields: many && { fields: many.fields },
    }).then((res) => {
      if (!res.ok) {
        console.warn(TAG, res.error);
        return;
      }
      if (password) watchForLoginResult(g);
    });
  }

  // 登入可能會跳頁，也可能是 SPA 原地換畫面。跳頁的話新頁面載入時會去問背景程式；
  // 沒跳頁就在這裡盯著：網址變了或密碼欄消失，就當作登入成功，跳儲存提示。
  function watchForLoginResult(g) {
    const startUrl = location.href;
    const startedAt = Date.now();
    clearInterval(watchTimer);
    watchTimer = setInterval(() => {
      const gone = !g.pass || !isUsable(g.pass);
      const moved = location.href !== startUrl;
      if (gone || moved) {
        clearInterval(watchTimer);
        if (IS_TOP) askToSave();
        else send({ type: 'pending.ready' });
        return;
      }
      if (Date.now() - startedAt > 10000) clearInterval(watchTimer);
    }, 500);
  }

  // 看得到幾個登入框，用來分辨登入成功還是失敗：首頁有兩個登入框時，成功後另一個還在，數量會變少
  const boxCount = (found) => found.filter((g) => g.pass && seenByUser(g.pass)).length;

  // 使用者動手之前看得到幾個。按了才彈出來的不算，不然登入失敗、彈出的關掉了，數量也會變少
  let boxesAtFirst = 0;
  let touched = false;
  for (const name of ['pointerdown', 'keydown']) {
    document.addEventListener(
      name,
      (e) => {
        if (e.isTrusted) touched = true;
      },
      { capture: true, passive: true }
    );
  }

  function noteBoxesAtFirst() {
    if (!touched) boxesAtFirst = Math.max(boxesAtFirst, boxCount(groups));
  }

  // 使用者不登入了。登入框還看得到，剛才那次多半沒有登入成功，叫背景程式丟掉從這一頁送出的那組。
  // 註冊、改密碼的不丟：成功後表單常常留在原地，旁邊也可能另外有登入框，到下一頁還是要問，所以也繼續盯著有沒有換頁。
  function leaveLogin() {
    if (lastSent.signup) return;
    const found = findGroups();
    const boxes = found.filter((g) => (g.kind === 'login' || (g.pass && formKey(g) === lastSent.form)) && seenByUser(g.pass));
    if (!boxes.length) return;
    clearInterval(watchTimer);
    // 網站晚一點還是可能送出剛才那組，那時要重新交給背景程式，不能當成剛交過的跳過
    forgetSent();
    // 兩段式登入的第二步沒有帳號欄，帳號是第一步記的。只丟密碼，使用者回來重打時才接得起來
    const keepUsername = boxes.every((g) => !g.user);
    send({ type: 'pending.clear', page: location.origin + location.pathname, forms: boxes.map(formKey), boxes: boxCount(found), keepUsername }).then((res) => {
      if (!res.ok) console.warn(TAG, res.error);
    });
  }

  // 真人剛點的、點的時候不記的那顆按鈕，等 submit 事件來了才記
  let skippedPress = null;

  document.addEventListener(
    'submit',
    (e) => {
      // 送出別的表單（換語言、搜尋）不是登入。密碼欄不在任何表單裡時看不出是哪個，照樣算
      const g = groupContaining(e.target) || groups.find((x) => x.pass && !x.pass.form && valuesOf(x).password);
      if (!g) return;
      // 「忘記密碼」「取消」也可能是送出按鈕，那不是登入
      if (e.submitter && !submitCounts(e.submitter, wasNewPassword(g))) return;
      // 真人剛點的「重設」「忘記密碼」這類按鈕，點的時候沒記，送出才算登入，這時才記。
      // 不然會交出更早按「產生密碼」記的值。網頁自己用程式按的不記，那時密碼欄可能已經被網頁換掉
      if (e.submitter && e.submitter.contains(skippedPress)) rememberPressed(e.submitter);
      skippedPress = null;
      capture(g);
    },
    true
  );

  document.addEventListener(
    'click',
    (e) => {
      skippedPress = null;
      if (!groups.length || !(e.target instanceof Element)) return;
      // 網頁自己點的不記，那時按鈕的字可能已經換掉了
      if (e.isTrusted) notePressed();
      const press = pressKind(e.target, loginFormOf);
      if (e.isTrusted && (!press || press.kind === 'leave')) skippedPress = e.target;
      if (!press) return;
      // 有些網站登入成功後用程式點連結換頁，不是使用者要離開，照樣當成登入
      if (press.kind === 'leave' && e.isTrusted) {
        // 按著 Ctrl、Shift、Meta 點的連結開在別的分頁或視窗，使用者還在登入頁
        if (!e.ctrlKey && !e.shiftKey && !e.metaKey) leaveLogin();
        return;
      }
      if (e.isTrusted) rememberPressed(press.node);
      // 按鈕可能馬上被網頁拿掉，要先找好是哪個登入框的
      const g = groupContaining(press.node);
      // 等網頁自己的 click handler 跑完再讀值，有些網站會在 click 時才把值組好
      setTimeout(() => capture(g || typedGroup()), 0);
    },
    true
  );

  // 有些網頁一按下滑鼠、或游標一離開密碼欄就把密碼換掉，等到點擊才記會來不及
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!e.isTrusted || !groups.length || !(e.target instanceof Element)) return;
      const press = pressKind(e.target, loginFormOf);
      if (press && press.kind === 'login') rememberPressed(press.node);
    },
    true
  );

  // 又打了帳號或密碼，按下去那一刻記的就過時了。
  // 只作廢打字的那一欄：帳號打錯時只會改帳號，密碼欄裡這時可能是網頁換掉後的字串。
  // 在別的欄位打字不算：有些網站按了登入才要驗證碼，打完才把密碼換掉送出。
  document.addEventListener(
    'input',
    (e) => {
      if (!e.isTrusted) return;
      typedCount++;
      // 自己打字就是不從清單選。不收的話，清單蓋住下面的欄位和登入按鈕，點下去會點到清單，換掉剛打的字
      if (dropdown && e.target === dropdown.anchor) closeDropdown();
      const g = groupForField(e.target);
      const box = groupContaining(e.target);
      if (g) forgetField(g.container, e.target === g.user ? 'username' : 'password', e.target);
      else if (box && box.els) forgetValue(box.container, e.target);
      else if (isPasswordField(e.target)) forgetPressed();
      else if (box) forgetValue(box.container, e.target);
    },
    true
  );

  function groupForField(node) {
    return groups.find((x) => x.user === node || x.pass === node || x.passList.includes(node)) || null;
  }

  // 登入框裡帳號、密碼以外的輸入欄位，例如驗證碼。按鈕不算，在按鈕上按 Enter 會另外收到點擊
  function isOtherLoginInput(node) {
    return !!groupContaining(node) && node.matches('input:not([type=button], [type=submit], [type=reset], [type=image])');
  }

  // 清單打開時：上下鍵選、Enter 填、Esc 關。沒打開時在欄位按下鍵會打開。
  // 用 capture 搶在網頁前面處理，不然 Enter 會先把表單送出去。
  // 清單只聽真人按的鍵，網頁自己送的按鍵不理，不然網頁可以替使用者從清單選帳號。
  document.addEventListener(
    'keydown',
    (e) => {
      if (dropdown) {
        if (!e.isTrusted) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          setHighlight(dropdown.index < 0 && e.key === 'ArrowUp' ? -1 : dropdown.index + (e.key === 'ArrowDown' ? 1 : -1));
          showHighlighted();
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.key === 'Enter' && dropdown.index >= 0) {
          activateHighlighted(e);
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.key === 'Escape') {
          closeDropdown();
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.key === 'Tab') closeDropdown();
      } else if (e.key === 'ArrowDown' && e.isTrusted) {
        const g = groupForField(e.target);
        if (g) {
          onFieldFocus(e.target, g);
          e.preventDefault();
          return;
        }
      }
      if (e.key === 'Enter') {
        const g = groupForField(e.target);
        // 在驗證碼欄按 Enter 時只先記，網頁送出或點登入按鈕時才交給背景程式
        if (e.isTrusted && (g || isOtherLoginInput(e.target))) rememberPressed();
        if (g) capture(g);
      }
    },
    true
  );

  // 瀏覽器會把閒置的背景程式關掉。登入頁一有動作就叫醒它，按登入時才送得到帳密。
  // 送失敗不印警告：擴充功能更新後，舊網頁裡的這支程式會一直失敗。
  const WAKE_GAP_MS = 10 * 1000;
  const KEEP_AWAKE_MS = 20 * 1000;
  const KEEP_AWAKE_FOR_MS = 5 * 60 * 1000;
  let lastWakeAt = 0;
  let lastTypedAt = 0;
  let keepAwakeTimer = null;

  function wakeBackground() {
    lastWakeAt = Date.now();
    send({ type: 'ping' });
  }

  function keepAwakeWhileTyping() {
    lastTypedAt = Date.now();
    if (keepAwakeTimer) return;
    keepAwakeTimer = setInterval(() => {
      if (Date.now() - lastTypedAt > KEEP_AWAKE_FOR_MS) stopKeepAwake();
      else wakeBackground();
    }, KEEP_AWAKE_MS);
  }

  // 之後再打字會重新開始
  function stopKeepAwake() {
    clearInterval(keepAwakeTimer);
    keepAwakeTimer = null;
  }

  // 網頁常在這三種動作之後清空或換掉密碼欄，要先記下裡面有沒有字，見 fields.js 的 notePassword()
  const NOTE_BEFORE = ['input', 'keydown', 'pointerdown'];

  for (const name of [...NOTE_BEFORE, 'focusin', 'pointermove']) {
    document.addEventListener(
      name,
      (e) => {
        if (!e.isTrusted || groups.length === 0) return;
        if (NOTE_BEFORE.includes(name)) for (const g of groups) g.passList.forEach(notePassword);
        if (name === 'input' && groupForField(e.target)) keepAwakeWhileTyping();
        if (Date.now() - lastWakeAt >= WAKE_GAP_MS) wakeBackground();
      },
      { capture: true, passive: true }
    );
  }

  // ---- 掃描頁面、掛事件、自動填入 ----

  const handled = new WeakSet();

  function attachHandlers(field, group) {
    handled.add(field);
    field.addEventListener('focus', () => onFieldFocus(field, group));
    field.addEventListener('click', () => {
      if (!dropdown) onFieldFocus(field, group);
    });
    field.addEventListener('blur', () => {
      if (fieldIcon && fieldIcon.field === field) hideFieldIcon();
    });
    field.addEventListener('blur', () => setTimeout(() => {
      // 馬上又點回來的，清單是新開的，不能收
      if (document.hasFocus() && document.activeElement === field) return;
      if (dropdown && dropdown.anchor === field && PK.contentUi.root() && !PK.contentUi.root().activeElement) closeDropdown();
    }, 150));
  }

  // 用帳號和密碼登入完，下一步只有一個密碼欄的。名稱看不出是一次性密碼，交給背景程式看打的字，見 pending.js 的 CODE_SHAPE
  const afterLogin = new WeakSet();
  // 判斷過的欄位，值是那時的 formKey。同一個欄位原地換了名稱，就要重新判斷
  const sorted = new WeakMap();

  // 只有一個欄位的登入框，可能是兩段式登入的其中一步，也可能是登入完要打一次性密碼，要問背景程式剛才送出的是哪個登入框。
  // 只在第一次看到時判斷：等簡訊等久了再問，背景程式已經忘記登入過。
  async function sortOutCodes() {
    const unsure = groups.filter((g) => g.kind !== 'signup' && !(g.user && g.pass) && sorted.get(g.pass || g.user) !== formKey(g));
    if (!unsure.length) return;
    for (const g of unsure) sorted.set(g.pass || g.user, formKey(g));
    const { lastForm = '' } = await getEntries();
    const hadUsername = lastForm !== '' && !lastForm.startsWith('\n');
    for (const g of unsure) {
      if (isCodeStep(g, lastForm)) markCodeStep(g);
      else if (g.pass && hadUsername) afterLogin.add(g.pass);
    }
    groups = findGroups();
  }

  async function scan() {
    // SPA 換頁不會重新載入這支腳本，要自己發現網址變了
    if (currentRoute() !== lastRoute) {
      lastRoute = currentRoute();
      clickRulesPromise = null;
      anyAutoClick = false;
      clickStopOrder = Infinity;
      boxesAtFirst = 0;
      touched = false;
      armPageClicks().catch((err) => console.warn(TAG, err));
    }
    groups = findGroups();
    noteBoxesAtFirst();
    if (await knowForms(groups)) groups = findGroups();
    const fresh = [];
    for (const g of groups) {
      // 確認密碼欄也要掛，點它才會跳「產生強密碼」。記住的登入框每一欄都掛
      const newFields = [g.user, ...g.passList, ...(g.els || [])].filter((f) => f && !handled.has(f));
      if (!newFields.length) continue;
      for (const f of newFields) attachHandlers(f, g);
      fresh.push(g);
    }
    await sortOutCodes();
    const toFill = fresh.filter((g) => !isCodeField(g.pass || g.user));
    if (toFill.length) await autofill(toFill);
  }

  let autoSubmitted = false;

  // 看不見的登入框先不自動填，隔一秒再看一次，最多看三次。有些登入框有淡入動畫，剛出現時是透明的。
  const HIDDEN_RETRY_MS = 1000;
  const HIDDEN_RETRIES = 3;
  const hiddenRetries = new WeakMap();

  function retryWhenSeen(g, field) {
    const n = hiddenRetries.get(field) || 0;
    if (n >= HIDDEN_RETRIES) return;
    hiddenRetries.set(field, n + 1);
    setTimeout(() => autofill([g]).catch((err) => console.warn(TAG, err)), HIDDEN_RETRY_MS);
  }

  async function autofill(targets) {
    const before = lockCount;
    const { autoFillEntry, autoFill, autoSubmit, locked } = await getEntries();
    if (locked || !autoFillEntry || !autoFill || !TRUSTED) return;
    const pageRules = (await getClickRules()).filter((r) => rulePathMatches(r.path, location.href));
    // 問規則的中間鎖上了，locked 的處理已經清過密碼欄，這裡再填就把清掉的填回去
    if (before !== lockCount) return;
    for (const g of targets) {
      // 網站改版，記住的欄位只認得出一部分
      if (g.pass && !g.els && autoFillEntry.form && partly(autoFillEntry.form, fieldsIn(g.container).map((el) => describe(el)))) toast(TEXT.formChanged);
      if (g.kind === 'signup') continue;
      // 切成明碼的密碼欄不自動填，存著的密碼不能自己顯示在畫面上。使用者從清單選的照樣填
      if (g.pass && g.pass.type !== 'password') continue;
      // 只有帳號欄的頁面，要網站明確標了 autocomplete="username" 才自動填，不然電子報的 email 欄也會被填
      if (g.kind === 'useronly' && !g.strong) continue;
      const keyField = g.pass || g.user;
      if (!keyField) continue;
      if (!seenByUser(keyField)) {
        retryWhenSeen(g, keyField);
        continue;
      }
      // 密碼欄看得見、帳號欄看不見時，只填密碼欄
      fillGroup(g.pass && g.user && !g.els && !seenByUser(g.user) ? { ...g, user: null } : g, autoFillEntry, false);
      const wanted = g.pass ? autoFillEntry.password : autoFillEntry.username;
      if (keyField.value !== wanted) continue;
      // 使用者選過這一頁要點哪顆按鈕，就點那顆，不用猜。「頁面一打開就點」的規則自己會點，這裡也不能再按一次。
      if (pageRules.length) {
        for (const rule of pageRules) if (rule.when === 'afterFill') armClick(rule, g.kind, g);
        continue;
      }
      // 設定裡勾了「這個網站自動填完就按登入」才按。一頁只按一次、只在最上層頁面、頁面上只有一個登入表單、而且值真的填進去了。
      // 同一頁還要打一次性密碼的，打好了由使用者自己按。
      // 按鈕寫註冊的不按，按下去等於替使用者同意條款。
      // 照記住的登入框填好之後還有空的，多半是圖形驗證碼，按了只會多錯一次。存的時候就空著的不算
      const left = g.els && hasEmptyField(g, g.blank);
      if (autoSubmit && IS_TOP && !autoSubmitted && groups.length === 1 && !hasEmptyCode(g) && !left && submitKind(g) !== 'signup') {
        autoSubmitted = true;
        const filled = filledBeforeAnswer(g);
        setTimeout(async () => {
          // 選單和答案沒填好就按，只會多錯一次
          if (!(await extraFilled(g.container)) || editedSince(filled, g)) return;
          // 頁面重新載入後 autoSubmitted 會歸零，密碼錯被退回來又會再按一次，所以要問背景程式
          if (await claimClick('autoSubmit:' + HOST + ':' + g.kind)) submitGroup(g);
        }, 400);
      }
    }
  }

  // 幫使用者按登入：先從表單的送出按鈕挑，沒有就從文字像「登入」的按鈕挑，一顆送出按鈕都沒有才直接送出表單
  function submitGroup(g) {
    rememberPressed();
    const buttons = Array.from(
      g.container.querySelectorAll('button, input[type=submit], input[type=button], input[type=image], [role=button]')
    ).filter(isUsable);
    const submits = buttons.filter(
      (b) => b.matches('button[type=submit], input[type=submit], input[type=image]') || (b.tagName === 'BUTTON' && !b.getAttribute('type'))
    );
    const btn =
      loginButton(submits) ||
      loginButton(buttons.filter((b) => AUTO_SUBMIT_WORDS.test((b.value || '') + ' ' + (b.textContent || '') + ' ' + (b.getAttribute('aria-label') || ''))));
    if (btn) {
      btn.click();
      return true;
    }
    // 送出按鈕只有註冊、忘記密碼這些，直接送出表單等於按了它們，留給使用者自己按
    if (submits.length) return false;
    const form = (g.pass || g.user) && (g.pass || g.user).form;
    if (form) {
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else form.submit();
      return true;
    }
    return false;
  }

  // ---- 自動點選：開頁面時等按鈕出現就點 ----

  const CLICK_WAIT_MS = 15000;
  const CLICK_TICK_MS = 300;

  let clickRulesPromise = null;
  // 這一頁等著點的規則，鍵是「規則 id:階段」。兩段式登入兩頁可能共用同一顆按鈕，所以階段要算進去。
  const armedClicks = new Map();
  let clickTimer = null;
  let clickBusy = false;
  let anyAutoClick = false;
  // 選「停止」的規則放棄之後，排在它後面的這一頁都不再點。換頁才重算。
  let clickStopOrder = Infinity;
  let lastRoute = currentRoute();

  // hash 開頭是 #/ 或 #! 的才是 SPA 的路由（/#/login），一般的 #段落 不算換頁
  function currentRoute() {
    const route = /^#[/!]/.test(location.hash) ? location.hash.split('?')[0] : '';
    return location.pathname + route;
  }

  function getClickRules() {
    if (!clickRulesPromise) {
      clickRulesPromise = send({ type: 'clickRules.forHost', host: HOST }).then((res) => {
        // order 是使用者排的順序，等著點的規則照這個一條一條來
        if (res.ok) return res.data.rules.map((rule, order) => ({ ...rule, order }));
        console.warn(TAG, res.error);
        return [];
      });
    }
    return clickRulesPromise;
  }

  async function armPageClicks() {
    if (!TRUSTED) return;
    for (const rule of await getClickRules()) {
      if (rule.when === 'onLoad' && rulePathMatches(rule.path, location.href)) armClick(rule, 'load', null);
    }
  }

  function armClick(rule, stage, group) {
    if (rule.order > clickStopOrder) return;
    const key = rule.id + ':' + stage;
    const armed = armedClicks.get(key);
    const filled = filledBeforeAnswer(group);
    // 網站重畫表單時會再填一次，換成新的欄位就好，等待時間不重算
    if (armed) {
      Object.assign(armed, { group, filled });
      return;
    }
    armedClicks.set(key, { key, rule, group, filled, armedAt: Date.now(), deadline: 0 });
    if (!clickTimer) clickTimer = setInterval(() => clickTick().catch((err) => console.warn(TAG, err)), CLICK_TICK_MS);
  }

  // 問背景程式這次可不可以點。背景程式的紀錄放在 storage.session，頁面重新載入也還在。
  // ruleId 讓背景程式用那條規則自己的間隔，沒帶就用共用的預設值。
  async function claimClick(key, ruleId) {
    const res = await send({ type: 'clickRules.claim', key, host: HOST, ruleId });
    if (!res.ok) {
      console.warn(TAG, res.error);
      return false;
    }
    if (res.data.allowed) return true;
    if (res.data.reason === 'cooldown') toast(TEXT.clickCooldown);
    else if (res.data.reason === 'logout') toast(TEXT.clickAfterLogout);
    return false;
  }

  // 剛點過的規則，按鈕多半已經不在了（點了頁面就換了），不用等滿 15 秒擋著後面的。
  // 只問一次，不跳提示：按鈕本來就不在畫面上，使用者不需要知道這條沒點。
  async function clickedJustNow(item) {
    if (item.askedGuard) return false;
    item.askedGuard = true;
    const res = await send({ type: 'clickRules.claim', key: item.key, host: HOST, ruleId: item.rule.id, peek: true });
    if (!res.ok) {
      console.warn(TAG, res.error);
      return false;
    }
    return !res.data.allowed;
  }

  // 這條等不到按鈕或不能點，放棄。選「停止」的話，排在後面的也一起收掉。
  function giveUpClick(item) {
    armedClicks.delete(item.key);
    if (item.rule.onMissing !== 'stop') return;
    clickStopOrder = Math.min(clickStopOrder, item.rule.order);
    const behind = [...armedClicks.values()].filter((other) => other.rule.order > item.rule.order);
    for (const other of behind) armedClicks.delete(other.key);
    if (behind.length) toast(formatText(TEXT.clickMissedStop, (item.rule.text || TEXT.clickButtonFallback).slice(0, 20)));
  }

  // 按鈕剛出現時，網頁的程式可能還沒綁好，太早點等於白點，防連點又會擋掉下一次，所以等頁面載完。
  // 有些頁面的圖片或廣告一直載不完，最多等 3 秒。
  function clickSettled(item, now) {
    const waited = now - item.armedAt;
    if (item.group) return waited >= 400;
    return waited >= 500 && (document.readyState === 'complete' || waited >= 3000);
  }

  function groupStillFilled(g) {
    const field = g.pass || g.user;
    return !!field && isUsable(field) && !!field.value;
  }

  // 表單裡還有空欄位（多半是驗證碼），帳密填好也送不過，點了只會多錯一次
  function hasEmptyField(g, ignore = []) {
    if (hasEmptyCode(g)) return true;
    return usableInputs(g.container).some(
      (x) => !ignore.includes(x) && (isTextInput(x) || isPasswordField(x)) && isUsable(x) && !x.value && !isSearch(x)
    );
  }

  function clickRuleTarget(rule, target) {
    anyAutoClick = true;
    // 「我同意」這種勾選框已經勾了就不要再點，再點會變成取消勾選
    const box = target instanceof HTMLLabelElement ? target.control : target;
    if (box instanceof HTMLInputElement && /^(checkbox|radio)$/.test(box.type) && box.checked) return;
    rememberPressed();
    fireClick(target);
    toast(formatText(TEXT.clickDone, (rule.text || TEXT.clickButtonFallback).slice(0, 20)));
  }

  // 照使用者排的順序，只處理排最前面的那條。它點完或放棄了才輪到下一條，還在等就整排一起等。
  // 點了就結束這一輪，下一條等下一輪，中間留時間給網頁反應。
  async function runNextClick(now) {
    const queue = [...armedClicks.values()].sort((a, b) => a.rule.order - b.rule.order);
    for (const item of queue) {
      // 被前面那條的「停止」收掉了
      if (!armedClicks.has(item.key)) continue;
      if (!rulePathMatches(item.rule.path, location.href)) {
        armedClicks.delete(item.key);
        continue;
      }
      // 輪到這條才開始算，不然前面那條等滿 15 秒，這條也跟著過期
      if (!item.deadline) item.deadline = now + CLICK_WAIT_MS;
      if (now > item.deadline) {
        // 帳密填好了卻等不到按鈕，多半是網站改版，要讓使用者知道。「頁面一打開就點」不提示，已經登入的話按鈕本來就不在。
        if (item.group && !anyAutoClick) toast(TEXT.clickNotFound);
        giveUpClick(item);
        continue;
      }
      if (!clickSettled(item, now)) return;
      if (item.group) {
        if (!groupStillFilled(item.group) || isFillingExtra(item.group.container)) return;
        if (editedSince(item.filled, item.group)) {
          giveUpClick(item);
          continue;
        }
        if (hasEmptyField(item.group)) {
          toast(TEXT.clickEmptyField);
          giveUpClick(item);
          continue;
        }
      }
      const target = findClickTarget(item.rule, item.group);
      if (!target) {
        if (!(await clickedJustNow(item))) return;
        armedClicks.delete(item.key);
        continue;
      }
      armedClicks.delete(item.key);
      if (await claimClick(item.key, item.rule.id)) clickRuleTarget(item.rule, target);
      return;
    }
  }

  async function clickTick() {
    // 正在選按鈕或確認卡片還開著時先不要點，不然頁面會突然跳走
    if (clickBusy || picker || pickBoxTarget) return;
    const now = Date.now();
    // 瀏覽器預先載入的頁面使用者還沒看到，等真的打開才開始算
    if (document.prerendering) {
      for (const item of armedClicks.values()) {
        item.armedAt = now;
        item.deadline = 0;
      }
      return;
    }
    clickBusy = true;
    try {
      await runNextClick(now);
    } finally {
      clickBusy = false;
    }
    if (!armedClicks.size) {
      clearInterval(clickTimer);
      clickTimer = null;
    }
  }

  // ---- 自動點選：按了登出就暫停 ----
  // 不然剛登出回到登入頁，又會馬上被自動點回去。只看真人的點擊，網頁自己發的不算。

  const LOGOUT_HINT = /登出|註銷|注销|退出|log[\s_-]?(out|off)|sign[\s_-]?(out|off)|ログアウト|サインアウト/i;

  function looksLikeLogout(target) {
    const node = clickableOf(target);
    const text = elementText(node);
    if (text.length <= 30 && LOGOUT_HINT.test(text)) return true;
    return [target, node].some((x) =>
      ['aria-label', 'title', 'id', 'class', 'href', 'name'].some((attr) => LOGOUT_HINT.test(x.getAttribute(attr) || ''))
    );
  }

  document.addEventListener(
    'click',
    (e) => {
      if (e.isTrusted && e.target instanceof Element && looksLikeLogout(e.target)) send({ type: 'clickRules.pause', host: HOST });
    },
    true
  );

  // ---- 自動點選：選要點的按鈕 ----
  // 每個 frame 各自進選取模式，因為最上層碰不到 iframe 裡面的元素。選好或按 Esc 時由背景程式通知其他 frame 收掉。

  const PICK_SWALLOW = ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick'];
  let picker = null;
  let pickBox = null;
  let pickBoxTarget = null;

  function drawPickBox(target) {
    pickBoxTarget = target;
    if (!pickBox) {
      pickBox = el('div', 'pick-box');
      ui().appendChild(pickBox);
    }
    const r = target.getBoundingClientRect();
    pickBox.style.left = r.left - 2 + 'px';
    pickBox.style.top = r.top - 2 + 'px';
    pickBox.style.width = r.width + 4 + 'px';
    pickBox.style.height = r.height + 4 + 'px';
  }

  function clearPickBox() {
    if (pickBox) pickBox.remove();
    pickBox = null;
    pickBoxTarget = null;
  }

  function redrawPickBox() {
    if (pickBoxTarget) drawPickBox(pickBoxTarget);
  }
  window.addEventListener('scroll', redrawPickBox, { capture: true, passive: true });
  window.addEventListener('resize', redrawPickBox);

  // 還不能按的按鈕有些設成 pointer-events: none（Nexus 就是），座標只找得到包著它的那層，要自己比位置
  function pointerlessButtonAt(node, x, y) {
    return Array.from(node.querySelectorAll(CLICKABLE)).find((c) => {
      const r = c.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && isVisible(c) && getComputedStyle(c).pointerEvents === 'none';
    });
  }

  // 用座標找而不是看 e.target：滑鼠在 disabled 的按鈕上時，瀏覽器不一定把事件發給它
  function pickTargetAt(e) {
    const node = document.elementFromPoint(e.clientX, e.clientY);
    if (!node || node === PK.contentUi.host() || node === document.documentElement) return null;
    const pointerless = node.closest(CLICKABLE) ? null : pointerlessButtonAt(node, e.clientX, e.clientY);
    if (pointerless) return pointerless;
    return node === document.body ? null : clickableOf(node);
  }

  function startPicker() {
    if (picker) return;
    closeDropdown();
    closeBanner();
    const hint = IS_TOP ? el('div', 'pick-hint', TEXT.pickHint) : null;
    if (hint) ui().appendChild(hint);
    // 只理真人的操作，不然網頁可以自己發 click 替使用者選按鈕
    const swallow = (e) => {
      if (!e.isTrusted) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onMove = (e) => {
      if (!e.isTrusted) return;
      const target = pickTargetAt(e);
      if (target) drawPickBox(target);
      else clearPickBox();
    };
    const onUp = (e) => {
      if (!e.isTrusted) return;
      swallow(e);
      if (e.button !== 0) return;
      const target = pickTargetAt(e);
      if (target) finishPicker(target);
    };
    const onKey = (e) => {
      if (!e.isTrusted || e.key !== 'Escape') return;
      swallow(e);
      stopPicker();
      send({ type: 'clickRules.pickDone' });
    };
    for (const type of PICK_SWALLOW) window.addEventListener(type, swallow, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('keydown', onKey, true);
    picker = { hint, swallow, onMove, onUp, onKey };
  }

  function stopPicker() {
    if (!picker) return;
    const { hint, swallow, onMove, onUp, onKey } = picker;
    picker = null;
    if (hint) hint.remove();
    clearPickBox();
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('keydown', onKey, true);
    // 放開滑鼠後瀏覽器還會補發一個 click，晚一點才拿掉攔截，不然網頁會收到這一下
    setTimeout(() => {
      for (const type of PICK_SWALLOW) window.removeEventListener(type, swallow, true);
    }, 300);
  }

  function finishPicker(target) {
    stopPicker();
    send({ type: 'clickRules.pickDone' });
    // 別人網站框進來的頁面不自動點，跟不自動填是同一個原因
    if (!TRUSTED) {
      toast(TEXT.pickUntrustedFrame);
      return;
    }
    showPickCard(target).catch((err) => {
      console.warn(TAG, err);
      toast(formatText(TEXT.pickCardFailed, err.message));
    });
  }

  async function showPickCard(target) {
    const selector = selectorFor(target);
    const text = elementText(target);
    const path = currentRoute();
    let when = findGroups().some((g) => g.kind !== 'signup') ? 'afterFill' : 'onLoad';
    const { entries, autoFill } = await getEntries(true);

    const box = el('div', 'banner');
    const h2 = el('h2');
    h2.appendChild(logoMark('logo'));
    h2.appendChild(el('span', null, TEXT.pickTitle));
    box.appendChild(h2);
    box.appendChild(el('div', 'site', HOST + path));
    box.appendChild(el('label', null, TEXT.pickButton));
    box.appendChild(el('div', 'picked', text || TEXT.pickNoText));
    box.appendChild(el('label', null, TEXT.pickWhen));

    const note = el('div', 'note');
    const showNote = () => {
      if (when !== 'afterFill') note.textContent = '';
      else if (!entries.length) note.textContent = TEXT.pickNoteNoAccount;
      else if (!autoFill) note.textContent = TEXT.pickNoteAutofillOff;
      else note.textContent = '';
    };
    for (const [value, label] of [
      ['afterFill', TEXT.pickAfterFill],
      ['onLoad', TEXT.pickOnLoad],
    ]) {
      const wrap = el('label', 'radio');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = 'pk-when';
      radio.checked = when === value;
      radio.addEventListener('change', () => {
        when = value;
        showNote();
      });
      wrap.appendChild(radio);
      wrap.appendChild(el('span', null, label));
      box.appendChild(wrap);
    }
    box.appendChild(note);
    showNote();

    const row = el('div', 'row');
    const cancel = el('button', null, TEXT.cancel);
    const save = el('button', 'primary', TEXT.save);
    row.appendChild(cancel);
    row.appendChild(save);
    box.appendChild(row);
    cancel.addEventListener('click', closeBanner);
    const shownAt = Date.now();
    save.addEventListener('click', async (e) => {
      if (!userMeant(e, box, shownAt, closeBanner)) return;
      save.disabled = true;
      const res = await send({ type: 'clickRules.save', rule: { host: HOST, path, selector, text, when } });
      if (!res.ok) {
        save.disabled = false;
        toast(formatText(TEXT.saveFailed, res.error));
        return;
      }
      closeBanner();
      toast(TEXT.pickSaved);
    });

    closeBanner();
    drawPickBox(target);
    ui().appendChild(box);
    bannerEl = box;
    bannerTimer = setTimeout(closeBanner, PENDING_TTL_MS);
  }

  let scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan().catch((err) => console.warn(TAG, err));
    }, 400);
  }

  new MutationObserver((records) => {
    for (const r of records) if (r.attributeName === 'type') typeChanged(r.target);
    scheduleScan();
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['type', 'style', 'class', 'hidden', 'disabled', 'readonly'],
  });

  // 鎖上了：丟掉這一頁拿到和記著的帳密，清掉小管家填的密碼
  function forgetAfterLock() {
    lockCount++;
    cache = null;
    savedForms = null;
    closeDropdown();
    closeBanner();
    PK.fieldLabels.close();
    forgetPressed();
    forgetSent();
    forgetExtra();
    clearFilledPasswords();
    // 背景程式的記憶體可能還留著解密過的資料，閒置夠久瀏覽器才會把背景程式關掉，不能一直叫醒
    stopKeepAwake();
  }

  // 瀏覽器會把剛離開的網頁留在記憶體，按「上一頁」就直接拿出來用。那段時間收不到 locked，所以回來時要問一次。
  // 網頁自己發的事件不理，不然網頁可以一直叫背景程式解密
  window.addEventListener('pageshow', async (e) => {
    if (!e.persisted || !e.isTrusted) return;
    const res = await send({ type: 'entries.forHost', host: HOST });
    if (res.ok && res.data.locked) forgetAfterLock();
  });

  // 小視窗的「填入」「填入頁面」和快捷鍵。背景程式只給代號，帳密要拿代號去領，見 pages.js
  async function claimAndFill(token) {
    await knowForms(findGroups());
    if (!findGroups().length) return { ok: false, error: TEXT.fillNoFields };
    const before = lockCount;
    const res = await send({ type: 'fill.claim', token });
    // 領的中間鎖上了，跟 getEntries() 一樣不能用
    return res.ok && before === lockCount ? fillFromBackground(res.data) : { ok: false, error: res.error || TEXT.fillFailed };
  }

  // 領到的是 { entry } 或 { generatedPassword }。
  // noPassword 是沒填到密碼欄，背景程式會再問 iframe，見 pages.js
  function fillFromBackground({ entry, generatedPassword }) {
    const targets = findGroups();
    if (!targets.length) return { ok: false, error: TEXT.fillNoFields };
    let did = false;
    let noPassword = false;
    if (generatedPassword) {
      // 優先填設新密碼的表單，沒有就填第一個有密碼欄的
      const withPass = targets.filter((g) => g.passList.length);
      const group = withPass.find(isNewPasswordGroup) || withPass[0];
      // 用程式填的不受 maxlength 限制，照填的話網站可能截短，存的密碼就跟網站的不一樣
      const { max } = group ? fieldLimits(newPasswordFields(group)) : {};
      if (generatedPassword.length > max) return { ok: false, error: formatText(TEXT.generateTooLong, max) };
      did = group ? fillGenerated(group, generatedPassword) : false;
    } else if (entry) {
      const { pass } = (entry.form && withForm(targets[0], [entry.form])) || targets[0];
      did = fillGroup(targets[0], entry, true);
      noPassword = !pass || pass.value !== entry.password;
    }
    return { ok: did, error: did ? null : TEXT.fillFailed, noPassword };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // 解鎖後背景程式會廣播，這時才把帳密填進去
    if (msg && msg.type === 'unlocked') {
      cache = null;
      clickRulesPromise = null;
      closeDropdown();
      savedForms = null;
      groups = findGroups();
      knowForms(groups)
        .then((asked) => {
          if (asked) groups = findGroups();
          return autofill(groups);
        })
        .catch((err) => console.warn(TAG, err));
      armPageClicks().catch((err) => console.warn(TAG, err));
      sendResponse({ ok: true });
      return false;
    }
    // 加密的保護方式鎖上時背景程式會廣播。廣播沒指定 frame，每個 frame 都會收到，各清各的。
    if (msg && msg.type === 'locked') {
      forgetAfterLock();
      sendResponse({ ok: true });
      return false;
    }
    // iframe 裡登入完，由最上層頁面來顯示儲存提示（iframe 太小會被裁掉）。背景程式只送給最外層
    if (msg && msg.type === 'askToSave') {
      setTimeout(askToSave, 800);
      sendResponse({ ok: true });
      return false;
    }
    if (msg && msg.type === 'displayChanged') {
      followDisplay();
      sendResponse({ ok: true });
      return false;
    }
    // popup 的「選要自動點的按鈕」
    if (msg && msg.type === 'pickStart') {
      startPicker();
      sendResponse({ ok: true });
      return false;
    }
    if (msg && msg.type === 'pickStop') {
      stopPicker();
      sendResponse({ ok: true });
      return false;
    }
    // 快捷鍵遇到沒加密的網頁不填，改請使用者從清單選。每個 frame 都會收到，只在最上層提示一次
    if (msg && msg.type === 'fillBlocked') {
      if (IS_TOP) toast(TEXT.fillInsecure);
      sendResponse({ ok: true });
      return false;
    }
    // 最外層沒填到密碼時，背景程式拿代號問每個 iframe。沒有登入框的不回，讓有的那個回。
    // 別的網站框進來的 iframe 不領，不然別人的網頁可以把登入框框進來騙帳密。
    if (msg && msg.type === 'fillOffer') {
      if (IS_TOP || !TRUSTED || !detectGroups().length) return false;
      claimAndFill(msg.token).then((result) => {
        // 沒填到密碼的晚一點回，讓填得進去的 iframe 先回
        if (result.ok && !result.noPassword) sendResponse(result);
        else setTimeout(() => sendResponse(result), 300);
      });
      return true;
    }
    // 背景程式只送給最外層
    if (!msg || msg.type !== 'fill' || !IS_TOP) return false;
    claimAndFill(msg.token).then(sendResponse);
    return true;
  });

  scan().catch((err) => console.warn(TAG, err));
  armPageClicks().catch((err) => console.warn(TAG, err));
  if (IS_TOP) {
    // 預先載入的頁面不是最上層，背景程式只回「沒有」，使用者真的打開時就不會再問了
    if (document.prerendering) document.addEventListener('prerenderingchange', () => askToSave(true), { once: true });
    else askToSave(true);
  }
})();
