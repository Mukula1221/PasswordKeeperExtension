'use strict';
// 密碼健檢的「太弱」。都在這台電腦上比，不連網。
// 改了這裡的規則要重跑 node tools/common-passwords.js，清單只放這些規則抓不到的。
(() => {
  const PK = (globalThis.PK ??= {});

  const MIN_LENGTH = 8;
  // 拿掉單字、連續的字、日期、帳號之後，剩下的不到這麼多就算太弱。英文字母和符號算一個字，數字好猜，兩個才算一個
  const MIN_REST = 4;
  // 再長的不看，拿掉一個單字之後一定還剩很多
  const MAX_LENGTH = 40;

  function charClasses(p) {
    return [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(p)).length;
  }

  // 清單很長，第一次用到才拆開
  let sets = null;
  function lists() {
    sets ??= { words: new Set(PK.commonPasswords.words.split(' ')), list: new Set(PK.commonPasswords.list.split(' ')) };
    return sets;
  }

  // ---- 連續的鍵、連續或重複的字、日期 ----

  const ROWS = ['abcdefghijklmnopqrstuvwxyz', '0123456789', '`1234567890-=', '~!@#$%^&*()_+', 'qwertyuiop[]\\', "asdfghjkl;'", 'zxcvbnm,./'];
  // 鍵盤上由上往下的一排，加上數字鍵盤的直排
  const COLUMNS = ['1qaz', '2wsx', '3edc', '4rfv', '5tgb', '6yhn', '7ujm', '8ik,', '9ol.', '0p;/', '147', '258', '369'];
  const RUNS = [...ROWS, ...COLUMNS].flatMap((run) => [run, [...run].reverse().join('')]);
  const MIN_RUN = 3;

  const YEAR = '(?:19|20)\\d\\d';
  const MONTH = '(?:0[1-9]|1[0-2])';
  const DAY = '(?:0[1-9]|[12]\\d|3[01])';
  const SEP = '[-/.]?';
  const DATES = [
    [YEAR, MONTH, DAY].join(SEP),
    [DAY, MONTH, YEAR].join(SEP),
    [MONTH, DAY, YEAR].join(SEP),
    '\\d\\d' + MONTH + DAY,
    YEAR,
  ].map((source) => new RegExp(source, 'g'));

  // used 記每個字算不算數，找到規律的就標起來
  function markRuns(text, used) {
    for (let i = 0; i + MIN_RUN <= text.length; i++) {
      let end = i + MIN_RUN;
      if (!RUNS.some((run) => run.includes(text.slice(i, end)))) continue;
      while (end < text.length && RUNS.some((run) => run.includes(text.slice(i, end + 1)))) end++;
      used.fill(true, i, end);
      i = end - 1;
    }
  }

  // 111、abab、Kq9!Kq9! 這種，第一次出現的照算，後面重複的不算
  function markRepeats(text, used) {
    for (const m of text.matchAll(/(.+?)\1+/g)) {
      if (m[0].length >= MIN_RUN) used.fill(true, m.index + m[1].length, m.index + m[0].length);
    }
  }

  function markDates(text, used) {
    for (const re of DATES) for (const m of text.matchAll(re)) used.fill(true, m.index, m.index + m[0].length);
  }

  function restOf(text, used) {
    let rest = 0;
    for (let i = 0; i < text.length; i++) if (!used[i]) rest += /\d/.test(text[i]) ? 0.5 : 1;
    return rest;
  }

  // ---- 帳號、網站的名稱 ----

  // 帳號 wang.ming@example.com 是 wang.ming、wang、ming，網址 www.shopee.tw 是 shopee
  function personalNames(username, host) {
    const account = String(username || '').toLowerCase().split('@')[0];
    const site = String(host || '').toLowerCase();
    const suffix = PK.domain.baseDomain(site).split('.').length - 1;
    const labels = site.split('.').slice(0, -suffix || undefined).filter((label) => label !== 'www');
    const parts = [account, ...account.split(/[^a-z0-9]+/), ...account.split(/[^a-z]+/), ...labels];
    return [...new Set(parts)].filter((p) => p.length >= MIN_RUN).sort((a, b) => b.length - a.length);
  }

  function markNames(text, names, used) {
    let found = false;
    for (const name of names) {
      for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) {
        used.fill(true, at, at + name.length);
        found = true;
      }
    }
    return found;
  }

  // ---- 常見的單字 ----

  // 用長得像的數字、符號代替字母。1 有人當 i，有人當 l，兩種都試
  const LOOKALIKE = { '@': 'a', 4: 'a', 3: 'e', '!': 'i', 0: 'o', $: 's', 5: 's', 7: 't' };
  const plainForms = (text) => ['i', 'l'].map((one) => text.replace(/[@43!0$571]/g, (c) => (c === '1' ? one : LOOKALIKE[c])));

  // 剩下的英文字母要全部在同一個單字裡。三個單字串起來的好記密碼不會中
  function markWord(text, used) {
    const { words } = lists();
    const letters = [...text].flatMap((c, i) => (/[a-z]/.test(c) && !used[i] ? [i] : []));
    if (!letters.length) return false;
    const last = letters[letters.length - 1];
    let best = null;
    for (const plain of plainForms(text)) {
      for (let start = 0; start <= letters[0]; start++) {
        for (let end = text.length; end > last && end - start >= 4; end--) {
          if (words.has(plain.slice(start, end)) && (!best || end - start > best.end - best.start)) best = { start, end };
        }
      }
    }
    if (best) used.fill(true, best.start, best.end);
    return !!best;
  }

  // 清單裡都是小寫。結尾多加幾個數字、符號的一樣好猜
  function inList(text) {
    const { list } = lists();
    for (let end = text.length; end >= MIN_LENGTH; end--) {
      const tail = text.slice(end);
      if (/[a-z]/.test(tail) || restOf(tail, []) >= MIN_REST) return false;
      if (list.has(text.slice(0, end))) return true;
    }
    return false;
  }

  // 為什麼太弱：'short'、'classes'、'common'、'personal'、'pattern'、'word'，不弱就回傳空字串
  function weakReason({ password, username, host }) {
    if (password.length < MIN_LENGTH) return 'short';
    if (charClasses(password) < 2) return 'classes';
    if (password.length > MAX_LENGTH) return '';
    const text = password.toLowerCase();
    if (inList(text)) return 'common';
    const used = new Array(text.length).fill(false);
    for (const mark of [markRuns, markRepeats, markDates]) mark(text, used);
    const patterned = used.includes(true);
    const withNames = [...used];
    if (markNames(text, personalNames(username, host), withNames) && restOf(text, withNames) < MIN_REST) return 'personal';
    if (patterned && restOf(text, used) < MIN_REST) return 'pattern';
    if (markWord(text, used) && restOf(text, used) < MIN_REST) return 'word';
    return '';
  }

  PK.weakPasswords = { weakReason };
})();
