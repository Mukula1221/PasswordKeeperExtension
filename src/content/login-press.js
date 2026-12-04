'use strict';
// 看使用者按的東西是登入、離開登入頁，還是跟登入無關。只看網頁上的元素和字，不碰帳密，不跟背景程式溝通。
(() => {
  const PK = (globalThis.PK ??= {});
  const { clickableOf, elementText } = PK.clickTarget;

  // 「自動填完按登入」也用這份找按鈕，改了的話自動按的按鈕會跟著變。只有判斷按了什麼要多認的字，加在下一份
  const AUTO_SUBMIT_WORDS = /登入|登錄|login|log in|sign ?in|submit|進入|確定|下一步|next|continue|ログイン|サインイン|送信|次へ/i;
  // 裡面有就算
  const MORE_LOGIN_WORDS = /登录|登陸|登陆|log-?in|log-?on|sign-?in|确定|確認|确认|送出|提交|繼續|继续|进入|로그인|anmelden|einloggen|войти|вход|เข้าสู่ระบบ/i;
  // 不要加「重設密碼」，那常常是重設頁的送出按鈕
  const LEAVE_WORDS = /忘記|忘记|忘了|找回|查詢密碼|查询密码|密碼查詢|密码查询|補發密碼|补发密码|密碼補發|密码补发|無法登入|无法登录|登入問題|登录问题|登入說明|登录说明|forgot|lost(your)?password|recover(your)?(password|account)|(password|account)recovery|can['’]?t(log|sign)in|cannot(log|sign)in|(trouble|help)(logging|signing)in|パスワードをお?忘れ|再発行|ログインできない|비밀번호를?(잊|찾)|vergessen|забыли|восстанов|ลืม|กู้คืน/i;
  // 整段就是才算
  const LOGIN_TEXT = /^(會員|会员|使用者|用戶|用户|立即|馬上|马上|確認|确认|安全)?(登入|登錄|登录|登陸|登陆|log-?in|log-?on|sign-?in|submit|進入|进入|確定|确定|確認|确认|送出|提交|下一步|繼續|继续|next|continue|enter|go|ok|ログイン|サインイン|送信|次へ|続ける|로그인|확인|다음|계속|제출|anmelden|einloggen|weiter|absenden|войти|вход|далее|продолжить|отправить|เข้าสู่ระบบ|ตกลง|ถัดไป|ส่ง)(系統|系统|網站|网站|平台|now)?[→➔›»>!！]*$/i;
  // 點了不理。真的把表單送出去時，「取消、關閉」不記，下一份的「重填、清除、顯示密碼」要記，見 submitCounts()
  const CANCEL_TEXT = /^(取消|cancel|キャンセル|취소|abbrechen|отмена|ยกเลิก|關閉|关闭|close|閉じる|닫기|schließen|закрыть|ปิด|[x×✕✖✗])$/i;
  const IGNORE_TEXT = /^(重填|重設|重设|重置|清除|清空|reset|clear|リセット|クリア|초기화|지우기|zurücksetzen|löschen|сброс|сбросить|очистить|รีเซ็ต|ล้าง|(顯示|显示|隱藏|隐藏)(密碼|密码)?|(show|hide)(password)?|(パスワードを)?(表示|非表示)|(비밀번호)?(표시|보기|숨기기)|(passwort|kennwort)?(anzeigen|verbergen|ausblenden)|(показать|скрыть)(пароль)?|(แสดง|ซ่อน)(รหัสผ่าน)?)$/i;

  // 網頁上常寫成「登 入」
  const withoutSpaces = (text) => text.replace(/\s+/g, '');

  // ignore：重填、取消、關閉、顯示密碼。leave：忘記密碼、找回密碼、無法登入。login：整段就是登入。
  // mentions：裡面有登入的字，例如「簡訊登入」。other：其他的字。空字串：沒有字。
  function wordKind(text) {
    const t = withoutSpaces(text);
    if (CANCEL_TEXT.test(t) || IGNORE_TEXT.test(t)) return 'ignore';
    if (LEAVE_WORDS.test(t)) return 'leave';
    if (LOGIN_TEXT.test(t)) return 'login';
    if (AUTO_SUBMIT_WORDS.test(t) || MORE_LOGIN_WORDS.test(t)) return 'mentions';
    // 只有箭頭符號或圖示字型的字，跟沒有文字的圖示一樣看不出是什麼
    return /[\p{L}\p{N}]/u.test(t) ? 'other' : '';
  }

  const STANDARD = 'button, input[type=submit], input[type=button], input[type=image], input[type=reset], [role=button], a';
  // 更長的多半是整塊說明，不是按鈕
  const MAX_BUTTON_TEXT = 20;

  // div、span 做的按鈕。輸入欄位、勾選框的文字、選項就算游標是手指，按了也不會送出
  function looksPressable(node) {
    if (node.matches('input, textarea, select, option, label, summary')) return false;
    return node.matches('[onclick]') || getComputedStyle(node).cursor === 'pointer';
  }

  // 只差 # 後面的還在同一頁，不算
  function leadsElsewhere(link) {
    return /^https?:$/.test(link.protocol) && link.origin + link.pathname + link.search !== location.origin + location.pathname + location.search;
  }

  function opensInOtherWindow(link) {
    return link.target !== '' && !/^_(self|parent|top)$/i.test(link.target);
  }

  // 有一邊不在表單裡就分不出來，不算
  function inAnotherForm(button, loginFormOf) {
    const own = button.form || button.closest('form');
    const login = loginFormOf(button);
    return !!own && !!login && own !== login;
  }

  // 按鈕上的字。圖片做的按鈕自己沒有字，看圖片的 alt。看得出是登入、離開、取消才用，「公司標誌」這種跟沒有文字的圖示一樣
  function buttonText(node) {
    const text = withoutSpaces(elementText(node));
    if (wordKind(text)) return text;
    const image = node.querySelector('img[alt]:not([alt=""])');
    const alt = image ? withoutSpaces(image.alt) : '';
    return wordKind(alt) === 'other' ? '' : alt;
  }

  // target 是按到的元素。loginFormOf 給按鈕，回傳跟它對應的登入欄位在哪個表單，不在表單裡就是 null。
  // 回傳 { kind, node }：node 是真正的按鈕，kind 是 login 或 leave（不登入了）。跟登入無關回傳 null。
  // 分不出來的標準按鈕和連結一律算登入，漏問比多問嚴重。
  function pressKind(target, loginFormOf) {
    const standard = target.closest(STANDARD);
    const node = standard || clickableOf(target);
    if (!standard && !looksPressable(node)) return null;
    if (!standard && withoutSpaces(elementText(node)).length > MAX_BUTTON_TEXT) return null;
    const words = wordKind(buttonText(node));
    if (words === 'ignore' || node.matches('button[type=reset], input[type=reset]')) return null;
    if (words === 'leave') return { kind: 'leave', node };
    if (!standard) return words === 'login' ? { kind: 'login', node } : null;
    if (words === 'other') {
      const isLink = node.matches('a:not([role=button])');
      // 開在別的分頁或視窗的連結，使用者還留在登入頁
      if (isLink && leadsElsewhere(node)) return opensInOtherWindow(node) ? null : { kind: 'leave', node };
      if (!isLink && inAnotherForm(node, loginFormOf)) return { kind: 'leave', node };
    }
    return { kind: 'login', node };
  }

  // 表單由這顆按鈕送出，要不要記打的帳密。「取消」「關閉」不記。
  // 「忘記密碼」只有設新密碼的表單（newPassword）要記，有些重設密碼頁的按鈕上就有這幾個字。
  // 「重設」「清除」「顯示」要記。真的會把表單送出去的，是重設密碼、看內容的按鈕，不是網站的「重填」「顯示密碼」。
  function submitCounts(button, newPassword) {
    const text = buttonText(button);
    return !CANCEL_TEXT.test(text) && (newPassword || wordKind(text) !== 'leave');
  }

  PK.loginPress = { AUTO_SUBMIT_WORDS, pressKind, submitCounts, wordKind };
})();
