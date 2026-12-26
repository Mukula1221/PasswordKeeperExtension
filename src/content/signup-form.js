'use strict';
// 只有一個密碼欄的表單，看是註冊還是登入。自動登入要按哪一顆按鈕也在這裡挑。只看網頁上的字，不碰帳密，不跟背景程式溝通。
(() => {
  const PK = (globalThis.PK ??= {});
  const { isVisible } = PK.contentFields;
  const { elementText } = PK.clickTarget;
  const { wordKind } = PK.loginPress;

  // ---- 看字。比對前先拿掉空白、轉成小寫，「註 冊」「Sign Up」才認得 ----

  const squeeze = (text) => String(text || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

  // 「您註冊的信箱」「registered email」說的是已經有的帳號，登入頁也常這樣寫，不算
  const SIGNUP =
    /(?<!已)(?:註冊|注册|註册)(?![的時时過过])|(?:建立|新增|創建|创建|開立|申請|申请)[^。]{0,8}(?:帳[號戶]|账[号户]|會員|会员)|加入(?:會員|会员)|成[為为](?:會員|会员)|同意[並并]加入|(?:免費|免费|立即|馬上|马上)加入(?!會議|会议|購物車|购物车)|sign-?up|register(?!ed)|registration|create[a-z]{0,16}account|(?:&|and)join$|^join(?!$|t|ed|er|ing|(?:a|the|this)?(?:meeting|webinar|call|session|room|event|conference))|(?<!ご)登録(?!済|した|の)|アカウントを?作成|가입(?![한된시])|계정을?(?:만들|생성)|registrier|konto(?:erstellen|anlegen|eröffnen)|зарегистр|регистрац|создать(?:новый|новую)?(?:аккаунт|уч[её]тнуюзапись)|สมัคร|ลงทะเบียน|สร้างบัญชี/;
  const LOGIN = /登入|登錄|登录|登陸|登陆|log-?in|log-?on|sign-?in|ログイン|サインイン|ログオン|로그인|anmelden|einloggen|войти|вход|เข้าสู่ระบบ/;
  const NEW_PASSWORD =
    /(?:建立|設定|设置|设定|自訂|創建|创建|新)(?:一組|一個|一个|[您你]的|新的?)*密[碼码]|(?:new|create|choose|set|pick)(?:a|your|new|strong|account)*password|new[-_]?(?:pass|pwd)|新(?:しい)?パスワード|パスワードを?(?:設定|作成)|새(?:로운)?비밀번호|비밀번호를?(?:설정|만들)|neues(?:passwort|kennwort)|(?:passwort|kennwort)(?:festlegen|erstellen|wählen)|новыйпароль|(?:придумайте|создайте|задайте)пароль|รหัสผ่านใหม่|(?:ตั้ง|สร้าง)รหัสผ่าน/;
  // 「改為登入」「已經有帳號？登入」「還沒有帳號？註冊」是換到另一頁，不是這個表單的送出按鈕
  const SWITCH = /改[為为]|切[換换]|返回|回到|已有|已[經经]|沒有|没有|[還还]沒|[還还]没|尚未|back|instead|already|switch|don['’]?thave|noaccount|newhere/;
  const PROVIDER = /\b(?:google|facebook|apple|github|gitlab|microsoft|linkedin|twitter|yahoo|amazon|slack|discord|steam|wechat|kakao|naver|line)\b|微信|微博/gi;

  const saysNewPassword = (text) => NEW_PASSWORD.test(squeeze(text));

  // 'signup'、'login'，兩種都寫的是 'both'，都沒寫是空字串
  function textKind(text) {
    const t = squeeze(text);
    const signup = SIGNUP.test(t);
    const login = LOGIN.test(t);
    return signup && login ? 'both' : signup ? 'signup' : login ? 'login' : '';
  }

  // 按鈕是註冊（'signup'）還是登入（'login'），看不出來是空字串
  function buttonKind(text, host) {
    // 「使用 Google 登入」是用別家的帳號，跟這個表單無關。GitHub 自己的「Sign in to GitHub」不算
    const others = (String(text || '').match(PROVIDER) || []).filter((name) => !host.includes(name.toLowerCase()));
    if (others.length || SWITCH.test(squeeze(text)) || saysNewPassword(text)) return '';
    const kind = textKind(text);
    return kind === 'both' ? '' : kind;
  }

  const SIGNUP_ROUTE = /(?:^|[/_.\-#!])(?:sign[-_]?up|register|registration|regist|enroll|create[-_]?(?:new[-_]?)?account|account[-_/]create|new[-_]?(?:account|member))(?=$|[/_.\-?#]|step|\d)/;
  const LOGIN_ROUTE = /(?:^|[/_.\-#!])(?:log[-_]?in|sign[-_]?in|log[-_]?on|sign[-_]?on)(?=$|[/_.\-?#]|\d)/;
  const SIGNUP_FORM = /sign[-_]?up|regist(?:er|ration)|create[-_]?account|new[-_]?user|join[-_]?form/;
  const LOGIN_FORM = /log[-_]?in|sign[-_]?in|log[-_]?on/;

  // 網頁的其他線索：密碼欄上方的標題、網頁標題、網址、表單的名稱。
  // 只有寫註冊的是 'signup'，只有寫登入的是 'login'，兩種都有是 'mixed'，都沒有是空字串
  function pageKind({ heading, title, route, form }) {
    const found = [heading, title].map(textKind);
    const path = String(route || '').toLowerCase();
    const attrs = String(form || '').toLowerCase();
    if (SIGNUP_ROUTE.test(path) || SIGNUP_FORM.test(attrs)) found.push('signup');
    if (LOGIN_ROUTE.test(path) || LOGIN_FORM.test(attrs)) found.push('login');
    const has = (kind) => found.includes(kind) || found.includes('both');
    if (has('signup')) return has('login') ? 'mixed' : 'signup';
    return has('login') ? 'login' : '';
  }

  // ---- 看網頁 ----

  const BUTTONS = 'button, input[type=submit], input[type=button], input[type=image], [role=button]';
  // 不在 <form> 裡的登入框，按鈕可能在外面幾層
  const BUTTON_LEVELS = 3;

  // 整頁的按鈕可能有幾千顆，每一顆都看的話，每按一下網頁都會卡。只看密碼欄前後各這麼多顆
  const NEAREST = 40;

  // 離密碼欄最近的元素：before 是在密碼欄前面的，after 是後面的。
  // 用二分搜尋找密碼欄的位置，並排的元素很多時，瀏覽器比一次前後就要數一遍
  function around(scope, selector, field) {
    const all = scope.querySelectorAll(selector);
    let at = 0;
    for (let end = all.length; at < end; ) {
      const middle = (at + end) >> 1;
      if (field.compareDocumentPosition(all[middle]) & Node.DOCUMENT_POSITION_FOLLOWING) end = middle;
      else at = middle + 1;
    }
    const slice = (from, to) => Array.prototype.slice.call(all, from, to);
    return { before: slice(Math.max(0, at - NEAREST), at), after: slice(at, at + NEAREST) };
  }

  function nearest(scope, selector, field) {
    const { before, after } = around(scope, selector, field);
    return [...before, ...after];
  }

  function visibleButtons(g) {
    // 兩段式登入的第一頁只有帳號欄
    const field = g.pass || g.user;
    let scope = g.container;
    for (let up = 0; scope; scope = scope.parentElement, up++) {
      const buttons = nearest(scope, BUTTONS, field).filter(isVisible);
      if (buttons.length || field.form || up === BUTTON_LEVELS) return buttons;
    }
    return [];
  }

  // 送出按鈕寫什麼：'signup'、'login'，兩種按鈕都有的是 'both'，看不出來是空字串
  function submitKind(g) {
    const buttons = visibleButtons(g);
    // 有標成送出的就只看那幾顆，旁邊常常有「改為登入」「顯示密碼」這種按鈕
    const submits = buttons.filter((b) => b.type === 'submit' || b.type === 'image');
    const kinds = (submits.length ? submits : buttons).map((b) => buttonKind(elementText(b), location.hostname));
    if (kinds.includes('signup')) return kinds.includes('login') ? 'both' : 'signup';
    return kinds.includes('login') ? 'login' : '';
  }

  // 自動登入要按哪一顆：先找寫登入的，沒有就按第一顆。註冊、忘記密碼、取消都不按，只剩這些時回傳 undefined。
  // 看文字一定會有認錯的，不要為了個別網站再加條件。認錯的網站，使用者可以用「自動點選」自己選按鈕
  function loginButton(buttons) {
    const kindOf = (b) => buttonKind(elementText(b), location.hostname);
    const usable = buttons.filter((b) => kindOf(b) !== 'signup' && !['leave', 'ignore'].includes(wordKind(elementText(b))));
    return usable.find((b) => kindOf(b) === 'login') || usable[0];
  }

  // 密碼欄上方最近的標題。同一頁一邊登入、一邊註冊時，才分得出是哪一邊的
  function headingAbove(field) {
    const closest = around(document, 'h1, h2, h3, h4, legend, [role=heading]', field).before.reverse().find(isVisible);
    return closest ? elementText(closest) : '';
  }

  function pageKindOf(g) {
    const attrs = ['id', 'name', 'class', 'action'].map((name) => g.pass.form && g.pass.form.getAttribute(name));
    // hash 開頭是 #/ 或 #! 的是 SPA 的路由，一般的 #段落 不算
    const hash = /^#[/!]/.test(location.hash) ? location.hash : '';
    return pageKind({ heading: headingAbove(g.pass), title: document.title, route: location.pathname + hash, form: attrs.filter(Boolean).join(' ') });
  }

  // 網站標了「這是新密碼」
  const marksNew = (field) => /(?:^|\s)new-password(?:\s|$)/i.test(field.getAttribute('autocomplete') || '');

  const asksForgot = (g) => nearest(g.container, 'a, ' + BUTTONS, g.pass).some((link) => wordKind(elementText(link)) === 'leave' && isVisible(link));

  // 這個表單是不是在設新密碼，例如註冊。只給有一個密碼欄的表單用，兩個以上的一定是。
  // 照順序看，前面看得出來就不看後面。都看不出來當成登入，跟沒有這個檔案的時候一樣
  function setsNewPassword(g) {
    const button = submitKind(g);
    // 有些登入頁也標新密碼，只是不想讓瀏覽器自動填
    if (button === 'login') return false;
    if (marksNew(g.pass)) return true;
    if (asksForgot(g)) return false;
    const page = pageKindOf(g);
    // 登入頁上只有註冊是真的按鈕，登入是連結或圖片時，按鈕會看錯，所以再看一次網頁寫什麼
    if (button === 'signup') return page !== 'login';
    if (button === 'both') return page === 'signup';
    const { name, id, placeholder, labels } = g.pass;
    return page === 'signup' || [name, id, placeholder, g.pass.getAttribute('aria-label'), ...Array.from(labels || [], (l) => l.innerText)].some(saysNewPassword);
  }

  PK.signupForm = { buttonKind, loginButton, marksNew, pageKind, saysNewPassword, setsNewPassword, submitKind };
})();
