'use strict';
// 記住使用者按登入那一刻，每個登入框裡打的帳號、密碼和選單的答案。網頁自己的程式接著可能清空密碼欄，或換成加密後的字串，晚一點才讀會讀錯。
// 記下來的帳密只放在記憶體，最多 30 秒，從最後一次按下去算起。只管記下來的值，不碰網頁，不跟背景程式溝通。
(() => {
  const PK = (globalThis.PK ??= {});

  // 有些網站按了之後先跟伺服器拿一次性的值，過一兩秒才加密送出，所以不能只留一下子
  const PRESSED_FOR_MS = 30 * 1000;
  // 隔這麼近又按同一顆按鈕算同一次，留先記的，因為中間密碼可能已經被換掉
  const SAME_PRESS_MS = 1000;

  // 加密後的結果長什麼樣子，有一條成立就算。
  // 門檻訂得嚴，因為網站或別的密碼工具產生的密碼常常有 20～40 個英文字母和數字，不能認錯。
  const ENCRYPTED = [
    /^[0-9a-f]{32,}$/i, // MD5、SHA、SM2、SM4
    /^(?=.{24})[\w+/-]+={1,2}$/, // AES、RSA
    /^[\w+/-]{64,}$/, // AES 的長度剛好不用補 =
    /^([^\p{L}\p{N}])\1*$/u, // 全部換成同一個符號，例如 ****
  ];
  const looksEncrypted = (text) => ENCRYPTED.some((re) => re.test(text));

  // 最近一次按的：{ at, buttons, boxes: Map<登入框, { username, password, extra, values }> }。又打了字的那一欄作廢，就沒有值
  // buttons 是這一次按過的按鈕，Enter 和小管家自己按的記成 undefined
  let last = null;
  let expireTimer = null;

  function forget() {
    clearTimeout(expireTimer);
    last = null;
  }

  // 使用者在 box 的 field（username 或 password）又打了字，那一欄先記的就過時了，另一欄照舊。input 是那個欄位
  function forgetField(box, field, input) {
    const kept = last && last.boxes.get(box);
    if (!kept) return forget();
    // 同一頁別的登入框整個作廢。網頁自己按框外面的登入鈕時，content.js 挑第一個有密碼的框，留著會挑到剛才登入失敗的那個
    last.boxes = new Map([[box, kept]]);
    delete kept[field];
    forgetValue(box, input);
  }

  // 三欄以上的登入框，在帳號、密碼以外的欄位又打了字
  function forgetValue(box, input) {
    const kept = last && last.boxes.get(box);
    if (kept && kept.values) kept.values.delete(input);
  }

  // 網頁上的小鍵盤一顆一顆都是按鈕，按一下多一個字或少一個字，而且沒有真人的 input 事件。
  // 所以現在的值跟先記的只差最後一個字時，是使用者打的，用現在的。差更多的是網頁換掉的，用先記的。
  function typedValue(before, now) {
    if (!before || !now) return before || now;
    const [short, long] = before.length < now.length ? [before, now] : [now, before];
    return long.startsWith(short) && long.length - short.length <= 1 ? now : before;
  }

  // 又按了一次。欄位裡是加密後的結果，表示使用者沒有重打，沿用先記的，不然用現在的。
  // 網頁換上去的不一定是加密：網站的「產生密碼」、還原成預先帶好的帳號，現在的才是對的。
  function valueNextTime(before, now) {
    return before && looksEncrypted(now) && !looksEncrypted(before) ? before : now;
  }

  // 三欄以上的登入框每一欄的內容，鍵是欄位。規則跟帳號密碼一樣
  function pickValues(pick, kept, now) {
    const keys = new Set([...(kept || new Map()).keys(), ...(now || new Map()).keys()]);
    return new Map(Array.from(keys, (key) => [key, pick(kept && kept.get(key), now && now.get(key))]));
  }

  // extra 是選單和答案（見 extra-field.js），values 是三欄以上每一欄的內容，大部分登入框沒有
  function pickEach(pick, kept, now, extra) {
    const picked = { username: pick(kept.username, now.username), password: pick(kept.password, now.password) };
    if (extra) picked.extra = extra;
    if (kept.values || now.values) picked.values = pickValues(pick, kept.values, now.values);
    return picked;
  }

  // 要交給背景程式的帳密。now 是現在欄位裡的值。
  // 按下去那一刻是空的就用現在的：有些網站按了才把值組好。
  // 選單的答案現在讀得到就用現在的。有些網站一按就把欄位鎖起來，讀不到才用先記的
  function valuesFor(box, now) {
    const kept = last && last.boxes.get(box);
    return kept ? pickEach(typedValue, kept, now, now.extra || kept.extra) : now;
  }

  // 這一次按過的，1 秒內再按到都算同一次，Enter 也算一個。
  // 只按過 Enter 時，接著的按鈕多半是瀏覽器替使用者點的，也算同一次。
  // 反過來，按過按鈕之後第一次按 Enter 是新的一次，例如按了「產生密碼」再按 Enter
  function isSamePress(button) {
    if (!last || Date.now() - last.at >= SAME_PRESS_MS) return false;
    return last.buttons.has(button) || (last.buttons.size === 1 && last.buttons.has(undefined));
  }

  // 使用者按下去那一刻叫，這時網頁自己的程式還沒跑。now 是現在每個登入框的 Map<登入框, { username, password, extra, values }>。
  // button 是按的那顆，按 Enter 和小管家自己按的沒有。
  function remember(now, button) {
    const same = isSamePress(button);
    const boxes = new Map();
    for (const [box, value] of now) {
      const kept = last && last.boxes.get(box);
      // 新的一次沒有答案，是使用者改成不選問題，不留前一次的
      const extra = value.extra || (same && kept ? kept.extra : null);
      boxes.set(box, kept ? pickEach(same ? typedValue : valueNextTime, kept, value, extra) : value);
    }
    if (same) {
      last.buttons.add(button);
      last.boxes = boxes;
      return;
    }
    forget();
    last = { at: Date.now(), buttons: new Set([button]), boxes };
    expireTimer = setTimeout(forget, PRESSED_FOR_MS);
  }

  PK.typedLogin = { forget, forgetField, forgetValue, remember, valuesFor };
})();
