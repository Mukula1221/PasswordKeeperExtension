'use strict';
// 產生強密碼。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;


  const CHAR_SETS = {
    lower: 'abcdefghijklmnopqrstuvwxyz',
    upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    digits: '0123456789',
  };

  // 0 到 maxExclusive-1 的亂數。抽到超過範圍就重抽，避免直接取餘數讓某些數字機率偏高。
  function randomInt(maxExclusive) {
    const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
    const buf = new Uint32Array(1);
    let x;
    do {
      crypto.getRandomValues(buf);
      x = buf[0];
    } while (x >= limit);
    return x % maxExclusive;
  }

  // 好記的密碼：單字數和可以用的分隔符號
  const WORDS_MIN = 3;
  const WORDS_MAX = 20;
  const SEPARATORS = ['-', '.', '_', ' '];

  function normalizeGeneratorOptions(raw) {
    const o = { ...PK.settings.DEFAULT_SETTINGS.generator, ...(raw || {}) };
    const clamp = (v, fallback, min = 4, max = 128) => {
      const n = parseInt(v, 10);
      return Math.min(Math.max(Number.isFinite(n) ? n : fallback, min), max);
    };
    o.mode = o.mode === 'words' ? 'words' : 'chars';
    o.minLength = clamp(o.minLength, 16);
    o.maxLength = Math.max(clamp(o.maxLength, 20), o.minLength);
    for (const k of ['upper', 'lower', 'digits', 'symbols', 'capitalize', 'addNumber']) o[k] = !!o[k];
    o.symbolSet = Array.from(new Set(String(o.symbolSet || '').replace(/\s/g, ''))).join('');
    o.words = clamp(o.words, 6, WORDS_MIN, WORDS_MAX);
    if (!SEPARATORS.includes(o.separator)) o.separator = '-';
    return o;
  }

  // 好記的密碼：從 EFF 單字表抽 words 個字，用分隔符號串起來。
  // 每個字被抽到的機率一樣，7772 個字裡抽一個約 12.9 bit，預設 6 個字約 77 bit。
  function generatePassphrase(o) {
    const list = PK.wordlist;
    const words = [];
    for (let i = 0; i < o.words; i++) {
      const w = list[randomInt(list.length)];
      words.push(o.capitalize ? w[0].toUpperCase() + w.slice(1) : w);
    }
    // 很多網站規定要有數字，接在隨機一個字的後面
    if (o.addNumber) words[randomInt(words.length)] += String(randomInt(10));
    return words.join(o.separator);
  }

  const SYMBOL = /[!-/:-@[-`{-~]/;

  // 網站的限制（content/password-limits.js 讀的）。網頁給的，格式不對的不理
  function cleanLimits(raw) {
    const limits = raw && typeof raw === 'object' ? raw : {};
    const number = (v) => (Number.isInteger(v) && v > 0 ? Math.min(Math.max(v, 4), 128) : undefined);
    const symbols = typeof limits.symbols === 'string' ? [...limits.symbols.slice(0, 64)].filter((c) => SYMBOL.test(c)).join('') : undefined;
    return { min: number(limits.min), max: number(limits.max), symbols, upper: limits.upper === true, digits: limits.digits === true, symbol: limits.symbol === true };
  }

  // 選項改成網站收得下的。長度盡量照使用者設的，超過網站的上限才縮短
  function fitLimits(options, { min = 0, max = 128, symbols, upper, digits, symbol }) {
    const o = { ...options };
    o.maxLength = Math.min(Math.max(o.maxLength, min), max);
    o.minLength = Math.min(Math.max(o.minLength, min), o.maxLength);
    if (upper) o.upper = o.lower = true;
    if (digits) o.digits = true;
    if (symbol) o.symbols = true;
    if (symbols === '') o.symbols = false;
    else if (symbols) o.symbolSet = [...o.symbolSet].filter((c) => symbols.includes(c)).join('') || symbols;
    if (!o.symbolSet) o.symbols = false;
    if (!o.upper && !o.lower && !o.digits && !o.symbols) o.upper = o.lower = o.digits = true;
    return o;
  }

  // 網站有上限時單字可以少幾個，少於 4 個太好猜，改用隨機字元
  const WORDS_FEWEST = 4;

  // 好記的密碼照網站的限制調整：換分隔符號、加大寫、加數字、少幾個單字。怎麼調都不合就回傳空字串
  function passphraseFor(o, { min = 0, max = Infinity, symbols, upper, digits, symbol }) {
    const accepts = (c) => (symbols === undefined || symbols.includes(c)) && !(symbol && c === ' ');
    const separator = [o.separator, ...SEPARATORS].find(accepts);
    if (!separator) return '';
    for (let words = o.words; words >= Math.min(o.words, WORDS_FEWEST); words--) {
      const password = generatePassphrase({ ...o, words, separator, capitalize: o.capitalize || upper, addNumber: o.addNumber || digits });
      if (password.length >= min && password.length <= max) return password;
    }
    return '';
  }

  // 隨機字元：長度在 minLength 到 maxLength 之間隨機；每一種勾選的字元至少出現一次。
  // rawLimits 是網站的限制，只影響這一次
  function generatePassword(options, rawLimits) {
    const limits = cleanLimits(rawLimits);
    let o = normalizeGeneratorOptions(options);
    if (o.mode === 'words') {
      const password = passphraseFor(o, limits);
      if (password) return { password, options: o };
    }
    if (rawLimits) o = fitLimits(o, limits);
    const pools = [];
    if (o.lower) pools.push(CHAR_SETS.lower);
    if (o.upper) pools.push(CHAR_SETS.upper);
    if (o.digits) pools.push(CHAR_SETS.digits);
    if (o.symbols) {
      if (!o.symbolSet) throw new Error(t('bg_gen_symbols_empty'));
      pools.push(o.symbolSet);
    }
    if (!pools.length) throw new Error(t('bg_gen_no_charset'));
    const length = o.minLength + randomInt(o.maxLength - o.minLength + 1);
    if (length < pools.length) throw new Error(t('bg_gen_too_short'));
    const all = pools.join('');
    const chars = pools.map((pool) => pool[randomInt(pool.length)]);
    while (chars.length < length) chars.push(all[randomInt(all.length)]);
    // 洗牌，不然開頭永遠是「每類一個」的固定順序
    for (let i = chars.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return { password: chars.join(''), options: o };
  }

  // ---- 產生紀錄：真的用到的密碼留一份，網站沒存成功時找得回來 ----
  // 放在 vault 的 meta.generated，跟帳號一起加密，完整備份也會帶。
  // 只記「用到」的：網頁上的「產生強密碼」、小視窗按「複製」或「填入頁面」。小視窗每改一次選項就重產一次，那些不記。

  const GENERATED_MAX = 20;

  async function noteGenerated(password, host) {
    if (!password) return;
    await PK.vault.modifyVault((vault) => {
      const list = Array.isArray(vault.meta.generated) ? vault.meta.generated : [];
      // 同一組按了複製又按填入，只記一次
      if (list[0] && list[0].password === password) return;
      list.unshift({ id: crypto.randomUUID(), password: String(password), host: String(host || ''), at: Date.now() });
      vault.meta.generated = list.slice(0, GENERATED_MAX);
    });
  }

  async function listGenerated() {
    const { meta } = await PK.vault.loadVault();
    return Array.isArray(meta.generated) ? meta.generated : [];
  }

  // 備份檔裡的紀錄合進這台的，新的在前面，一樣最多留 20 組。同一組重複匯入不會變多
  function mergeGenerated(mine, rows) {
    const now = Date.now();
    const list = Array.isArray(mine) ? [...mine] : [];
    for (const row of rows) {
      if (!row || typeof row.password !== 'string' || !row.password || !(row.at > 0)) continue;
      const at = Math.min(row.at, now);
      if (list.some((g) => g.password === row.password && g.at === at)) continue;
      list.push({ id: crypto.randomUUID(), password: row.password, host: typeof row.host === 'string' ? row.host : '', at });
    }
    return list.sort((a, b) => b.at - a.at).slice(0, GENERATED_MAX);
  }

  // id 沒給就全部清掉
  async function deleteGenerated(id) {
    await PK.vault.modifyVault((vault) => {
      const list = Array.isArray(vault.meta.generated) ? vault.meta.generated : [];
      vault.meta.generated = id ? list.filter((g) => g.id !== id) : [];
    });
    return listGenerated();
  }

  PK.generator = { deleteGenerated, generatePassword, listGenerated, mergeGenerated, normalizeGeneratorOptions, noteGenerated };
})();
