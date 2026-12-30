// 拍 README 的截圖，存到 docs/images/<語言>/。改了畫面之後重拍一次，三份 README 的圖就會跟著換。
//   node test/e2e/readme-shots.js                    三種語言全拍，大約 1 到 2 分鐘
//   node test/e2e/readme-shots.js en                 只拍英文
//   node test/e2e/readme-shots.js en popup,themes    只拍名稱是 popup、themes 的，名稱見下面的 GROUPS
// 用真的 Edge 裝擴充功能來拍，看不到視窗。網站、帳號、密碼都是編的，網域用保留給文件用的 example.com。
// 結束代碼：0 全拍到、1 有拍不到的。
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { findBrowser, copyExtension, launch, findServiceWorker, openPage, attachWorker, sleep, WORK } = require('./lib');

const ROOT = path.join(__dirname, '..', '..');
const LANGS = ['zh-TW', 'en', 'ja'];
// 一組開一個瀏覽器。同一組照順序拍，會改到資料的放後面，locked 會把工具鎖上，一定要最後
const GROUPS = [
  ['welcome', 'save-prompt', 'pick-account', 'generate'],
  ['popup', 'manage-passwords', 'manage-health', 'manage-select'],
  ['manage-backup', 'manage-lock', 'field-labels', 'pick-button', 'locked'],
  ['themes'],
];
// 同時開幾個瀏覽器，一個大約要 1 GB 記憶體
const BROWSERS_MAX = 6;
// 圖的像素是畫面的 2 倍，高解析度的螢幕看才不會糊
const SCALE = 2;
const DAY = 86400000;

// 示範網站上的字
const SITE_TEXT = {
  'zh-TW': {
    shop: '小島選物', login: '會員登入', user: 'Email', pass: '密碼', submit: '登入', welcomeBack: '歡迎回來', welcomeSub: '你的訂單和收藏都在這裡。',
    signup: '建立帳號', newPass: '新密碼', again: '再輸入一次', create: '註冊',
    hr: '員工入口', company: '公司代碼', employee: '員工編號', wiki: '內部知識庫', ssoSub: '請用單一登入進入', sso: '用公司帳號登入', note: '公司採購用，發票寄總務',
  },
  en: {
    shop: 'Island Goods', login: 'Sign in', user: 'Email', pass: 'Password', submit: 'Sign in', welcomeBack: 'Welcome back', welcomeSub: 'Your orders and favorites are here.',
    signup: 'Create account', newPass: 'New password', again: 'Confirm password', create: 'Sign up',
    hr: 'Employee portal', company: 'Company code', employee: 'Employee ID', wiki: 'Team wiki', ssoSub: 'Use single sign-on to continue', sso: 'Sign in with company account', note: 'For company purchases',
  },
  ja: {
    shop: 'しま雑貨店', login: 'ログイン', user: 'メールアドレス', pass: 'パスワード', submit: 'ログイン', welcomeBack: 'おかえりなさい', welcomeSub: '注文とお気に入りはこちらです。',
    signup: 'アカウント作成', newPass: '新しいパスワード', again: 'もう一度入力', create: '登録',
    hr: '社員ポータル', company: '会社コード', employee: '社員番号', wiki: '社内ナレッジ', ssoSub: 'シングルサインオンを使ってください', sso: '会社アカウントでログイン', note: '会社の購入用',
  },
};

const SITE_CSS = `
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; font: 15px/1.5 "Segoe UI", "Microsoft JhengHei UI", "Yu Gothic UI", sans-serif; color: #24303a; background: linear-gradient(160deg, #eef3f6, #dfe8ee); }
header { display: flex; align-items: center; gap: 10px; padding: 14px 28px; background: #dbe5eb; border-bottom: 1px solid #c6d3dc; font-weight: 600; }
header i { width: 22px; height: 22px; border-radius: 6px; background: #e08a4b; }
main { width: 340px; margin: 64px auto 0; padding: 24px; background: #fff; border: 1px solid #d8e1e8; border-radius: 12px; box-shadow: 0 6px 24px #24303a14; }
h1 { margin: 0 0 14px; font-size: 20px; }
p { color: #52616d; }
label { display: block; margin: 12px 0 4px; font-size: 13px; color: #52616d; }
input { width: 100%; height: 38px; padding: 0 10px; border: 1px solid #b9c6d0; border-radius: 8px; font: inherit; }
button { width: 100%; height: 40px; margin-top: 20px; border: 0; border-radius: 8px; background: #35566f; color: #fff; font: inherit; font-weight: 600; }`;

function sitePages(lang) {
  const s = SITE_TEXT[lang];
  const page = (title, body) =>
    `<!doctype html><html lang="${lang}"><meta charset="utf-8"><title>${title}</title><link rel="icon" href="data:,"><style>${SITE_CSS}</style><header><i></i>${title}</header><main>${body}</main></html>`;
  const field = (id, label, attrs) => `<label for="${id}">${label}</label><input id="${id}" ${attrs}>`;
  const form = (title, fields, submit) => `<h1>${title}</h1><form action="/home">${fields.join('')}<button>${submit}</button></form>`;
  const user = field('u', s.user, 'name="email" type="email" autocomplete="username"');
  return {
    'https://shop.example.com/login': page(s.shop, form(s.login, [user, field('p', s.pass, 'name="password" type="password" autocomplete="current-password"')], s.submit)),
    'https://shop.example.com/home': page(s.shop, `<h1>${s.welcomeBack}</h1><p>${s.welcomeSub}</p>`),
    'https://news.example.org/signup': page(
      'Daily Example',
      form(s.signup, [user, field('p1', s.newPass, 'name="newpw" type="password" autocomplete="new-password"'), field('p2', s.again, 'name="confirm" type="password" autocomplete="new-password"')], s.create)
    ),
    'https://hr.example.com/login': page(s.hr, form(s.login, [field('c', s.company, 'name="company"'), field('u', s.employee, 'name="empno"'), field('p', s.pass, 'name="password" type="password"')], s.submit)),
    'https://hr.example.com/home': page(s.hr, `<h1>${s.welcomeBack}</h1>`),
    'https://wiki.example.com/': page(s.wiki, `<h1>${s.login}</h1><p>${s.ssoSub}</p><button id="sso" type="button">${s.sso}</button>`),
  };
}

// used、changed 是幾天前用過、改過密碼。兩個網站同一組密碼、太弱、超過一年沒改、HTTP 各放一種，健檢的標籤才會出現
const demoEntries = (lang) => [
  { host: 'shop.example.com', username: 'demo.user@example.com', password: 'Tz7!mGq2#vLp9xWd', used: 0, changed: 40, note: SITE_TEXT[lang].note, history: [{ password: 'Hb4$kWn8@rYc3sJf', changed: 40 }, { password: 'Vd6%pXt1&zQm5eRg', changed: 300 }] },
  { host: 'shop.example.com', username: 'team-orders@example.com', password: 'Kc5^wNj8*tHs2bFy', used: 3, changed: 90 },
  { host: 'mail.example.com', username: 'demo.user@example.com', password: 'Lm3&dRv7!yPx6gQa', used: 1, changed: 20 },
  { host: 'forum.example.net', username: 'demo-user', password: 'Wf9#sBk4$nTz1cHe', used: 6, changed: 120 },
  { host: 'travel.example.org', username: 'demo.user@example.com', password: 'Wf9#sBk4$nTz1cHe', used: 15, changed: 130 },
  { host: 'music.example.com', username: 'demo.user@example.com', password: 'Taiwan2024', used: 9, changed: 200 },
  { host: 'library.example.org', username: 'A-20481', password: 'Gp2@vDc8^mSx5jZu', used: 30, changed: 420 },
  { host: 'hr.example.com', username: 'E12345', password: 'Ny6*fQw3%hJk9tLb', used: 1, changed: 60 },
  { host: 'nas.example.com', origin: 'http://nas.example.com', username: 'admin', password: 'Xe1$gUa7&rBv4pMd', used: 2, changed: 75 },
];

// 管理頁、解鎖視窗：假裝這台電腦有 Windows Hello，驗證一直等著，每台電腦拍出來才會一樣
const HELLO_READY = `{
  window.close = () => {};
  if (globalThis.PublicKeyCredential) PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => true;
  navigator.credentials.get = () => new Promise(() => {});
}`;

// 小視窗開在分頁裡的話，「目前分頁」會變成它自己，所以把這個查詢導到示範網站
const POPUP_STUB = `{
  const q = chrome.tabs.query.bind(chrome.tabs);
  chrome.tabs.query = async (info) => (info && info.active && info.currentWindow ? q({ url: 'https://shop.example.com/*' }) : q(info));
  window.close = () => {};
}`;

// 等不到就丟錯誤。lib.js 的 until 等不到只回傳假值，截圖會照拍，拍到還沒畫好的畫面也不會發現
async function waitFor(what, fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await fn()) return;
    } catch {
      // 頁面正在跳轉時 eval 會失敗，再試一次
    }
    await sleep(100);
  }
  throw new Error('等不到' + what);
}

// 一個瀏覽器裡拍圖用的工具
function createStudio(lang, { cdp, worker, base }) {
  const outDir = path.join(ROOT, 'docs', 'images', lang);
  fs.mkdirSync(outDir, { recursive: true });
  const pages = sitePages(lang);

  // 示範網站的網域不存在，瀏覽器要連出去之前就由這裡回答，網址才能是 https://shop.example.com
  async function serveSites(page) {
    cdp.on((m) => {
      if (m.sessionId !== page.sessionId || m.method !== 'Fetch.requestPaused') return;
      const { requestId, request } = m.params;
      const html = pages[request.url.split('?')[0]];
      const reply = { requestId, responseCode: html ? 200 : 404, responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }], body: Buffer.from(html || '').toString('base64') };
      page.send('Fetch.fulfillRequest', reply).catch(() => {
        // 頁面在回答之前就換掉或關掉了，不用理
      });
    });
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  }

  const resize = (page, width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: SCALE, mobile: false });

  async function open(url, { width = 760, height = 520, init } = {}) {
    const page = await openPage(cdp, 'about:blank', init);
    if (url.startsWith('https:')) await serveSites(page);
    await resize(page, width, height);
    await page.send('Emulation.setScrollbarsHidden', { hidden: true });
    await cdp.send('Target.activateTarget', { targetId: page.targetId });
    await page.send('Page.bringToFront');
    await page.goto(url, 400);
    return page;
  }

  // width、height 有給就只留左上角那一塊
  async function save(page, name, width, height) {
    // 等按鈕的顏色漸變和清單的淡入做完
    await sleep(500);
    const clip = width ? { clip: { x: 0, y: 0, width, height, scale: 1 } } : {};
    const { data } = await page.send('Page.captureScreenshot', { format: 'webp', quality: 88, ...clip });
    fs.writeFileSync(path.join(outDir, name + '.webp'), Buffer.from(data, 'base64'));
  }

  const close = (page) => cdp.send('Target.closeTarget', { targetId: page.targetId });
  const run = (page, code) => page.eval(`(() => { ${code}; return true; })()`);
  const shadowHas = (page, text) => waitFor('網頁上的「' + text + '」', async () => (await page.shadowTexts()).some((t) => t.includes(text)));
  // 點欄位，等清單列出 text。剛改過視窗大小時，瀏覽器的通知可能晚到，清單會收起來，再點一次
  async function openList(page, field, text) {
    for (let tries = 1; ; tries++) {
      await page.eval('document.activeElement.blur()');
      await page.click(field);
      try {
        return await waitFor('網頁上的「' + text + '」', async () => (await page.shadowTexts()).some((x) => x.includes(text)), 3000);
      } catch (err) {
        if (tries === 3) throw err;
      }
    }
  }
  const type = (page, id, value) =>
    run(page, `const box = document.getElementById('${id}'); box.value = ${JSON.stringify(value)}; for (const e of ['input', 'change']) box.dispatchEvent(new Event(e, { bubbles: true }))`);
  const filled = (page, ...ids) => waitFor('自動填入', () => page.eval(ids.map((id) => `document.getElementById('${id}').value !== ''`).join(' && ')));

  async function openManager(tab, height, width = 1120) {
    const page = await open(base + 'src/options/options.html#' + tab, { width, height, init: HELLO_READY });
    await waitFor('管理頁的帳號清單', () => page.eval(`document.querySelectorAll('.entry-row').length > 0`));
    return page;
  }
  // 視窗縮到剛好看得到 id 這一塊的下緣。每種語言的字長短不同，寫死高度會切到
  async function fitTo(page, id, width = 1120) {
    let bottom = 0;
    // 有些資料晚一點才畫出來，會把下面的往下推，等到不再動了才量得準
    await waitFor('版面排好', async () => {
      const before = bottom;
      await sleep(300);
      bottom = await page.eval(`Math.ceil(document.getElementById('${id}').getBoundingClientRect().bottom)`);
      return bottom === before;
    });
    await resize(page, width, bottom + 12);
  }
  // 選左邊清單的一筆，舊密碼順便展開
  const pickEntry = (page, host) =>
    run(page, `[...document.querySelectorAll('.entry-row')].find((r) => r.textContent.includes('${host}')).querySelector('.entry-open').click(); document.querySelectorAll('#detailPane details').forEach((d) => { d.open = true; })`);

  return { worker, base, open, save, close, run, shadowHas, openList, type, filled, openManager, fitTo, pickEntry };
}

const SHOTS = {
  async welcome({ base, open, fitTo, save, close }) {
    const page = await open(base + 'src/welcome/welcome.html', { height: 800, init: HELLO_READY });
    await waitFor('引導頁', () => page.eval(`!document.getElementById('stepBackup').hidden`));
    await fitTo(page, 'stepBackup', 760);
    await save(page, 'welcome');
    await close(page);
  },

  async 'save-prompt'({ open, save, close, type, filled, shadowHas }, t) {
    const page = await open('https://shop.example.com/login');
    await filled(page, 'u', 'p');
    await type(page, 'u', 'new-member@example.com');
    await type(page, 'p', 'Rk8!nVb3#sWq6zTe');
    await page.click('button');
    await shadowHas(page, t('cs_save'));
    await save(page, 'save-prompt', 760, 290);
    await close(page);
  },

  async 'pick-account'({ open, save, close, filled, openList }) {
    const page = await open('https://shop.example.com/login');
    await filled(page, 'u', 'p');
    await openList(page, '#u', 'team-orders');
    await save(page, 'pick-account', 760, 430);
    await close(page);
  },

  async generate({ open, save, close, type, openList }, t) {
    const page = await open('https://news.example.org/signup');
    await type(page, 'u', 'demo.user@example.com');
    await openList(page, '#p1', t('ext_name'));
    await save(page, 'generate', 760, 500);
    await close(page);
  },

  async popup({ base, open, save, close, run }) {
    const site = await open('https://shop.example.com/login');
    const popup = await open(base + 'src/popup/popup.html', { width: 360, height: 600, init: POPUP_STUB });
    // 真的小視窗高度跟著內容，下面空的部分不要拍進來
    const savePopup = async (name) => save(popup, name, 360, await popup.eval(`Math.ceil(document.getElementById('tabbar').getBoundingClientRect().bottom)`));
    const search = (text) => run(popup, `const box = document.getElementById('search'); box.focus(); box.value = '${text}'; box.dispatchEvent(new Event('input', { bubbles: true }))`);

    await waitFor('小視窗的帳號', () => popup.eval(`document.getElementById('list').children.length === 2`));
    await savePopup('popup-site');
    await search('demo');
    await waitFor('搜尋結果', () => popup.eval(`document.getElementById('searchList').children.length > 1`));
    await sleep(300);
    await savePopup('popup-search');
    await search('');
    await popup.click('#genBtn');
    await waitFor('產生的密碼', () => popup.eval(`document.getElementById('genOut').value !== ''`));
    // 滑鼠移開，分頁按鈕才不會留著滑過的底色
    await popup.moveTo(5, 5);
    await sleep(300);
    await savePopup('popup-generate');
    await close(popup);
    await close(site);
  },

  async 'manage-passwords'({ openManager, pickEntry, save, close }) {
    const page = await openManager('passwords', 740);
    await pickEntry(page, 'shop.example.com');
    await save(page, 'manage-passwords');
    await close(page);
  },

  async 'manage-health'({ openManager, pickEntry, save, close, run }, t) {
    const page = await openManager('passwords', 420);
    const chips = `[...document.querySelectorAll('#healthChips .chip-btn')]`;
    const label = JSON.stringify(t('opt_health_tag_weak'));
    await waitFor('健檢的四個標籤', () => page.eval(chips + '.length === 4'));
    // 第一個是重複使用，第二個是太弱
    await run(page, chips + '[1].click()');
    await waitFor('只剩太弱的那一筆', () => page.eval(`(() => { const rows = [...document.querySelectorAll('.entry-row')]; return rows.length === 1 && rows[0].textContent.includes(${label}); })()`));
    await pickEntry(page, 'music.example.com');
    await save(page, 'manage-health');
    await close(page);
  },

  async 'manage-select'({ openManager, save, close, run }) {
    const page = await openManager('passwords', 610);
    await page.click('#selectMode');
    await waitFor('勾選用的方框', () => page.eval(`document.querySelectorAll('.entry-row input[type=checkbox]').length > 2`));
    await run(page, `[...document.querySelectorAll('.entry-row input[type=checkbox]')].slice(0, 3).forEach((c) => c.click())`);
    await save(page, 'manage-select');
    await close(page);
  },

  async 'manage-backup'({ openManager, fitTo, save, close }) {
    const page = await openManager('backup', 900);
    await fitTo(page, 'logDetails');
    await save(page, 'manage-backup');
    await close(page);
  },

  async 'manage-lock'({ openManager, fitTo, save, close, run }) {
    const page = await openManager('settings', 900);
    await run(page, `document.getElementById('lockBlock').open = true`);
    await sleep(300);
    await fitTo(page, 'lockBlock');
    await save(page, 'manage-lock');
    await close(page);
  },

  // 先真的登入一次、存起來，小管家才知道三個欄位各是什麼
  async 'field-labels'({ worker, open, save, close, type, filled, shadowHas, openList }, t) {
    const url = 'https://hr.example.com/login';
    await worker.eval(`modifyEntries((list) => { list.splice(list.findIndex((e) => e.host === 'hr.example.com'), 1); return true; })`);
    const first = await open(url);
    await type(first, 'c', 'DEMO-01');
    await type(first, 'u', 'E12345');
    await type(first, 'p', 'Ny6*fQw3%hJk9tLb');
    await first.click('button');
    await shadowHas(first, t('cs_save'));
    // 提示剛出現時不收點擊，防點擊劫持（見 content/user-meant.js）
    await sleep(800);
    await first.clickShadow(t('cs_save'));
    await waitFor('存好三個欄位', () => worker.eval(`loadEntries().then((list) => list.some((e) => e.host === 'hr.example.com' && e.form))`));
    await close(first);

    const page = await open(url, { height: 560 });
    await filled(page, 'c', 'u', 'p');
    await openList(page, '#u', t('cs_wrong_fill'));
    await sleep(800);
    await page.clickShadow(t('cs_wrong_fill'), 'DIV');
    await sleep(400);
    await save(page, 'field-labels', 760, 500);
    await close(page);
  },

  async 'pick-button'({ worker, open, save, close, shadowHas }, t) {
    const page = await open('https://wiki.example.com/', { width: 940, height: 460 });
    // 跟小視窗按「開始選」送的是同一個訊息
    await worker.eval(`chrome.tabs.query({ url: 'https://wiki.example.com/*' }).then(([tab]) => chrome.tabs.sendMessage(tab.id, { type: 'pickStart' })).then(() => true)`);
    await sleep(600);
    await page.click('#sso');
    await shadowHas(page, t('cs_save'));
    await save(page, 'pick-button', 940, 340);
    await close(page);
  },

  // 每種色系拍一張管理頁，排成 4 欄 2 列合成一張
  async themes({ worker, open, openManager, pickEntry, save, close }) {
    const cells = [];
    for (const theme of ['teal', 'white', 'rose', 'amber', 'violet', 'wisteria', 'midnight', 'dark']) {
      await useTheme(worker, theme);
      const page = await openManager('passwords', 600, 960);
      await pickEntry(page, 'shop.example.com');
      await sleep(400);
      const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
      const name = await page.eval(`document.querySelector('#themeMenu [data-theme-choice="${theme}"] .name').textContent.trim()`);
      cells.push(`<figure><img src="data:image/png;base64,${data}"><figcaption>${name}</figcaption></figure>`);
      await close(page);
    }
    const sheet = await open('about:blank', { width: 1120, height: 600 });
    const { frameTree } = await sheet.send('Page.getFrameTree');
    const css = `body { margin: 0; padding: 16px; background: #fff; display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; font: 14px "Segoe UI", "Microsoft JhengHei UI", "Yu Gothic UI", sans-serif; color: #24303a; }
figure { margin: 0; text-align: center; } img { width: 100%; display: block; border: 1px solid #cfd8de; border-radius: 8px; } figcaption { padding-top: 6px; }`;
    await sheet.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: `<!doctype html><meta charset="utf-8"><style>${css}</style>${cells.join('')}` });
    await waitFor('八張小圖', () => sheet.eval(`document.images.length === 8 && [...document.images].every((i) => i.complete)`));
    await save(sheet, 'themes', 1120, await sheet.eval('Math.ceil(document.body.getBoundingClientRect().height)'));
    await close(sheet);
  },

  async locked({ worker, base, open, save, close, openList }, t) {
    // 假的系統驗證鑰匙，只是讓工具鎖得起來，不會真的拿來驗
    await worker.eval(`(async () => {
      await chrome.storage.local.set({ webauthn: { id: 'AAAA', alg: -7, publicKey: 'AAAA', transports: [], createdAt: 1 } });
      const { lock } = await getSettings();
      await setSettings({ lock: { ...lock, enabled: true } });
      await setLocked(true);
      return true;
    })()`);
    const page = await open('https://shop.example.com/login', { height: 460 });
    await openList(page, '#u', t('ext_name'));
    await save(page, 'locked-page', 760, 420);
    const unlock = await open(base + 'src/unlock/unlock.html', { width: 460, height: 268, init: HELLO_READY });
    await save(unlock, 'unlock');
    await close(unlock);
    await close(page);
  },
};

const useTheme = (worker, theme) => worker.eval(`chrome.storage.local.set({ uiTheme: '${theme}' }).then(() => true)`);

// 放進示範帳號，和看起來用了一陣子的自動備份
const seed = (worker, lang) =>
  worker.eval(`(async () => {
    const seeds = ${JSON.stringify(demoEntries(lang))};
    const now = Date.now();
    const ago = (days) => now - days * ${DAY};
    for (const { host, origin, username, password, note } of seeds) {
      await handlers['entries.save']({ entry: { host, origin: origin || 'https://' + host, username, password, note: note || '' } }, { url: extensionOrigin() + '/src/options/options.html' });
    }
    await modifyEntries((entries) => {
      for (const s of seeds) {
        const history = (s.history || []).map((h) => ({ password: h.password, changedAt: ago(h.changed) }));
        Object.assign(entries.find((e) => e.host === s.host && e.username === s.username), { lastUsedAt: ago(s.used), passwordChangedAt: ago(s.changed), createdAt: ago(s.changed + 200), history });
      }
      return true;
    });
    const noon = (days) => new Date(ago(days)).setHours(12, 0, 0, 0);
    const { autoBackup } = await getSettings();
    await chrome.storage.local.set({ autoBackupKey: await createBackupKeyPair('demo-only-backup', 1000) });
    await setSettings({
      lastBackupAt: noon(1),
      backupLog: [1, 2, 4, 7].map((days) => ({ id: 'log-' + days, at: noon(days), kind: 'auto', path: 'C:\\\\Users\\\\demo\\\\Downloads\\\\password-keeper\\\\demo-' + days + '.pkbak', count: seeds.length })),
      autoBackup: { ...autoBackup, enabled: true, since: noon(30), lastRunAt: noon(1), lastResult: 'ok' },
    });
    return true;
  })()`);

// 開一個瀏覽器，照順序拍 names 這幾種。回傳沒拍到的
async function shoot(lang, names) {
  const messages = JSON.parse(fs.readFileSync(path.join(ROOT, '_locales', lang.replace('-', '_'), 'messages.json'), 'utf8'));
  const t = (key) => messages[key].message;
  const failed = [];
  const b = await launch(findBrowser('edge'), copyExtension(), { lang });
  try {
    const sw = await findServiceWorker(b.cdp);
    const worker = await attachWorker(b.cdp, sw);
    // 電腦閒置時背景程式會自己把工具鎖上，拍到一半就看不到帳號
    await worker.eval('(PK.lock.handleIdleState = async () => {}, true)');
    // 跟著系統的話，深淺色要看這台電腦的設定。固定用淺色模式預設的青綠
    await useTheme(worker, 'teal');
    const studio = createStudio(lang, { cdp: b.cdp, worker, base: 'chrome-extension://' + new URL(sw.url).host + '/' });
    let seeded = false;
    for (const name of names) {
      try {
        // 引導頁是剛裝好、還沒有任何資料的樣子
        if (name !== 'welcome' && !seeded) {
          await seed(worker, lang);
          seeded = true;
        }
        await SHOTS[name](studio, t);
        console.log(lang + ' ' + name);
      } catch (err) {
        failed.push(name);
        console.log(lang + ' ' + name + ' 拍不到：' + err.message);
      }
    }
  } finally {
    await b.close();
  }
  return failed;
}

// 每一組用另一個 node 跑，各用自己的暫存資料夾，才能同時開好幾個瀏覽器
const runJob = ({ lang, names }, n) =>
  new Promise((resolve) => {
    const env = { ...process.env, PK_E2E_WORK: path.join(WORK, 'readme-' + n) };
    const child = spawn(process.execPath, [__filename, '--shoot', lang, names.join()], { env, stdio: 'inherit' });
    child.on('close', (code) => resolve(code === 0));
  });

async function main([lang, only]) {
  if (lang && !LANGS.includes(lang)) throw new Error('沒有這種語言：' + lang + '。可以用 ' + LANGS.join('、'));
  const wanted = only ? only.split(',') : Object.keys(SHOTS);
  const unknown = wanted.filter((name) => !SHOTS[name]);
  if (unknown.length) throw new Error('沒有這種圖：' + unknown.join('、') + '。可以用 ' + Object.keys(SHOTS).join('、'));

  const started = Date.now();
  const jobs = (lang ? [lang] : LANGS).flatMap((l) => GROUPS.map((group) => ({ lang: l, names: group.filter((name) => wanted.includes(name)) }))).filter((job) => job.names.length);
  const queue = [...jobs.entries()];
  const results = [];
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) results.push(await runJob(next[1], next[0]));
  };
  await Promise.all(Array.from({ length: Math.min(BROWSERS_MAX, jobs.length) }, work));
  const ok = results.every(Boolean);
  console.log((ok ? '全部拍好了，' : '有拍不到的，見上面，') + Math.round((Date.now() - started) / 1000) + ' 秒');
  return ok;
}

const args = process.argv.slice(2);
const job = args[0] === '--shoot' ? shoot(args[1], args[2].split(',')).then((failed) => !failed.length) : main(args);
job.then(
  (ok) => process.exit(ok ? 0 : 1),
  (err) => {
    console.error(err.message);
    process.exit(1);
  }
);
