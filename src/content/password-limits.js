'use strict';
// 看網站對新密碼的限制：密碼欄本身的設定，和旁邊的文字（包含網站跳出來的錯誤訊息）。只看網頁，不跟背景程式溝通。
(() => {
  const PK = (globalThis.PK ??= {});

  const PUNCTUATION = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~';

  // 長度取比較嚴的。兜不起來的不加，留原本的
  function addLength(limits, { min = 0, max = Infinity }) {
    const low = Math.max(limits.min ?? 0, min);
    const high = Math.min(limits.max ?? Infinity, max);
    if (low > high) return;
    if (low) limits.min = low;
    if (high < Infinity) limits.max = high;
  }

  // ---- 看懂文字。比對前全形先轉成半形，「６～１２」和「6~12」才一樣 ----

  // 接成一條規則。每一段自己包成一組，裡面才能直接寫「甲|乙」
  const rule = (...parts) => new RegExp(parts.map((p) => `(?:${p.source})`).join(''), 'i');

  const NUM = /(?<!\d)(\d{1,3})(?!\d)/;
  const UNIT =
    /\s*(?:個|个)?\s*(?:(?:alphanumeric|半形|半角)\s*)?(?:英文|英數|英数|字元|字符|字母|文字|字|碼|码|位|桁|characters?|chars?|letters?|alphanumeric|자|zeichen|символ|знак|ตัวอักษร|ตัว|อักขระ)/;
  const TO = /\s*(?:-|~|〜|–|—|到|至|與|与|和|及|to|and|und|bis|до|ถึง)\s*/;
  const LENGTH = /長度|长度|length|länge|длина|ความยาว/;
  // 「不可大於」是上限，「必須大於」是下限，差在前面有沒有否定。只寫「超過」的是錯誤訊息，也是上限
  const AT_MOST =
    /最多|至多|最長|最长|上限|最大|不[可得能要應应]以?(?:大於|大于|多於|多于)|(?<!(?<!不)[需須须要應应])(?:超過|超过)|\bmax(?:imum|imal)?|at most|up to|\bno (?:more|longer|greater) than|(?:\bnot|n['’]t|cannot)\b[^.\d]{0,20}(?:more|longer|greater) than|(?<!must |should )exceed|최대|höchstens|не более|не больше|максимум|ไม่เกิน|สูงสุด/;
  const AT_LEAST =
    /至少|最少|最短|小於|小于|少於|少于|低於|低于|(?<!不)[需須须要應应](?:大於|大于|多於|多于|超過|超过)|at least|\bmin(?:imum)?|\bno (?:less|fewer|shorter) than|(?<!(?:\bnot?|n['’]t|cannot)\b[^.\d]{0,20})(?:more|longer|greater) than|(?:must|should) exceed|少なくとも|최소|mindestens|не менее|не меньше|минимум|อย่างน้อย|ขั้นต่ำ/;
  const OR_LESS = /\s*(?:以內|以内|以下|まで|or less|or fewer|이하|이내)/;
  const OR_MORE = /\s*(?:以上|or more|or longer|이상|ขึ้นไป)/;
  // 中間可以夾幾個字，例如「最多可輸入 12 碼」
  const GAP = /\D{0,12}?/;

  const RANGE = [rule(NUM, TO, NUM, UNIT), rule(LENGTH, GAP, NUM, TO, NUM)];
  const MAX = [rule(AT_MOST, GAP, NUM, UNIT), rule(/長度上限|长度上限|最大長度|max(?:imum)? length/, GAP, NUM), rule(NUM, UNIT, OR_LESS)];
  const MIN = [
    rule(AT_LEAST, GAP, NUM, UNIT),
    rule(/最小長度|長度下限|min(?:imum)? length/, GAP, NUM),
    rule(NUM, UNIT, OR_MORE),
    rule(NUM, /\s*(?:\+|or more|oder mehr|(?:и|или) более)/, UNIT),
  ];

  // 上限比這個短的多半是別的規則，例如「最多 3 個連續字元」
  const TOO_SHORT = 6;
  // 文字可能讀錯，讀錯時密碼也不能太短
  const TEXT_MAX_FLOOR = 8;

  const PASSWORD = /密碼|密码|password|パスワード|비밀번호|passwort|kennwort|парол|รหัสผ่าน/i;
  const ACCOUNT = /帳號|账号|使用者名稱|user ?name|\baccount\b|ユーザー|아이디|benutzername|логин|имя пользователя|ชื่อผู้ใช้/i;
  // 「非英數字」是 ASP.NET 內建的錯誤訊息說符號的方式
  const SYMBOL = /特殊符號|特殊符号|特殊字元|特殊字符|特殊文字|符號|符号|標點|非英數|非字母|symbols?|special char(?:acter)?s?|punctuation|non[ -]?alphanumeric|記号|특수\s*문자|sonderzeichen|специальн\S*\s+символ\S*|спецсимвол\S*|อักขระพิเศษ|สัญลักษณ์/gi;
  const UPPER = /大寫|大写|大小寫|大小写|upper|capital|大文字|대문자|großbuchstabe|заглавн|прописн|ตัวพิมพ์ใหญ่/i;
  const DIGITS = /(?<!非英|非字母)(?:數字|数字)|(?<!非)英數|英数|numbers?\b|digits?\b|(?<!non[ -]?)alphanumeric|숫자|ziffer|zahl|цифр|ตัวเลข/i;
  // 英文和數字放在一起講的，中間最多隔幾個字
  const LETTERS_AND_DIGITS =
    /(?<!非)英數|英数字|英文[^。;]{0,8}(?:數字|数字)|(?:數字|数字)[^。;]{0,6}英文|(?<!非)字母[^。;]{0,6}(?:數字|数字)|letters?[^.;]{0,8}(?:numbers?|digits?)|(?<!non[ -]?)alphanumeric|영문[^.;]{0,6}숫자|buchstaben[^.;]{0,8}(?:zahlen|ziffern)|букв[^.;]{0,8}цифр|ตัวอักษร[^.;]{0,8}ตัวเลข/i;

  // 說「不可以」的字排前面，先比到的才算。後面接「包含」的一起吃掉，不然會被當成說「要包含」。
  // 「不可超過 12 碼」說的是長度，不算
  const NO = /不(?:可|能|得|要|允許|接受|支援|含)(?!超過|超过|少於|少于|低於)(?:包含|含有|含|使用|有)?|勿|禁止|避免|除|\bno\b(?! more| less| fewer| longer)|(?:\bnot|cannot)\b(?! exceed)(?: contain| include| use| have)?|without|except|avoid|\bkeine?\b|ohne|nicht|без|нельзя|ห้าม|ไม่(?!เกิน|น้อย)/;
  const YES = /需|須|必|應|至少|可|包含|含|\bmust\b(?! not)|\bmay\b|\bcan\b|\bshould\b|contain|includ|at least|\bone\b|mindestens|\bmuss\b|müssen|включая|(?<!не )должн?[аоеы]|ต้อง|มี/;
  const YES_OR_NO = new RegExp(`(${NO.source})|${YES.source}`, 'gi');
  const NO_AFTER = /^[^。，,；;.]{0,20}?(?:不(?:可|能|得|允許|接受|支援)|勿|禁止|除外|\bnot\b|使用できません|使えません|불가|nicht|не допуска|запрещ|ไม่)/i;
  // 列出來的符號：「!@#$」「! @ # $」「!, @, #, $」
  const SYMBOL_LIST = /(?:[!-/:-@[-`{-~]\s*(?:,\s+)?){3,}/;

  function firstMatch(text, patterns) {
    for (const re of patterns) {
      const m = text.match(re);
      if (m) return m.slice(1).map(Number);
    }
    return null;
  }

  function lengthFrom(text) {
    if (!/\d/.test(text)) return {};
    const range = firstMatch(text, RANGE);
    const [min, max] = range && range[0] <= range[1] ? range : [(firstMatch(text, MIN) || [])[0], (firstMatch(text, MAX) || [])[0]];
    return {
      min: min >= 4 && min <= 64 ? min : undefined,
      max: max >= TOO_SHORT ? Math.max(max, TEXT_MAX_FLOOR) : undefined,
    };
  }

  // 提到符號的地方，說的是可以用還是不能用。看同一句裡離得最近的「需要」「不可」
  function symbolRules(text) {
    const rules = { wanted: false, refused: false, only: '', banned: '' };
    for (const m of text.matchAll(SYMBOL)) {
      const before = text.slice(0, m.index).split(/[。.;；]/).pop();
      const after = text.slice(m.index + m[0].length);
      const said = [...before.matchAll(YES_OR_NO)].pop();
      const listed = after.slice(0, 80).match(SYMBOL_LIST);
      const refused = !!(said && said[1]) || NO_AFTER.test(listed ? after.replace(listed[0], '') : after);
      if (refused) rules.refused = true;
      else rules.wanted = true;
      if (!listed) continue;
      const chars = listed[0].replace(/,\s+/g, '').replace(/\s/g, '').replace(/^:/, '').replace(/^\(|\)$|[.,]$/g, '');
      if (new Set(chars).size < 3) continue;
      const lead = [...after.slice(0, listed.index).matchAll(YES_OR_NO)].pop();
      if (lead ? lead[1] : refused) rules.banned += chars;
      else rules.only ||= chars;
    }
    return rules;
  }

  function factsFrom(text) {
    const symbols = symbolRules(text);
    return { ...lengthFrom(text), ...symbols, plain: LETTERS_AND_DIGITS.test(text), upper: UPPER.test(text), digits: DIGITS.test(text) };
  }

  const saysSomething = (f) => Object.values(f).some(Boolean);

  // 同一段可能先講帳號再講密碼，從「密碼」開始讀。讀不到才讀整段，例如「8～16 碼的密碼」
  function readText(raw) {
    const text = String(raw).normalize('NFKC').replace(/\s+/g, ' ');
    const at = text.search(PASSWORD);
    const fromPassword = at < 0 ? {} : factsFrom(text.slice(at));
    if (saysSomething(fromPassword)) return fromPassword;
    return at >= 0 && ACCOUNT.test(text) ? {} : factsFrom(text);
  }

  // 每一段文字讀到的合起來：長度取比較嚴的，兜不起來的那段不算。
  // 回傳 { min, max, symbols, upper, digits, symbol }，沒讀到的沒有值。symbols 是收得下的符號，空字串是都不收
  function limitsFromTexts(texts) {
    const facts = texts.map(readText).filter(saysSomething);
    const limits = {};
    for (const f of facts) addLength(limits, f);
    const some = (key) => facts.some((f) => f[key]);
    const only = (facts.find((f) => f.only) || {}).only;
    const banned = facts.map((f) => f.banned || '').join('');
    if (some('refused') && !some('wanted')) limits.symbols = '';
    else if (only) limits.symbols = only;
    else if (banned) limits.symbols = [...PUNCTUATION].filter((c) => !banned.includes(c)).join('');
    else if (some('plain') && !some('wanted')) limits.symbols = '';
    if (some('upper')) limits.upper = true;
    if (some('digits')) limits.digits = true;
    if (some('wanted')) limits.symbol = true;
    return limits;
  }

  // ---- 密碼欄本身的設定 ----

  // 小於這個的不是密碼的長度限制
  const MIN_LENGTH = 4;
  const PROBE_MAX = 64;
  // 大小寫、數字輪流，沒有連續或重複的字。有些網站的格式不收 abc、111
  const SAMPLE = 'aA1bB2cC3dD4eE5fF6gG7hH8iI9jJ0kK1lL2mM3nN4oO5pP6qQ7rR8sS9tT0uU1v';
  // 比不過時要試 2 的次方次的格式，長度多一碼時間就加倍。長度從短的開始試，超過這個時間就不看了，網頁才不會卡住
  const PROBE_BUDGET_MS = 40;

  // pattern 是一條規則運算式。不自己解讀，拿樣本給瀏覽器比，看哪些長度、哪些符號收得下。寫壞的格式瀏覽器全都收
  function patternLimits(pattern) {
    const probe = document.createElement('input');
    probe.pattern = pattern;
    const accepts = (text) => {
      probe.value = text;
      return !probe.validity.patternMismatch;
    };
    const started = performance.now();
    // 先試只有英數字的。都不收的話，再試結尾加一個符號的
    for (const symbol of ['', ...'!@#$%&*_-.']) {
      const sample = (length) => SAMPLE.slice(0, length - symbol.length) + symbol;
      const lengths = [];
      for (let n = MIN_LENGTH; n <= PROBE_MAX; n++) {
        if (performance.now() - started > PROBE_BUDGET_MS) return {};
        if (accepts(sample(n))) lengths.push(n);
      }
      if (!lengths.length) continue;
      const min = lengths[0];
      const max = lengths[lengths.length - 1];
      const text = sample(Math.min(Math.max(min, 8), max));
      // 一定要有符號的，換掉那個符號來試，試出來的每一個都是單獨放就會過的
      const swap = symbol ? (c) => text.slice(0, -1) + c : (c) => text.slice(0, 3) + c + text.slice(4);
      const symbols = [...PUNCTUATION].filter((c) => accepts(swap(c)));
      return {
        min: min > MIN_LENGTH ? min : undefined,
        max: max < PROBE_MAX ? max : undefined,
        symbols: symbols.length < PUNCTUATION.length ? symbols.join('') : undefined,
        upper: !accepts(text.toLowerCase()),
        digits: !accepts(text.replace(/\d/g, 'x')),
        symbol: !!symbol,
      };
    }
    return {};
  }

  // 密碼欄自己設的限制。新密碼和確認密碼設的不一樣時，取比較嚴的
  function fieldLimits(fields) {
    const limits = {};
    for (const field of fields) {
      addLength(limits, { min: Math.max(field.minLength, 0), max: field.maxLength >= MIN_LENGTH ? field.maxLength : undefined });
      if (!field.pattern) continue;
      const found = patternLimits(field.pattern);
      addLength(limits, found);
      limits.symbols ??= found.symbols;
      for (const key of ['upper', 'digits', 'symbol']) limits[key] ||= found[key];
    }
    return limits;
  }

  // ---- 找密碼欄旁邊的文字 ----

  // 這些標籤前後的字算同一段，例如「6～<b>12</b> 碼」。碰到其他標籤就切開
  const INLINE = new Set(['a', 'abbr', 'b', 'code', 'em', 'font', 'i', 'label', 'mark', 'small', 'span', 'strong', 'sub', 'sup', 'u']);
  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'select', 'svg']);
  // 「顯示密碼」的勾選框常常緊貼著密碼欄，離勾選框近的文字還是密碼欄的說明
  const NOT_TYPED = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image']);
  // 很大的網頁只看前面這麼多，開清單時才不會卡
  const MAX_NODES = 20000;
  // 太長的是條款、文章，不是欄位的說明
  const MAX_TEXT = 300;
  // 沒寫到「密碼」的說明，離密碼欄這麼近才算，單位是 px
  const NEAR = 200;

  function blockOf(node) {
    let block = node.parentElement;
    while (block && INLINE.has(block.localName)) block = block.parentElement;
    return block;
  }

  // 網頁上的字，一段一段的。每一段是幾個文字節點
  function textRuns(root) {
    const accept = (node) => (SKIP.has(node.localName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, accept);
    const runs = [];
    let run = null;
    for (let i = 0; i < MAX_NODES && walker.nextNode(); i++) {
      const node = walker.currentNode;
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (!INLINE.has(node.localName)) run = null;
        continue;
      }
      const block = blockOf(node);
      if (!run || run.block !== block) runs.push((run = { block, nodes: [] }));
      run.nodes.push(node);
    }
    return runs.map((r) => r.nodes);
  }

  const textOf = (nodes) => nodes.map((n) => n.data).join('').trim();
  const useful = (text) => !!text && text.length <= MAX_TEXT && saysSomething(readText(text));

  function rectOf(nodes) {
    const range = document.createRange();
    range.setStartBefore(nodes[0]);
    range.setEndAfter(nodes[nodes.length - 1]);
    return range.getBoundingClientRect();
  }

  function gap(a, b) {
    const x = Math.max(a.left - b.right, b.left - a.right, 0);
    const y = Math.max(a.top - b.bottom, b.top - a.bottom, 0);
    return Math.hypot(x, y);
  }

  // 網頁上寫著限制、說的是這幾個密碼欄的文字。離得近的排前面。
  // hidden 是藏在表單裡的，有些網站的錯誤訊息一開始就在網頁裡，不符合才顯示
  function textsAround(fields, container) {
    const { isVisible } = PK.contentFields;
    const own = fields.map((f) => f.getBoundingClientRect());
    const others = Array.from(document.querySelectorAll('input, select, textarea'))
      .filter((el) => !NOT_TYPED.has(el.type) && !fields.includes(el) && isVisible(el))
      .map((el) => el.getBoundingClientRect());
    const shown = [];
    const hidden = [];
    // 看不看得見要重算版面，比較慢，整段有寫到限制的才算
    for (const run of textRuns(document.body || document.documentElement).filter((nodes) => useful(textOf(nodes)))) {
      // 同一段可能有看得見的說明，後面接著藏起來的錯誤訊息
      const inSight = run.filter((n) => isVisible(n.parentElement));
      const outOfSight = textOf(run.filter((n) => !inSight.includes(n)));
      if (useful(outOfSight) && PASSWORD.test(outOfSight) && container.contains(run[0])) hidden.push(outOfSight);
      const text = textOf(inSight);
      if (!useful(text)) continue;
      const rect = rectOf(inSight);
      const distance = Math.min(...own.map((r) => gap(rect, r)));
      const closest = distance <= NEAR && others.every((r) => gap(rect, r) >= distance);
      if (closest || PASSWORD.test(text)) shown.push({ text, distance });
    }
    shown.sort((a, b) => a.distance - b.distance);
    return { shown: shown.map((s) => s.text), hidden };
  }

  // 網頁明講是說明這個欄位的字：提示文字、標題、aria-describedby 指到的
  function fieldTexts(field) {
    const ids = ['aria-describedby', 'aria-errormessage'].flatMap((name) => (field.getAttribute(name) || '').split(/\s+/).filter(Boolean));
    const described = ids.map((id) => document.getElementById(id)).filter(Boolean);
    const texts = [field.placeholder, field.title, field.getAttribute('aria-label'), ...described.map((el) => el.textContent)];
    return texts.filter(Boolean).map((text) => text.slice(0, MAX_TEXT));
  }

  // 網站對新密碼的限制：{ min, max, symbols, upper, digits, symbol }，沒讀到的沒有值，見 limitsFromTexts()。
  // 欄位自己的設定比文字可靠，兩邊兜不起來時照欄位的
  function limitsFor(fields, container) {
    const own = fieldLimits(fields);
    const { shown, hidden } = textsAround(fields, container);
    const texts = [...fields.flatMap(fieldTexts), ...shown];
    let said = limitsFromTexts(texts);
    if (said.max === undefined) said = limitsFromTexts([...texts, ...hidden]);
    const limits = { min: own.min, max: own.max, symbols: own.symbols ?? said.symbols };
    for (const key of ['upper', 'digits', 'symbol']) limits[key] = !!(own[key] || said[key]);
    addLength(limits, said);
    return limits;
  }

  // 「產生短一點的」：網站沒說限制、又不收強密碼時用。只有英數字，幾乎每個網站都收
  const SHORT_LENGTH = 12;

  function shorter({ min = 0, max = Infinity }) {
    const length = Math.min(Math.max(SHORT_LENGTH, min), max);
    return { min: length, max: length, symbols: '', upper: true, digits: true };
  }

  PK.passwordLimits = { fieldLimits, limitsFor, limitsFromTexts, shorter };
})();
