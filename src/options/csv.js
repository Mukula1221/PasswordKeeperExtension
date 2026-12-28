'use strict';
// CSV 檔的讀和寫。只處理文字，不碰畫面。
(() => {
  const PK = (globalThis.PK ??= {});

  // 匯出的欄位和 Edge、Chrome 匯出的一樣：name,url,username,password,note。Chrome、Edge、Firefox、Safari 都能直接匯入。
  // 匯入這邊另外看得懂 Firefox、Safari 和常見密碼管理程式的檔案。

  // 瀏覽器匯出的是 UTF-8。用 Excel 打開再存檔會變成 Big5，UTF-8 解不開就改用 Big5 讀。
  async function readCsvText(file) {
    const buf = await file.arrayBuffer();
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      return new TextDecoder('big5').decode(buf);
    }
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += c;
        }
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ',') {
        row.push(field);
        field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += c;
      }
    }
    if (field !== '' || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter((r) => r.some((v) => v !== ''));
  }

  // Chrome / Edge：name,url,username,password,note
  // Firefox：url,username,password,httpRealm,formActionOrigin,guid,timeCreated,timeLastUsed,timePasswordChanged
  // Safari：Title,URL,Username,Password,Notes,OTPAuth
  // 欄位名稱不分大小寫，順序不拘，認不得的欄位不管
  const HEADER_ALIASES = {
    url: ['url', 'login_uri', 'website', 'site', 'web site', 'hostname', 'origin'],
    username: ['username', 'login_username', 'user', 'login', 'account'],
    password: ['password', 'login_password', 'pass'],
    note: ['note', 'notes', 'comment', 'comments', 'extra'],
    // Firefox 的時間是毫秒，有的話新增的帳號沿用，也拿來判斷檔案裡的密碼是不是比較舊
    createdAt: ['timecreated'],
    lastUsedAt: ['timelastused'],
    passwordChangedAt: ['timepasswordchanged'],
  };

  function mapHeader(headerRow) {
    const lower = headerRow.map((h) => h.trim().toLowerCase());
    const idx = {};
    for (const [key, names] of Object.entries(HEADER_ALIASES)) {
      idx[key] = lower.findIndex((h) => names.includes(h));
    }
    return idx;
  }

  // 只是給使用者看「讀到的是哪種檔」，認不出來也照樣匯入
  function csvSource(headerRow) {
    const h = headerRow.map((x) => x.trim().toLowerCase());
    if (h.includes('timepasswordchanged') || h.includes('httprealm')) return 'Firefox';
    if (h.includes('otpauth') && h.includes('title') && !h.includes('favorite')) return 'Safari';
    if (h[0] === 'name' && ['url', 'username', 'password'].every((k) => h.includes(k))) return 'Chrome / Edge';
    return '';
  }

  // 讀出檔案裡的帳號，rows 是背景程式 entries.import 要的格式。
  // problem 是 'empty'（沒有資料）或 'header'（找不到網址、密碼欄），沒問題是空字串
  function rowsFromCsv(text) {
    const [header, ...lines] = parseCsv(text);
    if (!lines.length) return { problem: 'empty' };
    const idx = mapHeader(header);
    if (idx.url < 0 || idx.password < 0) return { problem: 'header' };
    const cell = (line, key) => (idx[key] >= 0 ? line[idx[key]] || '' : '');
    const rows = lines.map((line) => {
      const row = { url: cell(line, 'url'), username: cell(line, 'username'), password: cell(line, 'password'), note: cell(line, 'note') };
      for (const key of ['createdAt', 'lastUsedAt', 'passwordChangedAt']) {
        const time = Number(cell(line, key));
        if (time > 0) row[key] = time;
      }
      return row;
    });
    return { problem: '', rows, source: csvSource(header) };
  }

  const csvField = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';

  // 開頭的 BOM 讓 Excel 直接開也能正確顯示中文。BOM 黏在第一欄 name 上，瀏覽器本來就不讀 name，不影響匯入
  function csvFrom(entries) {
    const lines = entries.map((e) => [e.host, e.origin || 'https://' + e.host, e.username, e.password, e.note || ''].map(csvField).join(','));
    return '\uFEFF' + ['name,url,username,password,note', ...lines].join('\r\n');
  }

  // Chrome、Edge 一個檔案最多匯入 3000 筆，超過的話整個檔案都不收，所以分成幾個檔。
  // 單一欄位太長的那一筆也會被略過：網址 2048 字，帳號、密碼、備註各 1000 字。
  const BROWSER_CSV_MAX_ROWS = 3000;

  function tooLongForBrowser(e) {
    return (e.origin || '').length > 2048 || (e.username || '').length > 1000 || e.password.length > 1000 || (e.note || '').length > 1000;
  }

  PK.csv = { BROWSER_CSV_MAX_ROWS, csvFrom, readCsvText, rowsFromCsv, tooLongForBrowser };
})();
