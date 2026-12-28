'use strict';
// 找網頁上的登入欄位（帳號、密碼）和填值。只看網頁，不跟背景程式溝通。
(() => {
  const PK = (globalThis.PK ??= {});

  // ---- 找登入欄位 ----

  const TEXT_TYPES = new Set(['text', 'email', 'tel']);
  const USER_HINT = /user|email|mail|login|log-in|signin|sign-in|account|acct|member|identity|uid|帳號|账号|信箱|郵件|邮箱|使用者|用户|ユーザー|ユーザ|メール|アカウント/i;
  const SKIP_HINT = /captcha|otp|one-time|verification|verify|vcode|search|query|token|sms|\bpin\b/i;

  function attrText(el) {
    return [el.name, el.id, el.getAttribute('autocomplete'), el.placeholder, el.getAttribute('aria-label')]
      .filter(Boolean)
      .join(' ');
  }

  // 搜尋框不是登入框的一部分，空著也沒關係
  const isSearch = (el) => /search|query|keyword/i.test(attrText(el));

  function isVisible(el) {
    if (!el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }

  function isUsable(el) {
    return !el.disabled && !el.readOnly && isVisible(el);
  }

  // 自動填入前多看一層：欄位和外面每一層都不能是透明的，也不能被移到頁面外面。
  // 廣告和追蹤程式會在頁面上插看不見的登入表單，等密碼管理工具自動填進去再讀走。
  function seenByUser(el) {
    if (!isVisible(el)) return false;
    let opacity = 1;
    for (let node = el; node; node = node.parentElement) {
      opacity *= parseFloat(getComputedStyle(node).opacity);
      if (opacity < 0.1) return false;
    }
    const r = el.getBoundingClientRect();
    const doc = document.documentElement;
    const left = r.left + window.scrollX;
    const top = r.top + window.scrollY;
    if (left + r.width <= 0 || top + r.height <= 0) return false;
    return left < Math.max(doc.scrollWidth, doc.clientWidth) && top < Math.max(doc.scrollHeight, doc.clientHeight);
  }

  // 看過是 type="password" 的欄位。網站的「顯示密碼」會把欄位切成 type="text"，
  // 只看 type 的話，切過去的欄位會被當成帳號欄，密碼也只記到切換前的那一半。
  const passwordInputs = new WeakMap();

  // 用來認出欄位換了用途。Vue、React 的網站常重複使用同一個 input，例如登入後原地換成驗證碼欄。
  // 不比 label 的字，裡面可能有「顯示」「隱藏」的按鈕
  function nameKey(el) {
    const attrs = ['autocomplete', 'placeholder', 'aria-label', 'maxlength', 'inputmode'];
    return [el.name, el.id, ...attrs.map((a) => el.getAttribute(a))].join('\n');
  }

  // 加上欄位現在的名稱，留最近兩個。有些網站游標一進欄位就清掉 placeholder，離開再放回去，兩個都是密碼欄的名稱。
  function withName(names, el) {
    const name = nameKey(el);
    return names.includes(name) ? names : [name, ...names].slice(0, 2);
  }

  const MARK_SEED = crypto.getRandomValues(new Uint32Array(1))[0];

  // 只用來比是不是同一串字。不存字本身，密碼才不會在記憶體多留一份。起始值每頁隨機，只拿到這個數字也猜不回去
  function textMark(text) {
    let mark = MARK_SEED;
    for (let i = 0; i < text.length; i++) mark = Math.imul(mark ^ text.charCodeAt(i), 0x01000193);
    return mark;
  }

  // 這幾個字不加進 SKIP_HINT，找帳號欄也用那一份，加了會改變找到的欄位
  const CODE_HINT =
    /code|驗證碼|验证码|認証コード|인증번호|(一次性|動態|簡訊)密碼|(一次性|动态|短信)密码|ワンタイムパスワード|일회용 ?비밀번호|one[ _]?time[ _-]?pass/i;
  const looksLikeCode = (name) => SKIP_HINT.test(name) || CODE_HINT.test(name);

  const PASSWORD_HINT = /password|passwd|pwd|密碼|密码|パスワード|비밀번호/i;

  // 一次性密碼欄常常也遮起來（type="password"），看起來跟登入密碼欄一樣，只能看名稱。
  // 寫了這些的一定不是登入密碼。token、code、pin 不算，有些網站的登入密碼就叫這個。
  // otp 前面不能緊接字母，不然 rootpassword 也會中
  const SURE_CODE = /captcha|vcode|verif(y|ication)[ _-]?code|sms[ _-]?code|one[ _-]?time|(?<![a-z])[th]?otp|驗證碼|验证码|認証コード|인증번호/i;
  const ONE_TIME_PASSWORD =
    /(one[ _-]?time|(?<![a-z])[th]?otp)[ _-]?(password|passwd|pwd)|(一次性|動態|簡訊)密碼|(一次性|动态|短信)密码|ワンタイムパスワード|일회용 ?비밀번호/gi;

  // 'sure' 是清楚寫著一次性密碼、驗證碼。'maybe' 是有點像，要看是不是剛登入完的下一步，見 isCodeStep()。都不是就回傳空字串
  function codeKind(el) {
    // 一格只能打一個字的是驗證碼，或「請輸入密碼的第 3、5、7 個字」
    if (el.maxLength === 1) return 'sure';
    // autocomplete 只看 current-password。標 new-password、one-time-code 的，常常只是不想讓瀏覽器自動填
    const auto = el.getAttribute('autocomplete') === 'current-password' ? 'current-password' : '';
    const names = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), auto].join(' ').replace(/([a-z])([A-Z])/g, '$1 $2');
    // 「一次性密碼」裡也有「密碼」兩個字，先拿掉再看有沒有寫密碼
    const rest = names.replace(ONE_TIME_PASSWORD, ' ');
    if (PASSWORD_HINT.test(rest)) return '';
    if (rest !== names || SURE_CODE.test(rest)) return 'sure';
    return looksLikeCode(attrText(el)) ? 'maybe' : '';
  }

  // 剛登入完的下一步，名稱像一次性密碼的欄位。沒遮起來的也會記，例如「請輸入信箱驗證碼」會被當成帳號欄
  const codeSteps = new WeakSet();

  function markCodeStep(g) {
    const el = g.pass || g.user;
    codeSteps.add(el);
    // 不當密碼欄記著，按了網站的「顯示密碼」才不會又認成密碼欄
    passwordInputs.delete(el);
  }

  // 不是登入密碼，也不是帳號，要打的是一次性密碼。沒遮起來的，要剛登入完才算
  function isCodeField(el) {
    if (el.type !== 'password' && !codeSteps.has(el)) return false;
    const kind = codeKind(el);
    return kind === 'sure' || (kind === 'maybe' && codeSteps.has(el));
  }

  // 這次換掉的屬性，有沒有一個符合 matches(現在的值, 先前的值)。
  // 不看整串名稱，因為沒換的屬性會誤導：換成帳號欄時 name 可能還留著 password，密碼欄的 id 也可能是 login-password。
  function someChanged(name, names, matches) {
    const before = names.map((old) => old.split('\n'));
    return name.split('\n').some((value, i) => {
      const olds = before.map((old) => old[i]);
      return !olds.includes(value) && matches(value, olds);
    });
  }

  const saysPassword = (value) => PASSWORD_HINT.test(value);
  // 提示文字寫「帳號的密碼」的還是密碼欄。先前就有 login 這類字的，也不是換成帳號
  const becameAccount = (value, olds) => USER_HINT.test(value) && !saysPassword(value) && !olds.some((old) => USER_HINT.test(old));

  // 記下還是 type="password" 時的樣子，切成 text 之後才分得出是「顯示密碼」，還是換成別的用途。
  // 要搶在網頁動手之前記，所以重新掃描、真人一有動作、小管家自己填的時候都會叫。
  function notePassword(el) {
    if (el.type !== 'password') return;
    const { names = [] } = passwordInputs.get(el) || {};
    passwordInputs.set(el, {
      names: withName(names, el),
      hadText: el.value !== '',
      mark: textMark(el.value),
      // 切成 text 之後還算不算密碼欄，還沒切過是 null
      shown: null,
    });
  }

  // 網頁改了 type 的那一刻叫，決定還算不算密碼欄。
  // 晚一點才決定的話，使用者可能已經在裡面打了字，看不出網頁有沒有清空過。
  function typeChanged(el) {
    const seen = passwordInputs.get(el);
    if (!seen) return;
    if (el.type === 'password') notePassword(el);
    // 「顯示密碼」只會切成 text，換成 email、tel 的是別的用途
    else if (el.type !== 'text') seen.shown = false;
    else if (seen.shown === null) {
      seen.shown = stillPassword(seen, el);
      if (seen.shown) seen.names = withName(seen.names, el);
    }
  }

  // 剛切成 text 的欄位，還算不算密碼欄
  function stillPassword(seen, el) {
    const name = nameKey(el);
    // 原本有字、現在是空的，是網頁換用途時清掉的
    if (seen.names.includes(name)) return !(seen.hadText && el.value === '');
    if (!seen.hadText || el.value === '') return false;
    // 換成驗證碼欄、帳號欄的網站，有的晚一步才清空或填上別的，這時字還在
    if (looksLikeCode(name) && !seen.names.some(looksLikeCode)) return false;
    if (someChanged(name, seen.names, becameAccount)) return false;
    // 網站的「產生密碼」會同時填上新密碼、切成明碼、換提示文字，所以換上的名稱還寫著密碼就不比字
    if (someChanged(name, seen.names, saysPassword)) return true;
    // 有些網站的「顯示密碼」會連提示文字一起換。換成別的用途也會換名稱，但字會清掉，或填上別的，例如帳號
    return textMark(el.value) === seen.mark;
  }

  function isPasswordField(el) {
    if (!(el instanceof HTMLInputElement)) return false;
    if (el.type === 'password') return !isCodeField(el);
    const seen = passwordInputs.get(el);
    return !!seen && seen.shown === true && el.type === 'text' && seen.names.includes(nameKey(el));
  }

  function isTextInput(el) {
    return el instanceof HTMLInputElement && TEXT_TYPES.has(el.type) && !isPasswordField(el);
  }

  function looksLikeUsername(el) {
    return el.getAttribute('autocomplete') === 'username' || el.type === 'email' || USER_HINT.test(attrText(el));
  }

  function usableInputs(scope) {
    return Array.from(scope.querySelectorAll('input'));
  }

  function precedes(a, b) {
    return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  // 密碼欄的「範圍」：有 form 就用 form，沒有就往上找到第一個還包著其他文字欄位的祖先。
  // 這樣網頁頂端的搜尋框才不會被當成帳號欄。
  function containerFor(passEl) {
    if (passEl.form) return passEl.form;
    let node = passEl.parentElement;
    for (let depth = 0; node && depth < 10; depth++, node = node.parentElement) {
      const others = usableInputs(node).filter((el) => el !== passEl && isTextInput(el) && isUsable(el));
      if (others.length) return node;
    }
    return document.body || document.documentElement;
  }

  function findUsernameFor(passEl, scope) {
    const candidates = usableInputs(scope).filter(
      (el) =>
        el !== passEl &&
        isTextInput(el) &&
        isUsable(el) &&
        precedes(el, passEl) &&
        !SKIP_HINT.test(attrText(el)) &&
        el.getAttribute('autocomplete') !== 'one-time-code'
    );
    if (!candidates.length) return null;
    const hinted = candidates.filter(looksLikeUsername);
    const pool = hinted.length ? hinted : candidates;
    // 離密碼欄最近的那個
    return pool[pool.length - 1];
  }

  // 回傳頁面上的登入群組：{ kind, user, pass, passList, container }
  // kind: 'login' 一般登入；'signup' 有兩個以上密碼欄（註冊、改密碼）；'useronly' 只有帳號欄（兩段式登入第一頁）
  function detectGroups() {
    const groups = [];
    const seen = new Set();
    const passFields = usableInputs(document).filter((el) => isPasswordField(el) && isUsable(el));
    for (const pass of passFields) {
      // passList 是同一個時間點、範圍更小的查詢，一定都在 passFields 裡，記這裡就夠了
      notePassword(pass);
      const container = containerFor(pass);
      if (seen.has(container)) continue;
      seen.add(container);
      const passList = Array.from(container.querySelectorAll('input')).filter((el) => isPasswordField(el) && isUsable(el));
      const user = findUsernameFor(passList[0], container);
      groups.push({ kind: passList.length >= 2 ? 'signup' : 'login', user, pass: passList[0], passList, container });
    }
    if (passFields.length === 0) {
      // 看過、欄位太多的。整頁包在同一個表單裡的後台，每一欄都重數一次的話，幾百欄就會卡住
      const crowded = new Set();
      for (const el of usableInputs(document)) {
        if (!isTextInput(el) || !isUsable(el)) continue;
        if (SKIP_HINT.test(attrText(el)) || isCodeField(el)) continue;
        const strong = el.getAttribute('autocomplete') === 'username';
        if (!strong && !looksLikeUsername(el)) continue;
        const container = el.form || el.closest('form') || el.parentElement || document.body;
        if (crowded.has(container)) continue;
        const texts = usableInputs(container).filter((x) => isTextInput(x) && isUsable(x));
        // 一堆文字欄位的通常是註冊或聯絡表單，不是登入
        if (texts.length > 2) {
          crowded.add(container);
          continue;
        }
        groups.push({ kind: 'useronly', user: el, pass: null, passList: [], container, strong });
        break;
      }
    }
    return groups;
  }

  // 登入框是哪一個：帳號欄和密碼欄的名稱，沒有帳號欄的開頭是換行。用來認出下一頁是不是同一個登入框。
  // 有 name 就不看 id，有些網站每次開都換 id。名稱是網頁給的，太長的要截斷
  function formKey(g) {
    return [g.user, g.pass].map((el) => (el ? (el.name || el.id || '?').slice(0, 200) : '')).join('\n');
  }

  // 這個登入框是不是登入的下一步，要打的是一次性密碼。last 是這個分頁剛送出的登入框（formKey），沒有登入過是空的。
  // 跟剛送出的是同一個的話，是密碼打錯要重打。strong 是網站明確標成帳號欄的
  function isCodeStep(g, last) {
    return !!last && !(g.user && g.pass) && !g.strong && formKey(g) !== last && codeKind(g.pass || g.user) !== '';
  }

  // 登入框裡有沒有還沒打的一次性密碼欄
  function hasEmptyCode(g) {
    return usableInputs(g.container).some((el) => isCodeField(el) && isUsable(el) && !el.value);
  }

  const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;

  const filledValue = new WeakMap();
  // 小管家填過的密碼欄。網站的「顯示密碼」會把欄位切成 type="text"，鎖上時只找 type="password" 會漏掉，所以填的時候就記下來。
  const filledPasswords = new Set();

  function setValue(el, value) {
    // React 會攔截 input.value 的 setter，直接設 el.value 它不會發現值變了，要用原生的 setter 再補發事件。
    nativeValueSetter.call(el, value);
    // 接下來可能由小管家自己按登入，中間沒有真人的動作
    notePassword(el);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    filledValue.set(el, value);
    if (el.type === 'password' || passwordInputs.has(el)) filledPasswords.add(el);
  }

  // 不是密碼欄、但一樣要保密的，例如安全提問的答案。鎖上時跟密碼一起清掉
  function fillSecret(el, value) {
    setValue(el, value);
    filledPasswords.add(el);
  }

  // 換成沒有這一欄的帳號時，拿掉前一個帳號填的。使用者自己打的不動
  function clearFilled(el) {
    if (el.value && filledValue.get(el) === el.value) setValue(el, '');
  }

  // force=false 時不覆蓋使用者自己打的字，只填空的或我們之前自動填的
  function canFill(el, force) {
    return force || !el.value || filledValue.get(el) === el.value;
  }

  // 加密的保護方式鎖上時，清空小管家填的密碼欄。值跟填進去的不一樣，就是使用者改過，不動。
  // 用 setValue 清，網站自己的程式才會知道值變了。
  function clearFilledPasswords() {
    let cleared = 0;
    for (const el of filledPasswords) {
      if (el.isConnected && el.value && el.value === filledValue.get(el)) {
        setValue(el, '');
        cleared++;
      }
    }
    filledPasswords.clear();
    return cleared;
  }

  PK.contentFields = { attrText, canFill, clearFilled, clearFilledPasswords, codeKind, detectGroups, fillSecret, formKey, hasEmptyCode, isCodeField, isCodeStep, isPasswordField, isSearch, isTextInput, isUsable, isVisible, looksLikeCode, markCodeStep, notePassword, seenByUser, setValue, typeChanged, usableInputs };
})();
