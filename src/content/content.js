'use strict';
// 注入到每個網頁的腳本的核心：找出登入框、自動填入、記住使用者登入時打的帳密、登入後問要不要儲存，和收背景程式的通知。
// 這幾件事共用同一份「目前網頁上有哪些登入框」，所以放在一起。其他各自成檔，每個檔開頭寫它負責什麼：
//   畫面：ui.js、save-banner.js、dropdown.js、field-labels.js、picker.js
//   看網頁：fields.js、login-form.js、signup-form.js、extra-field.js、password-limits.js、login-press.js、click-target.js
//   記東西、做事：typed-login.js、auto-click.js
(() => {
  const PK = (globalThis.PK ??= {});
  // 同一個環境載入第二次時不要重複掛事件
  if (PK.contentLoaded) return;
  PK.contentLoaded = true;
  if (!PK.contentFrame.active) return;
  const { HOST, IS_TOP, ORIGIN, TAG, TRUSTED, currentRoute, send } = PK.contentFrame;
  const { rulePathMatches } = PK.domain;
  const { FORM_FIELDS_MIN } = PK.limits;
  const { toast } = PK.contentUi;
  const { canFill, clearFilled, clearFilledPasswords, detectGroups, fillSecret, formKey, hasEmptyCode, isCodeField, isCodeStep, isPasswordField, isSearch, isTextInput, isUsable, markCodeStep, notePassword, seenByUser, setValue, typeChanged, usableInputs } = PK.contentFields;
  const { AUTO_SUBMIT_WORDS, pressKind, submitCounts } = PK.loginPress;
  const { forget: forgetPressed, forgetField, forgetValue, remember, valuesFor } = PK.typedLogin;
  const { fieldLimits, limitsFor, shorter } = PK.passwordLimits;
  const { loginButton, marksNew, setsNewPassword, submitKind } = PK.signupForm;
  const { assign, describe, fieldsIn, match, partly } = PK.loginForm;
  const { extraFilled, fillExtra, forgetExtra, isFillingExtra, readExtra, undoExtra } = PK.extraField;
  const { TEXT, followDisplay, formatText } = PK.contentTexts;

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

  // 這個網站的帳號，記一小段時間，不然每次 focus 都要問背景程式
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

  // 帳號有變、鎖上、解鎖之後，下次要重問背景程式
  function forgetEntries() {
    cache = null;
    savedForms = null;
  }

  const findGroups = () => detectGroups().map((g) => withForm(g, savedForms || []) || g);

  // 有三欄以上的登入框，要先問過這個網站記住的，才分得出是登入還是註冊。回傳有沒有問，問過要重找
  async function knowForms(found) {
    if (savedForms || !found.some((g) => g.pass && fieldsIn(g.container).length >= FORM_FIELDS_MIN)) return false;
    await getEntries();
    return true;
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
    const asking = JSON.stringify([res.data.mode, p.host, p.origin, p.username, p.password, res.data.withExtra, res.data.withForm]);
    if (!PK.saveBanner.isAsking(asking)) PK.saveBanner.showSaveBanner(res.data, asking);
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

  // 使用者打了幾次字，用來看等帳號的中間有沒有開始打
  let typedCount = 0;

  // 回傳 false 是這個網站沒有東西可以列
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
      PK.dropdown.showFieldIcon(field);
      PK.dropdown.showLockedHint(field, () => askUnlock(field, seen));
      return;
    }
    if (!newPassword && !entries.length) return false;
    PK.dropdown.showFieldIcon(field);
    PK.dropdown.showDropdown(field, group, entries, newPassword);
  }

  // 使用者從哪個欄位的鎖定提示按了解鎖：{ field, group }，沒有是 null
  let unlocking = null;
  // 解鎖視窗還在前面時就填好的欄位。回到網頁時瀏覽器會對它再發一次 focus，那一次不跳清單，會擋住登入按鈕
  let filledWhileAway = null;

  async function askUnlock(field, group) {
    unlocking = { field, group };
    const res = await send({ type: 'lock.openWindow' });
    if (!res.ok) {
      toast(res.error);
    } else if (!res.data) {
      // 已經從別的地方解鎖了，不用再驗證
      forgetEntries();
      continueAfterUnlock().catch((err) => console.warn(TAG, err));
    }
  }

  // 解鎖後沒有自動填進去的，接著打開清單，不用再點一次欄位
  async function continueAfterUnlock() {
    if (!unlocking) return;
    const { field, group } = unlocking;
    unlocking = null;
    // 看密碼欄，不看帳號欄：有些網站會自己先填好帳號
    if ((group.pass || field).value) {
      if (!document.hasFocus()) filledWhileAway = field;
      return;
    }
    if ((await onFieldFocus(field, group)) === false) toast(TEXT.noAccounts);
  }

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
      if (e.target === PK.dropdown.dropdownAnchor()) PK.dropdown.closeDropdown();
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
      if (PK.dropdown.dropdownAnchor()) {
        if (!e.isTrusted || PK.dropdown.dropdownKey(e)) return;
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

  const handled = new WeakSet();

  function attachHandlers(field, group) {
    handled.add(field);
    field.addEventListener('focus', () => {
      const cameBack = filledWhileAway === field;
      filledWhileAway = null;
      if (!cameBack) onFieldFocus(field, group);
    });
    field.addEventListener('click', () => {
      if (!PK.dropdown.dropdownAnchor()) onFieldFocus(field, group);
    });
    field.addEventListener('blur', () => PK.dropdown.hideFieldIconOf(field));
    field.addEventListener('blur', () => setTimeout(() => {
      // 馬上又點回來的，清單是新開的，不能收
      if (document.hasFocus() && document.activeElement === field) return;
      if (PK.dropdown.dropdownAnchor() === field && PK.contentUi.root() && !PK.contentUi.root().activeElement) PK.dropdown.closeDropdown();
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
      PK.autoClick.startNewRoute();
      boxesAtFirst = 0;
      touched = false;
      PK.autoClick.armPageClicks().catch((err) => console.warn(TAG, err));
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
    const pageRules = (await PK.autoClick.getClickRules()).filter((r) => rulePathMatches(r.path, location.href));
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
        for (const rule of pageRules) if (rule.when === 'afterFill') PK.autoClick.armClick(rule, g.kind, g);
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
          if (await PK.autoClick.claimClick('autoSubmit:' + HOST + ':' + g.kind)) submitGroup(g);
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

  let lastRoute = currentRoute();

  // 表單裡還有空欄位（多半是驗證碼），帳密填好也送不過，點了只會多錯一次
  function hasEmptyField(g, ignore = []) {
    if (hasEmptyCode(g)) return true;
    return usableInputs(g.container).some(
      (x) => !ignore.includes(x) && (isTextInput(x) || isPasswordField(x)) && isUsable(x) && !x.value && !isSearch(x)
    );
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
    forgetEntries();
    PK.dropdown.closeDropdown();
    PK.saveBanner.closeBanner();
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
      forgetEntries();
      PK.autoClick.forgetClickRules();
      PK.dropdown.closeDropdown();
      groups = findGroups();
      knowForms(groups)
        .then((asked) => {
          if (asked) groups = findGroups();
          return autofill(groups);
        })
        .then(continueAfterUnlock)
        .catch((err) => console.warn(TAG, err));
      PK.autoClick.armPageClicks().catch((err) => console.warn(TAG, err));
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
      PK.picker.startPicker();
      sendResponse({ ok: true });
      return false;
    }
    if (msg && msg.type === 'pickStop') {
      PK.picker.stopPicker();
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

  PK.content = { editedSince, fillGroup, filledBeforeAnswer, filledFrom, findGroups, forgetEntries, generateInto, getEntries, hasEmptyField, newPasswordFields, rememberPressed };

  scan().catch((err) => console.warn(TAG, err));
  PK.autoClick.armPageClicks().catch((err) => console.warn(TAG, err));
  if (IS_TOP) {
    // 預先載入的頁面不是最上層，背景程式只回「沒有」，使用者真的打開時就不會再問了
    if (document.prerendering) document.addEventListener('prerenderingchange', () => askToSave(true), { once: true });
    else askToSave(true);
  }
})();
