// 把擴充功能裝進真的瀏覽器跑完整流程，看不到視窗，跑完會關掉瀏覽器。不用裝套件。
//   node test/e2e/run.js                測 Edge
//   node test/e2e/run.js chrome         測 Chrome，也可以給瀏覽器執行檔的完整路徑
//   node test/e2e/run.js edge 登出      只跑名稱含「登出」的案例
//   node test/e2e/run.js edge --shard 2/9  切成 9 份，只跑第 2 份，GitHub 上用的。這台電腦要同時跑用 test/e2e/shards.js
// 結束代碼：0 全過、1 有案例沒過、2 跑不起來，或一個案例都沒挑到。
const path = require('path');
const http = require('http');
const fs = require('fs');
const { createHash, generateKeyPairSync, randomBytes } = require('crypto');
const { allowTestServer, findBrowser, copyExtension, startServer, launch, findServiceWorker, findWelcome, openPage, attachPage, attachFrame, attachWorker, sleep, until, within, reportFailure, openPages, WAIT_FACTOR, WORK } = require('./lib');
const { dealtCases, pickCases, reportDone } = require('./deal');

// 同時跑好幾份時，每一份要用自己的連接埠
const PORT = Number(process.env.PK_E2E_PORT || 8770);
const ORIGIN = 'http://127.0.0.1:' + PORT;
const AUTH_PORT = PORT + 7;
const T = ORIGIN + '/test/';
const SHOTS = path.join(WORK, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

let b, w, hits, extId, browserPath, extDir;
const results = [];
const cases = [];
const test = (name, fn) => cases.push({ name, fn });

function check(cond, label) {
  if (!cond) throw new Error('沒過：' + label);
}

// 案例沒過時，給的每一頁印出網址和最後 10 行主控台，再存截圖，不用重跑就看得出當時畫面和錯誤。
// 頁面可能已經關掉或卡住，每一步都設時間上限，不能讓存截圖卡住整個測試。
// 網址和主控台不靠截圖：頁面卡住、截圖逾時的時候，最需要的就是主控台。
// tag 用在自己另開瀏覽器的案例，同一個案例的檔名才不會互相蓋掉。
async function dumpPages(pages, caseNo, tag = '') {
  let n = 0;
  for (const page of pages) {
    n++;
    const name = (tag ? tag + '-' : '') + n;
    const file = path.join(SHOTS, 'fail-' + caseNo + '-' + name + '.png');
    const url = await within(page.url(), 3000).catch(() => '（讀不到網址）');
    console.log('  留下的頁面 ' + name + '：' + url);
    for (const line of page.console.slice(-10)) console.log('    主控台 ' + line.split('\n')[0]);
    try {
      await within(page.screenshot(file), 5000);
      console.log('    截圖 ' + file);
    } catch (err) {
      console.log('    存不了截圖：' + err.message);
    }
  }
}

// 目前跑的是第幾個案例，沒過時留下的截圖檔名要用
let currentCaseNo = 0;

async function safeUrl(page) {
  for (let i = 0; i < 20; i++) {
    try {
      return await page.url();
    } catch {
      await sleep(150);
    }
  }
  return '';
}

async function safeEval(page, expr) {
  for (let i = 0; i < 20; i++) {
    try {
      return await page.eval(expr);
    } catch {
      await sleep(150);
    }
  }
  return undefined;
}

const reset = async () => {
  try {
    await resetData();
  } finally {
    await w.eval('(globalThis.__pkRefuse = false, true)');
  }
};

const resetData = async () => {
  const unfinished = await w.eval(`(async () => {
    // 前一個案例的管理頁還在關的時候，會在清資料的那一刻再送一次 entries.all，只等到歸零擋不住。
    // 先擋掉新來的訊息，再等在跑的跑完。
    globalThis.__pkRefuse = true;
    const giveUp = Date.now() + 5000;
    // 背景程式被瀏覽器重開過的話，countHandlers 設的 __pkRunning 不見了，當作沒有在跑的，不要丟 TypeError 讓整輪測試停掉
    const running = () => (globalThis.__pkRunning ? [...globalThis.__pkRunning.values()] : []);
    while (running().length > 0 && Date.now() < giveUp) await new Promise((r) => setTimeout(r, 50));
    // 放棄等待時要看得出是哪幾個處理沒跑完、跑了多久，電腦忙到背景程式搶不到 CPU 時靠這個查
    const unfinished = running().map((h) => h.name + ' ' + (Date.now() - h.start) + ' 毫秒');
    // 前一個案例排著的寫入要先做完。清完之後才寫進去的話，下一個案例會解不開密碼資料。
    await queueAfterWrites(() => {});
    await settingsIdle();
    await clearAllPending();
    await chrome.storage.local.remove(['vault', 'settings', 'webauthn', 'uiLanguage', 'uiTheme', 'updateInfo', 'autoBackupKey', 'vaultKeyLock', 'autoBackupReady']);
    await chrome.storage.session.clear();
    // 加密的案例會刪掉沒加密的金鑰，背景程式記著的舊金鑰也要丟掉
    forgetCachedKey();
    return unfinished;
  })()`);
  if (unfinished.length > 0) {
    console.log('  背景程式還有 ' + unfinished.length + ' 個訊息處理沒跑完，等了 5 秒，不等了');
    for (const line of unfinished) console.log('    ' + line);
  }
};

// 接上背景程式之後換掉閒置通知。電腦閒置時背景程式會自己把工具鎖上，跑到一半的案例就讀不到帳號。
// 沒有別的地方用到 handleIdleState，換成什麼都不做。
const quietIdle = (worker) => worker.eval('(PK.lock.handleIdleState = async () => {}, true)');

// 幫每個訊息處理函式記下還有哪幾個在跑（名稱和開始時間），reset() 要等到沒有了才清資料。reset() 進行中新來的訊息直接拒絕。
// 訊息的處理和測試直接呼叫 handlers['…'] 都會經過這裡。this、參數、回傳值、丟出的錯誤跟原本一樣，失敗也會登記完成。
const countHandlers = (worker) =>
  worker.eval(`(() => {
    const table = PK.messages.handlers;
    globalThis.__pkRunning = new Map();
    let serial = 0;
    for (const name of Object.keys(table)) {
      const original = table[name];
      table[name] = function (...args) {
        // 純 Error：訊息處理的外層只把錯誤回給網頁，不會印出來
        if (globalThis.__pkRefuse) return Promise.reject(new Error('測試正在清資料'));
        const id = ++serial;
        globalThis.__pkRunning.set(id, { name, start: Date.now() });
        const done = () => { globalThis.__pkRunning.delete(id); };
        let result;
        try {
          result = original.apply(this, args);
        } catch (err) {
          done();
          throw err;
        }
        if (result && typeof result.then === 'function') result.then(done, done);
        else done();
        return result;
      };
    }
    return true;
  })()`);

// 背景程式會看 sender 是誰：直接叫 handlers 準備資料時，假裝是管理頁送來的。
// 假裝是網頁裡的 content.js 時，sender 要帶那一頁的 url，跟真的瀏覽器一樣。
const fromOptions = `{ url: extensionOrigin() + '/src/options/options.html' }`;

const seedEntry = (password = 'right', host = '127.0.0.1', username = 'test-user@example.test') =>
  w.eval(`handlers['entries.save']({ entry: { host: ${JSON.stringify(host)}, origin: ${JSON.stringify('http://' + host + ':' + PORT)}, username: ${JSON.stringify(username)}, password: ${JSON.stringify(password)} } }, ${fromOptions}).then(() => true)`);

const seedRules = (rules) =>
  w.eval(`(async () => {
    const list = ${JSON.stringify(rules)}.map((r, i) => ({ id: 'rule-' + i, host: '127.0.0.1', enabled: true, createdAt: 1, ...r }));
    await setSettings({ clickRules: list });
    return list.length;
  })()`);

const getRules = () => w.eval('getSettings().then((s) => s.clickRules)');

async function open(url, waitMs, cdp = b.cdp) {
  const page = await openPage(cdp);
  await cdp.send('Target.activateTarget', { targetId: page.targetId });
  await page.send('Page.bringToFront');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  if (url) await page.goto(url, waitMs);
  return page;
}

async function closePage(page, cdp = b.cdp) {
  openPages.delete(page);
  await cdp.send('Target.closeTarget', { targetId: page.targetId }).catch(() => {});
}

// 跟小視窗按鈕送的是同一個訊息，只是改從背景程式送
const startPick = (url) =>
  w.eval(`(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url === ${JSON.stringify(url)});
    if (!tab) return 'no tab: ' + tabs.map((t) => t.url).join(' | ');
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'pickStart' });
    return res && res.ok ? 'ok' : JSON.stringify(res);
  })()`);

// 確認卡片是 shadow 裡 class 剛好是 banner 的元素。「要儲存這組密碼嗎」的提示是 banner bar，不能混在一起
const hasShadowClass = async (page, cls) => {
  const nodes = await page.shadowNodes();
  return nodes.some((n) => {
    const i = n.attrs.indexOf('class');
    return i >= 0 && n.attrs[i + 1] === cls;
  });
};
const shadowWithClass = (page, cls) => until(() => hasShadowClass(page, cls), 5000);
const pickHint = (page) => shadowWithClass(page, 'pick-hint');

// 等確認卡片出現，而且可以點了才回來。點卡片上任何東西（選項、取消、儲存）之前都要先過這裡。
// 選好按鈕後，content script 還會攔 300 毫秒的點擊，怕網頁收到放開滑鼠後補發的 click。
// 卡片出現後 500 毫秒內，content script 不收「儲存」，防點擊劫持：網頁可能趁使用者正要點別的東西時，把卡片叫到滑鼠底下（user-meant.js 的 ARM_MS）。
// 兩個都躲過去，要在卡片出現之後再等 700 毫秒。
async function pickCard(page) {
  const found = await shadowWithClass(page, 'banner');
  if (found) await sleep(700);
  return found;
}

async function saveCard(page) {
  check(await pickCard(page), '選按鈕的確認卡片沒有出現');
  await page.clickShadow('儲存');
}

const hitCount = (needle) => hits.filter((h) => h.includes(needle)).length;

// ---- 自動填完按登入 ----

test('自動按登入：密碼錯只送一次', async () => {
  await seedEntry('wrong');
  await w.eval(`handlers['autoSubmit.set']({ host: '127.0.0.1', enabled: true })`);
  hits.length = 0;
  const page = await open(T + 'fail-login.html');
  await sleep(6000);
  const n = hitCount('fail-login.html?error=1');
  check(n === 1, '退回錯誤頁的次數應該是 1，實際 ' + n);
  check(/error=1/.test(await safeUrl(page)), '應該停在錯誤頁');
  await closePage(page);
});

test('自動按登入：密碼對照常登入', async () => {
  await seedEntry('right');
  await w.eval(`handlers['autoSubmit.set']({ host: '127.0.0.1', enabled: true })`);
  const page = await open(T + 'fail-login.html');
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('done.html') && u;
  });
  check(url, '應該跳到 done.html');
  await closePage(page);
});

test('網頁拿到的帳號沒有舊密碼和備註', async () => {
  await seedEntry('right');
  await w.eval(`handlers['entries.save']({ entry: { host: '127.0.0.1', origin: 'http://127.0.0.1:${PORT}', username: 'test-user@example.test', password: 'right-2', note: 'Test-Only note' } }, ${fromOptions}).then(() => true)`);
  const got = await w.eval(`handlers['entries.forHost']({ host: '127.0.0.1' }, { url: '${T}harness.html', frameId: 0, tab: { id: 1, url: '${T}harness.html' } })`);
  check(Object.keys(got.entries[0]).sort().join() === 'host,id,insecure,password,username', '網頁拿到的帳號只有五個欄位：' + JSON.stringify(Object.keys(got.entries[0])));
});

// 只打帳號的第一頁沒有密碼欄。press 是應該按的那顆，空字串是都不能按、也不能送出
const PRESS_USER = '<input id="u" name="email" type="email" autocomplete="username">';
const PRESS_BOTH = PRESS_USER + '<input id="p" name="password" type="password">';
const PRESS_FIRST_STEP = {
  下一步: { press: '下一步', body: PRESS_USER + '<button>下一步</button>' },
  登入: { press: '登入', body: PRESS_USER + '<button>登入</button>' },
  註冊在登入前面: { press: '登入', body: PRESS_USER + '<button>註冊</button><button>登入</button>' },
  只有註冊: { press: '', body: PRESS_USER + '<button>註冊</button>' },
};
const PRESS_BUTTONS = {
  註冊在前面: { press: '登入', body: PRESS_BOTH + '<button>註冊</button><button>登入</button>' },
  忘記密碼在前面: { press: '登入', body: PRESS_BOTH + '<button>忘記密碼</button><button>登入</button>' },
  無法登入在前面: { press: '登入', body: PRESS_BOTH + '<button>無法登入？</button><button>登入</button>' },
  取消在前面: { press: '登入', body: PRESS_BOTH + '<button>取消</button><button>登入</button>' },
  '用 Google 登入在前面': { press: '登入', body: PRESS_BOTH + '<button>使用 Google 登入</button><button>登入</button>' },
  '用 Google 登入在前面，都不是送出按鈕': { press: '登入', body: PRESS_BOTH + '<button type="button">使用 Google 登入</button><button type="button">登入</button>' },
  '忘記密碼在前面，沒有寫登入的': { press: '送出', body: PRESS_BOTH + '<button>忘記密碼</button><button>送出</button>' },
  '忘記密碼是送出按鈕，登入不是': { press: '登入', body: PRESS_BOTH + '<button>忘記密碼</button><button type="button">登入</button>' },
  登入和註冊同一顆: { press: '登入/註冊', body: PRESS_BOTH + '<button>登入/註冊</button>' },
  只有忘記密碼: { press: '', body: PRESS_BOTH + '<button>忘記密碼</button>' },
};

function pressPage(url) {
  const { body } = { ...PRESS_FIRST_STEP, ...PRESS_BUTTONS }[url.searchParams.get('name')];
  return `<!doctype html><meta charset="utf-8"><title>會員專區</title><link rel="icon" href="data:,"><form>${body}</form>
<script>window.__pressed = []; window.__sent = 0; document.addEventListener('submit', (e) => { e.preventDefault(); window.__sent++; }); document.addEventListener('click', (e) => window.__pressed.push(e.target.textContent));</script>`;
}

// 每一種用不同的網站，不然按過一次之後要等間隔時間才會再按
async function wrongPresses(table) {
  const wrong = [];
  for (const [i, [name, { press }]] of Object.entries(table).entries()) {
    const host = 'press-' + i + '.localhost';
    await seedEntry('right', host);
    await w.eval(`handlers['autoSubmit.set']({ host: '${host}', enabled: true })`);
    const page = await open('http://' + host + ':' + PORT + '/press?name=' + encodeURIComponent(name), 0);
    check(await until(() => page.eval(`document.getElementById('u').value !== ''`)), name + '：帳號要自動填好');
    // 不能按的要盯著看一段時間，填好之後 0.4 秒才會按
    if (press) await until(() => page.eval('window.__pressed.length > 0'), 1000);
    else await sleep(1500);
    const { pressed, sent } = await page.eval('({ pressed: window.__pressed, sent: window.__sent })');
    if (pressed.join() !== press || (!press && sent)) wrong.push(name + '（按了「' + pressed.join('、') + '」，送出 ' + sent + ' 次）');
    await closePage(page);
  }
  return wrong;
}

test('自動按登入：只打帳號的第一頁也會按', async () => {
  const wrong = await wrongPresses(PRESS_FIRST_STEP);
  check(!wrong.length, '按錯的：' + wrong.join('、'));
});

test('自動按登入：有好幾顆按鈕時，按寫登入的那顆', async () => {
  const wrong = await wrongPresses(PRESS_BUTTONS);
  check(!wrong.length, '按錯的：' + wrong.join('、'));
});

// ---- 選了下拉選單才出現的欄位 ----

// 照 Discuz! 論壇的登入頁：選了安全提問，答案欄才出現。
// late 是選了之後過一下才把答案欄加進網頁。none 是選了也不會多出欄位。code 是多出來的是驗證碼。
// captcha 是打完帳號才出現圖形驗證碼，那一欄不是選單帶出來的
function questionPage(url) {
  const mode = url.searchParams.get('mode');
  const field = mode === 'code' ? 'otp_code' : 'answer';
  const input = `<input name="${field}" id="a_${Math.random().toString(36).slice(2)}" autocomplete="off">`;
  return `<!doctype html><meta charset="utf-8"><title>論壇</title><link rel="icon" href="data:,">
<form action="/question/home"><p>帳號 <input name="username" id="u"></p><p>密碼 <input name="password" id="p" type="password"></p>
<p><select name="questionid" id="q"><option value="0">安全提問（未設定請忽略）</option><option value="1">母親的名字</option><option value="2">父親出生的城市</option></select></p>
<p id="row" style="display: none">${mode === 'late' || mode === 'none' ? '' : input}</p><p id="extra"></p><button>登入</button></form>
<script>
const q = document.getElementById('q'), row = document.getElementById('row');
q.addEventListener('change', () => {
  row.style.display = q.value > 0 ? '' : 'none';
  if (${mode === 'late'} && !row.firstChild) setTimeout(() => { row.innerHTML = ${JSON.stringify(input)}; }, 1200);
});
if (${mode === 'captcha'}) document.getElementById('u').addEventListener('change', () => { document.getElementById('extra').innerHTML = '圖形 <input name="pic" id="pic">'; }, { once: true });
</script>`;
}

const QUESTION = { select: 'questionid', value: '1', label: '母親的名字', field: 'answer', answer: 'Test-Only-answer' };
const seedQuestion = () => seedEntry('right').then(() => w.eval(`modifyEntries((entries) => { entries[0].extra = ${JSON.stringify(QUESTION)}; return true; })`));
const savedQuestion = () => w.eval('loadEntries().then((e) => (e[0] && e[0].extra) || null)');
const answerValue = (page) => page.eval(`(document.querySelector('#row input') || {}).value || ''`);

// 用鍵盤選第一個問題，跟真人一樣
async function chooseQuestion(page) {
  await page.eval(`document.getElementById('q').focus()`);
  // 離開帳號、密碼欄 0.15 秒後帳號清單才收掉，清單還開著時方向鍵是給清單用的
  await sleep(300);
  await page.press('ArrowDown', 'ArrowDown', 40);
  check((await page.eval(`document.getElementById('q').value`)) === '1', '選單要選到第一個問題');
}

async function loginWithQuestion(mode, { answer = QUESTION.answer } = {}) {
  const page = await open(ORIGIN + '/question?mode=' + mode, 800);
  // 存過的帳號已經自動填好，不用再打
  if (!(await page.eval(`document.getElementById('p').value`))) {
    await typeInto(page, '#u', 'test-user@example.test');
    await typeInto(page, '#p', 'right');
  }
  if (mode === 'captcha') {
    check(await until(() => page.eval(`!!document.getElementById('pic')`)), '打完帳號要出現圖形驗證碼');
    await typeInto(page, '#pic', 'AB12');
  }
  await chooseQuestion(page);
  if (mode !== 'none') {
    check(await until(() => page.eval(`!!document.querySelector('#row input')`)), '選了要出現答案欄');
    await typeInto(page, '#row input', answer);
  }
  await page.click('button');
  check(await until(async () => (await safeUrl(page)).includes('/question/home')), '要登入到首頁');
  return page;
}

for (const mode of ['', 'late', 'captcha']) {
  test('下拉選單：選了才出現的答案，跟帳號一起存' + (mode ? '（' + mode + '）' : ''), async () => {
    const page = await loginWithQuestion(mode);
    check(await until(async () => (await page.shadowTexts()).includes('要儲存這組密碼和選單的答案嗎？')), '提示要說會存答案：' + JSON.stringify(await page.shadowTexts()));
    await sleep(700);
    await page.clickShadow('儲存');
    const extra = await until(savedQuestion, 4000);
    check(JSON.stringify(extra) === JSON.stringify(QUESTION), '存的選單和答案：' + JSON.stringify(extra));
    await closePage(page);
  });
}

for (const mode of ['none', 'code']) {
  test('下拉選單：' + (mode === 'none' ? '選了沒有多出欄位' : '多出來的是驗證碼') + '，不存', async () => {
    const page = await loginWithQuestion(mode);
    check(await promptShown(page), '照常問要不要儲存密碼');
    await sleep(700);
    await page.clickShadow('儲存');
    check(await until(() => w.eval('loadEntries().then((e) => e.length === 1)'), 4000), '密碼要存好');
    check((await savedQuestion()) === null, '不能存選單和答案：' + JSON.stringify(await savedQuestion()));
    await closePage(page);
  });
}

test('下拉選單：早就存過的帳號，第一次填答案登入時問要不要記住，記住之後不再問', async () => {
  await seedEntry('right');
  let page = await loginWithQuestion('');
  check(await until(async () => (await page.shadowTexts()).includes('要記住這個帳號的選單答案嗎？')), '要問記不記答案：' + JSON.stringify(await page.shadowTexts()));
  await sleep(700);
  await page.clickShadow('更新');
  const extra = await until(savedQuestion, 4000);
  check(JSON.stringify(extra) === JSON.stringify(QUESTION), '存的選單和答案：' + JSON.stringify(extra));
  await closePage(page);
  page = await open(ORIGIN + '/question', 800);
  check(await until(async () => (await answerValue(page)) === QUESTION.answer), '再打開要自動填好');
  await page.click('button');
  check(await until(async () => (await safeUrl(page)).includes('/question/home')), '要登入到首頁');
  check(!(await anyPromptShown(page, 1000)), '一樣的不能再問');
  await closePage(page);
});

for (const mode of ['', 'late']) {
  test('下拉選單：自動選好、填好答案，自動按登入等答案填好才按' + (mode ? '（' + mode + '）' : ''), async () => {
    await seedQuestion();
    await w.eval(`handlers['autoSubmit.set']({ host: '127.0.0.1', enabled: true })`);
    hits.length = 0;
    const page = await open(ORIGIN + '/question?mode=' + mode, 300);
    const sent = await until(() => hits.find((h) => h.includes('/question/home')), 5000);
    check(sent, '要自動登入');
    const params = new URL(sent, ORIGIN).searchParams;
    check(params.get('questionid') === '1' && params.get('answer') === QUESTION.answer, '送出時選單和答案要填好：' + sent);
    await closePage(page);
  });
}

test('下拉選單：使用者自己選了別的，自動填入不改掉；網頁上沒有那個選項就不填，也不自動按登入', async () => {
  await seedQuestion();
  const page = await open(ORIGIN + '/question', 800);
  check(await until(async () => (await answerValue(page)) === QUESTION.answer), '先自動填好');
  await page.eval(`document.getElementById('q').focus()`);
  await page.press('ArrowDown', 'ArrowDown', 40);
  await sleep(1200);
  check((await page.eval(`document.getElementById('q').value`)) === '2', '使用者選的不能被改回去');
  await closePage(page);
  await w.eval(`modifyEntries((entries) => { entries[0].extra.value = '99'; return true; })`);
  await w.eval(`handlers['autoSubmit.set']({ host: '127.0.0.1', enabled: true })`);
  hits.length = 0;
  const other = await open(ORIGIN + '/question', 800);
  check(await until(() => other.eval(`document.getElementById('p').value === 'right'`)), '帳密照常填');
  await sleep(1500);
  check(!hitCount('/question/home'), '答案沒填好，不能自動按登入');
  check((await answerValue(other)) === '', '沒有那個選項，答案不能填');
  await closePage(other);
});

test('下拉選單：從清單改選沒有答案的帳號，前一個帳號的選項和答案要拿掉', async () => {
  await seedEntry('other', '127.0.0.1', 'second@example.test');
  await sleep(20);
  await seedEntry('right');
  await w.eval(`modifyEntries((entries) => { entries.find((e) => e.password === 'right').extra = ${JSON.stringify(QUESTION)}; return true; })`);
  const page = await open(ORIGIN + '/question', 800);
  check(await until(async () => (await answerValue(page)) === QUESTION.answer), '先自動填好有答案的帳號');
  await page.click('#p');
  check(await until(async () => (await page.shadowTexts()).includes('second@example.test')), '清單要有另一個帳號');
  // 清單剛出現的半秒內不收點擊
  await sleep(700);
  await page.clickShadow('second@example.test', 'DIV');
  check(await until(() => page.eval(`document.getElementById('p').value === 'other'`)), '要換成另一個帳號的密碼');
  check(await until(() => page.eval(`document.getElementById('q').value === '0'`), 1000), '選單要回到原本的選項');
  check((await answerValue(page)) === '', '前一個帳號的答案不能留著');
  await closePage(page);
});

test('下拉選單：加密的保護方式鎖上時，網頁上的答案也清掉', async () => {
  await seedQuestion();
  const page = await open(ORIGIN + '/question', 800);
  check(await until(async () => (await answerValue(page)) === QUESTION.answer), '先自動填好');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
  await w.eval('setLocked(true)');
  check(await until(async () => (await answerValue(page)) === ''), '鎖上後答案要清掉');
  await closePage(page);
});

test('下拉選單：管理頁看得到選了什麼，答案先遮起來，可以移除', async () => {
  await seedQuestion();
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#passwords', 1200);
  await page.eval(`document.querySelector('#rows .entry-open').click()`);
  const pane = () => page.eval(`document.getElementById('detailPane').innerText`);
  const text = await until(async () => ((await pane()).includes('母親的名字') ? pane() : ''));
  check(text && !text.includes(QUESTION.answer), '要有選單選的，答案要遮起來：' + text);
  await page.screenshot(path.join(SHOTS, 'extra-field-detail.png'));
  await page.eval(`Array.from(document.querySelectorAll('#detailPane button')).find((x) => x.textContent === '移除').click()`);
  check(await until(async () => (await savedQuestion()) === null, 4000), '按移除要拿掉');
  check(await until(async () => !(await pane()).includes('母親的名字')), '畫面上也要拿掉');
  check((await w.eval('loadEntries().then((e) => e[0].password)')) === 'right', '密碼不能動到');
  await closePage(page);
});

// country 是選國碼、打手機，按「下一步」才在同一頁出現密碼欄。type 是選了登入方式才出現帳號欄。
// lock 的登入框不是 <form>，一按登入就把欄位都鎖起來。slow 是選了問題之後過 2 秒才出現答案欄
function menuPage(url) {
  const mode = url.searchParams.get('mode');
  const user = '<input id="u" name="username">';
  const pass = '<input id="p" name="password" type="password">';
  const question = '<select id="q" name="questionid"><option value="0">安全提問</option><option value="1">母親的名字</option></select>';
  const row = (input) => `<p id="row" style="display: none">${input}</p>`;
  const showRow = `document.getElementById('q').addEventListener('change', (e) => { document.getElementById('row').style.display = e.target.value > 0 ? '' : 'none'; });`;
  const [body, script] = {
    country: [
      '<form action="/question/home"><select id="q" name="country"><option value="0">US</option><option value="1">TW</option></select><input id="u" name="phone" type="tel" autocomplete="username"><p id="row"></p><button>下一步</button></form>',
      `document.querySelector('form').addEventListener('submit', (e) => { if (document.getElementById('p')) return; e.preventDefault(); document.getElementById('row').innerHTML = '${pass}'; });`,
    ],
    type: [`<form action="/question/home"><select id="q" name="type"><option value="0">請選擇登入方式</option><option value="1">員工編號</option></select>${row('<input id="u" name="empno">')}${pass}<button>登入</button></form>`, showRow],
    lock: [
      `<div>${user}${pass}${question}${row('<input name="answer">')}<button>登入</button></div>`,
      showRow + `document.querySelector('button').addEventListener('click', () => { for (const x of document.querySelectorAll('input, select, button')) x.disabled = true; setTimeout(() => { location.href = '/question/home'; }, 500); });`,
    ],
    slow: [
      `<form action="/question/home">${user}${pass}${question}<p id="row"></p><button>登入</button></form>`,
      `document.getElementById('q').addEventListener('change', () => setTimeout(() => { document.getElementById('row').innerHTML = '<input name="answer">'; }, 2000));`,
    ],
  }[mode];
  return `<!doctype html><meta charset="utf-8"><title>會員專區</title><link rel="icon" href="data:,">${body}<script>${script}</script>`;
}

for (const [mode, what] of Object.entries({ country: '密碼欄', type: '帳號欄' })) {
  test('下拉選單：後來才出現的是' + what + '，不當成答案', async () => {
    const page = await open(ORIGIN + '/menu?mode=' + mode, 800);
    await chooseQuestion(page);
    // 欄位出現後 0.4 秒小管家才會重新找登入框，真人打字沒那麼快
    await sleep(600);
    await typeInto(page, '#u', '0900000000');
    if (mode === 'country') {
      await page.click('button');
      check(await until(() => page.eval(`!!document.getElementById('p')`)), '按下一步要出現密碼欄');
      await sleep(600);
    }
    await typeInto(page, '#p', 'right');
    await page.click('button');
    check(await until(async () => (await safeUrl(page)).includes('/question/home')), '要登入到首頁');
    check(await promptShown(page), '只問要不要儲存密碼：' + JSON.stringify(await page.shadowTexts()));
    await sleep(700);
    await page.clickShadow('儲存');
    check(await until(() => w.eval(`loadEntries().then((e) => e.length === 1 && e[0].username === '0900000000')`), 4000), '帳號密碼要存好');
    check((await savedQuestion()) === null, '不能存成答案：' + JSON.stringify(await savedQuestion()));
    await closePage(page);
  });

  // 1.27.0 會把這兩種存成答案。之後改了帳號或密碼，答案還是舊的
  test('下拉選單：' + what + '被 1.27.0 存成答案的，填現在的，不填存錯的', async () => {
    const wrong = { select: mode, value: '1', label: 'x', field: mode === 'country' ? 'password' : 'empno', answer: 'Test-Only-old' };
    await seedEntry('new-pass', '127.0.0.1', '0911111111');
    await w.eval(`modifyEntries((entries) => { entries[0].extra = ${JSON.stringify(wrong)}; return true; })`);
    const page = await open(ORIGIN + '/menu?mode=' + mode, 800);
    if (mode === 'country') await page.click('button');
    check(await until(() => page.eval(`(document.getElementById('p') || {}).value === 'new-pass'`)), '密碼要填現在的');
    // 選單和答案比帳密晚填
    await sleep(1500);
    const filled = await page.eval(`[document.getElementById('u').value, document.getElementById('p').value]`);
    check(filled.join() === '0911111111,new-pass', '填的帳號和密碼：' + filled);
    await closePage(page);
  });
}

test('下拉選單：一按登入就把欄位鎖起來的網站，答案也記得住', async () => {
  const page = await open(ORIGIN + '/menu?mode=lock', 800);
  await typeInto(page, '#u', 'test-user@example.test');
  await typeInto(page, '#p', 'right');
  await chooseQuestion(page);
  await typeInto(page, '#row input', QUESTION.answer);
  await page.click('button');
  check(await until(async () => (await safeUrl(page)).includes('/question/home')), '要登入到首頁');
  check(await until(async () => (await page.shadowTexts()).includes('要儲存這組密碼和選單的答案嗎？')), '提示要說會存答案：' + JSON.stringify(await page.shadowTexts()));
  await sleep(700);
  await page.clickShadow('儲存');
  const extra = await until(savedQuestion, 4000);
  check(JSON.stringify(extra) === JSON.stringify(QUESTION), '存的選單和答案：' + JSON.stringify(extra));
  await closePage(page);
});

for (const how of ['自動按登入', '自動點選']) {
  test('下拉選單：等答案欄出現的時候改了帳號，' + how + '就不按，沒改的照按', async () => {
    for (const edit of [false, true]) {
      // 用不同的網站，不然按過一次之後要等間隔時間才會再按
      const host = (edit ? 'edited' : 'untouched') + '.localhost';
      await seedEntry('right', host);
      await w.eval(`modifyEntries((entries) => { entries.find((e) => e.host === '${host}').extra = ${JSON.stringify(QUESTION)}; return true; })`);
      if (how === '自動點選') await seedRules([{ host, path: '/menu', selector: 'button', text: '登入', when: 'afterFill' }]);
      else await w.eval(`handlers['autoSubmit.set']({ host: '${host}', enabled: true })`);
      hits.length = 0;
      const page = await open('http://' + host + ':' + PORT + '/menu?mode=slow', 0);
      check(await until(() => page.eval(`document.getElementById('p').value === 'right'`)), '帳密要自動填好');
      if (!edit) {
        check(await until(() => hitCount('/question/home'), 5000), '沒改的要照按');
        await closePage(page);
        continue;
      }
      await sleep(600);
      await typeInto(page, '#u', 'zzz');
      check(!(await page.eval(`!!document.querySelector('#row input')`)), '改的時候答案欄還沒出現');
      check(await until(async () => (await answerValue(page)) === QUESTION.answer), '答案照常填好');
      await sleep(1500);
      check(!hitCount('/question/home'), '改了帳號就不能替使用者按：' + hits.filter((h) => h.includes('/question/home')));
      await closePage(page);
    }
  });
}

test('下拉選單：密碼換了、又多了答案，提示兩個都要說', async () => {
  await seedEntry('old-pass');
  const page = await open(ORIGIN + '/question', 800);
  await page.eval(`document.getElementById('p').value = ''`);
  await typeInto(page, '#p', 'right');
  await chooseQuestion(page);
  await typeInto(page, '#row input', QUESTION.answer);
  await page.click('button');
  check(await until(async () => (await safeUrl(page)).includes('/question/home')), '要登入到首頁');
  check(await until(async () => (await page.shadowTexts()).includes('要更新這個帳號的密碼和選單的答案嗎？')), '提示兩個都要說：' + JSON.stringify(await page.shadowTexts()));
  await sleep(700);
  await page.clickShadow('更新');
  const extra = await until(savedQuestion, 4000);
  check(JSON.stringify(extra) === JSON.stringify(QUESTION), '存的選單和答案：' + JSON.stringify(extra));
  check((await w.eval('loadEntries().then((e) => e[0].password)')) === 'right', '密碼要換成新的');
  await closePage(page);
});

// ---- 三個欄位以上的登入 ----

// 照真的登入頁的欄位排法。NUEiP、ジョブカン只有密碼遮起來，網銀後兩欄或三欄都遮起來。
// 圖形是驗證碼，沒有 <form> 的寫 div。code 是名稱像驗證碼的公司代碼
const MANY = {
  人資: { html: '<input name="inputCompany" placeholder="公司代碼"><input name="inputID" placeholder="員工編號"><input name="inputPassword" type="password" placeholder="密碼">', type: ['CO-1', 'E12345', 'right'], user: 'E12345', also: ['公司代碼'] },
  像驗證碼: { html: '<input name="companyCode" placeholder="公司代碼"><input name="employeeNo" placeholder="員工編號"><input name="password" type="password">', type: ['CO-1', 'E12345', 'right'], user: 'E12345', also: ['公司代碼'] },
  臺銀: { div: true, html: '<input name="CustID" id="CustID" placeholder="身分證字號"><input name="UserId" id="UserId" type="password"><input name="UserPswd" id="UserPswd" type="password"><input name="Captcha" id="Captcha" type="tel">', type: ['ID-1', 'demo88user', 'right', '1234'], user: 'demo88user', also: ['身分證字號'] },
  一銀: { html: '<input name="loginCustIdFake" placeholder="請輸入身分證/統一編號"><input name="loginCustIdRptSeq" placeholder="0"><input name="usrId" type="password" placeholder="請輸入登入代號"><input name="pwd" type="password" placeholder="請輸入登入密碼"><input name="vrfyCode" placeholder="請輸入圖形驗證碼">', type: ['ID-1', '', 'demo88user', 'right', 'ab12'], user: 'demo88user', also: ['請輸入身分證/統一編號'] },
  玉山: { html: () => { const r = Math.random().toString(36).slice(2); return '<input name="id" id="a-' + r + '-1" placeholder="請輸入身分證字號"><input name="userName" id="a-' + r + '-2" type="password" placeholder="請輸入使用者名稱"><input name="pxssword" id="a-' + r + '-3" type="password" placeholder="請輸入使用者密碼">'; }, type: ['ID-1', 'demo88user', 'right'], user: 'demo88user', also: ['請輸入身分證字號'] },
  台新: { div: true, html: '<input type="password" placeholder="身分證字號"><input type="password" placeholder="使用者代號"><input type="password" placeholder="使用者密碼"><input type="text" placeholder="驗證碼">', type: ['ID-1', 'demo88user', 'right', '1234'], user: 'demo88user', also: ['身分證字號'] },
};
// 圖形是一般網站的圖形驗證碼，名稱看不出是驗證碼
MANY.圖形 = { html: '<input name="username"><input name="password" type="password"><input name="pic">' };

// fail 是登入失敗退回同一頁。swap 是一按登入就把每一欄換成加密後的字串。change 是同一個網站的改密碼頁。
// renamed 是網站改版換了其中一欄的名稱和提示文字。unseen 是第一欄看不見，unmasked 是前兩欄本來遮起來、現在沒遮
function manyPage(url) {
  const { html, div } = MANY[url.searchParams.get('site')];
  const mode = url.searchParams.get('mode');
  let inner = typeof html === 'function' ? html() : html;
  if (mode === 'renamed') inner = inner.replace(/name="inputID" placeholder="員工編號"/, 'name="empNo" placeholder="工號"');
  if (mode === 'unseen') inner = inner.replace('<input ', '<input style="opacity: 0" ');
  if (mode === 'unmasked') inner = inner.replace('type="password"', 'type="text"').replace('type="password"', 'type="text"');
  if (mode === 'change') inner = '<input type="password" placeholder="目前密碼"><input type="password" placeholder="新密碼"><input type="password" placeholder="再輸入一次">';
  const next = mode === 'fail' ? 'location.href' : "'/many/home'";
  const swap = mode === 'swap' ? "for (const i of document.querySelectorAll('input')) i.value = '0123456789abcdef0123456789abcdef';" : '';
  return `<!doctype html><meta charset="utf-8"><title>會員專區</title><link rel="icon" href="data:,"><style>input { display: block; margin: 12px; }</style>
<${div ? 'div' : 'form'} id="box">${inner}<button type="button">登入</button></${div ? 'div' : 'form'}>
<script>window.__pressed = 0; document.querySelector('button').addEventListener('click', () => { window.__pressed++; ${swap} setTimeout(() => { location.href = ${next}; }, 300); });</script>`;
}
const manyUrl = (site, mode = '') => ORIGIN + '/many?site=' + encodeURIComponent(site) + '&mode=' + mode;
const manyValues = (page) => page.eval(`Array.from(document.querySelectorAll('input'), (e) => e.value)`);

// 用鍵盤一欄一欄打，跟真人一樣。清單擋到下一欄時不能用滑鼠點
async function typeMany(page, texts) {
  await page.eval(`document.querySelector('input').focus()`);
  for (const [i, text] of texts.entries()) {
    // null 是已經填好的，不用打
    if (text === null) continue;
    await sleep(250);
    await page.press('Escape', 'Escape', 27);
    await page.eval(`(() => { const e = document.querySelectorAll('input')[${i}]; e.focus(); e.select(); })()`);
    if (text) await page.send('Input.insertText', { text });
  }
  await sleep(250);
  await page.press('Escape', 'Escape', 27);
}
const loginMany = async (site, { mode = '', texts = MANY[site].type } = {}) => {
  const page = await open(manyUrl(site, mode), 900);
  await typeMany(page, texts);
  await page.click('button');
  return page;
};
const manySaved = () => w.eval('loadEntries().then((list) => list.map(({ username, password, form, history }) => ({ username, password, form, history })))');
const saveMany = async (page) => {
  check(await until(async () => (await page.shadowTexts()).some((t) => /^要(儲存|更新|記住)/.test(t))), '要問要不要儲存');
  await sleep(700);
  await page.clickShadow((await page.shadowTexts()).includes('更新') ? '更新' : '儲存');
  await sleep(500);
};

for (const [site, { type, user, also }] of Object.entries(MANY)) {
  if (!type) continue;
  test('三欄登入：' + site + '，每一欄都記起來，下次一起填好', async () => {
    let page = await loginMany(site);
    check(await until(async () => (await safeUrl(page)).includes('/many/home')), '要登入到首頁');
    check(await until(async () => (await page.shadowTexts()).includes('也會記住：' + also.join('、'))), '要說還會記哪幾欄：' + JSON.stringify(await page.shadowTexts()));
    const texts = await page.shadowTexts();
    check(!texts.some((t) => t.includes('ID-1') || (user === 'demo88user' && t.includes(user))), '身分證字號和使用者代號不能露出來：' + JSON.stringify(texts));
    await saveMany(page);
    const [saved, ...more] = await until(async () => { const list = await manySaved(); return list.length && list; }, 4000);
    check(!more.length && saved.username === user && saved.password === 'right', '帳號和密碼要存對：' + JSON.stringify(saved));
    check(!JSON.stringify(saved.form).includes('right') && !JSON.stringify(saved.form).includes(user), '帳號密碼不能存兩份：' + JSON.stringify(saved.form));
    await closePage(page);
    page = await open(manyUrl(site), 1200);
    // 驗證碼每次都不一樣，不能填
    const want = type.map((t, i) => (i > 2 && /1234|ab12/.test(t) ? '' : t));
    check(await until(async () => JSON.stringify(await manyValues(page)) === JSON.stringify(want), 5000), '下次要填好：' + JSON.stringify(await manyValues(page)));
    await page.click('button');
    await until(async () => (await safeUrl(page)).includes('/many/home'));
    check(!(await until(async () => (await page.shadowTexts()).some((t) => /^要(儲存|更新|記住)/.test(t)), 1500)), '一樣的不能再問');
    await closePage(page);
  });
}

test('三欄登入：網頁一按登入就把每一欄換成加密後的字串，存的是使用者打的', async () => {
  const page = await loginMany('臺銀', { mode: 'swap' });
  await until(async () => (await safeUrl(page)).includes('/many/home'));
  await saveMany(page);
  const [saved] = await manySaved();
  check(saved.username === 'demo88user' && saved.password === 'right' && saved.form.fields[0].value === 'ID-1', '存的要是打的：' + JSON.stringify(saved));
  await closePage(page);
});

test('三欄登入：登入失敗退回同一頁，不問；改對之後才問', async () => {
  const page = await loginMany('台新', { mode: 'fail', texts: ['ID-1', 'demo88user', 'wrong', '1'] });
  await sleep(2500);
  check(!(await page.shadowTexts()).some((t) => /^要(儲存|更新|記住)/.test(t)), '登入失敗不能問：' + JSON.stringify(await page.shadowTexts()));
  await page.goto(manyUrl('台新'), 900);
  await typeMany(page, MANY.台新.type);
  await page.click('button');
  await until(async () => (await safeUrl(page)).includes('/many/home'));
  await saveMany(page);
  check((await manySaved())[0].password === 'right', '存的要是改對的');
  await closePage(page);
});

test('三欄登入：1.28.0 存錯的網銀帳號，登入一次就改對，只有一筆', async () => {
  await seedEntry('demo88user', '127.0.0.1', 'ID-1');
  const page = await loginMany('臺銀');
  await until(async () => (await safeUrl(page)).includes('/many/home'));
  await saveMany(page);
  const list = await manySaved();
  check(list.length === 1 && list[0].username === 'demo88user' && list[0].password === 'right' && !list[0].history.length, '要改對，而且不留存錯的：' + JSON.stringify(list));
  await closePage(page);
});

// 存一組三欄的帳號，跟登入過一次一樣
const seedMany = async (site, { username = MANY[site].user, first = MANY[site].type[0], password = 'right' } = {}) => {
  await seedEntry(password, '127.0.0.1', username);
  const page = await open(manyUrl(site), 500);
  const fields = await page.eval(`Array.from(document.querySelectorAll('input')).slice(0, 3).map((e) => ({ name: e.name, label: e.placeholder, secret: e.type === 'password', code: false }))`);
  await closePage(page);
  const form = { hideUsername: fields[1].secret, fields: fields.map((f, i) => ({ ...f, ...[{ fill: 'value', value: first }, { fill: 'user' }, { fill: 'pass' }][i] })) };
  await w.eval(`modifyEntries((entries) => { entries.find((e) => e.username === ${JSON.stringify(username)}).form = ${JSON.stringify(form)}; return true; })`);
};

test('三欄登入：在管理頁改了密碼，下次填新的；改密碼頁不能填，也不提示', async () => {
  await seedMany('台新');
  await w.eval(`loadEntries().then(([e]) => handlers['entries.save']({ id: e.id, entry: { host: e.host, origin: e.origin, username: e.username, password: 'new-pass' } }, ${fromOptions})).then(() => true)`);
  let page = await open(manyUrl('台新'), 1200);
  check(await until(async () => (await manyValues(page)).join() === 'ID-1,demo88user,new-pass,'), '要填新的密碼：' + (await manyValues(page)));
  await closePage(page);
  page = await open(manyUrl('台新', 'change'), 2000);
  check((await manyValues(page)).join() === ',,', '改密碼頁不能填：' + (await manyValues(page)));
  check(!(await page.shadowTexts()).some((t) => t.includes('欄位變了')), '改密碼頁不能提示欄位變了');
  await closePage(page);
});

test('三欄登入：看不見的、本來遮起來現在沒遮的欄位，不自動填；改密碼頁從小視窗按「填入」也不填', async () => {
  await seedMany('台新');
  for (const [mode, want] of [['unseen', ',demo88user,right,'], ['unmasked', ',,right,']]) {
    const page = await open(manyUrl('台新', mode), 1500);
    check(await until(async () => (await manyValues(page))[2] === 'right', 4000), mode + ' 密碼要填好，不然什麼都證明不了：' + (await manyValues(page)));
    await sleep(600);
    check((await manyValues(page)).join() === want, mode + ' 不能自動填：' + (await manyValues(page)));
    await closePage(page);
  }
  const page = await open(manyUrl('台新', 'change'), 1200);
  const res = await w.eval(`(async () => {
    const [tab] = (await chrome.tabs.query({})).filter((t) => (t.url || '').includes('mode=change'));
    const [entry] = await loadEntries();
    return handlers['fill.page']({ tabId: tab.id, id: entry.id }).then((r) => JSON.stringify(r), (e) => 'error: ' + e.message);
  })()`);
  await sleep(600);
  check((await manyValues(page)).join() === ',,', '改密碼頁不能填：' + (await manyValues(page)) + ' ' + res);
  check((await page.shadowTexts()).some((t) => t.includes('欄位變了')), '要說為什麼沒填：' + JSON.stringify(await page.shadowTexts()) + ' ' + res);
  await closePage(page);
});

test('三欄登入：網站改了一欄，公司代碼不亂填，提示可以調整', async () => {
  await seedMany('人資');
  const page = await open(manyUrl('人資', 'renamed'), 1500);
  check(await until(async () => (await page.shadowTexts()).some((t) => t.includes('這一頁的欄位變了')), 3000), '要提示：' + JSON.stringify(await page.shadowTexts()));
  check((await manyValues(page)).join() === ',E12345,right', '帳號密碼照現在的方式填，公司代碼不填：' + (await manyValues(page)));
  await closePage(page);
});

test('三欄登入：從清單換成沒有公司代碼的帳號，前一個帳號的要拿掉；鎖上時每一欄都清掉', async () => {
  await seedEntry('other', '127.0.0.1', 'second@example.test');
  await sleep(20);
  await seedMany('人資');
  const page = await open(manyUrl('人資'), 1200);
  check(await until(async () => (await manyValues(page)).join() === 'CO-1,E12345,right'), '先自動填好：' + (await manyValues(page)));
  await page.click('input[name=inputPassword]');
  check(await until(async () => (await page.shadowTexts()).includes('second@example.test')), '清單要有另一個帳號');
  await sleep(700);
  await page.clickShadow('second@example.test', 'DIV');
  check(await until(async () => (await manyValues(page)).join() === ',second@example.test,other'), '公司代碼要拿掉：' + (await manyValues(page)));
  await page.eval('document.activeElement.blur()');
  await page.goto(manyUrl('人資'), 1200);
  await until(async () => (await manyValues(page)).join().includes('E12345'));
  await setBackupPassword();
  await setMode({ mode: 'password', setup: { password: MASTER } });
  await w.eval('setLocked(true)');
  check(await until(async () => { const [company, , password] = await manyValues(page); return !company && !password; }), '鎖上要清掉：' + (await manyValues(page)));
  await closePage(page);
});

test('三欄登入：開了自動登入，圖形驗證碼還空著就不按，每一欄都填好才按', async () => {
  await seedMany('人資');
  await w.eval(`handlers['autoSubmit.set']({ host: '127.0.0.1', enabled: true })`);
  let page = await open(manyUrl('人資'), 300);
  check(await until(async () => (await safeUrl(page)).includes('/many/home'), 5000), '都填好了要按登入');
  await closePage(page);
  await w.eval('modifyEntries((entries) => { entries.length = 0; return true; })');
  await w.eval('chrome.storage.session.clear().then(() => true)');
  await seedMany('臺銀');
  page = await open(manyUrl('臺銀'), 1200);
  check(await until(async () => (await manyValues(page)).join() === 'ID-1,demo88user,right,'), '要填好：' + (await manyValues(page)));
  await sleep(1500);
  check((await page.eval('window.__pressed')) === 0, '驗證碼空著不能按');
  await closePage(page);
});

test('三欄登入：存過的網銀，點密碼欄看得到帳號，不再跳「產生強密碼」；點身分證字號欄也有清單', async () => {
  await seedMany('臺銀');
  const page = await open(manyUrl('臺銀'), 1500);
  for (const field of ['#UserPswd', '#CustID']) {
    await page.click(field);
    check(await until(async () => (await page.shadowTexts()).includes('de••••er')), field + ' 要有帳號清單，只露頭尾：' + JSON.stringify(await page.shadowTexts()));
    check(!(await page.shadowTexts()).some((t) => /產生強密碼|demo88user/.test(t)), field + ' 不能有產生強密碼，也不能露出整串');
    await page.press('Escape', 'Escape', 27);
    await sleep(300);
  }
  await closePage(page);
});

test('三欄登入：認不出名稱的圖形驗證碼，第三次登入起不再問、不再填，自動登入也不會空著按', async () => {
  const login = async (code) => {
    const page = await open(manyUrl('圖形'), 900);
    if (!(await manyValues(page))[1]) await typeMany(page, ['E12345', 'right', code]);
    else await typeMany(page, [null, null, code]);
    await page.click('button');
    await until(async () => (await safeUrl(page)).includes('/many/home'));
    const asked = await until(async () => (await page.shadowTexts()).some((t) => /^要(儲存|更新|記住)/.test(t)), 1500);
    if (asked) await saveMany(page);
    await closePage(page);
    return !!asked;
  };
  check(await login('AB12'), '第一次要問');
  check(!(await login('CD34')), '第二次不一樣，不問');
  check(!(await login('EF56')), '第三次也不問');
  const [saved] = await manySaved();
  check(saved.form.fields[2].fill === 'none' && !JSON.stringify(saved).includes('AB12'), '驗證碼不能留著：' + JSON.stringify(saved));
  await w.eval(`handlers['autoSubmit.set']({ host: '127.0.0.1', enabled: true })`);
  const page = await open(manyUrl('圖形'), 2500);
  check((await manyValues(page)).join() === 'E12345,right,', '帳號密碼照填，驗證碼空著：' + (await manyValues(page)));
  check((await page.eval('window.__pressed')) === 0, '驗證碼空著不能按');
  await closePage(page);
});

test('三欄登入：小視窗和管理頁的帳號只露頭尾，身分證字號遮起來，可以看、可以移除', async () => {
  await seedMany('臺銀');
  const hidden = (text, where) => check(text.includes('de••••er') && !/demo88user|ID-1/.test(text), where + ' 只能露頭尾：' + text.slice(0, 300));
  const popup = await popupOn(manyUrl('臺銀'));
  await until(() => popup.eval(`document.getElementById('list').children.length > 0`));
  hidden(await popup.eval(`document.getElementById('list').innerText`), '小視窗');
  await popup.eval(`(() => { const s = document.getElementById('search'); s.value = '127.0'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await until(() => popup.eval(`document.getElementById('searchList').innerText.includes('••••')`));
  hidden(await popup.eval(`document.getElementById('searchList').innerText`), '小視窗的搜尋');
  await closePage(popup);

  const page = await open('chrome-extension://' + extId + '/src/options/options.html#passwords', 1200);
  hidden(await page.eval(`document.getElementById('rows').innerText`), '管理頁的列表');
  await page.eval(`document.querySelector('#rows .entry-open').click()`);
  const pane = () => page.eval(`document.getElementById('detailPane').innerText`);
  check(await until(async () => (await pane()).includes('身分證字號')), '詳細資料要有其他欄位：' + (await pane()));
  hidden(await pane(), '詳細資料');
  await page.screenshot(path.join(SHOTS, 'many-detail.png'));
  const inRow = (label, button) => page.eval(`(() => {
    const row = Array.from(document.querySelectorAll('#detailPane .field')).find((r) => r.innerText.startsWith(${JSON.stringify(label)}));
    Array.from(row.querySelectorAll('button')).find((x) => x.textContent === ${JSON.stringify(button)}).click();
  })()`);
  await inRow('帳號', '顯示');
  await inRow('身分證字號', '顯示');
  check((await pane()).includes('demo88user') && (await pane()).includes('ID-1'), '按顯示要看得到：' + (await pane()));
  await inRow('身分證字號', '移除');
  check(await until(async () => !(await pane()).includes('身分證字號')), '按移除要拿掉');
  const [saved] = await manySaved();
  check(saved.form.fields[0].fill === 'none' && !('value' in saved.form.fields[0]) && saved.password === 'right', '只拿掉那一欄：' + JSON.stringify(saved));
  await w.eval(`loadEntries().then(([e]) => handlers['entries.delete']({ id: e.id }, ${fromOptions})).then(() => true)`);
  await page.goto('chrome-extension://' + extId + '/src/options/options.html?again#trash', 1500);
  hidden(await page.eval(`document.getElementById('tab-trash').innerText`), '回收桶');
  await closePage(page);
});

test('帳號清單：離開欄位又馬上點回來，清單留著；真的離開就收起來', async () => {
  await seedEntry('right');
  const page = await open(ORIGIN + '/question', 1000);
  const listed = async () => (await page.shadowTexts()).includes('test-user@example.test');
  await page.click('#u');
  check(await until(listed), '點欄位要有清單');
  await page.eval(`(() => { const u = document.getElementById('u'); u.blur(); u.focus(); })()`);
  await sleep(600);
  check(await listed(), '馬上點回來，清單要留著');
  await page.eval(`document.getElementById('u').blur()`);
  check(await until(async () => !(await listed()), 3000), '真的離開要收起來');
  await closePage(page);
});

// ---- 「填錯了？」 ----

// 打開清單，按「填錯了？」，等標籤可以點
async function openLabels(page, field = 'input') {
  const listed = async () => (await page.shadowTexts()).includes('填錯了？');
  // 剛改過視窗大小時，瀏覽器的通知可能晚到，清單會收起來，再開一次
  for (let i = 0; i < 3; i++) {
    await page.eval('document.activeElement.blur()');
    await page.click(field);
    check(await until(listed), '清單要有「填錯了？」：' + JSON.stringify(await page.shadowTexts()));
    await sleep(700);
    if (await listed()) break;
  }
  await page.clickShadow('填錯了？', 'DIV');
  check(await until(async () => (await page.shadowTexts()).includes('每一欄要填什麼？')), '要出現橫條');
  await sleep(700);
}
// 每一欄標籤上的字，照網頁上的順序
const chipTexts = async (page) => {
  const nodes = await page.shadowNodes();
  const chips = nodes.filter((n) => n.name === 'BUTTON' && n.attrs[n.attrs.indexOf('class') + 1] === 'field-chip');
  return chips.map((n) => n.attrs[n.attrs.indexOf('aria-label') + 1]);
};
async function chooseLabel(page, now, want) {
  await page.clickShadow(now);
  await until(async () => (await page.shadowTexts()).includes('不要填'));
  await sleep(700);
  // 選單上的字後面可能接著遮起來的內容
  const items = (await page.shadowNodes()).filter((n) => n.name === 'BUTTON' && n.attrs.includes('menuitemradio'));
  await page.clickShadow(items.find((n) => n.text.startsWith(want)).text.trim());
  await sleep(200);
}

test('填錯了：標籤標出每一欄填了什麼，換一欄就對調，記住之後下次照著填', async () => {
  await seedMany('人資');
  // 公司代碼和員工編號記反了
  await w.eval(`modifyEntries(([e]) => { const [a, b] = e.form.fields; const { value, ...rest } = a; e.form.fields[0] = { ...rest, fill: 'user' }; e.form.fields[1] = { ...b, fill: 'value', value, label: '公司代碼' }; return true; })`);
  let page = await open(manyUrl('人資'), 1200);
  check(await until(async () => (await manyValues(page)).join() === 'E12345,CO-1,right'), '先照記反的填：' + (await manyValues(page)));
  await openLabels(page);
  check((await chipTexts(page)).join() === '公司代碼 帳號,員工編號 公司代碼,密碼 密碼', '標籤要標出填了什麼：' + (await chipTexts(page)));
  await page.screenshot(path.join(SHOTS, 'field-labels.png'));
  await chooseLabel(page, '帳號', '公司代碼');
  check((await chipTexts(page)).join() === '公司代碼 公司代碼,員工編號 帳號,密碼 密碼', '要對調：' + (await chipTexts(page)));
  check((await manyValues(page)).join() === 'CO-1,E12345,right', '網頁上馬上換過來：' + (await manyValues(page)));
  await page.clickShadow('記住');
  check(await until(async () => (await page.shadowTexts()).includes('記住了，下次照這樣填')), '要說記住了');
  check(!(await chipTexts(page)).length, '標籤要收起來');
  await closePage(page);
  page = await open(manyUrl('人資'), 1200);
  check(await until(async () => (await manyValues(page)).join() === 'CO-1,E12345,right'), '下次要照調整的填：' + (await manyValues(page)));
  await closePage(page);
});

test('填錯了：第一次漏記的欄位，自己打好選「記住我打的」；再改成「不要填」就不再填', async () => {
  await seedEntry('right', '127.0.0.1', 'E12345');
  let page = await open(manyUrl('人資'), 1200);
  await openLabels(page, 'input[name=inputID]');
  check((await chipTexts(page)).join() === '公司代碼 不要填,員工編號 帳號,密碼 密碼', '沒記過的是不要填：' + (await chipTexts(page)));
  await chooseLabel(page, '不要填', '記住我打的');
  check(await page.eval(`document.activeElement.name === 'inputCompany'`), '游標要移到那一欄');
  await page.send('Input.insertText', { text: 'CO-9' });
  await page.clickShadow('記住');
  await until(async () => (await page.shadowTexts()).includes('記住了，下次照這樣填'));
  const [saved] = await manySaved();
  check(saved.form.fields[0].value === 'CO-9' && saved.username === 'E12345' && saved.password === 'right', '要存打的，帳號密碼不動：' + JSON.stringify(saved));
  await closePage(page);
  page = await open(manyUrl('人資'), 1200);
  check(await until(async () => (await manyValues(page)).join() === 'CO-9,E12345,right'), '下次要填：' + (await manyValues(page)));
  await openLabels(page);
  await chooseLabel(page, '公司代碼', '不要填');
  await page.clickShadow('記住');
  await until(async () => (await page.shadowTexts()).includes('記住了，下次照這樣填'));
  await closePage(page);
  page = await open(manyUrl('人資'), 1500);
  check((await manyValues(page)).join() === ',E12345,right', '不要填的就不填：' + (await manyValues(page)));
  await closePage(page);
});

test('填錯了：按取消或 Esc 恢復原樣，什麼都不存；鎖上時收起來', async () => {
  await seedMany('人資');
  const before = JSON.stringify(await manySaved());
  const page = await open(manyUrl('人資'), 1200);
  for (const how of ['取消', 'Esc']) {
    await openLabels(page);
    await chooseLabel(page, '公司代碼', '帳號');
    check((await manyValues(page)).join() === 'E12345,CO-1,right', '先換過來：' + (await manyValues(page)));
    if (how === '取消') await page.clickShadow('取消');
    else await page.press('Escape', 'Escape', 27);
    check(await until(async () => (await manyValues(page)).join() === 'CO-1,E12345,right'), how + ' 要恢復原樣：' + (await manyValues(page)));
    check(!(await chipTexts(page)).length, how + ' 標籤要收起來');
  }
  check(JSON.stringify(await manySaved()) === before, '不能存');
  await openLabels(page);
  await setBackupPassword();
  await setMode({ mode: 'password', setup: { password: MASTER } });
  await w.eval('setLocked(true)');
  check(await until(async () => !(await chipTexts(page)).length), '鎖上要收起來');
  await closePage(page);
});

test('填錯了：橫條不蓋到欄位和標籤，登入框在最上面時移到下面', async () => {
  await seedMany('人資');
  const page = await open(manyUrl('人資'), 1200);
  const boxOf = async (cls) => {
    const node = (await page.shadowNodes()).find((n) => (n.attrs[n.attrs.indexOf('class') + 1] || '').startsWith(cls));
    const { model } = await page.send('DOM.getBoxModel', { nodeId: node.nodeId });
    return { top: model.border[1], bottom: model.border[5] };
  };
  for (const [where, margin, width] of [['最上面', 0, 420], ['中間', 300, 1100]]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
    await page.eval(`document.getElementById('box').style.marginTop = '${margin}px'`);
    // 視窗大小或位置變了，清單會自己收起來
    await sleep(600);
    await openLabels(page);
    const bar = await boxOf('banner bar');
    const chip = await boxOf('field-chip');
    check(bar.bottom <= chip.top || bar.top >= chip.bottom, where + '：橫條不能蓋到標籤 ' + JSON.stringify({ bar, chip }));
    check(margin ? bar.top < 50 : bar.top > 300, where + '：橫條的位置 ' + JSON.stringify(bar));
    await page.press('Escape', 'Escape', 27);
    await sleep(300);
  }
  await closePage(page);
});

test('填錯了：網頁蓋住標籤時按了不算；只有兩欄的登入框沒有這一項', async () => {
  await seedMany('人資');
  let page = await open(manyUrl('人資'), 1200);
  await openLabels(page);
  await page.eval(`(() => {
    const d = document.createElement('div');
    d.setAttribute('popover', 'manual');
    d.style.cssText = 'pointer-events: none; position: fixed; inset: 0; width: 100vw; height: 100vh; margin: 0; border: 0; background: #fff;';
    document.body.appendChild(d);
    d.showPopover();
  })()`);
  await sleep(300);
  await page.clickShadow('公司代碼').catch(() => {});
  await sleep(400);
  check(!(await page.shadowTexts()).includes('記住我打的'), '被蓋住時不能打開選單');
  check(!(await chipTexts(page)).length, '被蓋住就收起來');
  await closePage(page);
  page = await open(ORIGIN + '/question', 1000);
  await page.click('#u');
  check(await until(async () => (await page.shadowTexts()).includes('E12345')), '兩欄的照常有帳號清單');
  check(!(await page.shadowTexts()).includes('填錯了？'), '兩欄的不用調整');
  await closePage(page);
});

test('自動按登入：猜不到表單外的 div 按鈕，不會送出', async () => {
  await seedEntry('right');
  await w.eval(`handlers['autoSubmit.set']({ host: '127.0.0.1', enabled: true })`);
  const page = await open(T + 'click-login.html');
  await sleep(2500);
  check((await safeEval(page, 'sessionStorage.tries')) === '0', '不應該送出');
  check((await safeEval(page, `document.getElementById('p').value`)) === 'right', '帳密應該有填');
  await closePage(page);
});

// ---- 自動填完才點 ----

async function afterFillCase(query, selector = '.go', text = '登 入') {
  await seedEntry('right');
  await seedRules([{ path: '/test/click-login.html', selector, text, when: 'afterFill' }]);
  const page = await open(T + 'click-login.html' + query);
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('done.html') && u;
  }, 9000);
  const errs = page.console.filter((c) => /error|exception|refused|violat/i.test(c));
  check(url, '應該跳到 done.html。頁面在 ' + (await safeUrl(page)) + '，console：' + JSON.stringify(errs));
  await closePage(page);
}

test('自動填完才點：div 按鈕，聽 click', () => afterFillCase(''));
test('自動填完才點：div 按鈕，只聽 mousedown', () => afterFillCase('?mousedown'));
test('自動填完才點：javascript: 連結（舊系統 __doPostBack）', () => afterFillCase('?js'));
test('自動填完才點：disabled 的按鈕，填完才能按', () => afterFillCase('?disabled'));
test('自動填完才點：按鈕 2 秒後才出現', () => afterFillCase('?late'));

test('自動填完才點：有驗證碼欄就不點', async () => {
  await seedEntry('right');
  await seedRules([{ path: '/test/click-login.html', selector: '.go', text: '登 入', when: 'afterFill' }]);
  const page = await open(T + 'click-login.html?captcha');
  const toast = await until(async () => /空欄位/.test(await page.toastText()) && (await page.toastText()), 4000);
  check(toast, '應該跳「表單還有空欄位」的提示');
  check((await safeEval(page, 'sessionStorage.tries')) === '0', '不應該送出');
  await closePage(page);
});

test('自動填完才點：密碼錯只送一次，不會一直重試', async () => {
  await seedEntry('wrong');
  await seedRules([{ path: '/test/click-login.html', selector: '.go', text: '登 入', when: 'afterFill' }]);
  const page = await open(T + 'click-login.html');
  const toast = await until(async () => /剛剛自動點過/.test(await page.toastText()) && (await page.toastText()), 6000);
  check(toast, '第二次載入應該跳「剛剛自動點過」');
  await sleep(2000);
  check((await safeEval(page, 'sessionStorage.tries')) === '1', '送出次數應該是 1，實際 ' + (await safeEval(page, 'sessionStorage.tries')));
  await closePage(page);
});

test('自動填完才點：沒存帳號不會點', async () => {
  await seedRules([{ path: '/test/click-login.html', selector: '.go', text: '登 入', when: 'afterFill' }]);
  const page = await open(T + 'click-login.html');
  await sleep(2500);
  check((await safeEval(page, 'sessionStorage.tries')) === '0', '不應該送出');
  await closePage(page);
});

test('自動填完才點：自動填入關著不會點', async () => {
  await seedEntry('right');
  await seedRules([{ path: '/test/click-login.html', selector: '.go', text: '登 入', when: 'afterFill' }]);
  await w.eval(`handlers['autoFill.setSite']({ host: '127.0.0.1', enabled: false })`);
  const page = await open(T + 'click-login.html');
  await sleep(2500);
  check((await safeEval(page, 'sessionStorage.tries')) === '0', '不應該送出');
  await closePage(page);
});

test('同一頁兩條規則：先勾我同意，再按登入', async () => {
  await seedEntry('right');
  await seedRules([
    { path: '/test/click-login.html', selector: 'label.agree', text: '我同意使用條款', when: 'afterFill' },
    { path: '/test/click-login.html', selector: '.go', text: '登 入', when: 'afterFill' },
  ]);
  const page = await open(T + 'click-login.html?agree');
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('done.html') && u;
  }, 9000);
  check(url, '應該跳到 done.html，頁面文字：' + (await safeEval(page, `document.getElementById('log').textContent`)));
  await closePage(page);
});

test('兩段式登入：第一頁按下一步，第二頁按登入', async () => {
  await seedEntry('right');
  await seedRules([
    { path: '/test/step1.html', selector: 'button', text: '下一步', when: 'afterFill' },
    { path: '/test/step2.html', selector: 'button', text: '登入', when: 'afterFill' },
  ]);
  const page = await open(T + 'step1.html');
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('done.html') && u;
  }, 10000);
  check(url, '應該跳到 done.html，頁面在 ' + (await safeUrl(page)));
  await closePage(page);
});

test('自動填完才點：一般表單的 submit 按鈕', async () => {
  await seedEntry('right');
  await seedRules([{ path: '/test/fail-login.html', selector: 'button[type=submit]', text: '登入', when: 'afterFill' }]);
  const page = await open(T + 'fail-login.html');
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('done.html') && u;
  });
  check(url, '應該跳到 done.html');
  await closePage(page);
});

test('同一頁有規則時，自動按登入不會再按一次', async () => {
  await seedEntry('wrong');
  await w.eval("handlers['autoSubmit.set']({ host: '127.0.0.1', enabled: true })");
  await seedRules([{ path: '/test/fail-login.html', selector: 'h1', when: 'onLoad' }]);
  hits.length = 0;
  const page = await open(T + 'fail-login.html');
  await sleep(3000);
  check(hitCount('error=1') === 0, '不應該按登入：' + JSON.stringify(hits));
  await closePage(page);
});

// ---- 頁面一打開就點 ----

test('頁面一打開就點：不用存帳號就會點，已登入畫面不會再點', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  const page = await open(T + 'click-sso.html');
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('?home') && u;
  });
  check(url, '應該跳到 ?home');
  await sleep(2000);
  check((await safeEval(page, 'sessionStorage.ssoClicks')) === '1', '按鈕應該只被點一次');
  await closePage(page);
});

test('頁面一打開就點：單一驗證失敗退回入口不會一直點', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  const page = await open(T + 'click-sso.html?fail');
  const toast = await until(async () => /剛剛自動點過/.test(await page.toastText()) && (await page.toastText()), 6000);
  check(toast, '第二次載入應該跳「剛剛自動點過」');
  await sleep(1500);
  check((await safeEval(page, 'sessionStorage.ssoClicks')) === '1', '按鈕應該只被點一次，實際 ' + (await safeEval(page, 'sessionStorage.ssoClicks')));
  await closePage(page);
});

test('頁面一打開就點：規則關掉就不點', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad', enabled: false }]);
  const page = await open(T + 'click-sso.html');
  await sleep(2500);
  check((await safeEval(page, 'sessionStorage.ssoClicks')) === '0', '不應該點');
  await closePage(page);
});

test('安全：按鈕文字對不上就不點', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '別的文字', when: 'onLoad' }]);
  const page = await open(T + 'click-sso.html');
  await sleep(2500);
  check((await safeEval(page, 'sessionStorage.ssoClicks')) === '0', '不應該點');
  await closePage(page);
});

test('安全：位置找不到時，用文字找到剛好一個就點', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#notExist', text: '使用單一登入', when: 'onLoad' }]);
  const page = await open(T + 'click-sso.html');
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('?home') && u;
  });
  check(url, '應該用文字找到按鈕');
  await closePage(page);
});

test('安全：網址對不上就不點，改 * 就點', async () => {
  await seedRules([{ path: '/test/other.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  let page = await open(T + 'click-sso.html');
  await sleep(2500);
  check((await safeEval(page, 'sessionStorage.ssoClicks')) === '0', '網址不同不應該點');
  await closePage(page);
  await seedRules([{ path: '/test/*', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  page = await open(T + 'click-sso.html');
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('?home') && u;
  });
  check(url, '/test/* 應該比對得到');
  await closePage(page);
});

test('網址比對規則（查詢字串、hash 路由、大小寫）', async () => {
  const cases = [
    ['/login', 'https://a.com/login?returnUrl=/x', true],
    ['/login', 'https://a.com/login/sub', false],
    ['/login*', 'https://a.com/login/sub', true],
    ['*', 'https://a.com/anything?x=1#y', true],
    ['/LOGIN.aspx', 'https://a.com/login.aspx', true],
    ['/index.php?page=login', 'https://a.com/index.php?page=login', true],
    ['/index.php?page=login', 'https://a.com/index.php?page=home', false],
    ['/#/login', 'https://a.com/#/login', true],
    ['/#/login', 'https://a.com/#/login?x=1', true],
    ['/#/login', 'https://a.com/#/home', false],
    ['/', 'https://a.com/', true],
    ['/', 'https://a.com/home', false],
    ['/a.b', 'https://a.com/aXb', false],
  ];
  const got = await w.eval(`${JSON.stringify(cases)}.map(([p, u, want]) => [p, u, want, rulePathMatches(p, u)])`);
  for (const [p, u, want, actual] of got) check(want === actual, p + ' 對 ' + u + ' 應該 ' + want);
  const norm = await w.eval(`['https://a.com/login?x=1#y', 'login', '/ok', '*'].map(normalizeRulePath)`);
  check(JSON.stringify(norm) === JSON.stringify(['/login?x=1#y', '/login', '/ok', '*']), '網址整理：' + JSON.stringify(norm));
  const empty = await w.eval(`(() => { try { normalizeRulePath('  '); return 'no error'; } catch (e) { return e.message; } })()`);
  check(/不能空白/.test(empty), '空白網址要報錯');
});

// ---- 登出 ----

test('按「登出」文字連結：回到入口不自動點；開新分頁照常點', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  let page = await open(T + 'click-sso.html');
  await until(async () => (await page.url()).includes('?home'));
  await sleep(300);
  await page.click('#logout');
  const toast = await until(async () => /剛登出/.test(await page.toastText()) && (await page.toastText()), 6000);
  check(toast, '應該跳「剛登出」');
  await sleep(1500);
  check(!(await safeUrl(page)).includes('?home'), '應該留在入口');
  check((await safeEval(page, 'sessionStorage.ssoClicks')) === '1', '按鈕只應該被點一次');
  await closePage(page);
  page = await open(T + 'click-sso.html');
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('?home') && u;
  });
  check(url, '新分頁應該照常自動點');
  await closePage(page);
});

test('按只有圖示的登出鍵（class 看得出來）：不會被登回去', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  const page = await open(T + 'click-sso.html?home');
  await sleep(800);
  await page.click('#btnIcon');
  const toast = await until(async () => /剛登出/.test(await page.toastText()) && (await page.toastText()), 6000);
  check(toast, '應該跳「剛登出」');
  check((await safeEval(page, 'sessionStorage.ssoClicks')) === '0', '不應該點');
  await closePage(page);
});

test('按完全看不出來的登出鍵：被登回去一次，再按一次就停', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  const page = await open(T + 'click-sso.html?home');
  await sleep(800);
  await page.click('#btnPlain');
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('?home') && (await page.eval('sessionStorage.ssoClicks')) === '1' && u;
  });
  check(url, '第一次登出會被自動點回去');
  await sleep(300);
  await page.click('#btnPlain');
  const toast = await until(async () => /剛剛自動點過/.test(await page.toastText()) && (await page.toastText()), 6000);
  check(toast, '第二次應該跳「剛剛自動點過」');
  await sleep(1000);
  check((await safeEval(page, 'sessionStorage.ssoClicks')) === '1', '按鈕只應該被點一次');
  await closePage(page);
});

test('網頁自己發的假點擊不算登出', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  const page = await open(T + 'click-sso.html?home');
  await sleep(800);
  await page.eval(`document.getElementById('logout').click()`);
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('?home') && (await page.eval('sessionStorage.ssoClicks')) === '1' && u;
  });
  check(url, '假點擊不該暫停自動點');
  await closePage(page);
});

test('登出只暫停同一個主網域', async () => {
  const r = await w.eval(`(async () => {
    // 同一個分頁先後開到不同網站，每個網站的 content.js 各自送訊息
    const from = (host, tabId = 9001) => ({ tab: { id: tabId }, url: 'https://' + host + '/' });
    await handlers['clickRules.pause']({ host: 'jira.example.com.tw' }, from('jira.example.com.tw'));
    return {
      sameBase: await handlers['clickRules.claim']({ key: 'a', host: 'sso.example.com.tw' }, from('sso.example.com.tw')),
      otherBase: await handlers['clickRules.claim']({ key: 'b', host: 'other.example.com' }, from('other.example.com')),
      otherTab: await handlers['clickRules.claim']({ key: 'c', host: 'sso.example.com.tw' }, from('sso.example.com.tw', 9002)),
      again: await handlers['clickRules.claim']({ key: 'b', host: 'other.example.com' }, from('other.example.com')),
    };
  })()`);
  check(r.sameBase.reason === 'logout', '同主網域要擋');
  check(r.otherBase.allowed === true, '不同主網域不擋');
  check(r.otherTab.allowed === true, '別的分頁不擋');
  check(r.again.reason === 'cooldown', '同一條第二次要擋');
});

test('5 分鐘過了可以再點，分頁關掉紀錄會清掉', async () => {
  const r = await w.eval(`(async () => {
    const sender = { tab: { id: 9003 } };
    const first = await handlers['clickRules.claim']({ key: 'k', host: 'a.com' }, sender);
    const blocked = await handlers['clickRules.claim']({ key: 'k', host: 'a.com' }, sender);
    await updateClickGuard((map) => { map[9003].k = Date.now() - DEFAULT_SETTINGS.clickIntervalSec * 1000 - 1; });
    const later = await handlers['clickRules.claim']({ key: 'k', host: 'a.com' }, sender);
    await clearClickGuard(9003);
    const { clickGuard } = await chrome.storage.session.get('clickGuard');
    return { first, blocked, later, gone: !(9003 in clickGuard) };
  })()`);
  check(r.first.allowed && r.blocked.reason === 'cooldown' && r.later.allowed && r.gone, JSON.stringify(r));
});

// ---- 選按鈕 ----

test('選按鈕：滑鼠移過去加框，點了不會真的按到，存好下次自動點', async () => {
  await seedEntry('right');
  const url = T + 'click-login.html';
  const page = await open(url, 1200);
  // 帳密是自動填的，還沒規則所以不會送出
  check((await safeEval(page, 'sessionStorage.tries')) === '0', '還不應該送出');
  check((await startPick(url)) === 'ok', 'pickStart');
  await sleep(200);
  const texts0 = await page.shadowTexts();
  check(texts0.some((t) => /點要自動點的按鈕/.test(t)), '應該有提示，實際 ' + JSON.stringify(texts0));
  const c = await page.centerOf('.go span');
  await page.moveTo(c.x, c.y);
  await sleep(200);
  await page.screenshot(path.join(SHOTS, 'pick-hover.png'));
  await page.clickAt(c.x, c.y);
  await pickCard(page);
  check((await safeEval(page, 'sessionStorage.tries')) === '0', '選取時不應該真的按到');
  check((await safeUrl(page)).endsWith('click-login.html'), '不應該跳頁');
  const texts = await page.shadowTexts();
  check(texts.some((t) => /要自動點這個嗎/.test(t)), '應該跳確認卡片，實際 ' + JSON.stringify(texts));
  check(!texts.some((t) => /點要自動點的按鈕/.test(t)), '提示應該收掉');
  await page.screenshot(path.join(SHOTS, 'pick-card.png'));
  await saveCard(page);
  await until(async () => (await getRules()).length === 1);
  const rules = await getRules();
  check(rules.length === 1, '應該存一條規則');
  const rule = rules[0];
  check(rule.when === 'afterFill', '有密碼欄預設自動填完才點，實際 ' + rule.when);
  check(rule.path === '/test/click-login.html', 'path ' + rule.path);
  check(rule.host === '127.0.0.1', 'host ' + rule.host);
  check(rule.text === '登 入', 'text ' + rule.text);
  check(rule.selector === 'div.go', 'selector 應該往外找到按鈕本體，實際 ' + rule.selector);
  await sleep(300);
  check((await safeEval(page, 'sessionStorage.tries')) === '0', '存好時還不應該送出');
  await page.goto(url);
  const done = await until(async () => {
    const u = await page.url();
    return u.includes('done.html') && u;
  });
  check(done, '重新載入後應該自動點');
  await closePage(page);
});

test('選按鈕：確認卡片可以改時機，沒存帳號會提醒', async () => {
  const url = T + 'click-login.html';
  const page = await open(url, 800);
  check((await startPick(url)) === 'ok', 'pickStart');
  await sleep(200);
  await page.click('.go');
  await pickCard(page);
  let texts = await page.shadowTexts();
  check(texts.some((t) => /還沒存帳號/.test(t)), '沒存帳號要提醒：' + JSON.stringify(texts));
  await page.clickShadow('頁面一打開就點', 'SPAN');
  await sleep(200);
  texts = await page.shadowTexts();
  check(!texts.some((t) => t === '這個網站還沒存帳號，存了才會點'), '改成頁面一打開就點，提醒要收掉');
  await page.screenshot(path.join(SHOTS, 'pick-card-onload.png'));
  await saveCard(page);
  await until(async () => (await getRules()).length === 1);
  check((await getRules())[0].when === 'onLoad', '時機要存成 onLoad');
  await closePage(page);
});

test('選按鈕：同一顆選兩次不會多一條', async () => {
  const url = T + 'click-sso.html';
  const page = await open(url, 800);
  for (let i = 0; i < 2; i++) {
    check((await startPick(url)) === 'ok', 'pickStart');
    await sleep(200);
    await page.click('#ssoBtn');
    await saveCard(page);
    await sleep(400);
  }
  const rules = await getRules();
  check(rules.length === 1, '應該只有一條，實際 ' + rules.length);
  check(rules[0].when === 'onLoad', '沒有密碼欄預設頁面一打開就點');
  check(rules[0].selector === '#ssoBtn', 'selector ' + rules[0].selector);
  await closePage(page);
});

test('選按鈕：選 disabled 的按鈕也選得到', async () => {
  const url = T + 'click-login.html?disabled';
  const page = await open(url, 800);
  check(await safeEval(page, `document.querySelector('.go').disabled`), '按鈕應該是 disabled');
  check((await startPick(url)) === 'ok', 'pickStart');
  await sleep(200);
  await page.click('.go');
  await pickCard(page);
  const texts = await page.shadowTexts();
  check(texts.some((t) => /要自動點這個嗎/.test(t)), '應該跳確認卡片，實際 ' + JSON.stringify(texts));
  await page.clickShadow('取消');
  await sleep(200);
  check((await getRules()).length === 0, '取消不應該存');
  await closePage(page);
});

test('選按鈕：Esc 取消後頁面恢復正常', async () => {
  const url = T + 'click-sso.html';
  const page = await open(url, 800);
  check((await startPick(url)) === 'ok', 'pickStart');
  await sleep(200);
  await page.press('Escape', 'Escape', 27);
  await sleep(500);
  const texts = await page.shadowTexts();
  check(!texts.some((t) => /點要自動點的按鈕/.test(t)), '提示應該收掉，實際 ' + JSON.stringify(texts));
  await page.click('#ssoBtn');
  const done = await until(async () => {
    const u = await page.url();
    return u.includes('?home') && u;
  }, 3000);
  check(done, '取消後按鈕應該正常能按');
  check((await getRules()).length === 0, '不應該存');
  await closePage(page);
});

test('選按鈕：網頁自己發的假事件選不到', async () => {
  const url = T + 'click-sso.html';
  const page = await open(url, 800);
  check((await startPick(url)) === 'ok', 'pickStart');
  await sleep(200);
  await page.eval(`(() => {
    const b = document.getElementById('log');
    const r = b.getBoundingClientRect();
    const init = { bubbles: true, clientX: r.left + 2, clientY: r.top + 2 };
    b.dispatchEvent(new PointerEvent('pointerup', init));
    b.dispatchEvent(new MouseEvent('click', init));
  })()`);
  await sleep(400);
  const texts = await page.shadowTexts();
  check(!texts.some((t) => /要自動點這個嗎/.test(t)), '不應該跳確認卡片');
  check(texts.some((t) => /點要自動點的按鈕/.test(t)), '應該還在選取模式');
  await page.press('Escape', 'Escape', 27);
  await closePage(page);
});

test('選按鈕：選到密碼欄，打的內容不會存進規則', async () => {
  const url = T + 'click-login.html';
  const page = await open(url, 800);
  await page.click('#p');
  await page.eval(`document.getElementById('p').value = 'typed-secret'`);
  check((await startPick(url)) === 'ok', 'pickStart');
  await sleep(200);
  await page.click('#p');
  await pickCard(page);
  const before = JSON.stringify(await page.shadowTexts());
  check(!before.includes('typed-secret'), '卡片不應該顯示密碼');
  await saveCard(page);
  await until(async () => (await getRules()).length === 1);
  const raw = JSON.stringify(await getRules());
  check(!raw.includes('typed-secret'), '規則不應該存到密碼：' + raw);
  await closePage(page);
});

test('選按鈕：沒有 id 的重複元素用第幾個定位；網站改版位置變了就改用文字找', async () => {
  const url = ORIGIN + '/dup';
  const page = await open(url, 800);
  check((await startPick(url)) === 'ok', 'pickStart');
  await sleep(200);
  const pos = await page.eval(`(() => {
    const it = Array.from(document.querySelectorAll('.item')).find((x) => x.textContent.trim() === 'B');
    const r = it.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await page.clickAt(pos.x, pos.y);
  await saveCard(page);
  await until(async () => (await getRules()).length === 1);
  const rule = (await getRules())[0];
  check(/nth-of-type\(2\)/.test(rule.selector), 'selector 應該用第幾個：' + rule.selector);
  check(rule.text === 'B', 'text ' + rule.text);
  await w.eval(`handlers['clickRules.update']({ id: ${JSON.stringify(rule.id)}, patch: { when: 'onLoad', path: '*' } })`);
  await page.goto(url);
  const hit = await until(() => page.eval('window.__clicked'), 4000);
  check(hit === 'B', '應該點到 B，實際 ' + hit);
  await closePage(page);
  const page2 = await open(url + '?shift');
  const hit2 = await until(() => page2.eval('window.__clicked'), 4000);
  check(hit2 === 'B', '多了一個元素之後還是要點到 B，實際 ' + hit2);
  await closePage(page2);
});

// ---- 右上角和登入框有同名的按鈕（Nexus）----

const MODAL_PATH = '/test/click-modal.html';
const MODAL = ORIGIN + MODAL_PATH;
const HEADER_BTN = 'a.x-btn-nx-header-medium';
const DIALOG_BTN = '.x-window a.x-btn-nx-primary-small';
// 舊版選按鈕時，滑鼠停在按鈕上才有的 x-btn-over 被記進去了，重新載入後對不上
const STALE_MODAL_RULE = {
  path: MODAL_PATH,
  selector: 'a.x-btn.x-unselectable.x-box-item.x-toolbar-item.x-btn-nx-primary-small.x-btn-over',
  text: 'Sign in',
  when: 'afterFill',
};

const modalCounts = (page) => page.eval('window.__counts');
const signedIn = (page, ms = 6000) =>
  until(async () => {
    const counts = await modalCounts(page);
    return counts.signin > 0 && counts;
  }, ms);

test('Nexus 登入框：滑鼠移上去才有的 class 不會記進規則，重新載入後照常點', async () => {
  await seedEntry('right');
  const page = await open(MODAL, 800);
  await page.click(HEADER_BTN);
  const ready = await until(() => page.eval(`document.querySelector(${JSON.stringify(DIALOG_BTN)})?.getAttribute('aria-disabled') === 'false'`), 5000);
  check(ready, '帳密自動填好後按鈕要能按');
  check((await startPick(MODAL)) === 'ok', 'pickStart');
  await sleep(200);
  const c = await page.centerOf(DIALOG_BTN);
  await page.moveTo(c.x, c.y);
  await sleep(200);
  const hovering = await page.eval(`document.querySelector(${JSON.stringify(DIALOG_BTN)}).className`);
  check(/x-btn-over/.test(hovering), '滑鼠移上去要有 x-btn-over，不然測不到：' + hovering);
  await page.clickAt(c.x, c.y);
  await saveCard(page);
  await until(async () => (await getRules()).length === 1);
  const rule = (await getRules())[0];
  check(rule.text === 'Sign in', 'text ' + rule.text);
  check(rule.when === 'afterFill', 'when ' + rule.when);
  check(!/over|pressed|focus|disabled/.test(rule.selector), 'selector 不應該有狀態 class：' + rule.selector);
  check((await modalCounts(page)).signin === 0, '選的時候不應該真的按到');

  await page.moveTo(5, 5);
  await page.send('Page.reload');
  await sleep(800);
  await page.click(HEADER_BTN);
  const counts = await signedIn(page);
  check(counts, '重新載入後應該自動點登入框的 Sign in，實際 ' + JSON.stringify(await modalCounts(page)));
  check(counts.signin === 1 && counts.header === 1, '右上角那顆不應該被自動點：' + JSON.stringify(counts));
  await closePage(page);
});

test('Nexus 登入框：按鈕還不能按時也選得到，不會選到外面那層', async () => {
  const page = await open(MODAL, 800);
  await page.click(HEADER_BTN);
  await until(() => page.eval(`!!document.querySelector(${JSON.stringify(DIALOG_BTN)})`), 3000);
  const state = await page.eval(`(() => {
    const a = document.querySelector(${JSON.stringify(DIALOG_BTN)});
    return { aria: a.getAttribute('aria-disabled'), pe: getComputedStyle(a).pointerEvents };
  })()`);
  check(state.aria === 'true' && state.pe === 'none', '按鈕應該還不能按：' + JSON.stringify(state));
  check((await startPick(MODAL)) === 'ok', 'pickStart');
  await sleep(200);
  await page.click(DIALOG_BTN);
  await saveCard(page);
  await until(async () => (await getRules()).length === 1);
  const rule = (await getRules())[0];
  check(rule.text === 'Sign in', '應該選到按鈕，不是外面那層：' + rule.text);
  check(!/over|pressed|focus|disabled/.test(rule.selector), 'selector 不應該有狀態 class：' + rule.selector);

  await seedEntry('right');
  await page.send('Page.reload');
  await sleep(800);
  await page.click(HEADER_BTN);
  const counts = await signedIn(page);
  check(counts && counts.signin === 1 && counts.header === 1, '存了帳號後應該照常點：' + JSON.stringify(await modalCounts(page)));
  await closePage(page);
});

test('Nexus 登入框：舊規則對不上位置時，點登入框那顆，不點右上角那顆', async () => {
  await seedEntry('right');
  await seedRules([STALE_MODAL_RULE]);
  const page = await open(MODAL, 800);
  await page.click(HEADER_BTN);
  const counts = await signedIn(page);
  check(counts && counts.signin === 1 && counts.header === 1, '實際 ' + JSON.stringify(await modalCounts(page)));
  await closePage(page);
});

for (const [name, query] of [
  ['有 aria-disabled', '?slow'],
  ['只有 class 和 pointer-events', '?slow&noaria'],
]) {
  test('Nexus 登入框：按鈕還不能按時等它，不會改點右上角那顆（' + name + '）', async () => {
    await seedEntry('right');
    await seedRules([STALE_MODAL_RULE]);
    const page = await open(MODAL + query, 800);
    await page.click(HEADER_BTN);
    await sleep(1200);
    const waiting = await modalCounts(page);
    check(waiting.signin === 0 && waiting.header === 1, '還不能按時不應該點任何一顆：' + JSON.stringify(waiting));
    const counts = await signedIn(page);
    check(counts && counts.signin === 1 && counts.header === 1, '可以按之後應該點登入框那顆：' + JSON.stringify(await modalCounts(page)));
    await closePage(page);
  });
}

test('Nexus 登入框：兩條規則接力，自動打開登入框再自動按登入', async () => {
  await seedEntry('right');
  await seedRules([
    { path: MODAL_PATH, selector: 'a.x-btn.x-unselectable.x-box-item.x-toolbar-item.x-btn-nx-header-medium', text: 'Sign in', when: 'onLoad' },
    { path: MODAL_PATH, selector: 'a.x-btn.x-unselectable.x-box-item.x-toolbar-item.x-btn-nx-primary-small', text: 'Sign in', when: 'afterFill' },
  ]);
  const page = await open(MODAL);
  const counts = await signedIn(page);
  check(counts && counts.signin === 1 && counts.header === 1, '實際 ' + JSON.stringify(await safeEval(page, 'window.__counts')));
  await closePage(page);
});

test('同名按鈕都沒被遮住時，點離帳密欄最近的那顆', async () => {
  await seedEntry('right');
  await seedRules([STALE_MODAL_RULE]);
  const page = await open(MODAL + '?nomask', 800);
  await page.click(HEADER_BTN);
  const counts = await signedIn(page);
  check(counts && counts.signin === 1 && counts.header === 1, '實際 ' + JSON.stringify(await modalCounts(page)));
  await closePage(page);
});

test('頁面一打開就點：同名按鈕只點沒被遮住、可以按的那顆', async () => {
  await seedRules([{ ...STALE_MODAL_RULE, when: 'onLoad' }]);
  const page = await open(MODAL + '?open', 1500);
  const waiting = await modalCounts(page);
  check(waiting.header === 0 && waiting.signin === 0, '右上角被遮住、登入框那顆還不能按，都不應該點：' + JSON.stringify(waiting));
  await page.eval(`(() => {
    for (const input of document.querySelectorAll('.x-form-body input')) {
      input.value = 'x';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);
  const counts = await signedIn(page);
  check(counts && counts.signin === 1 && counts.header === 0, '實際 ' + JSON.stringify(await modalCounts(page)));
  await closePage(page);
});

test('安全：同名按鈕分不出來就不點', async () => {
  await seedRules([{ path: '/twins', selector: '#notExist', text: '送出', when: 'onLoad' }]);
  const page = await open(ORIGIN + '/twins', 2500);
  check((await page.eval('window.__clicks')) === 0, '兩顆都沒被遮住，不應該猜');
  await closePage(page);
});

// ---- SPA ----

test('SPA：換到 #/login 才點', async () => {
  await seedRules([{ path: '/spa#/login', selector: '#ssoBtn', text: 'SSO', when: 'onLoad' }]);
  const page = await open(ORIGIN + '/spa#/home', 1200);
  check(!(await page.eval('window.__clicked')), '在 #/home 不應該點');
  await page.eval(`location.hash = '#/login'`);
  const hit = await until(() => page.eval('window.__clicked'), 5000);
  check(hit, '換到 #/login 應該點');
  await closePage(page);
});

// ---- iframe ----

test('iframe：同網站的會點，跨網站的不會點', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  hits.length = 0;
  let page = await open(ORIGIN + '/wrap?src=' + encodeURIComponent('/test/click-sso.html'));
  const ok = await until(() => hitCount('click-sso.html?home') > 0, 5000);
  check(ok, '同網站 iframe 應該點');
  await closePage(page);

  await seedRules([{ host: 'localhost', path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  hits.length = 0;
  page = await open(ORIGIN + '/wrap?src=' + encodeURIComponent('http://localhost:' + PORT + '/test/click-sso.html'));
  await sleep(3000);
  check(hits.filter((h) => h.startsWith('/test/click-sso.html')).length === 1, 'iframe 應該有載入：' + JSON.stringify(hits));
  check(hitCount('click-sso.html?home') === 0, '跨網站 iframe 不應該點');
  await closePage(page);
});

test('iframe：在同網站 iframe 裡選按鈕，最上層的提示會收掉', async () => {
  const url = ORIGIN + '/wrap?src=' + encodeURIComponent('/test/click-sso.html');
  const page = await open(url, 1000);
  check((await startPick(url)) === 'ok', 'pickStart');
  await sleep(300);
  const pos = await page.eval(`(() => {
    const f = document.getElementById('f');
    const fr = f.getBoundingClientRect();
    const r = f.contentDocument.getElementById('ssoBtn').getBoundingClientRect();
    return { x: fr.left + f.clientLeft + r.left + r.width / 2, y: fr.top + f.clientTop + r.top + r.height / 2 };
  })()`);
  await page.clickAt(pos.x, pos.y);
  await pickCard(page);
  const texts = await page.shadowTexts();
  check(!texts.some((t) => /點要自動點的按鈕/.test(t)), '最上層提示應該收掉，實際 ' + JSON.stringify(texts));
  check(texts.some((t) => /要自動點這個嗎/.test(t)), '確認卡片應該出現在 iframe 裡，實際 ' + JSON.stringify(texts));
  check((await page.eval(`document.getElementById('f').contentWindow.sessionStorage.ssoClicks`)) === '0', '不應該真的按到');
  await closePage(page);
});

test('iframe：跨網站 iframe 裡選不到，也不會真的按到', async () => {
  hits.length = 0;
  const url = ORIGIN + '/wrap?src=' + encodeURIComponent('http://localhost:' + PORT + '/test/click-sso.html');
  const page = await open(url, 1000);
  check((await startPick(url)) === 'ok', 'pickStart');
  await sleep(300);
  const frame = await attachFrame(b.cdp, 'localhost');
  const inner = await frame.centerOf('#ssoBtn');
  const f = await page.eval(`(() => { const e = document.getElementById('f'); const r = e.getBoundingClientRect(); return { x: r.left + e.clientLeft, y: r.top + e.clientTop }; })()`);
  await page.clickAt(f.x + inner.x, f.y + inner.y);
  await sleep(800);
  await page.screenshot(path.join(SHOTS, 'cross-frame.png'));
  const rules = await getRules();
  check(rules.length === 0, '不應該存規則');
  check(hitCount('click-sso.html?home') === 0, '不應該真的按到');
  const texts = await frame.shadowTexts();
  check(texts.some((t) => /別的網站框進來/.test(t)), '應該跳提示，實際 ' + JSON.stringify(texts));
  const top = await page.shadowTexts();
  check(!top.some((t) => /點要自動點的按鈕/.test(t)), '最上層提示應該收掉，實際 ' + JSON.stringify(top));
  await closePage(page);
});

// ---- 鎖定 ----

test('工具鎖定：鎖著不點，解鎖後才點', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  await w.eval(`(async () => {
    await chrome.storage.local.set({ webauthn: { id: 'x', alg: -7, publicKey: 'x', transports: [], createdAt: 1 } });
    const s = await getSettings();
    await setSettings({ lock: { ...s.lock, enabled: true } });
    await setLocked(true);
  })()`);
  const page = await open(T + 'click-sso.html');
  await sleep(3000);
  check((await safeEval(page, 'sessionStorage.ssoClicks')) === '0', '鎖著不應該點');
  await w.eval('setLocked(false)');
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('?home') && u;
  }, 5000);
  check(url, '解鎖後應該點');
  await closePage(page);
});

test('工具鎖定：鎖著不能改規則', async () => {
  await seedRules([{ path: '/x', selector: '#a', text: 'A', when: 'onLoad' }]);
  await w.eval(`(async () => {
    await chrome.storage.local.set({ webauthn: { id: 'x', alg: -7, publicKey: 'x', transports: [], createdAt: 1 } });
    const s = await getSettings();
    await setSettings({ lock: { ...s.lock, enabled: true } });
    await setLocked(true);
  })()`);
  const r = await w.eval(`(async () => {
    const out = {};
    for (const type of ['clickRules.save', 'clickRules.add', 'clickRules.update', 'clickRules.delete', 'clickRules.reorder', 'clickRules.timing']) {
      try {
        await dispatch({ type, id: 'rule-0', patch: { enabled: false }, rule: { host: 'a.com', path: '/', selector: '#x' } }, ${fromOptions});
        out[type] = 'allowed';
      } catch (e) {
        out[type] = e.locked ? 'locked' : e.message;
      }
    }
    return out;
  })()`);
  for (const [k, v] of Object.entries(r)) check(v === 'locked', k + ' 應該被擋，實際 ' + v);
  await w.eval('setLocked(false)');
});

// ---- 備份 ----

test('備份：完整備份帶規則，挑幾筆不帶，重複匯入不會多', async () => {
  await seedEntry('right');
  await seedRules([{ path: '/x', selector: '#a', text: 'A', when: 'onLoad' }]);
  const r = await w.eval(`(async () => {
    const full = await exportBackup('password-123', null);
    const ids = (await loadEntries()).map((e) => e.id);
    const partial = await exportBackup('password-123', ids);
    await setSettings({ clickRules: [] });
    const statsPartial = await importBackup('password-123', partial.content);
    const afterPartial = (await getSettings()).clickRules.length;
    const statsFull = await importBackup('password-123', full.content);
    const afterFull = (await getSettings()).clickRules;
    const statsAgain = await importBackup('password-123', full.content);
    const afterAgain = (await getSettings()).clickRules.length;
    return { statsPartial, afterPartial, statsFull, afterFull, statsAgain, afterAgain };
  })()`);
  check(r.statsPartial.clickRules === 0 && r.afterPartial === 0, '挑幾筆不應該帶規則 ' + JSON.stringify(r.statsPartial));
  check(r.statsFull.clickRules === 1 && r.afterFull.length === 1 && r.afterFull[0].selector === '#a', '完整備份要帶回規則 ' + JSON.stringify(r.statsFull));
  check(r.statsAgain.clickRules === 0 && r.afterAgain === 1, '重複匯入不應該多 ' + JSON.stringify(r.statsAgain));
});

test('匯出 CSV：檔案內容正確，瀏覽器的下載紀錄裡沒有密碼', async () => {
  await seedEntry('Test-Only-csv-secret');
  const dir = path.join(WORK, 'downloads');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  await b.cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  // 沒有視窗的瀏覽器跳不出另存新檔，只換掉這一項，網址照管理頁給的
  await w.eval(`(() => {
    globalThis.__realDownload = chrome.downloads.download;
    chrome.downloads.download = (options) => globalThis.__realDownload.call(chrome.downloads, { ...options, saveAs: false });
    return true;
  })()`);
  try {
    const page = await open('chrome-extension://' + extId + '/src/options/options.html#backup', 1200);
    await page.click('#export');
    const log = await until(() => w.eval(`getBackupLog().then((list) => list[0] || null)`), 6000);
    check(log && log.kind === 'csv', '要記一筆 CSV 的備份紀錄：' + JSON.stringify(log));
    const csv = fs.readFileSync(log.path, 'utf8');
    check(csv.includes('"test-user@example.test","Test-Only-csv-secret"'), '檔案裡要有帳號密碼：' + csv);
    const [record] = await w.eval(`chrome.downloads.search({ id: ${log.downloadId} })`);
    check(record.url.startsWith('blob:') && record.finalUrl.startsWith('blob:'), '下載紀錄只能記到 blob 網址：' + record.url.slice(0, 60));
    await closePage(page);
  } finally {
    await w.eval(`(chrome.downloads.download = globalThis.__realDownload, true)`);
    await b.cdp.send('Browser.setDownloadBehavior', { behavior: 'default' });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('自動備份指紋：沒有規則時跟舊版一樣，有規則時會變', async () => {
  const r = await w.eval(`(async () => {
    const entries = [{ id: 'a', updatedAt: 1 }];
    const text = 'a:1';
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    const old = bytesToB64(new Uint8Array(hash));
    return { old, none: await entriesSignature(entries, []), some: await entriesSignature(entries, [{ id: 'r' }]) };
  })()`);
  check(r.old === r.none, '沒有規則時指紋要跟舊版一樣');
  check(r.some !== r.none, '有規則時指紋要變');
});

test('自動備份：不存備份密碼，檔案只有備份密碼打得開', async () => {
  await seedEntry('right');
  const r = await w.eval(`(async () => {
    const secret = 'auto-backup-pass-123';
    await handlers['autoBackup.set']({ password: secret });
    const stored = JSON.stringify(await chrome.storage.local.get(null)) + JSON.stringify(await loadVault());
    // 不要真的寫檔到下載資料夾
    const realSave = saveFile;
    let saved = null;
    saveFile = async ({ content, filename }) => {
      saved = content;
      return { id: 0, path: 'fake/' + filename };
    };
    let result;
    try {
      result = await runAutoBackup(true);
    } finally {
      saveFile = realSave;
    }
    const file = JSON.parse(saved);
    const body = JSON.parse(await decryptBackup(secret, file));
    let imported = '';
    try {
      await importBackup(secret, saved);
      imported = 'ok';
    } catch (e) {
      imported = e.message;
    }
    let wrong = '';
    try {
      await importBackup('wrong-pass-123', saved);
    } catch (e) {
      wrong = e.message;
    }
    return {
      leaked: stored.includes(secret),
      hasPassword: (await autoBackupInfo()).hasPassword,
      ran: result.ran,
      version: file.version,
      topLevel: 'iv' in file || 'data' in file || 'kdf' in file,
      passwords: body.entries.map((e) => e.password),
      imported,
      wrong,
      expectWrong: t('bg_wrong_password_or_damaged'),
    };
  })()`);
  check(!r.leaked, '設了備份密碼後，storage.local 和 vault 裡都不能有這組密碼');
  check(r.hasPassword, '管理頁要顯示已設定');
  check(r.ran && r.version === 2, '自動備份要存成 version 2：' + JSON.stringify(r));
  check(!r.topLevel, 'version 2 的密文不能放最外層，舊版才不會說密碼錯誤');
  check(r.passwords.length === 1 && r.passwords[0] === 'right', '用備份密碼要解得開帳密：' + JSON.stringify(r.passwords));
  check(r.imported === 'ok', '匯入要成功：' + r.imported);
  check(r.wrong === r.expectWrong, '密碼錯要說密碼錯誤：' + r.wrong);
});

test('自動備份：1.14 以前存在 vault 裡的備份密碼，升級時換成金鑰再刪掉', async () => {
  await seedEntry('right');
  const r = await w.eval(`(async () => {
    const old = 'old-auto-pass-123';
    await modifyVault((v) => {
      v.meta.autoBackupPassword = old;
    });
    await migrateAutoBackupPassword();
    const key = await getAutoBackupKey();
    const vault = await loadVault();
    const { content } = await exportAutoBackup(key, vault.entries, await collectExtras(vault, await getSettings()));
    const body = JSON.parse(await decryptBackup(old, JSON.parse(content)));

    // 已經有新金鑰、vault 裡卻還留著舊密碼（上次轉到一半）：不能拿舊密碼蓋掉新金鑰
    await modifyVault((v) => {
      v.meta.autoBackupPassword = 'leftover-pass-123';
    });
    await migrateAutoBackupPassword();
    const keyAfter = await getAutoBackupKey();
    return {
      left: 'autoBackupPassword' in (await loadVault()).meta,
      hasPassword: (await autoBackupInfo()).hasPassword,
      count: body.entries.length,
      kept: keyAfter.publicKey === key.publicKey,
    };
  })()`);
  check(!r.left, '轉換後 vault 裡不能再有舊密碼');
  check(r.hasPassword, '轉換後管理頁要顯示已設定');
  check(r.count === 1, '轉換後的備份檔要用原本的密碼打得開');
  check(r.kept, '已經有金鑰時不能被舊密碼蓋掉');
});

// 用背景程式做一個完整備份，存成檔案，再把這個瀏覽器清空，當成另一台
async function backupFromAnotherBrowser(setUp) {
  await seedEntry('right');
  const content = await w.eval(`(async () => { ${setUp} return (await exportBackup('password-123', null)).content; })()`);
  await reset();
  const file = path.join(WORK, 'another-browser.pkbak');
  fs.writeFileSync(file, content);
  return file;
}

// 跟使用者一樣：按「匯入」選檔案、打備份密碼、按確定
async function importOnPage(page, file) {
  const { root } = await page.send('DOM.getDocument');
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#bakFile' });
  await page.send('DOM.setFileInputFiles', { nodeId, files: [file] });
  check(await until(() => page.eval(`document.getElementById('pwDialog').open`)), '選了檔案要問備份密碼');
  check((await page.eval(`document.getElementById('pwHint').textContent`)).includes('這台的設定會換成檔案裡的'), '按確定之前要看得到設定會被換掉');
  await page.screenshot(path.join(SHOTS, 'import-password.png'));
  await typeInto(page, '#pw1', 'password-123');
  await page.click('#pwOk');
}

test('管理頁：匯入別台的完整備份，設定、語言、色系一起換，畫面重新整理後還看得到結果', async () => {
  const file = await backupFromAnotherBrowser(`
    await setSettings({ autoFill: false, backupReminderDays: 7, updateCheck: false });
    await chrome.storage.local.set({ uiLanguage: 'en', uiTheme: 'midnight' });
  `);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#backup', 1200);
  try {
    check((await page.eval(`document.getElementById('reminderDays').value`)) === '30', '匯入前要是預設值');
    await importOnPage(page, file);
    const seen = () =>
      page.eval(`({
        lang: document.documentElement.lang,
        theme: document.documentElement.dataset.theme,
        tab: location.hash,
        result: document.getElementById('backupResult').textContent,
        days: document.getElementById('reminderDays').value,
        autoFill: document.getElementById('autoFill').checked,
        accounts: document.querySelectorAll('#rows .entry-row').length,
        updateCheck: document.getElementById('updateAuto').checked,
      })`);
    const done = await until(async () => {
      const s = await seen();
      return s.lang === 'en' && s.result && s.accounts && s;
    });
    check(done, '要換成英文、顯示結果：' + JSON.stringify(await seen()));
    check(done.result.includes('another-browser.pkbak: 1 added') && done.result.includes('settings restored'), '結果要寫新增幾筆、設定也還原了：' + done.result);
    check(done.theme === 'midnight' && done.tab === '#backup' && done.days === '7' && !done.autoFill && !done.updateCheck, '色系、分頁、設定：' + JSON.stringify(done));
    await page.eval('location.reload()');
    await sleep(1200);
    check((await seen()).result === '', '結果只顯示一次');
  } finally {
    await safeEval(page, `(localStorage.removeItem('pk.uiLanguage'), localStorage.removeItem('pk.uiTheme'), true)`);
    await closePage(page);
  }
});

test('管理頁：匯入時這台沒給過剪貼簿權限，要提醒重選', async () => {
  const file = await backupFromAnotherBrowser(`await setSettings({ clipboardClearSeconds: 60 });`);
  // 測試用的瀏覽器裝好擴充功能時就給了選用的權限，沒給過的情況要自己裝出來
  await w.eval('(globalThis.__pkContains = chrome.permissions.contains, true)');
  try {
    for (const [allowed, seconds, end] of [[true, '60', '設定也一起還原。'], [false, '0', '設定也一起還原。「複製密碼後自動清除剪貼簿」要到「設定」分頁重新選一次。']]) {
      await reset();
      await w.eval(`(chrome.permissions.contains = async () => ${allowed}, true)`);
      const page = await open('chrome-extension://' + extId + '/src/options/options.html#backup', 1200);
      await importOnPage(page, file);
      const result = await until(() => page.eval(`document.getElementById('backupResult').textContent`));
      check(result && result.endsWith(end), allowed + ' 的結果：' + result);
      const shown = await until(() => page.eval(`document.querySelectorAll('#rows .entry-row').length && document.getElementById('clipClear').value`));
      check(shown === seconds, '設定分頁要顯示實際有沒有打開：' + JSON.stringify([allowed, shown]));
      if (!allowed) await page.screenshot(path.join(SHOTS, 'import-result.png'));
      await closePage(page);
    }
  } finally {
    // 用指派換回原本的函式，delete 會讓 chrome.permissions.contains 不見
    await w.eval('(chrome.permissions.contains = globalThis.__pkContains, true)');
  }
});

test('管理頁：沒用過的帳號寫「還沒用過」，「沒有備註」靠左', async () => {
  await seedEntry('right');
  await w.eval(`modifyEntries((list) => { list[0].lastUsedAt = 0; list[0].note = ''; }).then(() => true)`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#passwords', 1200);
  const view = await until(() =>
    page.eval(`(() => {
      const note = document.querySelector('#detailPane .value.note');
      const { textAlign, paddingLeft } = getComputedStyle(note);
      return { dates: document.querySelector('#detailPane .detail-head .muted').textContent, note: note.textContent, textAlign, paddingLeft };
    })()`)
  );
  check(view && /^還沒用過 · 建立於 \d/.test(view.dates), '沒用過的帳號：' + JSON.stringify(view));
  check(view.note === '沒有備註' && ['left', 'start'].includes(view.textAlign) && view.paddingLeft === '0px', '「沒有備註」要跟其他欄位一樣靠左：' + JSON.stringify(view));
  await page.screenshot(path.join(SHOTS, 'detail-unused.png'));
  await closePage(page);
});

test('設定分頁：工具鎖定沒開時標題旁邊寫「建議」，選了保護方式就不寫', async () => {
  for (const [lock, shown] of [[{ mode: 'off', enabled: false }, true], [{ mode: 'screen', enabled: true }, false]]) {
    await w.eval(`setSettings({ lock: ${JSON.stringify({ ...lock, idleMinutes: 10, onStartup: true })} }).then(() => chrome.storage.session.set({ locked: false })).then(() => true)`);
    const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
    const state = await until(() => page.eval(`document.getElementById('lockState').textContent && { tag: getComputedStyle(document.querySelector('#lockBlock .sec-title'), '::after').content, sub: document.querySelector('#tab-settings .page-sub').textContent }`));
    check(state && state.tag === (shown ? '"建議"' : 'none'), lock.mode + '：' + JSON.stringify(state));
    check(!state.sub.includes('馬上生效'), '「各網站」表要按「套用」才會存，不能寫馬上生效：' + state.sub);
    if (shown) await page.screenshot(path.join(SHOTS, 'lock-recommended.png'));
    await closePage(page);
  }
});

test('備份：太新的備份檔說要更新，缺欄位的說不是備份檔', async () => {
  const r = await w.eval(`(async () => {
    const msg = async (file) => {
      try {
        await importBackup('whatever-123', JSON.stringify(file));
        return 'ok';
      } catch (e) {
        return e.message;
      }
    };
    return {
      tooNew: await msg({ format: 'pk-backup', version: 3 }),
      broken: await msg({ format: 'pk-backup', version: 2, payload: {} }),
      expectNew: t('bg_backup_too_new'),
      expectBroken: t('bg_not_backup_file'),
    };
  })()`);
  check(r.tooNew === r.expectNew, '太新的檔案要叫使用者更新：' + r.tooNew);
  check(r.broken === r.expectBroken, '缺欄位的要說不是備份檔：' + r.broken);
});

// ---- 小視窗和管理頁 ----

test('小視窗：按「選要自動點的按鈕」真的會進選取模式，有規則顯示條數', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#nope', text: '找不到的按鈕', when: 'onLoad' }]);
  const target = await open(T + 'click-sso.html', 800);
  // 小視窗開在分頁裡的話，「目前分頁」會變成它自己，所以把這個查詢導到測試頁
  const stub = `{
    const q = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (info) => (info && info.active && info.currentWindow ? q({ url: '*://127.0.0.1/*' }) : q(info));
    window.close = () => { window.__closed = true; };
  }`;
  const popup = await openPage(b.cdp, 'about:blank', stub);
  await popup.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 620, deviceScaleFactor: 1, mobile: false });
  await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
  await b.cdp.send('Target.activateTarget', { targetId: popup.targetId });
  await popup.send('Page.bringToFront');
  await sleep(300);
  check((await popup.eval(`document.getElementById('site').textContent`)) === '127.0.0.1', '小視窗要認到測試頁');
  const count = await popup.eval(`document.getElementById('pickCount').textContent`);
  check(/這一頁有 1 條/.test(count), '條數文字：' + count);
  check(!(await popup.eval(`document.getElementById('pickCount').hidden`)), '條數要顯示');
  await popup.screenshot(path.join(SHOTS, 'popup.png'));
  await popup.click('#pickBtn');
  await sleep(600);
  check(await popup.eval('window.__closed === true'), '按了要關小視窗');
  const texts = await target.shadowTexts();
  check(texts.some((t) => /點要自動點的按鈕/.test(t)), '測試頁應該進選取模式，實際 ' + JSON.stringify(texts));
  await closePage(popup);
  await closePage(target);
});

test('小視窗：瀏覽器自己的頁面按鈕是灰的', async () => {
  const stub = `window.close = () => {};`;
  const popup = await openPage(b.cdp, 'about:blank', stub);
  await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1000);
  check(await popup.eval(`document.getElementById('pickBtn').disabled`), '不能用的頁面要灰掉');
  await closePage(popup);
});

test('管理頁：網頁冒充背景程式說規則變了，不理', async () => {
  await seedRules([
    { path: '/a', selector: '#a', text: 'A', when: 'onLoad' },
    { host: 'b.example', path: '/b', selector: '#b', text: 'B', when: 'onLoad' },
  ]);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1500);
  const opened = () => page.eval("[...document.querySelectorAll('.rule-site')].filter((s) => s.open).length");
  check((await opened()) === 0, '好幾個網站時都收著');
  const web = await open(T + 'done.html', 1000);
  await evalInContentScript(web, "chrome.runtime.sendMessage({ type: 'clickRulesChanged', host: 'b.example' }).then(() => true, () => true)");
  await sleep(500);
  check((await opened()) === 0, '網頁送的不能讓那個網站展開');
  await w.eval("chrome.runtime.sendMessage({ type: 'clickRulesChanged', host: 'b.example' }).then(() => true, () => true)");
  check(await until(async () => (await opened()) === 1, 3000), '背景程式送的要展開');
  await closePage(web);
  await closePage(page);
});

test('管理頁：列規則、改網址、改時機、關掉、刪除，別的分頁新增會更新', async () => {
  await seedEntry('right');
  await seedRules([
    { path: '/test/click-login.html', selector: '.go', text: '登 入', when: 'afterFill' },
    { host: 'nosaved.example.com', path: '/', selector: '#x', text: '', when: 'afterFill' },
  ]);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  // 規則要等背景程式回答才會畫，還沒畫就展開等於沒展開
  check(await until(() => page.eval(`document.querySelectorAll('.rule-card').length > 0`)), '應該列出規則');
  await page.eval(`document.getElementById('ruleSites').scrollIntoView()`);
  await page.eval(`document.querySelectorAll('.rule-site').forEach((s) => { s.open = true; })`);
  await sleep(200);
  await page.screenshot(path.join(SHOTS, 'options.png'));
  const rows = await page.eval(`Array.from(document.querySelectorAll('.rule-card')).map((c) => c.innerText.replace(/\\s+/g, ' '))`);
  check(rows.length === 2, '應該兩條：' + JSON.stringify(rows));
  check(rows[1].includes('還沒存帳號'), '沒存帳號要標出來：' + JSON.stringify(rows));
  check((await page.eval(`document.querySelectorAll('.rule-text')[1].value`)) === '', '沒文字時按鈕文字欄要是空的');
  const textTip = await page.eval(`document.querySelectorAll('.rule-text')[1].closest('.rule-field').querySelector('.tip').dataset.tip`);
  check(textTip.includes('留空就只看選擇器'), '要標出留空是什麼意思：' + textTip);

  // 改網址：貼整個網址只留路徑
  await page.eval(`(() => {
    const i = document.querySelector('.rule-path');
    i.value = '${T}click-login.html?x=1';
    i.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(300);
  check((await page.eval(`document.querySelector('.rule-path').value`)) === '/test/click-login.html?x=1', '網址要整理');
  check((await getRules()).find((r) => r.id === 'rule-0').path === '/test/click-login.html?x=1', '要存回去');

  // 網址清空：跳提示、放回原本的
  await page.eval(`(() => {
    const i = document.querySelector('.rule-path');
    i.value = '  ';
    i.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(300);
  check((await page.eval(`document.querySelector('.rule-path').value`)) === '/test/click-login.html?x=1', '失敗要放回原本的');
  check(/不能空白/.test(await page.eval(`document.getElementById('toast').textContent`)), '要跳提示');

  // 改時機
  await page.eval(`(() => {
    const s = document.querySelector('.rule-when');
    s.value = 'onLoad';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(300);
  check((await getRules()).find((r) => r.id === 'rule-0').when === 'onLoad', '時機要存回去');

  // 關掉
  await page.click('.rule-enabled');
  await sleep(300);
  check((await getRules()).find((r) => r.id === 'rule-0').enabled === false, '要關掉');

  // 別的分頁新增
  const other = await open(T + 'click-sso.html', 800);
  check((await startPick(T + 'click-sso.html')) === 'ok', 'pickStart');
  await sleep(200);
  await other.click('#ssoBtn');
  await saveCard(other);
  await sleep(500);
  await closePage(other);
  const n = await until(() => page.eval(`document.querySelectorAll('.rule-card').length === 3`), 3000);
  check(n, '管理頁開著要自己更新');

  // 刪除
  await b.cdp.send('Target.activateTarget', { targetId: page.targetId });
  await page.send('Page.bringToFront');
  await sleep(200);
  await page.click('.rule-delete');
  await sleep(500);
  check(page.dialogs.some((d) => /刪除/.test(d)), '刪除要先問');
  check((await getRules()).length === 2, '應該剩兩條');
  await closePage(page);
});

// 表格要能捲、高度有上限、標題留在上面、捲到底看得到最後一列
async function checkTableScrolls(page, id, maxHeight) {
  const r = await page.eval(`(() => {
    const box = document.getElementById(${JSON.stringify(id)});
    box.scrollIntoView();
    const th = box.querySelector('th');
    const before = th.getBoundingClientRect().top;
    box.scrollTop = 200;
    const after = th.getBoundingClientRect().top;
    box.scrollTop = box.scrollHeight;
    const last = box.querySelector('tbody tr:last-child').getBoundingClientRect();
    const result = {
      scrollable: box.scrollHeight > box.clientHeight,
      height: box.clientHeight,
      moved: Math.abs(after - before),
      lastVisible: last.bottom <= box.getBoundingClientRect().bottom + 1,
    };
    box.scrollTop = 200;
    return result;
  })()`);
  check(r.scrollable, id + ' 應該可以捲：' + JSON.stringify(r));
  check(r.height <= maxHeight, id + ' 高度應該有上限 ' + maxHeight + '：' + JSON.stringify(r));
  check(r.moved < 1, id + ' 標題應該留在上面：' + JSON.stringify(r));
  check(r.lastVisible, id + ' 捲到底要看得到最後一列：' + JSON.stringify(r));
  await checkScrollbarBelowHead(page, id);
}

// 從畫面看不出捲軸軌道的位置，所以用按的：標題旁邊按了不會捲，標題正下方按了才會往上捲一頁
async function checkScrollbarBelowHead(page, id) {
  const startAt = 400;
  const scrollTop = () => page.eval(`document.getElementById(${JSON.stringify(id)}).scrollTop`);
  const at = await page.eval(`(() => {
    const box = document.getElementById(${JSON.stringify(id)});
    box.scrollTop = ${startAt};
    const gutter = box.offsetWidth - box.clientWidth - box.clientLeft * 2;
    const th = box.querySelector('th').getBoundingClientRect();
    return {
      x: box.getBoundingClientRect().left + box.clientLeft + box.clientWidth + gutter / 2,
      gutter,
      besideHead: th.top + th.height / 2,
      belowHead: th.bottom + 3,
      top: box.scrollTop,
    };
  })()`);
  check(at.gutter > 0, id + ' 應該有直向捲軸：' + JSON.stringify(at));
  check(at.top === startAt, id + ' 應該捲得到 ' + startAt + '：' + JSON.stringify(at));
  await page.clickAt(at.x, at.besideHead);
  await sleep(400);
  const beside = await scrollTop();
  check(beside === startAt, id + ' 捲軸不應該延伸到標題旁邊，按了之後從 ' + startAt + ' 變成 ' + beside);
  await page.clickAt(at.x, at.belowHead);
  await sleep(400);
  const below = await scrollTop();
  check(below < startAt, id + ' 標題正下方應該是捲軸，按了之後還是 ' + below);
  await page.eval(`document.getElementById(${JSON.stringify(id)}).scrollTop = 200`);
}

// 密碼分頁左邊的帳號清單：只有帳號那幾列會捲，標題、搜尋框固定在上面，捲軸也只在帳號列旁邊，整個清單放得進視窗
async function checkEntryListScrolls(page) {
  const r = await page.eval(`(() => {
    const box = document.getElementById('passwordTableWrap');
    const head = document.querySelector('.list-head').getBoundingClientRect();
    const before = head.top;
    box.scrollTop = 200;
    const after = document.querySelector('.list-head').getBoundingClientRect().top;
    box.scrollTop = box.scrollHeight;
    const last = box.querySelector('.entry-row:last-child').getBoundingClientRect();
    const rect = box.getBoundingClientRect();
    const result = {
      scrollable: box.scrollHeight > box.clientHeight,
      headStays: Math.abs(after - before) < 1,
      barBelowHead: rect.top >= head.bottom - 1,
      fits: rect.bottom <= innerHeight + 1,
      lastVisible: last.bottom <= rect.bottom + 1,
      rowHeight: box.querySelector('.entry-row').getBoundingClientRect().height,
    };
    box.scrollTop = 200;
    return result;
  })()`);
  check(r.scrollable, '帳號清單應該可以捲：' + JSON.stringify(r));
  check(r.headStays, '標題和搜尋框應該留在上面：' + JSON.stringify(r));
  check(r.barBelowHead, '捲軸應該從標題下面才開始：' + JSON.stringify(r));
  check(r.fits, '帳號清單應該放得進視窗：' + JSON.stringify(r));
  check(r.lastVisible, '捲到底要看得到最後一筆：' + JSON.stringify(r));
  check(r.rowHeight >= 40, '帳號的列不應該被壓扁：' + JSON.stringify(r));
}

// 先捲到一半再按固定在外面的那顆按鈕。按了會整張重畫，捲動位置要留著，不然畫面會跳回頂端。
async function checkClickKeepsScroll(page, boxId, buttonSelector) {
  await page.eval(`(() => {
    const box = document.getElementById(${JSON.stringify(boxId)});
    box.scrollIntoView({ block: 'nearest' });
    box.scrollTop = 400;
  })()`);
  await sleep(100);
  check((await page.eval(`document.getElementById(${JSON.stringify(boxId)}).scrollTop`)) === 400, boxId + ' 應該捲得到 400');
  await page.click(buttonSelector);
  await sleep(300);
  const top = await page.eval(`document.getElementById(${JSON.stringify(boxId)}).scrollTop`);
  check(top === 400, boxId + ' 按了 ' + buttonSelector + ' 之後捲動位置要留著，實際 ' + top);
}

test('管理頁：密碼表、備份紀錄、回收桶列太多時也會自己捲', async () => {
  const hosts = Array.from({ length: 80 }, (_, i) => 'site' + String(i).padStart(2, '0') + '.example.test');
  await w.eval(`(async () => {
    const hosts = ${JSON.stringify(hosts)};
    for (const host of hosts) {
      await handlers['entries.save']({ entry: { host, origin: 'https://' + host, username: 'test-user', password: 'not-a-real-one' } }, ${fromOptions});
    }
    const entries = await loadEntries();
    for (const e of entries.slice(0, 40)) await handlers['entries.delete']({ id: e.id });
    for (let i = 0; i < 40; i++) await appendBackupLog({ kind: 'manual', path: 'C:\\\\backup\\\\file' + i + '.pkbak', count: 1 });
    return true;
  })()`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#passwords', 1500);
  const viewport = await page.eval('innerHeight');

  check(viewport > 0, '要量得到視窗高度');
  await checkEntryListScrolls(page);
  await sleep(100);
  await page.screenshot(path.join(SHOTS, 'options-passwords-scroll.png'));
  // 「全選」在「勾選」之後才出現
  await page.click('#selectMode');
  await sleep(200);
  await checkClickKeepsScroll(page, 'passwordTableWrap', '#checkAll');
  check(/40 筆/.test(await page.eval(`document.getElementById('selectedCount').textContent`)), '全選要算整個清單');

  await page.eval(`location.hash = '#backup'; document.getElementById('logDetails').open = true;`);
  await sleep(300);
  await checkTableScrolls(page, 'logTableWrap', 360);
  await sleep(100);
  await page.screenshot(path.join(SHOTS, 'options-log-scroll.png'));
  await checkClickKeepsScroll(page, 'logTableWrap', '#logCheckAll');
  check(/40 筆/.test(await page.eval(`document.getElementById('logDelete').textContent`)), '備份紀錄全選要算整張表');

  await page.eval(`location.hash = '#trash'`);
  await sleep(300);
  const trash = await page.eval(`(() => {
    const box = document.getElementById('trashList');
    const rows = box.querySelectorAll('.entry');
    const heights = Array.from(rows).map((x) => x.getBoundingClientRect().height);
    return {
      scrollable: box.scrollHeight > box.clientHeight,
      height: box.clientHeight,
      rows: rows.length,
      minRow: Math.min(...heights),
      maxHeight: Math.ceil(innerHeight * 0.6),
    };
  })()`);
  check(trash.rows === 40, '回收桶應該有 40 筆：' + JSON.stringify(trash));
  check(trash.scrollable, '回收桶應該可以捲：' + JSON.stringify(trash));
  check(trash.height <= trash.maxHeight, '回收桶高度應該有上限：' + JSON.stringify(trash));
  check(trash.minRow >= 30, '回收桶的列不應該被壓扁：' + JSON.stringify(trash));
  await page.screenshot(path.join(SHOTS, 'options-trash-scroll.png'));
  await checkClickKeepsScroll(page, 'trashList', '#trashCheckAll');
  check(/40 筆/.test(await page.eval(`document.getElementById('trashRestoreSel').textContent`)), '回收桶全選要算整個清單');
  await closePage(page);
});

test('管理頁：列太多時表格自己捲，標題留在上面，勾選後不會跳回頂端', async () => {
  const hosts = Array.from({ length: 30 }, (_, i) => 'site' + String(i).padStart(2, '0') + '.example.test');
  await w.eval(`(async () => {
    for (const host of ${JSON.stringify(hosts)}) {
      await handlers['entries.save']({ entry: { host, origin: 'https://' + host, username: 'test-user', password: 'not-a-real-one' } }, ${fromOptions});
    }
    return true;
  })()`);
  await seedRules(hosts.map((host, i) => ({ host, path: '/', selector: '#b' + i, text: '按鈕' + i, when: 'onLoad' })));
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1500);

  await checkTableScrolls(page, 'siteTableWrap', 360);
  await page.eval(`document.getElementById('siteTableWrap').scrollIntoView()`);
  await sleep(200);
  await page.screenshot(path.join(SHOTS, 'options-scroll.png'));

  // 自動點選沒有固定的標題，高度有上限、捲到底看得到最後一個網站就好
  const ruleScroll = await page.eval(`(() => {
    const box = document.getElementById('ruleSites');
    box.scrollIntoView();
    box.scrollTop = box.scrollHeight;
    const last = box.querySelector('.rule-site:last-child').getBoundingClientRect();
    const result = {
      scrollable: box.scrollHeight > box.clientHeight,
      height: box.clientHeight,
      lastVisible: last.bottom <= box.getBoundingClientRect().bottom + 1,
    };
    box.scrollTop = 0;
    return result;
  })()`);
  check(ruleScroll.scrollable, 'ruleSites 應該可以捲：' + JSON.stringify(ruleScroll));
  check(ruleScroll.height <= Math.ceil(800 * 0.7), 'ruleSites 高度應該有上限：' + JSON.stringify(ruleScroll));
  check(ruleScroll.lastVisible, 'ruleSites 捲到底要看得到最後一個網站：' + JSON.stringify(ruleScroll));

  // 視窗變窄時密碼分頁只剩清單，左側欄換到最上面，清單還是自己捲
  await page.eval(`showTab('passwords')`);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 500, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  check(!(await page.eval(`document.getElementById('detailPane').checkVisibility()`)), '窄的視窗先只顯示清單');
  await page.eval(`window.scrollTo(0, 0)`);
  await checkEntryListScrolls(page);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.eval(`showTab('settings')`);
  await sleep(300);
  await page.eval(`document.getElementById('siteTableWrap').scrollIntoView()`);

  // 勾選會整張表重畫，捲動位置要留著，不然勾下面的網站時畫面會跳回頂端
  const rowBox = await page.eval(`(() => {
    const box = document.getElementById('siteTableWrap');
    box.scrollTop = 400;
    const boxRect = box.getBoundingClientRect();
    const th = box.querySelector('th').getBoundingClientRect();
    const input = Array.from(box.querySelectorAll('tbody input[type=checkbox]')).find((x) => {
      const r = x.getBoundingClientRect();
      return r.top > th.bottom + 2 && r.bottom < boxRect.bottom - 2;
    });
    const r = input.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await page.clickAt(rowBox.x, rowBox.y);
  await sleep(300);
  check((await page.eval(`document.getElementById('siteTableWrap').scrollTop`)) === 400, '勾選後捲動位置要留著');
  check(/1 個網站還沒套用/.test(await page.eval(`document.getElementById('siteDirty').textContent`)), '要真的勾到');

  // 捲到下面時標題的「清除所有」還按得到，而且整張表都算
  const clear = await page.centerOf('#siteTable button[data-col="fill"][data-val="0"]');
  await page.clickAt(clear.x, clear.y);
  await sleep(300);
  check(/30 個網站還沒套用/.test(await page.eval(`document.getElementById('siteDirty').textContent`)), '清除所有要算整張表');

  // 自動點選也是：改完不會跳回頂端
  await page.eval(`document.getElementById('ruleSites').scrollIntoView()`);
  const ruleBox = await page.eval(`(() => {
    const box = document.getElementById('ruleSites');
    box.querySelectorAll('.rule-site').forEach((s) => { s.open = true; });
    box.scrollTop = 400;
    const boxRect = box.getBoundingClientRect();
    const input = Array.from(box.querySelectorAll('.rule-enabled')).find((x) => {
      const r = x.getBoundingClientRect();
      return r.top > boxRect.top + 2 && r.bottom < boxRect.bottom - 2;
    });
    const r = input.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await page.clickAt(ruleBox.x, ruleBox.y);
  await sleep(300);
  check((await page.eval(`document.getElementById('ruleSites').scrollTop`)) === 400, '自動點選改完捲動位置要留著');
  check((await getRules()).filter((r) => !r.enabled).length === 1, '要真的關掉一條');

  // 刪到沒有資料時，外框也要收掉，不留空框
  await w.eval(`setSettings({ clickRules: [] })`);
  await page.send('Page.reload');
  await sleep(1200);
  check(await page.eval(`document.getElementById('ruleSites').hidden`), '沒有規則時外框要收掉');
  await closePage(page);
});

test('管理頁：列不多時不會出現捲軸', async () => {
  await seedEntry('right');
  await seedRules([{ path: '/x', selector: '#a', text: 'A', when: 'onLoad' }]);
  await w.eval(`appendBackupLog({ kind: 'manual', path: 'C:\\\\backup\\\\file.pkbak', count: 1 })`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  // 自動點選沒有表格的標題，只看有沒有捲軸。只有一個網站時要自己展開，高度才算數。
  const ruleSites = await page.eval(`(() => {
    const b = document.getElementById('ruleSites');
    b.scrollIntoView();
    return { sh: b.scrollHeight, ch: b.clientHeight, sw: b.scrollWidth, cw: b.clientWidth, open: b.querySelector('.rule-site').open };
  })()`);
  check(ruleSites.open, '只有一個網站時要展開：' + JSON.stringify(ruleSites));
  check(ruleSites.ch > 0, 'ruleSites 要看得到才算數：' + JSON.stringify(ruleSites));
  check(ruleSites.sh <= ruleSites.ch, 'ruleSites 不應該有直向捲軸：' + JSON.stringify(ruleSites));
  check(ruleSites.sw <= ruleSites.cw, 'ruleSites 不應該有橫向捲軸：' + JSON.stringify(ruleSites));
  const list = await page.eval(`(() => {
    showTab('passwords');
    const b = document.getElementById('passwordTableWrap');
    return { sh: b.scrollHeight, ch: b.clientHeight, sw: b.scrollWidth, cw: b.clientWidth };
  })()`);
  check(list.ch > 0 && list.sh <= list.ch && list.sw <= list.cw, '帳號清單不應該有捲軸：' + JSON.stringify(list));
  for (const [tab, id] of [
    ['settings', 'siteTableWrap'],
    ['backup', 'logTableWrap'],
  ]) {
    const r = await page.eval(`(() => {
      location.hash = ${JSON.stringify('#' + tab)};
      showTab(${JSON.stringify(tab)});
      document.getElementById('logDetails').open = true;
      const b = document.getElementById(${JSON.stringify(id)});
      b.scrollIntoView();
      const th = b.querySelector('th:last-child').getBoundingClientRect();
      const hit = document.elementFromPoint(th.right - 5, th.top + th.height / 2);
      return { sh: b.scrollHeight, ch: b.clientHeight, sw: b.scrollWidth, cw: b.clientWidth, hit: hit && hit.tagName };
    })()`);
    check(r.ch > 0, id + ' 要看得到才算數：' + JSON.stringify(r));
    check(r.sh <= r.ch, id + ' 不應該有直向捲軸：' + JSON.stringify(r));
    check(r.sw <= r.cw, id + ' 不應該有橫向捲軸：' + JSON.stringify(r));
    check(r.hit === 'TH', id + ' 沒有捲軸時，標題右邊不應該被蓋住：' + JSON.stringify(r));
  }
  await closePage(page);
});

// ---- 自動點選的順序 ----

const ORDER = ORIGIN + '/order';
const orderRule = (name, extra) => ({ path: '/order', selector: '#' + name, text: name, when: 'onLoad', ...extra });
const orderClicks = (page) => safeEval(page, 'window.__clicks()');
const waitClicks = (page, n, ms = 6000) =>
  until(async () => {
    const clicks = await orderClicks(page);
    return clicks.length >= n && clicks;
  }, ms);
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);

test('順序：照排好的順序一條一條點，調了順序就照新的', async () => {
  await seedRules([orderRule('a', { onMissing: 'stop' }), orderRule('b'), orderRule('c')]);
  let page = await open(ORDER);
  let clicks = await waitClicks(page, 3);
  check(sameList(clicks, ['a', 'b', 'c']), '實際 ' + JSON.stringify(clicks));
  await closePage(page);
  await w.eval(`handlers['clickRules.reorder']({ host: '127.0.0.1', ids: ['rule-2', 'rule-0', 'rule-1'] })`);
  // 新分頁沒有間隔的紀錄，不會被擋
  page = await open(ORDER);
  clicks = await waitClicks(page, 3);
  check(sameList(clicks, ['c', 'a', 'b']), '調順序後實際 ' + JSON.stringify(clicks));
  await closePage(page);
});

test('順序：前一條的按鈕晚出現，後面的會等它', async () => {
  await seedRules([orderRule('a'), orderRule('b')]);
  const page = await open(ORDER + '?late=a&ms=2500');
  await sleep(1800);
  const early = await orderClicks(page);
  check(early.length === 0, '第 1 條還沒點，第 2 條不能先點：' + JSON.stringify(early));
  const clicks = await waitClicks(page, 2);
  check(sameList(clicks, ['a', 'b']), '實際 ' + JSON.stringify(clicks));
  await closePage(page);
});

test('順序：選停止的規則剛點過、按鈕不在了，不用等 15 秒，後面的照樣點', async () => {
  await seedRules([orderRule('a', { onMissing: 'stop' }), orderRule('b')]);
  const page = await open(ORDER + '?reload=a');
  const clicks = await waitClicks(page, 2, 6000);
  check(sameList(clicks, ['a', 'b']), '實際 ' + JSON.stringify(clicks));
  await closePage(page);
});

test('順序：頁面沒有登入表單時，自動填完才點的規則不會擋後面的', async () => {
  await seedRules([{ path: '/order', selector: '#go', text: 'go', when: 'afterFill', onMissing: 'stop' }, orderRule('b')]);
  const page = await open(ORDER);
  const clicks = await waitClicks(page, 1, 4000);
  check(sameList(clicks, ['b']), '實際 ' + JSON.stringify(clicks));
  await closePage(page);
});

test('等不到按鈕：選跳過，等滿 15 秒換下一條', async () => {
  await seedRules([orderRule('a'), orderRule('b')]);
  const page = await open(ORDER + '?hide=a');
  await sleep(12000);
  const early = await orderClicks(page);
  check(early.length === 0, '15 秒內要等第 1 條：' + JSON.stringify(early));
  const clicks = await waitClicks(page, 1, 6000);
  check(sameList(clicks, ['b']), '實際 ' + JSON.stringify(clicks));
  await closePage(page);
});

test('等不到按鈕：選停止，後面都不點，之後才填好的表單也不點', async () => {
  await seedEntry('right');
  await seedRules([
    orderRule('a', { onMissing: 'stop' }),
    orderRule('b'),
    { path: '/order', selector: '#go', text: 'go', when: 'afterFill' },
  ]);
  const page = await open(ORDER + '?hide=a&form=16500');
  const toast = await until(async () => /沒點到，後面的不點了/.test(await page.toastText()) && (await page.toastText()), 18000);
  check(toast, '要跳提示');
  // 表單 16.5 秒才出現，那時候已經停了
  await sleep(4000);
  check((await safeEval(page, `document.getElementById('p').value`)) === 'right', '表單還是要自動填');
  const clicks = await orderClicks(page);
  check(clicks.length === 0, '後面都不應該點：' + JSON.stringify(clicks));
  await closePage(page);
});

// ---- 間隔、登出後暫停 ----

test('間隔：規則自己的秒數到了可以再點', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad', intervalSec: 3 }]);
  const page = await open(T + 'click-sso.html?fail');
  const toast = await until(async () => /剛剛自動點過/.test(await page.toastText()) && (await page.toastText()), 6000);
  check(toast, '3 秒內重新載入應該跳「剛剛自動點過」');
  check((await safeEval(page, 'sessionStorage.ssoClicks')) === '1', '3 秒內只點一次');
  await sleep(3200);
  await page.send('Page.reload');
  const again = await until(async () => (await page.eval('sessionStorage.ssoClicks')) === '2', 6000);
  check(again, '3 秒後應該可以再點，實際 ' + (await safeEval(page, 'sessionStorage.ssoClicks')));
  await closePage(page);
});

test('間隔：改短馬上生效，正在算的紀錄也照新的秒數', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  const page = await open(T + 'click-sso.html?fail');
  const toast = await until(async () => /剛剛自動點過/.test(await page.toastText()) && (await page.toastText()), 6000);
  check(toast, '預設 300 秒內重新載入應該被擋');
  await w.eval(`handlers['clickRules.timing']({ clickIntervalSec: 1 })`);
  await sleep(1200);
  await page.send('Page.reload');
  const again = await until(async () => (await page.eval('sessionStorage.ssoClicks')) === '2', 6000);
  check(again, '改成 1 秒後應該可以再點，實際 ' + (await safeEval(page, 'sessionStorage.ssoClicks')));
  await closePage(page);
});

test('間隔：自動填完按登入用間隔預設值', async () => {
  await seedEntry('wrong');
  await w.eval(`handlers['autoSubmit.set']({ host: '127.0.0.1', enabled: true })`);
  await w.eval(`handlers['clickRules.timing']({ clickIntervalSec: 3 })`);
  hits.length = 0;
  const page = await open(T + 'fail-login.html');
  await until(() => hitCount('fail-login.html?error=1') === 1, 5000);
  await sleep(800);
  check(hitCount('fail-login.html?error=1') === 1, '3 秒內只送一次，實際 ' + hitCount('fail-login.html?error=1'));
  await sleep(2600);
  // 重新載入本身也算一次，再送一次才會到 3
  await page.send('Page.reload');
  const again = await until(() => hitCount('fail-login.html?error=1') >= 3, 5000);
  check(again, '3 秒後應該可以再送，實際 ' + hitCount('fail-login.html?error=1'));
  await closePage(page);
});

test('間隔：規則的秒數優先，沒填用預設值；登出暫停另外算，填 0 不暫停；只看不算點', async () => {
  await seedRules([
    { path: '/x', selector: '#a', text: 'A', when: 'onLoad', intervalSec: 100 },
    { path: '/x', selector: '#b', text: 'B', when: 'onLoad' },
  ]);
  const r = await w.eval(`(async () => {
    const sender = { tab: { id: 9100 }, url: 'https://a.com/' };
    const claim = (key, ruleId, peek) => handlers['clickRules.claim']({ key, host: 'a.com', ruleId, peek }, sender);
    const ago = (key, sec) => updateClickGuard((map) => { map[9100][key] = Date.now() - sec * 1000; });
    await handlers['clickRules.timing']({ clickIntervalSec: 10, logoutPauseSec: 20 });
    const out = {};
    out.peek1 = await claim('own', 'rule-0', true);
    out.peek2 = await claim('own', 'rule-0', true);
    out.first = await claim('own', 'rule-0');
    out.peekBlocked = await claim('own', 'rule-0', true);
    await ago('own', 50);
    out.ownBlocked = await claim('own', 'rule-0');
    await ago('own', 101);
    out.ownAllowed = await claim('own', 'rule-0');
    await claim('shared', 'rule-1');
    await ago('shared', 5);
    out.sharedBlocked = await claim('shared', 'rule-1');
    await ago('shared', 11);
    out.sharedAllowed = await claim('shared', 'rule-1');
    await claim('submit');
    await ago('submit', 5);
    out.submitBlocked = await claim('submit');
    await ago('submit', 11);
    out.submitAllowed = await claim('submit');
    await handlers['clickRules.pause']({ host: 'a.com' }, sender);
    out.paused = await claim('x');
    await ago('logout:' + baseDomain('a.com'), 21);
    out.resumed = await claim('x');
    await handlers['clickRules.timing']({ logoutPauseSec: 0 });
    await handlers['clickRules.pause']({ host: 'a.com' }, sender);
    out.noPause = await claim('y');
    await clearClickGuard(9100);

    out.bad = [];
    for (const patch of [{ clickIntervalSec: 0 }, { clickIntervalSec: 1.5 }, { clickIntervalSec: 86401 }, { clickIntervalSec: null }, { logoutPauseSec: -1 }, { logoutPauseSec: 86401 }]) {
      try {
        await handlers['clickRules.timing'](patch);
        out.bad.push('allowed ' + JSON.stringify(patch));
      } catch (e) {
        if (!/整數/.test(e.message)) out.bad.push(e.message);
      }
    }
    for (const intervalSec of [0, 1.5, 86401, 'abc']) {
      try {
        await handlers['clickRules.update']({ id: 'rule-1', patch: { intervalSec } });
        out.bad.push('allowed rule ' + intervalSec);
      } catch (e) {
        if (!/整數/.test(e.message)) out.bad.push(e.message);
      }
    }
    await setSettings({ clickIntervalSec: 'abc', logoutPauseSec: -1 });
    const broken = await getSettings();
    out.broken = [broken.clickIntervalSec, broken.logoutPauseSec];
    return out;
  })()`);
  check(r.peek1.allowed && r.peek2.allowed && r.first.allowed, '只看不算點：' + JSON.stringify(r));
  check(r.peekBlocked.reason === 'cooldown', '點過之後只看也要看得出來：' + JSON.stringify(r.peekBlocked));
  check(r.ownBlocked.reason === 'cooldown' && r.ownAllowed.allowed, '規則自己的秒數優先：' + JSON.stringify(r));
  check(r.sharedBlocked.reason === 'cooldown' && r.sharedAllowed.allowed, '沒填秒數用預設值：' + JSON.stringify(r));
  check(r.submitBlocked.reason === 'cooldown' && r.submitAllowed.allowed, '自動按登入用預設值：' + JSON.stringify(r));
  check(r.paused.reason === 'logout' && r.resumed.allowed, '登出暫停另外算：' + JSON.stringify(r));
  check(r.noPause.allowed, '填 0 不暫停：' + JSON.stringify(r.noPause));
  check(r.bad.length === 0, '不合理的秒數要擋：' + JSON.stringify(r.bad));
  check(sameList(r.broken, [300, 300]), '存的秒數壞掉要當預設值：' + JSON.stringify(r.broken));
});

test('規則：重選同一顆不會蓋掉間隔和等不到按鈕時，備份也會帶到', async () => {
  await seedEntry('right');
  await seedRules([orderRule('a', { intervalSec: 42, onMissing: 'stop' })]);
  const r = await w.eval(`(async () => {
    await handlers['clickRules.save']({ rule: { host: '127.0.0.1', path: '/order', selector: '#a', text: 'a', when: 'onLoad' } }, { tab: { id: 9200 }, url: 'http://127.0.0.1/order' });
    const repicked = (await getSettings()).clickRules;
    const full = await exportBackup('password-123', null);
    await setSettings({ clickRules: [] });
    await importBackup('password-123', full.content);
    const restored = (await getSettings()).clickRules;
    return { repicked, restored };
  })()`);
  check(r.repicked.length === 1 && r.repicked[0].intervalSec === 42 && r.repicked[0].onMissing === 'stop', '重選要留著：' + JSON.stringify(r.repicked));
  check(r.restored.length === 1 && r.restored[0].intervalSec === 42 && r.restored[0].onMissing === 'stop', '備份要帶到：' + JSON.stringify(r.restored));
});

// ---- 管理頁的自動點選區塊 ----

const openRuleOptions = async () => {
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  await page.eval(`document.getElementById('ruleSites').scrollIntoView()`);
  return page;
};
const ruleSites = (page) =>
  page.eval(`Array.from(document.querySelectorAll('.rule-site')).map((s) => ({
    title: s.querySelector('summary').innerText.replace(/\\s+/g, ' '),
    open: s.open,
    visible: Array.from(s.querySelectorAll('.rule-card')).filter((c) => c.checkVisibility()).length,
  }))`);
const cardSelector = (id) => '.rule-card[data-rule-id="' + id + '"]';

test('管理頁：每個網站可以收合，改東西不會收起來，新增規則會展開', async () => {
  await seedRules([
    { host: 'a.example.test', path: '/', selector: '#a1', text: 'A1', when: 'onLoad' },
    { host: 'b.example.test', path: '/', selector: '#b1', text: 'B1', when: 'onLoad', enabled: false },
    { host: 'a.example.test', path: '/', selector: '#a2', text: 'A2', when: 'onLoad' },
  ]);
  const page = await openRuleOptions();
  let sites = await ruleSites(page);
  check(sites.length === 2, '同網站要放在一起：' + JSON.stringify(sites));
  check(sites.every((s) => !s.open && s.visible === 0), '好幾個網站時預設收合：' + JSON.stringify(sites));
  check(/a\.example\.test.*2 條/.test(sites[0].title), '要標幾條：' + sites[0].title);
  check(/b\.example\.test.*1 條，1 條關閉/.test(sites[1].title), '要標關閉幾條：' + sites[1].title);
  await page.screenshot(path.join(SHOTS, 'rule-sites-collapsed.png'));

  // 真的點網站那一列
  await page.click('.rule-site summary');
  await sleep(200);
  sites = await ruleSites(page);
  check(sites[0].open && sites[0].visible === 2, '點了要展開：' + JSON.stringify(sites));
  check(!sites[1].open, '別的網站不動：' + JSON.stringify(sites));
  await page.screenshot(path.join(SHOTS, 'rule-sites-open.png'));

  // 調順序會整塊重畫，展開的要留著
  await page.click(cardSelector('rule-0') + ' .rule-down');
  await sleep(400);
  sites = await ruleSites(page);
  check(sites[0].open && !sites[1].open, '重畫後開合要留著：' + JSON.stringify(sites));

  // 關掉一條，網站那一列的數字跟著變
  await page.click(cardSelector('rule-0') + ' .rule-enabled');
  await sleep(300);
  sites = await ruleSites(page);
  check(/2 條，1 條關閉/.test(sites[0].title), '關閉的數字要更新：' + sites[0].title);
  check(await page.eval(`document.querySelector(${JSON.stringify(cardSelector('rule-0'))}).classList.contains('off')`), '關掉的規則要變淡');

  // 再點一次收起來
  await page.click('.rule-site summary');
  await sleep(200);
  sites = await ruleSites(page);
  check(!sites[0].open && sites[0].visible === 0, '再點要收合：' + JSON.stringify(sites));

  // 在別的分頁新增，那個網站要展開
  await w.eval(`handlers['clickRules.save']({ rule: { host: 'b.example.test', path: '/new', selector: '#n', text: 'N', when: 'onLoad' } }, { tab: { id: 9300 }, url: 'https://b.example.test/new' })`);
  const opened = await until(async () => {
    const list = await ruleSites(page);
    return list[1].open && list[1].visible === 2;
  }, 3000);
  check(opened, '新增規則的網站要展開：' + JSON.stringify(await ruleSites(page)));
  await closePage(page);
});

test('管理頁：▲▼ 調整順序，只動同一個網站，對不上就不動', async () => {
  await seedRules([
    { host: 'a.example.test', path: '/', selector: '#a1', text: 'A1', when: 'onLoad' },
    { host: 'b.example.test', path: '/', selector: '#b1', text: 'B1', when: 'onLoad' },
    { host: 'a.example.test', path: '/', selector: '#a2', text: 'A2', when: 'onLoad' },
    { host: 'a.example.test', path: '/', selector: '#a3', text: 'A3', when: 'onLoad' },
  ]);
  const page = await openRuleOptions();
  await page.click('.rule-site summary');
  await sleep(200);
  const ids = async () => (await getRules()).map((r) => r.id);
  const shown = () =>
    page.eval(`Array.from(document.querySelectorAll('.rule-site')[0].querySelectorAll('.rule-card')).map((c) => ({
      no: c.querySelector('.rule-no').textContent,
      id: c.dataset.ruleId,
      up: c.querySelector('.rule-up').disabled,
      down: c.querySelector('.rule-down').disabled,
    }))`);
  let cards = await shown();
  check(sameList(cards.map((c) => c.no), ['第 1 條', '第 2 條', '第 3 條']), '要標第幾條：' + JSON.stringify(cards));
  check(cards[0].up && !cards[0].down && !cards[2].up && cards[2].down, '頭尾的按鈕要灰掉：' + JSON.stringify(cards));

  await page.click(cardSelector('rule-0') + ' .rule-down');
  await sleep(400);
  check(sameList(await ids(), ['rule-2', 'rule-1', 'rule-0', 'rule-3']), '別的網站要留在原位：' + JSON.stringify(await ids()));
  cards = await shown();
  check(sameList(cards.map((c) => c.id), ['rule-2', 'rule-0', 'rule-3']), '畫面要跟著變：' + JSON.stringify(cards));
  check(sameList(cards.map((c) => c.no), ['第 1 條', '第 2 條', '第 3 條']), '序號要重排：' + JSON.stringify(cards));
  const focused = await page.eval(`(() => {
    const a = document.activeElement;
    return { cls: a.className, id: a.closest('.rule-card') && a.closest('.rule-card').dataset.ruleId };
  })()`);
  check(focused.id === 'rule-0' && /rule-down/.test(focused.cls), '焦點要留在移動的那條：' + JSON.stringify(focused));

  await page.click(cardSelector('rule-3') + ' .rule-up');
  await sleep(400);
  check(sameList(await ids(), ['rule-2', 'rule-1', 'rule-3', 'rule-0']), '往前移：' + JSON.stringify(await ids()));

  const stale = await w.eval(`(async () => {
    const before = (await getSettings()).clickRules.map((r) => r.id);
    const out = [];
    for (const list of [['rule-0'], ['rule-0', 'rule-0', 'rule-2'], ['rule-0', 'rule-2', 'nope']]) {
      try {
        await handlers['clickRules.reorder']({ host: 'a.example.test', ids: list });
        out.push('allowed ' + list);
      } catch (e) {
        if (!/有變動/.test(e.message)) out.push(e.message);
      }
    }
    const after = (await getSettings()).clickRules.map((r) => r.id);
    return { out, same: JSON.stringify(before) === JSON.stringify(after) };
  })()`);
  check(stale.out.length === 0 && stale.same, '對不上的順序不能存：' + JSON.stringify(stale));

  // 改完欄位馬上調順序，兩個都要存到
  await page.eval(`(() => {
    const t = document.querySelector(${JSON.stringify(cardSelector('rule-2') + ' .rule-text')});
    t.value = '新的文字';
    t.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector(${JSON.stringify(cardSelector('rule-2') + ' .rule-down')}).click();
  })()`);
  await sleep(500);
  const rules = await getRules();
  check(rules.find((r) => r.id === 'rule-2').text === '新的文字', '欄位要存到：' + JSON.stringify(rules));
  check(sameList(rules.map((r) => r.id), ['rule-3', 'rule-1', 'rule-2', 'rule-0']), '順序要存到：' + JSON.stringify(rules.map((r) => r.id)));
  await closePage(page);
});

test('管理頁：選擇器可以改，改了清空按鈕文字；寫錯不存、內容留著', async () => {
  await seedRules([orderRule('a'), orderRule('c')]);
  const page = await openRuleOptions();
  const first = cardSelector('rule-0');
  const firstRule = async () => (await getRules()).find((r) => r.id === 'rule-0');
  const field = () => page.eval(`document.querySelector(${JSON.stringify(first + ' .rule-selector')}).value`);
  const error = () => page.eval(`document.querySelector(${JSON.stringify(first + ' .error')}).textContent`);
  const setSelector = (value) =>
    page.eval(`(() => {
      const t = document.querySelector(${JSON.stringify(first + ' .rule-selector')});
      t.value = ${JSON.stringify(value)};
      t.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  check((await field()) === '#a', '要顯示選擇器，實際 ' + (await field()));

  // 真的打字，按 Enter 算改完
  await page.click(first + ' .rule-selector');
  await page.eval(`document.querySelector(${JSON.stringify(first + ' .rule-selector')}).select()`);
  await page.send('Input.insertText', { text: '#b' });
  await page.press('Enter', 'Enter', 13);
  await sleep(400);
  let rule = await firstRule();
  check(rule.selector === '#b', '要存回去：' + JSON.stringify(rule));
  check(rule.text === '', '改選擇器要清空按鈕文字：' + JSON.stringify(rule));
  check((await field()) === '#b', 'Enter 不應該多一個換行：' + JSON.stringify(await field()));
  check((await page.eval(`document.querySelector(${JSON.stringify(first + ' .rule-text')}).value`)) === '', '按鈕文字欄要跟著清空');
  check(/已清空按鈕文字/.test(await page.eval(`document.getElementById('toast').textContent`)), '要跳提示');

  // 開頁面真的點到新的那顆，舊的沒被點
  const target = await open(ORDER);
  const clicks = await waitClicks(target, 2);
  check(sameList(clicks, ['b', 'c']), '要點新的按鈕，實際 ' + JSON.stringify(clicks));
  await closePage(target);
  await b.cdp.send('Target.activateTarget', { targetId: page.targetId });
  await page.send('Page.bringToFront');

  // 寫法有錯
  await setSelector('div[');
  await sleep(300);
  check(/寫法有問題/.test(await error()), '要標錯：' + (await error()));
  check((await field()) === 'div[', '打的內容要留著：' + (await field()));
  check((await firstRule()).selector === '#b', '不能存：' + JSON.stringify(await firstRule()));
  await page.screenshot(path.join(SHOTS, 'rule-selector-error.png'));

  // 整塊重畫後，打的內容和錯誤還在
  await page.eval(`renderClickRules()`);
  check((await field()) === 'div[', '重畫後打的內容要留著：' + (await field()));
  check(/寫法有問題/.test(await error()), '重畫後錯誤要留著：' + (await error()));

  // 清空
  await setSelector('   ');
  await sleep(300);
  check(/不能空白/.test(await error()), '空白要標錯：' + (await error()));
  check((await firstRule()).selector === '#b', '空白不能存');

  // 跟別條一樣
  await setSelector('#c');
  await sleep(300);
  check(/相同選擇器/.test(await error()), '重複要標錯：' + (await error()));
  check((await firstRule()).selector === '#b', '重複不能存');

  // 改對了，錯誤清掉。文字已經是空的，不用再跳清空的提示
  await page.eval(`document.getElementById('toast').textContent = ''`);
  await setSelector('  #a  ');
  await sleep(300);
  check((await error()) === '', '改對要清掉錯誤：' + (await error()));
  check((await firstRule()).selector === '#a', '要存：' + JSON.stringify(await firstRule()));
  check((await field()) === '#a', '前後空白要去掉：' + JSON.stringify(await field()));
  check((await page.eval(`document.getElementById('toast').textContent`)) === '', '文字本來就空的不用跳提示');

  // 手動填回按鈕文字，空白整理成跟網頁讀到的一樣
  await page.eval(`(() => {
    const t = document.querySelector(${JSON.stringify(first + ' .rule-text')});
    t.value = '  登   入 ';
    t.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await sleep(300);
  rule = await firstRule();
  check(rule.text === '登 入', '文字要整理：' + JSON.stringify(rule));
  check((await page.eval(`document.querySelector(${JSON.stringify(first + ' .rule-text')}).value`)) === '登 入', '畫面也要整理');
  await closePage(page);
});

test('管理頁：選擇器很長時整段折行，不撐破版面', async () => {
  const unit = 'div.main-container > div:nth-of-type(2) > form:nth-of-type(2) > div.actions-wrapper > a.x-btn.x-unselectable.x-btn-nx-primary-small';
  const noSpace = 'a' + '.x-very-long-class-name-without-any-space'.repeat(12);
  await seedRules([
    { path: '/x', selector: unit, text: 'A', when: 'onLoad' },
    { path: '/y', selector: Array(8).fill(unit).join(' > '), text: 'B', when: 'onLoad' },
    { path: '/z', selector: noSpace, text: 'C', when: 'onLoad' },
  ]);
  const page = await openRuleOptions();
  const measure = () =>
    page.eval(`(() => {
      const box = document.getElementById('ruleSites');
      return {
        box: { sw: box.scrollWidth, cw: box.clientWidth },
        doc: { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth },
        areas: Array.from(document.querySelectorAll('.rule-selector')).map((t) => ({ h: t.clientHeight, sh: t.scrollHeight, sw: t.scrollWidth, cw: t.clientWidth })),
      };
    })()`);
  for (const width of [1100, 600]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    const m = await measure();
    check(m.box.sw <= m.box.cw, width + ' 區塊不應該橫向捲：' + JSON.stringify(m.box));
    check(m.doc.sw <= m.doc.cw, width + ' 整頁不應該橫向捲：' + JSON.stringify(m.doc));
    for (const a of m.areas) check(a.sw <= a.cw, width + ' 選擇器要折行，不能橫向捲：' + JSON.stringify(a));
    check(m.areas.every((a) => a.h <= 100), width + ' 最多 5 行高：' + JSON.stringify(m.areas));
    check(m.areas[1].sh > m.areas[1].h, width + ' 超過 5 行要在框內捲：' + JSON.stringify(m.areas[1]));
    if (width === 1100) {
      check(m.areas[0].sh <= m.areas[0].h, '放得下的要整段看得到：' + JSON.stringify(m.areas[0]));
      check(m.areas[0].h > 30, '兩行的要比一行高：' + JSON.stringify(m.areas[0]));
      await page.screenshot(path.join(SHOTS, 'rule-long-selector.png'));
    }
  }
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await closePage(page);
});

test('管理頁：間隔、等不到按鈕時可以改，時間設定改了提示跟著變', async () => {
  await seedRules([orderRule('a'), orderRule('b')]);
  const page = await openRuleOptions();
  const first = cardSelector('rule-0');
  const firstRule = async () => (await getRules()).find((r) => r.id === 'rule-0');
  const setValue = (selector, value) =>
    page.eval(`(() => {
      const t = document.querySelector(${JSON.stringify(selector)});
      t.value = ${JSON.stringify(value)};
      t.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
  const read = (selector, prop = 'value') => page.eval(`document.querySelector(${JSON.stringify(selector)}).${prop}`);
  const toastText = () => page.eval(`document.getElementById('toast').textContent`);

  check((await read('#clickInterval')) === '300', '間隔預設值一開始是 300');
  check((await read('#logoutPause')) === '300', '登出後暫停一開始是 300');
  check((await read(first + ' .rule-interval')) === '', '沒填間隔要是空的');
  check((await read(first + ' .rule-interval', 'placeholder')) === '預設 300', '要提示預設值');

  await setValue(first + ' .rule-interval', '30');
  await sleep(300);
  check((await firstRule()).intervalSec === 30, '要存回去：' + JSON.stringify(await firstRule()));

  await setValue(first + ' .rule-interval', '0');
  await sleep(300);
  check((await firstRule()).intervalSec === 30, '0 不能存');
  check((await read(first + ' .rule-interval')) === '30', '失敗要放回原本的');
  check(/整數/.test(await toastText()), '要跳提示：' + (await toastText()));

  await setValue(first + ' .rule-interval', '');
  await sleep(300);
  check(!('intervalSec' in (await firstRule())), '清空要回到預設值：' + JSON.stringify(await firstRule()));

  await setValue(first + ' .rule-missing', 'stop');
  await sleep(300);
  check((await firstRule()).onMissing === 'stop', '要存回去：' + JSON.stringify(await firstRule()));
  await setValue(first + ' .rule-missing', 'skip');
  await sleep(300);
  check(!('onMissing' in (await firstRule())), '跳過是預設值，不用存：' + JSON.stringify(await firstRule()));
  check(!(await read(first + ' .rule-missing', 'disabled')), '不是最後一條要可以選');
  check(await read(cardSelector('rule-1') + ' .rule-missing', 'disabled'), '最後一條後面沒有別條，要灰掉');

  await setValue('#clickInterval', '60');
  await sleep(300);
  check((await w.eval('getSettings().then((s) => s.clickIntervalSec)')) === 60, '間隔預設值要存');
  check((await read(first + ' .rule-interval', 'placeholder')) === '預設 60', '提示要跟著變');
  await setValue('#clickInterval', '0');
  await sleep(300);
  check((await read('#clickInterval')) === '60', '間隔預設值不能是 0，要放回原本的');
  await setValue('#clickInterval', '');
  await sleep(300);
  check((await read('#clickInterval')) === '60', '間隔預設值不能空白，要放回原本的');

  await setValue('#logoutPause', '0');
  await sleep(300);
  check((await w.eval('getSettings().then((s) => s.logoutPauseSec)')) === 0, '登出後暫停可以是 0');
  check((await read('#logoutPause')) === '0', '畫面要顯示 0');
  await setValue('#logoutPause', '-1');
  await sleep(300);
  check((await read('#logoutPause')) === '0', '不能是負的，要放回原本的');

  // 開著畫面改了間隔預設值，不該動到已經填了秒數的規則
  await setValue(first + ' .rule-interval', '45');
  await sleep(300);
  await setValue('#clickInterval', '90');
  await sleep(300);
  check((await firstRule()).intervalSec === 45, '填了秒數的規則不跟著變：' + JSON.stringify(await firstRule()));
  check((await read(first + ' .rule-interval')) === '45', '畫面也不跟著變');
  await page.screenshot(path.join(SHOTS, 'rule-timing.png'));
  await closePage(page);
});

test('登出後暫停：按了登出，填的秒數到了就恢復自動點', async () => {
  await seedRules([{ path: '/test/click-sso.html', selector: '#ssoBtn', text: '使用單一登入', when: 'onLoad' }]);
  await w.eval(`handlers['clickRules.timing']({ logoutPauseSec: 3, clickIntervalSec: 1 })`);
  const page = await open(T + 'click-sso.html?home');
  await page.click('#logout');
  const toast = await until(async () => /剛登出/.test(await page.toastText()) && (await page.toastText()), 6000);
  check(toast, '暫停中要跳「剛登出」');
  check((await safeEval(page, 'sessionStorage.ssoClicks')) === '0', '暫停中不能點');
  await sleep(3200);
  await page.send('Page.reload');
  const url = await until(async () => {
    const u = await page.url();
    return u.includes('?home') && u;
  }, 6000);
  check(url, '3 秒後應該恢復自動點，頁面在 ' + (await safeUrl(page)));
  await closePage(page);
});

// ---- 手動新增自動點選 ----

const ruleDialogOpen = (page) => page.eval(`document.getElementById('ruleDialog').open`);
const setBox = (page, id, value) =>
  page.eval(`(() => {
    const t = document.getElementById(${JSON.stringify(id)});
    t.value = ${JSON.stringify(value)};
    t.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
const readBox = (page, id) => page.eval(`document.getElementById(${JSON.stringify(id)}).value`);
const ruleDialogErrors = (page) => page.eval(`Array.from(document.querySelectorAll('#ruleDialog .error')).map((e) => e.textContent).filter(Boolean)`);
const clickRuleAdd = async (page) => {
  await page.eval(`document.getElementById('ruleAdd').scrollIntoView({ block: 'center' })`);
  await page.click('#ruleAdd');
  await sleep(200);
};

test('手動新增：貼整個網址會拆開，存了之後開到那一頁真的會點', async () => {
  const page = await openRuleOptions();
  check(await page.eval(`document.getElementById('ruleEmpty').checkVisibility()`), '沒有規則要顯示引導文字');
  check((await page.eval(`document.getElementById('ruleEmpty').textContent`)).includes('＋ 新增'), '引導文字要提到「＋ 新增」');
  await clickRuleAdd(page);
  check(await ruleDialogOpen(page), '按了要開對話框');
  check((await page.eval('document.activeElement.id')) === 'newRuleHost', '游標要在網站欄');
  await setBox(page, 'newRuleHost', ORDER + '?x=1#section');
  check((await readBox(page, 'newRuleHost')) === '127.0.0.1', '網站要拆出來');
  check((await readBox(page, 'newRulePath')) === '/order', '網址不留查詢字串');
  await setBox(page, 'newRuleSelector', '#b');
  await setBox(page, 'newRuleText', '  b  ');
  await setBox(page, 'newRuleWhen', 'onLoad');
  await setBox(page, 'newRuleInterval', '30');
  await page.screenshot(path.join(SHOTS, 'rule-dialog.png'));
  await page.click('#ruleDialogSave');
  await sleep(400);
  check(!(await ruleDialogOpen(page)), '存好要關對話框');
  check((await page.eval(`document.getElementById('toast').textContent`)) === '已新增', '要告訴使用者已新增');
  const rules = await getRules();
  check(rules.length === 1, '應該一條：' + JSON.stringify(rules));
  const r = rules[0];
  check(r.id && r.enabled === true && r.host === '127.0.0.1' && r.path === '/order' && r.selector === '#b' && r.text === 'b' && r.when === 'onLoad' && r.intervalSec === 30, '存的內容：' + JSON.stringify(r));
  const sites = await ruleSites(page);
  check(sites.length === 1 && sites[0].open && sites[0].visible === 1, '新規則的網站要展開：' + JSON.stringify(sites));
  check(await page.eval(`document.querySelector('.rule-card').classList.contains('moved')`), '新規則要標出來');
  check((await page.eval(`document.querySelector('.rule-card .rule-selector').value`)) === '#b', '卡片要顯示新規則');
  await closePage(page);

  const target = await open(ORDER);
  const clicks = await waitClicks(target, 1);
  check(sameList(clicks, ['b']), '開到那一頁要點，實際 ' + JSON.stringify(clicks));
  await closePage(target);
});

test('手動新增：從網站區塊按，網站先填好，新規則排在那個網站最後', async () => {
  await seedRules([
    { host: 'a.example.test', path: '/', selector: '#a1', text: 'A1', when: 'onLoad' },
    { host: 'b.example.test', path: '/', selector: '#b1', text: 'B1', when: 'onLoad' },
    { host: 'a.example.test', path: '/', selector: '#a2', text: 'A2', when: 'onLoad' },
  ]);
  const page = await openRuleOptions();
  await page.click('.rule-site summary');
  await sleep(200);
  await page.eval(`document.querySelector('.rule-site .rule-add').scrollIntoView({ block: 'center' })`);
  await page.click('.rule-site .rule-add');
  await sleep(200);
  check(await ruleDialogOpen(page), '按了要開對話框');
  check((await readBox(page, 'newRuleHost')) === 'a.example.test', '網站要先填好');
  check((await page.eval('document.activeElement.id')) === 'newRulePath', '游標要跳到網址');
  await setBox(page, 'newRulePath', '*');
  await setBox(page, 'newRuleSelector', '#a3');
  await page.click('#ruleDialogSave');
  await sleep(400);
  const rules = await getRules();
  check(sameList(rules.map((r) => r.selector), ['#a1', '#b1', '#a2', '#a3']), '別的網站不動：' + JSON.stringify(rules));
  check(!('intervalSec' in rules[3]), '沒填間隔就用預設值：' + JSON.stringify(rules[3]));
  const sites = await ruleSites(page);
  check(sites[0].open && sites[0].visible === 3 && !sites[1].open, '開合要對：' + JSON.stringify(sites));
  const cards = await page.eval(`Array.from(document.querySelectorAll('.rule-site')[0].querySelectorAll('.rule-card')).map((c) => c.querySelector('.rule-no').textContent + c.querySelector('.rule-selector').value)`);
  check(sameList(cards, ['第 1 條#a1', '第 2 條#a2', '第 3 條#a3']), '要排在最後：' + JSON.stringify(cards));
  check(!(await page.eval(`document.querySelectorAll('.rule-site')[0].querySelectorAll('.rule-missing')[1].disabled`)), '原本的最後一條現在可以選等不到按鈕時');

  // 從上面的按鈕加到收著的網站，那個網站要展開，新規則要捲到看得見的地方
  await clickRuleAdd(page);
  await setBox(page, 'newRuleHost', 'b.example.test');
  await setBox(page, 'newRulePath', '/');
  await setBox(page, 'newRuleSelector', '#b2');
  await page.click('#ruleDialogSave');
  await sleep(400);
  const after = await ruleSites(page);
  check(after[1].open && after[1].visible === 2, '新規則的網站要展開：' + JSON.stringify(after));
  const box = await page.eval(`(() => {
    const r = document.querySelector('.rule-card.moved').getBoundingClientRect();
    const s = document.getElementById('ruleSites').getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, siteTop: s.top, siteBottom: s.bottom, vh: innerHeight };
  })()`);
  // 捲動位置會取整數，下緣可能超出不到 1 像素
  check(box.top >= box.siteTop && box.bottom <= box.siteBottom + 1 && box.top >= 0 && box.bottom <= box.vh + 1, '新規則要看得見：' + JSON.stringify(box));
  await closePage(page);
});

test('手動新增：填錯不會存，打的內容留著，重複的規則不蓋掉舊的', async () => {
  await seedRules([{ host: 'a.example.test', path: '/x', selector: '#same', text: '舊', when: 'onLoad', intervalSec: 7 }]);
  const page = await openRuleOptions();
  await clickRuleAdd(page);
  const save = async () => {
    await page.click('#ruleDialogSave');
    await sleep(300);
  };

  await save();
  let errors = await ruleDialogErrors(page);
  check(sameList(errors, ['網站不能空白', '網址不能空白，整個網站請填 *', '選擇器不能空白']), '空白要標在欄位旁邊：' + JSON.stringify(errors));
  check(await ruleDialogOpen(page), '有錯不能關');
  await page.screenshot(path.join(SHOTS, 'rule-dialog-errors.png'));

  await setBox(page, 'newRulePath', '/x');
  await setBox(page, 'newRuleSelector', '#new');
  for (const bad of ['*.example.test', 'android://x', '/login', 'a b.test']) {
    await setBox(page, 'newRuleHost', bad);
    await save();
    errors = await ruleDialogErrors(page);
    check(sameList(errors, ['網站的格式不對']), bad + ' 實際 ' + JSON.stringify(errors));
    check((await readBox(page, 'newRuleHost')) === bad, bad + ' 打的內容要留著');
  }

  await setBox(page, 'newRuleHost', 'a.example.test');
  await setBox(page, 'newRuleSelector', 'div[');
  await save();
  errors = await ruleDialogErrors(page);
  check(sameList(errors, ['選擇器的寫法有問題']), '選擇器：' + JSON.stringify(errors));
  check((await readBox(page, 'newRuleSelector')) === 'div[', '選擇器打的內容要留著');

  await setBox(page, 'newRuleSelector', '#new');
  for (const bad of ['0', '1.5', '86401']) {
    await setBox(page, 'newRuleInterval', bad);
    await save();
    errors = await ruleDialogErrors(page);
    check(sameList(errors, ['間隔要是 1 到 86400 的整數']), bad + ' 實際 ' + JSON.stringify(errors));
  }
  await setBox(page, 'newRuleInterval', '');

  await setBox(page, 'newRuleSelector', '#same');
  await setBox(page, 'newRuleText', '新');
  await save();
  errors = await ruleDialogErrors(page);
  check(sameList(errors, ['這個網址已經有相同選擇器的規則']), '重複：' + JSON.stringify(errors));
  check(await ruleDialogOpen(page), '重複時對話框要開著');
  let rules = await getRules();
  check(rules.length === 1 && rules[0].text === '舊' && rules[0].intervalSec === 7, '舊規則不能被蓋掉：' + JSON.stringify(rules));

  await page.click('#ruleDialogCancel');
  await sleep(200);
  check(!(await ruleDialogOpen(page)), '按取消要關');
  rules = await getRules();
  check(rules.length === 1, '按取消不能存：' + JSON.stringify(rules));

  await clickRuleAdd(page);
  for (const id of ['newRuleHost', 'newRulePath', 'newRuleSelector', 'newRuleText', 'newRuleInterval']) {
    check((await readBox(page, id)) === '', id + ' 再開要是空的');
  }
  check((await readBox(page, 'newRuleWhen')) === 'afterFill', '什麼時候點要回到第一個選項');
  check((await ruleDialogErrors(page)).length === 0, '再開不能留著舊的錯誤');
  check((await page.eval(`document.getElementById('newRuleInterval').placeholder`)) === '預設 300', '間隔要提示預設值');
  await closePage(page);
});

test('手動新增：網站和網址欄貼什麼都拆得對，沒帳號要標出來', async () => {
  await seedEntry('right', 'saved.example.test');
  const page = await openRuleOptions();
  await page.eval(`openRuleDialog('')`);
  for (const [paste, before, host, pathAfter] of [
    ['example.test', '/keep', 'example.test', '/keep'],
    ['https://example.test', '/keep', 'example.test', '/keep'],
    ['https://example.test/', '/keep', 'example.test', '/'],
    ['HTTP://Example.TEST:8080/Login?x=1#part', '', 'example.test', '/Login'],
    ['https://example.test/#/login?y=1', '', 'example.test', '/#/login'],
    ['https://example.test/app/*', '', 'example.test', '/app/*'],
  ]) {
    await setBox(page, 'newRulePath', before);
    await setBox(page, 'newRuleHost', paste);
    const got = [await readBox(page, 'newRuleHost'), await readBox(page, 'newRulePath')];
    check(sameList(got, [host, pathAfter]), paste + ' 實際 ' + JSON.stringify(got));
  }

  // 貼到網址欄也要拆，網站有填就不動
  await setBox(page, 'newRuleHost', '');
  await setBox(page, 'newRulePath', 'https://paste.example.test/login?next=1');
  check((await readBox(page, 'newRuleHost')) === 'paste.example.test', '網站是空的要幫忙填');
  check((await readBox(page, 'newRulePath')) === '/login', '網址要拆開');
  await setBox(page, 'newRulePath', 'https://other.example.test');
  check((await readBox(page, 'newRuleHost')) === 'paste.example.test', '網站有填就不動');
  check((await readBox(page, 'newRulePath')) === '/', '沒有路徑就是首頁');
  await setBox(page, 'newRulePath', '/manual/*');
  check((await readBox(page, 'newRulePath')) === '/manual/*', '自己打的路徑不動');

  const note = () => page.eval(`document.querySelector('#ruleDialog .rule-note').textContent`);
  await setBox(page, 'newRuleHost', '');
  check((await note()) === '', '網站還沒填不用標');
  await setBox(page, 'newRuleHost', 'nosaved.example.test');
  check((await note()).includes('還沒存帳號'), '沒帳號要標：' + (await note()));
  await setBox(page, 'newRuleWhen', 'onLoad');
  check((await note()) === '', '頁面一打開就點不用帳號');
  await setBox(page, 'newRuleWhen', 'afterFill');
  await setBox(page, 'newRuleHost', 'saved.example.test');
  check((await note()) === '', '有帳號不用標');
  await closePage(page);
});

test('手動新增：背景程式也會擋寫錯的內容', async () => {
  const out = await w.eval(`(async () => {
    const add = async (rule) => {
      try {
        await handlers['clickRules.add']({ rule });
        return 'ok';
      } catch (err) {
        return err.message;
      }
    };
    const base = { host: 'a.example.test', path: '/x', selector: '#a', when: 'onLoad' };
    const out = {
      noHost: await add({ ...base, host: '' }),
      star: await add({ ...base, host: '*.example.test' }),
      withPath: await add({ ...base, host: 'a.example.test/login' }),
      noPath: await add({ ...base, path: '' }),
      noSelector: await add({ ...base, selector: ' ' }),
      badInterval: await add({ ...base, intervalSec: 0 }),
      ok: await add({ ...base, path: 'https://a.example.test/x', text: '  登  入  ', intervalSec: 5 }),
      dup: await add(base),
    };
    out.rules = (await getSettings()).clickRules;
    return out;
  })()`);
  check(out.noHost === '網站不能空白', 'noHost：' + out.noHost);
  check(out.star === '網站的格式不對', 'star：' + out.star);
  check(out.withPath === '網站的格式不對', 'withPath：' + out.withPath);
  check(out.noPath.includes('網址不能空白'), 'noPath：' + out.noPath);
  check(out.noSelector === '沒有選到按鈕', 'noSelector：' + out.noSelector);
  check(out.badInterval.includes('間隔要是'), 'badInterval：' + out.badInterval);
  check(out.ok === 'ok', 'ok：' + out.ok);
  check(out.dup === '這個網址已經有相同選擇器的規則', 'dup：' + out.dup);
  check(out.rules.length === 1 && out.rules[0].path === '/x' && out.rules[0].text === '登 入' && out.rules[0].intervalSec === 5, '存的內容：' + JSON.stringify(out.rules));
});

// ---- 說明的「?」 ----

const tipBox = (page) =>
  page.eval(`(() => {
    const box = document.querySelector('.tip-box');
    if (!box || box.hidden) return null;
    const r = box.getBoundingClientRect();
    return { text: box.textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom, inDialog: !!box.closest('dialog'), vw: innerWidth, vh: innerHeight };
  })()`);
const INTERVAL_TIP = '#clickInterval ~ .muted .tip';

test('說明：間隔預設值只留一句，細節在「?」，滑鼠移上去馬上顯示', async () => {
  await seedRules([orderRule('a')]);
  const page = await openRuleOptions();
  await page.eval(`document.getElementById('clickInterval').scrollIntoView({ block: 'center' })`);
  const row = await page.eval(`document.getElementById('clickInterval').closest('.form-field').innerText.replace(/\\s+/g, ' ')`);
  check(row.includes('點過之後，隔多久才能再點。'), '畫面要留一句：' + row);
  check(!row.includes('自動填完按登入'), '細節不該留在畫面上：' + row);
  const c = await page.centerOf(INTERVAL_TIP);
  await page.moveTo(c.x, c.y);
  await sleep(50);
  const box = await tipBox(page);
  check(box && box.text.includes('「自動填完按登入」也用這個'), '要馬上顯示：' + JSON.stringify(box));
  check(box.top >= c.y && box.left >= 0 && box.right <= box.vw, '要在「?」下面、視窗裡面：' + JSON.stringify(box));
  await page.screenshot(path.join(SHOTS, 'tip-hover.png'));
  await page.moveTo(5, 5);
  await sleep(100);
  check(!(await tipBox(page)), '滑鼠移開要收掉');

  // 卡片上的欄位也是
  const card = cardSelector('rule-0');
  const labels = await page.eval(`Array.from(document.querySelectorAll(${JSON.stringify(card + ' .rule-field-name')})).map((n) => n.textContent)`);
  check(sameList(labels, ['按鈕文字?', '網址?', '選擇器?', '什麼時候點?', '間隔（秒）?', '等不到按鈕時?']), '欄位標題不留括號：' + JSON.stringify(labels));
  await closePage(page);
});

test('說明：按 Tab 移到「?」也會顯示，Esc 關掉，點「?」不會動到旁邊的欄位', async () => {
  await seedRules([orderRule('a')]);
  const page = await openRuleOptions();
  await page.eval(`document.getElementById('clickInterval').focus()`);
  await page.press('Tab', 'Tab', 9);
  await sleep(100);
  check(await page.eval(`document.activeElement.classList.contains('tip')`), 'Tab 要能移到「?」');
  let box = await tipBox(page);
  check(box && box.text.includes('「自動填完按登入」也用這個'), '移到就要顯示：' + JSON.stringify(box));
  await page.press('Escape', 'Escape', 27);
  await sleep(100);
  check(!(await tipBox(page)), 'Esc 要關掉');
  await page.eval('document.activeElement.blur()');

  // 欄位標題整個包在 label 裡，點「?」不該跳到欄位
  const tip = cardSelector('rule-0') + ' .rule-field .tip';
  await page.eval(`document.querySelector(${JSON.stringify(tip)}).scrollIntoView({ block: 'center' })`);
  await page.click(tip);
  await sleep(100);
  check(await page.eval(`document.activeElement.classList.contains('tip')`), '點「?」焦點要停在「?」：' + (await page.eval('document.activeElement.className')));
  box = await tipBox(page);
  check(box && box.text.includes('按鈕上的字'), '點了要顯示：' + JSON.stringify(box));
  await closePage(page);
});

test('說明：對話框裡的「?」看得到，Esc 先關說明再關對話框', async () => {
  const page = await openRuleOptions();
  await page.eval(`openRuleDialog('')`);
  await sleep(100);
  const c = await page.centerOf('#ruleDialog .rule-field .tip');
  await page.moveTo(c.x, c.y);
  await sleep(50);
  const box = await tipBox(page);
  check(box && box.inDialog && box.text.includes('example.com.tw'), '說明要放進對話框才不會被蓋住：' + JSON.stringify(box));
  await page.screenshot(path.join(SHOTS, 'tip-in-dialog.png'));
  await page.press('Escape', 'Escape', 27);
  await sleep(100);
  check(!(await tipBox(page)), 'Esc 先關說明');
  check(await ruleDialogOpen(page), '對話框還要開著');
  await page.press('Escape', 'Escape', 27);
  await sleep(100);
  check(!(await ruleDialogOpen(page)), '再按一次關對話框');

  // 關掉對話框後，頁面上的「?」要放回頁面
  await page.eval(`document.getElementById('clickInterval').scrollIntoView({ block: 'center' })`);
  const again = await page.centerOf(INTERVAL_TIP);
  await page.moveTo(again.x, again.y);
  await sleep(50);
  const back = await tipBox(page);
  check(back && !back.inDialog, '頁面上的說明不能還在對話框裡：' + JSON.stringify(back));
  await closePage(page);
});

test('說明：每個「?」都有內容，視窗很窄或在最下面時不會超出視窗', async () => {
  await seedEntry('right');
  await seedRules([orderRule('a'), orderRule('b')]);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  const attrs = await page.eval(`Array.from(document.querySelectorAll('.tip')).filter((t) => !t.dataset.tip || t.tabIndex !== 0 || t.getAttribute('aria-label') !== t.dataset.tip).map((t) => t.outerHTML)`);
  check(attrs.length === 0, '每個「?」都要有內容、能用鍵盤移到：' + JSON.stringify(attrs));

  const walk = async (label) => {
    const count = await page.eval(`window.__tips = Array.from(document.querySelectorAll('.tip')).filter((t) => t.checkVisibility()); window.__tips.length`);
    check(count > 0, label + ' 應該有「?」');
    for (let i = 0; i < count; i++) {
      for (const block of ['center', 'end']) {
        const c = await page.eval(`(() => {
          const t = window.__tips[${i}];
          t.scrollIntoView({ block: ${JSON.stringify(block)} });
          const r = t.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
        await page.moveTo(c.x, c.y);
        await sleep(40);
        const box = await tipBox(page);
        check(box, label + ' 第 ' + i + ' 個要顯示');
        check(box.left >= 0 && box.right <= box.vw && box.top >= 0 && box.bottom <= box.vh, label + ' 第 ' + i + ' 個超出視窗：' + JSON.stringify(box));
        await page.moveTo(1, 1);
        await sleep(20);
      }
    }
    return count;
  };

  for (const [tab, min] of [['settings', 10], ['backup', 4]]) {
    await page.eval(`showTab(${JSON.stringify(tab)})`);
    await page.eval(`document.querySelectorAll('.rule-site, details.card').forEach((s) => { s.open = true; })`);
    for (const [width, height] of [[1100, 800], [360, 640]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(200);
      const count = await walk(tab + ' ' + width);
      check(count >= min, tab + ' ' + width + ' 應該至少 ' + min + ' 個，實際 ' + count);
    }
  }
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await closePage(page);
});

test('左側欄：視窗矮到要直向捲動時，不會跑出橫向捲軸', async () => {
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#about', 1200);
  // 瀏覽器放大 125% 時，左側欄放不下全部按鈕，直向捲軸會吃掉左側欄的寬度
  for (const deviceScaleFactor of [1, 1.25, 1.5]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 400, deviceScaleFactor, mobile: false });
    await sleep(200);
    const rail = await page.eval(`(() => {
      const r = document.querySelector('.rail');
      return { sh: r.scrollHeight, ch: r.clientHeight, sw: r.scrollWidth, cw: r.clientWidth };
    })()`);
    check(rail.sh > rail.ch, deviceScaleFactor + ' 倍時左側欄要能直向捲動，測試才有意義：' + JSON.stringify(rail));
    check(rail.sw <= rail.cw, deviceScaleFactor + ' 倍時左側欄不能橫向捲動：' + JSON.stringify(rail));
  }
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await closePage(page);
});

test('說明：小視窗的「?」看得到，點了不會勾到旁邊的方框', async () => {
  await seedEntry('right');
  const target = await open(T + 'harness.html', 800);
  const stub = `{
    const q = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (info) => (info && info.active && info.currentWindow ? q({ url: '*://127.0.0.1/*' }) : q(info));
    window.close = () => {};
  }`;
  const popup = await openPage(b.cdp, 'about:blank', stub);
  await popup.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 480, deviceScaleFactor: 1, mobile: false });
  await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
  await b.cdp.send('Target.activateTarget', { targetId: popup.targetId });
  await popup.send('Page.bringToFront');
  await sleep(300);
  check(await popup.eval(`document.getElementById('autoSubmitWrap').checkVisibility()`), '有帳號要顯示自動按登入');
  await popup.click('#autoSubmitWrap .tip');
  await sleep(200);
  const box = await tipBox(popup);
  check(box && box.text.includes('只有一個登入表單'), '要顯示說明：' + JSON.stringify(box));
  check(box.left >= 0 && box.right <= box.vw && box.top >= 0 && box.bottom <= box.vh, '不能超出小視窗：' + JSON.stringify(box));
  await popup.screenshot(path.join(SHOTS, 'tip-popup.png'));
  check(!(await popup.eval(`document.getElementById('autoSubmit').checked`)), '點「?」不能勾到方框');
  const hosts = await w.eval('getSettings().then((s) => s.autoSubmitHosts)');
  check(hosts.length === 0, '點「?」不能改設定：' + JSON.stringify(hosts));
  await closePage(popup);
  await closePage(target);
});

test('說明：畫面上不再有明文、鑰匙這類詞，互搬說明是對話框，按了才打開', async () => {
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#backup', 1200);
  check(!(await page.eval(`document.getElementById('browserMove').open`)), '互搬說明要預設關著');
  await page.eval(`document.getElementById('moveHow').scrollIntoView({ block: 'center' })`);
  await page.click('#moveHow');
  await sleep(200);
  check(await page.eval(`document.getElementById('browserMove').open && document.querySelector('#browserMove ol').checkVisibility()`), '按「怎麼和瀏覽器互搬？」要打開說明');
  await page.screenshot(path.join(SHOTS, 'backup-move-open.png'));
  await page.click('#moveClose');
  await sleep(200);
  check(!(await page.eval(`document.getElementById('browserMove').open`)), '按「知道了」要關掉');
  const texts = await page.eval(`['tab-passwords', 'tab-backup', 'tab-settings', 'tab-trash', 'tab-help', 'tab-about', 'browserMove', 'lockScreen']
    .map((id) => {
      const root = document.getElementById(id);
      return root.textContent + Array.from(root.querySelectorAll('.tip')).map((t) => t.dataset.tip).join('');
    })
    .join('')`);
  for (const word of ['明文', '鑰匙', '單一登入', '另外告訴他', '立即備份一次']) check(!texts.includes(word), '畫面上不該有「' + word + '」');
  await closePage(page);
});

// ---- 鎖定時的對話框 ----

test('工具鎖定：管理頁開著對話框時被鎖定，對話框要關掉，密碼要清掉', async () => {
  await seedEntry('right');
  const page = await open('chrome-extension://' + extId + '/src/options/options.html', 1200);
  const lockNow = async () => {
    await w.eval(`(async () => {
      await chrome.storage.local.set({ webauthn: { id: 'x', alg: -7, publicKey: 'x', transports: [], createdAt: 1 } });
      const s = await getSettings();
      await setSettings({ lock: { ...s.lock, enabled: true } });
      await setLocked(true);
    })()`);
    check(await until(() => page.eval(`!document.getElementById('lockScreen').hidden`), 3000), '要回到驗證畫面');
    await sleep(200);
  };
  // 測試沒辦法叫 Windows Hello，直接解鎖；管理頁收到廣播會自己回來
  const unlock = async () => {
    await w.eval('setLocked(false)');
    await until(() => page.eval(`!document.getElementById('pageMain').hidden`), 3000);
    await sleep(300);
  };
  const openDialogs = () => page.eval(`Array.from(document.querySelectorAll('dialog[open]')).map((d) => d.id)`);

  // 修改密碼，密碼已經按了顯示
  await page.eval('openDialog(entries[0])');
  await sleep(100);
  await page.click('#fEye');
  check((await page.eval(`document.getElementById('fPass').type`)) === 'text', '密碼要先顯示出來');
  await lockNow();
  let left = await openDialogs();
  check(left.length === 0, '修改密碼的對話框要關掉：' + JSON.stringify(left));
  check((await page.eval(`document.getElementById('fPass').value`)) === '', '密碼欄要清掉');
  await page.screenshot(path.join(SHOTS, 'lock-closes-dialog.png'));
  await unlock();

  // 問備份密碼：等結果的地方要收到取消，打到一半的密碼要清掉。
  // eval 最後回傳 true，不然測試工具會等對話框關掉才回來，卡住。
  await page.eval(`window.__pw = 'waiting'; askPassword({ title: '測試', confirm: true }).then((v) => { window.__pw = v; }); true`);
  await page.eval(`document.getElementById('pw1').value = 'typed-1'; document.getElementById('pw2').value = 'typed-2'`);
  await lockNow();
  left = await openDialogs();
  check(left.length === 0, '問密碼的對話框要關掉：' + JSON.stringify(left));
  check((await page.eval('window.__pw')) === null, '等結果的地方要收到取消：' + (await page.eval('window.__pw')));
  check((await page.eval(`document.getElementById('pw1').value + document.getElementById('pw2').value`)) === '', '打到一半的密碼要清掉');
  await unlock();

  // 選擇的對話框和新增自動點選
  await page.eval(`window.__choice = 'waiting'; askChoice({ title: '測試', buttons: [{ label: '知道了', value: true }] }).then((v) => { window.__choice = v; }); true`);
  await lockNow();
  check((await openDialogs()).length === 0, '選擇的對話框要關掉');
  check((await page.eval('window.__choice')) === null, '選擇的對話框要回傳取消：' + (await page.eval('window.__choice')));
  await unlock();
  await page.eval(`openRuleDialog('')`);
  await lockNow();
  check((await openDialogs()).length === 0, '新增自動點選的對話框要關掉');
  await unlock();

  // 解鎖後對話框照常能用
  await page.eval(`window.__again = 'waiting'; askPassword({ title: '再一次', confirm: false }).then((v) => { window.__again = v; }); true`);
  await page.eval(`document.getElementById('pw1').value = 'again'`);
  await page.click('#pwOk');
  await sleep(200);
  check((await page.eval('window.__again')) === 'again', '解鎖後問密碼要照常：' + (await page.eval('window.__again')));
  check((await openDialogs()).length === 0, '按確定要關掉');
  await page.eval('openDialog(entries[0])');
  await sleep(100);
  check((await page.eval(`document.getElementById('fPass').value`)) === 'right', '解鎖後修改密碼要照常帶出密碼');
  await page.eval(`document.getElementById('dialog').close()`);
  await w.eval('setLocked(false)');
  await closePage(page);
});

// ---- 小視窗版面、解鎖視窗 ----

// 開工具鎖定。鑰匙是假的，只夠讓解鎖視窗走到叫系統驗證那一步，簽章核對一定不會過。
const enableLock = (locked) =>
  w.eval(`(async () => {
    await chrome.storage.local.set({ webauthn: { id: 'AAAA', alg: -7, publicKey: 'AAAA', transports: [], createdAt: 1 } });
    const s = await getSettings();
    await setSettings({ lock: { ...s.lock, enabled: true } });
    await setLocked(${locked ? 'true' : 'false'});
    return true;
  })()`);

// 小視窗開在分頁裡的話，「目前分頁」會變成它自己，所以把這個查詢導到測試頁
const POPUP_STUB = `{
  const q = chrome.tabs.query.bind(chrome.tabs);
  chrome.tabs.query = async (info) => (info && info.active && info.currentWindow ? q({ url: '*://127.0.0.1/*' }) : q(info));
  window.close = () => { window.__closed = true; };
}`;

test('小視窗：搜尋框在頁首，網站名稱下面緊接著帳號，這個網站的設定放在一起，鎖定在右上角，底部三個分頁', async () => {
  await seedEntry('right');
  await seedRules([{ path: '/test/harness.html', selector: '#nope', text: '找不到的按鈕', when: 'onLoad' }]);
  await enableLock(false);
  const target = await open(T + 'harness.html', 800);
  const popup = await openPage(b.cdp, 'about:blank', POPUP_STUB);
  await popup.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 620, deviceScaleFactor: 1, mobile: false });
  await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
  await b.cdp.send('Target.activateTarget', { targetId: popup.targetId });
  await popup.send('Page.bringToFront');
  await sleep(300);
  check(await popup.eval(`!!document.getElementById('search').closest('.header')`), '搜尋框要在頁首');
  const gap = await popup.eval(`document.getElementById('list').getBoundingClientRect().top - document.querySelector('.site-head').getBoundingClientRect().bottom`);
  check(gap <= 4, '網站名稱和帳號之間不該空一大塊：' + gap + 'px');
  const outside = await popup.eval(`['autoFillWrap', 'autoSubmitWrap', 'pickBtn', 'pickCount'].filter((id) => !document.getElementById(id).closest('.site-opts'))`);
  check(outside.length === 0, '要放在「這個網站」底下：' + JSON.stringify(outside));
  check(await popup.eval(`document.getElementById('autoFillWrap').checkVisibility() && document.getElementById('pickCount').checkVisibility()`), '有帳號、有規則時要看得到');
  const labels = await popup.eval(`document.getElementById('autoFillWrap').textContent + document.getElementById('autoSubmitWrap').textContent`);
  check(!labels.includes('這個網站'), '勾選框不用再寫「這個網站」：' + labels);
  check(await popup.eval(`!!document.getElementById('lockNow').closest('.header') && document.getElementById('lockNow').checkVisibility()`), '鎖定要在右上角');
  const tabs = await popup.eval(`Array.from(document.querySelectorAll('#tabbar button')).map((x) => x.id)`);
  check(sameList(tabs, ['siteTab', 'genBtn', 'manage']), '底部要有三個分頁：' + JSON.stringify(tabs));
  check(await popup.eval(`document.getElementById('siteTab').getAttribute('aria-current') === 'page' && !document.getElementById('paneSite').hidden`), '打開時在「這個網站」');
  const tabBottom = await popup.eval(`document.getElementById('tabbar').getBoundingClientRect().bottom - document.body.getBoundingClientRect().bottom`);
  check(Math.abs(tabBottom) <= 1, '分頁要在最下面：' + tabBottom);
  await popup.screenshot(path.join(SHOTS, 'popup-layout.png'));
  await popup.click('#lockNow');
  check(await until(() => popup.eval(`!document.getElementById('lockScreen').hidden`), 3000), '按鎖定要換成鎖住的畫面');
  check(await w.eval('isLocked()'), '背景程式要真的鎖上');
  check(!(await popup.eval(`document.getElementById('lockNow').checkVisibility()`)), '鎖住之後鎖定按鈕要藏起來');
  await w.eval('setLocked(false)');
  await closePage(popup);
  await closePage(target);
});

// 解鎖視窗一打開就會叫系統驗證。測試不能叫真的 Windows Hello，換成假的：一直等到被中斷，每次叫都記下來。
const FAKE_HELLO = `{
  window.close = () => { window.__closed = true; };
  window.__hello = [];
  navigator.credentials.get = (o) => new Promise((resolve, reject) => {
    const call = { signal: !!(o && o.signal), aborted: false };
    window.__hello.push(call);
    if (o && o.signal) o.signal.addEventListener('abort', () => { call.aborted = true; reject(new DOMException('aborted', 'AbortError')); });
  });
}`;

// 第一次像使用者在 Windows Hello 按了取消，之後叫的一直等
const FAKE_HELLO_CANCEL_FIRST =
  FAKE_HELLO +
  `{
  const wait = navigator.credentials.get;
  navigator.credentials.get = (o) => {
    if (window.__hello.length) return wait(o);
    window.__hello.push({ signal: !!(o && o.signal), aborted: false });
    return Promise.reject(new DOMException('cancelled', 'NotAllowedError'));
  };
}`;

async function gotoUnlock(page) {
  await page.send('Emulation.setDeviceMetricsOverride', { width: 460, height: 268, deviceScaleFactor: 1, mobile: false });
  await b.cdp.send('Target.activateTarget', { targetId: page.targetId });
  await page.send('Page.bringToFront');
  await page.goto('chrome-extension://' + extId + '/src/unlock/unlock.html', 600);
}

async function openUnlock(init) {
  const page = await openPage(b.cdp, 'about:blank', init);
  await gotoUnlock(page);
  return page;
}

const unlockState = (page) =>
  page.eval(`(() => {
    const seen = (id) => document.getElementById(id).checkVisibility();
    return {
      waiting: seen('waiting'),
      failed: seen('failed'),
      done: seen('done'),
      hello: seen('hello'),
      retry: seen('retry'),
      text: document.body.innerText.replace(/\\s+/g, ' '),
      calls: (window.__hello || []).map((c) => ({ signal: c.signal, aborted: c.aborted })),
    };
  })()`);

// 用瀏覽器的虛擬驗證器（CDP 的 WebAuthn）代替 Windows Hello：簽章是真的，背景程式照常核對，不會跳出真的驗證視窗。
// 要在頁面叫驗證之前接上。回傳查簽過幾次的函式。
async function useVirtualHello(page) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const id = randomBytes(16);
  const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await w.eval(`(async () => {
    await chrome.storage.local.set({ webauthn: { id: ${JSON.stringify(b64url(id))}, alg: -7, publicKey: ${JSON.stringify(b64url(publicKey.export({ type: 'spki', format: 'der' })))}, transports: ['internal'], createdAt: 1 } });
    const s = await getSettings();
    await setSettings({ lock: { ...s.lock, enabled: true } });
    await setLocked(true);
    return true;
  })()`);
  await page.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await page.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  // 擴充功能頁面的鑰匙，虛擬驗證器記的 rpId 是整個 chrome-extension://ID，只給 ID 會找不到鑰匙
  await page.send('WebAuthn.addCredential', {
    authenticatorId,
    credential: {
      credentialId: id.toString('base64'),
      isResidentCredential: false,
      rpId: 'chrome-extension://' + extId,
      privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
      signCount: 0,
    },
  });
  return async () => (await page.send('WebAuthn.getCredentials', { authenticatorId })).credentials[0].signCount;
}

test('解鎖視窗：等驗證時沒有解鎖按鈕，「點這裡重新開啟」會中斷前一次再叫一次', async () => {
  await enableLock(true);
  const page = await openUnlock(FAKE_HELLO);
  let st = await until(async () => {
    const s = await unlockState(page);
    return s.calls.length === 1 ? s : null;
  }, 3000);
  check(st, '一打開就要叫一次系統驗證：' + JSON.stringify(await unlockState(page)));
  check(st.waiting && st.retry && !st.hello && !st.failed, '等驗證時只有「點這裡重新開啟」，不能有解鎖按鈕：' + JSON.stringify(st));
  check(st.text.includes('視窗完成驗證') && st.text.includes('沒有自動跳出來？'), '要寫在哪裡驗證、沒跳出來怎麼辦：' + st.text);
  check(st.calls[0].signal, '叫系統驗證要帶 signal，不然中斷不了');
  await page.screenshot(path.join(SHOTS, 'unlock-waiting.png'));
  await page.click('#retry');
  st = await until(async () => {
    const s = await unlockState(page);
    return s.calls.length === 2 ? s : null;
  }, 3000);
  check(st, '點了要再叫一次：' + JSON.stringify(await unlockState(page)));
  check(st.calls[0].aborted && !st.calls[1].aborted, '要先中斷前一次，新叫的那次還在等：' + JSON.stringify(st.calls));
  check(st.waiting && !st.failed && !st.hello, '自己中斷的那次不能顯示成失敗：' + JSON.stringify(st));
  check(await w.eval('isLocked()'), '還沒驗證不能解鎖');
  await page.click('#close');
  check(await page.eval('window.__closed === true'), '按取消要關視窗');
  await closePage(page);
});

test('解鎖視窗：驗證被取消才出現「再試一次」，按了重新叫', async () => {
  await enableLock(true);
  const page = await openUnlock(FAKE_HELLO_CANCEL_FIRST);
  let st = await until(async () => {
    const s = await unlockState(page);
    return s.failed ? s : null;
  }, 3000);
  check(st, '取消後要顯示失敗：' + JSON.stringify(await unlockState(page)));
  check(st.hello && !st.waiting && !st.retry, '取消後才出現「再試一次」：' + JSON.stringify(st));
  check(st.text.includes('驗證被取消或逾時') && !st.text.includes('再按一次按鈕重試'), '失敗訊息：' + st.text);
  await page.screenshot(path.join(SHOTS, 'unlock-failed.png'));
  await page.click('#hello');
  st = await until(async () => {
    const s = await unlockState(page);
    return s.calls.length === 2 && s.waiting ? s : null;
  }, 3000);
  check(st && !st.hello && !st.failed, '按「再試一次」要重新叫、回到等驗證：' + JSON.stringify(await unlockState(page)));
  await closePage(page);
});

test('解鎖視窗：用虛擬驗證器真的驗一次，解鎖後視窗自己關掉', async () => {
  const page = await openPage(b.cdp, 'about:blank', `window.close = () => { window.__closed = true; };`);
  const signCount = await useVirtualHello(page);
  await gotoUnlock(page);
  check(await until(() => page.eval('window.__closed === true'), 5000), '驗證過要自己關視窗：' + JSON.stringify(await unlockState(page)));
  check(await page.eval(`document.getElementById('done').checkVisibility()`), '關之前要顯示已解鎖');
  await page.screenshot(path.join(SHOTS, 'unlock-done.png'));
  check(!(await w.eval('isLocked()')), '背景程式要解鎖');
  check((await signCount()) === 1, '虛擬驗證器要真的簽過一次');
  await closePage(page);
});

test('管理頁：驗證畫面用虛擬驗證器照常解鎖', async () => {
  const page = await openPage(b.cdp, 'about:blank');
  const signCount = await useVirtualHello(page);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await b.cdp.send('Target.activateTarget', { targetId: page.targetId });
  await page.send('Page.bringToFront');
  await page.goto('chrome-extension://' + extId + '/src/options/options.html', 1200);
  check(await page.eval(`!document.getElementById('lockScreen').hidden`), '鎖著要先顯示驗證畫面');
  await page.click('#helloUnlock');
  check(
    await until(() => page.eval(`!document.getElementById('pageMain').hidden`), 5000),
    '驗證過要顯示管理頁：' + (await page.eval(`document.getElementById('lockError').textContent`))
  );
  check(!(await w.eval('isLocked()')), '背景程式要解鎖');
  check((await signCount()) === 1, '虛擬驗證器要真的簽過一次');
  await closePage(page);
});

// ---- 保護方式：自訂密碼加密、系統驗證加密 ----

const MASTER = 'master-pass-1234';
// 換保護方式要從擴充功能自己的頁面叫，這裡假裝是管理頁送來的
const asPage = `{ url: extensionOrigin() + '/src/options/options.html' }`;
const setMode = (data) => w.eval(`handlers['lock.setMode'](${JSON.stringify(data)}, ${asPage}).then(() => 'ok', (e) => e.message)`);
const unlockPassword = (password) =>
  w.eval(`handlers['lock.unlockPassword']({ password: ${JSON.stringify(password)} }, ${asPage}).then(() => 'ok', (e) => e.message)`);
const setBackupPassword = () => w.eval(`handlers['autoBackup.set']({ password: 'backup-pass-123' }).then(() => true)`);
// 瀏覽器重開：storage.session 整個清掉，記憶體裡的金鑰和鎖定狀態都沒了
const restartBrowser = () => w.eval(`chrome.storage.session.clear().then(() => true)`);
const msgOf = (key, ...subs) => w.eval(`t(${JSON.stringify(key)}, ${subs.map((s) => JSON.stringify(s)).join(', ')})`);
const passwordsNow = () => w.eval(`(async () => ({ locked: await isLocked(), passwords: (await loadEntries()).map((e) => e.password) }))()`);

test('保護方式：舊設定只有 enabled，升級後變成關閉或只鎖畫面', async () => {
  const r = await w.eval(`({
    on: normalizeLock({ enabled: true, idleMinutes: 5 }),
    off: normalizeLock({ enabled: false }),
    none: normalizeLock(undefined),
    password: normalizeLock({ mode: 'password', enabled: false }),
    screenOff: normalizeLock({ mode: 'screen', enabled: false }),
  })`);
  check(r.on.mode === 'screen' && r.on.enabled && r.on.idleMinutes === 5, '舊的已啟用要變成只鎖畫面：' + JSON.stringify(r.on));
  check(r.off.mode === 'off' && !r.off.enabled && r.none.mode === 'off', '沒啟用要是關閉：' + JSON.stringify([r.off, r.none]));
  check(r.password.mode === 'password' && r.password.enabled, '加密的照 mode：' + JSON.stringify(r.password));
  check(r.screenOff.mode === 'off', '舊程式寫 enabled: false 要變成關閉：' + JSON.stringify(r.screenOff));
});

test('自訂密碼加密：硬碟上沒有能解開帳密的金鑰，瀏覽器重開後要打自訂密碼', async () => {
  await seedEntry('right');
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === (await msgOf('bg_lock_needs_backup_password')), '沒設自動備份密碼不能選加密');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: 'short-pass' } })) === (await msgOf('bg_master_password_too_short', 12)), '自訂密碼太短要擋');
  const fromWeb = await w.eval(`handlers['lock.setMode']({ mode: 'password', setup: { password: '${MASTER}' } }, { url: 'https://example.test/' }).then(() => 'ok', (e) => e.message)`);
  check(fromWeb === (await msgOf('bg_extension_page_only')), '網頁裡的程式不能換保護方式：' + fromWeb);
  const oldKey = await w.eval('loadKey()');
  check(oldKey, '沒加密時金鑰要在 IndexedDB');
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '設自訂密碼要成功');
  const disk = await w.eval(`(async () => {
    const all = await chrome.storage.local.get(null);
    let oldKeyOpens = true;
    try {
      await decrypt(await importKey(b64ToBytes(${JSON.stringify(oldKey)})), all.vault);
    } catch {
      oldKeyOpens = false;
    }
    return { hasKey: 'keyB64' in all || !!(await loadKey()), mode: all.vaultKeyLock && all.vaultKeyLock.mode, text: JSON.stringify(all), oldKeyOpens, settingsMode: (await getSettings()).lock.mode };
  })()`);
  check(!disk.hasKey, '設了自訂密碼，硬碟上不能再有沒加密的金鑰');
  check(disk.mode === 'password' && disk.settingsMode === 'password', '保護方式要是自訂密碼加密：' + JSON.stringify([disk.mode, disk.settingsMode]));
  check(!disk.text.includes(MASTER), '硬碟上不能有自訂密碼');
  check(!disk.oldKeyOpens, '舊的金鑰要解不開新的 vault');
  check(!(await w.eval('isLocked()')), '剛設好不用再解鎖');

  await restartBrowser();
  const locked = await w.eval(`(async () => {
    let all = '';
    try {
      await dispatch({ type: 'entries.all' }, ${fromOptions});
      all = 'ok';
    } catch (e) {
      all = e.locked ? 'locked' : e.message;
    }
    return { isLocked: await isLocked(), needsKey: (await lockStatus()).needsKey, all };
  })()`);
  check(locked.isLocked && locked.needsKey && locked.all === 'locked', '瀏覽器重開後要鎖著，讀不到帳密：' + JSON.stringify(locked));
  check((await unlockPassword('wrong-pass-12345')) === (await msgOf('bg_master_password_wrong')), '打錯要說自訂密碼不對');
  check(await w.eval('isLocked()'), '打錯不能解鎖');
  check((await unlockPassword(MASTER)) === 'ok', '打對要解鎖');
  const after = await passwordsNow();
  check(!after.locked && after.passwords[0] === 'right', '解鎖後要讀得到帳密：' + JSON.stringify(after));

  // 改回不加密要打自訂密碼
  check((await setMode({ mode: 'off' })) === (await msgOf('bg_master_password_wrong')), '改回不加密沒打自訂密碼要擋');
  check((await setMode({ mode: 'off', proof: { password: MASTER } })) === 'ok', '打了自訂密碼要能改回不加密');
  await restartBrowser();
  const plain = await w.eval(`(async () => {
    const all = await chrome.storage.local.get(null);
    return { hasKey: !!(await loadKey()), exposed: 'keyB64' in all, hasLock: 'vaultKeyLock' in all, locked: await isLocked(), passwords: (await loadEntries()).map((e) => e.password) };
  })()`);
  check(plain.hasKey && !plain.exposed && !plain.hasLock && !plain.locked && plain.passwords[0] === 'right', '改回不加密後，重開也直接讀得到：' + JSON.stringify(plain));
});

test('工具鎖定：自訂密碼加密鎖上後，記憶體沒有金鑰和暫存的帳密，改旗標也解不開', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
  // 剛登入、還沒回答要不要儲存的帳密
  const sender = `{ url: '${T}harness.html', frameId: 0, tab: { id: 4242, url: '${T}harness.html' } }`;
  await w.eval(`handlers['pending.set']({ host: '127.0.0.1', username: 'u', password: 'Test-Only-pending' }, ${sender}).then(() => true)`);
  // 存一筆密碼的同時鎖上：同一次執行裡先排存檔再排鎖上，存檔要成功，鎖著時的自動備份內容要算到那一筆
  await w.eval(`(() => {
    const save = handlers['entries.save']({ entry: { host: 'other.example', origin: 'http://other.example:${PORT}', username: 'test-user@example.test', password: 'right-2' } }, ${fromOptions});
    const lock = setLocked(true);
    return Promise.all([save, lock]).then(() => true);
  })()`);
  check(!(await w.eval(`chrome.storage.session.get('vaultKey').then((x) => 'vaultKey' in x)`)), '鎖上後記憶體不能有金鑰');
  check((await w.eval(`chrome.storage.session.get(null).then((all) => Object.keys(all).filter((k) => k.startsWith('pending:')).length)`)) === 0, '鎖上後不能有暫存的帳密');
  check((await w.eval(`chrome.storage.local.get('autoBackupReady').then((x) => x.autoBackupReady.count)`)) === 2, '自動備份的內容要有兩筆');
  await w.eval(`handlers['pending.set']({ host: '127.0.0.1', username: 'u', password: 'Test-Only-pending' }, ${sender}).then(() => true)`);
  check((await w.eval(`chrome.storage.session.get('pending:4242').then((x) => 'pending:4242' in x)`)) === false, '鎖著時不暫存');
  await w.eval(`chrome.storage.session.set({ locked: false }).then(() => true)`);
  check((await w.eval(`handlers['entries.all']({}, ${fromOptions}).then(() => 'read', (e) => (e.locked ? 'locked' : e.message))`)) === 'locked', '把旗標改成 false 也讀不到');
  check((await unlockPassword(MASTER)) === 'ok', '打自訂密碼要解得開');
  const after = await passwordsNow();
  check(!after.locked && after.passwords.includes('right'), '解鎖後要讀得到帳密：' + JSON.stringify(after));
  check((await setMode({ mode: 'off', proof: { password: MASTER } })) === 'ok', '保護方式改回關閉');
});

// 加密的保護方式鎖上時，開著的頁面要丟掉解密過的資料。先在 window 放一個標記，整頁重新載入過標記就不見了。
test('工具鎖定：自訂密碼加密鎖上時，管理頁和小視窗重新載入，回到驗證畫面', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
  const page = await open('chrome-extension://' + extId + '/src/options/options.html', 1200);
  const target = await open(T + 'harness.html', 800);
  const popup = await openPage(b.cdp, 'about:blank', POPUP_STUB);
  await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
  check(await page.eval(`!document.getElementById('pageMain').hidden && document.getElementById('lockScreen').hidden`), '沒鎖時管理頁要直接打開');
  check(await popup.eval(`document.getElementById('lockScreen').hidden`), '沒鎖時小視窗不顯示解鎖按鈕');
  await page.eval('window.__before = 1; true');
  await popup.eval('window.__before = 1; true');
  await w.eval('setLocked(true)');
  check(await until(() => safeEval(page, `window.__before === undefined && !document.getElementById('lockScreen').hidden`)), '管理頁要重新載入，回到驗證畫面');
  check(await until(() => safeEval(popup, `window.__before === undefined && !document.getElementById('lockScreen').hidden`)), '小視窗要重新載入，只剩解鎖按鈕');
  await closePage(popup);
  await closePage(target);
  await closePage(page);
});

// 在網頁裡小管家的 content script 執行。網頁的執行程序被攻破時，攻擊者也能從這裡送訊息。
async function evalInContentScript(page, expression) {
  const contexts = [];
  page.cdp.on((m) => {
    if (m.sessionId === page.sessionId && m.method === 'Runtime.executionContextCreated') contexts.push(m.params.context);
  });
  // 重新打開 Runtime，瀏覽器會把現有的執行環境再報一次
  await page.send('Runtime.disable');
  await page.send('Runtime.enable');
  for (const c of contexts) {
    if (!c.auxData || c.auxData.isDefault) continue;
    const id = await page.send('Runtime.evaluate', { expression: 'chrome.runtime.id', contextId: c.id, returnByValue: true });
    if (!id.result || id.result.value !== extId) continue;
    const r = await page.send('Runtime.evaluate', { expression, contextId: c.id, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('content script eval 失敗：' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  throw new Error('找不到小管家的 content script，現有：' + JSON.stringify(contexts.map((c) => c.name)));
}

// content script 送的訊息，擴充功能自己的頁面也收得到。lockChanged 只認背景程式送的，網頁不能讓管理頁和小視窗一直重新載入。
test('工具鎖定：網頁裡送來的 lockChanged，管理頁和小視窗不理', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
  const page = await open('chrome-extension://' + extId + '/src/options/options.html', 1200);
  const popup = await openPage(b.cdp, 'about:blank', POPUP_STUB);
  await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
  const target = await open(T + 'harness.html', 800);
  // __got 記下收到幾次，確定訊息真的送到了，只是頁面不理
  const mark = `window.__before = 1; window.__got = 0; chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'lockChanged') window.__got++; }); true`;
  await page.eval(mark);
  await popup.eval(mark);
  await evalInContentScript(target, `chrome.runtime.sendMessage({ type: 'lockChanged', locked: true, encrypted: true }).then(() => true, () => true)`);
  for (const [name, p] of [['管理頁', page], ['小視窗', popup]]) {
    await until(() => safeEval(p, 'window.__before === undefined || window.__got === 1'), 3000);
    // 收到之後重新載入要一點時間才生效
    await sleep(500);
    const st = await safeEval(p, `({ before: window.__before, got: window.__got, lockScreen: !document.getElementById('lockScreen').hidden })`);
    check(st.before === 1 && !st.lockScreen, name + '不能重新載入：' + JSON.stringify(st));
    check(st.got === 1, name + '要收到網頁送來的 lockChanged，不然測不到什麼：' + JSON.stringify(st));
  }
  await closePage(target);
  await closePage(popup);
  await closePage(page);
});

test('工具鎖定：自訂密碼加密鎖上時，網頁清掉小管家填的密碼，帳號和自己打的不動', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
  const value = (page, id) => page.eval(`document.getElementById('${id}').value`);
  const autoFilled = (page) => until(async () => (await value(page, 'p')) === 'right');

  let page = await open(T + 'harness.html', 800);
  check(await autoFilled(page), '要先自動填好');
  // 小管家填好之後，模擬網站自己的程式記住密碼欄的值
  await page.eval(`window.__mirror = 'not-cleared'; document.getElementById('p').addEventListener('input', (e) => { window.__mirror = e.target.value; }); true`);
  await w.eval('setLocked(true)');
  check(await until(() => page.eval(`document.getElementById('p').value === ''`)), '小管家填的密碼要清空');
  check((await page.eval(`document.getElementById('u').value`)) === 'test-user@example.test', '帳號欄不動');
  check((await page.eval('window.__mirror')) === '', '網站自己記的值也要跟著變空');
  // 解鎖後背景程式廣播 unlocked，開了自動填入的網站再填一次
  check((await unlockPassword(MASTER)) === 'ok', '打自訂密碼要解得開');
  check(await autoFilled(page), '解鎖後密碼欄要再填回小管家存的密碼');
  await closePage(page);

  // 使用者自己改過的密碼欄不清。沒有東西會變，只能等一下再看
  page = await open(T + 'harness.html', 800);
  check(await autoFilled(page), '要先自動填好');
  await page.eval(`(() => { const p = document.getElementById('p'); p.value = 'Test-Only-typed'; p.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await w.eval('setLocked(true)');
  await sleep(1000);
  check((await value(page, 'p')) === 'Test-Only-typed', '使用者自己改過的密碼欄不能清：' + (await value(page, 'p')));
  check((await unlockPassword(MASTER)) === 'ok', '打自訂密碼要解得開');
  await closePage(page);

  // 網站的「顯示密碼」把欄位切成明碼之後，一樣要清
  page = await open(T + 'harness.html', 800);
  check(await autoFilled(page), '要先自動填好');
  await page.eval(`document.getElementById('p').type = 'text'; true`);
  await w.eval('setLocked(true)');
  check(await until(() => page.eval(`document.getElementById('p').value === ''`)), '切成明碼顯示的密碼欄也要清空');
  check((await unlockPassword(MASTER)) === 'ok', '打自訂密碼要解得開');
  await closePage(page);

  // 同網站的 iframe 在同一個行程裡，CDP 接不到另一個 target，從外層頁面讀 contentDocument
  page = await open(ORIGIN + '/lock-frame', 800);
  const framePass = () => page.eval(`document.getElementById('f').contentDocument.getElementById('p').value`);
  check(await until(async () => (await framePass()) === 'right'), 'iframe 裡要先自動填好');
  await w.eval('setLocked(true)');
  check(await until(async () => (await framePass()) === ''), '同網站 iframe 裡小管家填的密碼也要清空');
  check((await unlockPassword(MASTER)) === 'ok', '打自訂密碼要解得開');
  await closePage(page);

  // 「產生強密碼」填的新密碼也是小管家填的
  page = await open(ORIGIN + '/lock-signup', 800);
  const genFilled = await w.eval(`(async () => {
    const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(ORIGIN + '/lock-signup')} });
    const res = await fillPage(tab, { generatedPassword: 'Test-Only-Gen-1!' });
    return !!(res && res.ok);
  })()`);
  check(genFilled, '產生的密碼要填得進去');
  check(await until(async () => (await value(page, 'p1')) === 'Test-Only-Gen-1!' && (await value(page, 'p2')) === 'Test-Only-Gen-1!'), '兩欄都要先填好');
  await w.eval('setLocked(true)');
  check(await until(async () => (await value(page, 'p1')) === '' && (await value(page, 'p2')) === ''), '「產生強密碼」填的兩欄都要清空');
  check((await unlockPassword(MASTER)) === 'ok', '打自訂密碼要解得開');
  await closePage(page);

  // 使用者先按網站的「顯示密碼」，再從帳號清單選帳號：填的時候欄位已經是 type="text"，鎖上時一樣要清。
  // 關掉自動填入，欄位才是空的，看得出是從清單填進去的
  await noAutoFill();
  page = await open(T + 'harness.html', 1000);
  await page.eval(`document.getElementById('p').type = 'text'; true`);
  await openAccountList(page);
  await page.clickShadow('test-user@example.test', 'DIV');
  check(await until(async () => (await value(page, 'p')) === 'right'), '從清單選帳號要填進切成明碼的密碼欄');
  await w.eval('setLocked(true)');
  check(await until(async () => (await value(page, 'p')) === ''), '先切成明碼再從清單選的密碼也要清空');
  await closePage(page);
});

test('工具鎖定：自動填入問資料的中間鎖上，密碼欄不會又被填回去', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
  // slowKey 的處理函式拖慢 1.5 秒。afterwards 為 true 時做完才等，結果已經拿到了，回覆晚到。
  // __slowStarted 是「開始等了」：afterwards 時結果已經拿到。__slowReplied 是回覆已經送出
  const slowDown = (slowKey, afterwards) => w.eval(`(() => {
    globalThis.__slowStarted = false;
    globalThis.__slowReplied = false;
    globalThis.__originalHandler = handlers[${JSON.stringify(slowKey)}];
    handlers[${JSON.stringify(slowKey)}] = async (...args) => {
      const wait = () => new Promise((r) => setTimeout(r, 1500));
      if (!${afterwards}) {
        globalThis.__slowStarted = true;
        await wait();
      }
      const res = await globalThis.__originalHandler(...args);
      if (${afterwards}) {
        globalThis.__slowStarted = true;
        await wait();
      }
      globalThis.__slowReplied = true;
      return res;
    };
    return true;
  })()`);
  const restore = (slowKey) => w.eval(`(() => { handlers[${JSON.stringify(slowKey)}] = globalThis.__originalHandler; return true; })()`);
  for (const [slowKey, afterwards, what] of [
    ['clickRules.forHost', false, '問自動點的規則'],
    ['entries.forHost', true, '問帳號之後才回覆'],
  ]) {
    await slowDown(slowKey, afterwards);
    try {
      const page = await open(T + 'harness.html', 100);
      check(await until(() => w.eval('globalThis.__slowStarted')), what + '的處理函式要開始跑');
      // 回覆還沒送出時就點欄位，帳號清單也在等同一個回覆
      await page.click('#u');
      await w.eval('setLocked(true)');
      check(!(await w.eval('globalThis.__slowReplied')), what + '：鎖上時回覆應該還沒送出，不然這一輪沒測到東西');
      await sleep(2500);
      check(!(await page.shadowTexts()).includes('test-user@example.test'), what + '的中間鎖上，帳號清單不能列出帳號');
      check((await page.eval(`document.getElementById('p').value`)) === '', what + '的中間鎖上，密碼欄不能被填：' + (await page.eval(`document.getElementById('p').value`)));
      // 遲到的帳號不能留在網頁的暫存裡，不然再點欄位又列出帳號
      await page.click('#u');
      const lockedText = await msgOf('cs_dropdown_locked');
      check(await until(async () => (await page.shadowTexts()).includes(lockedText), 3000), what + '的中間鎖上，再點欄位要顯示已鎖定');
      check(!(await page.shadowTexts()).includes('test-user@example.test'), what + '的中間鎖上，不能列出帳號');
      await closePage(page);
    } finally {
      await restore(slowKey);
      check((await unlockPassword(MASTER)) === 'ok', '打自訂密碼要解得開');
    }
  }
});

test('工具鎖定：登入後的網頁問要不要儲存的中間鎖上，不跳提示', async () => {
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
  // 背景程式先查好暫存的帳密，回覆晚 1.5 秒才到，鎖上的通知比回覆早到網頁
  await w.eval(`(() => {
    globalThis.__slowStarted = false;
    globalThis.__originalHandler = handlers['pending.get'];
    handlers['pending.get'] = async (...args) => {
      const res = await globalThis.__originalHandler(...args);
      // 登入頁自己載入時也會問一次，那時還沒有暫存的帳密，不算
      if (!args[1].url.endsWith('/jump-home')) return res;
      globalThis.__slowStarted = true;
      await new Promise((r) => setTimeout(r, 1500));
      return res;
    };
    return true;
  })()`);
  try {
    const page = await open();
    await page.goto(ORIGIN + '/jump-login?kind=post', 500);
    await typeInto(page, '#u', 'alice');
    await typeInto(page, '#p', 'Test-Only-1');
    await page.click('#go');
    check(await until(() => w.eval('globalThis.__slowStarted')), '背景程式要查到暫存的帳密');
    await w.eval('setLocked(true)');
    check(!(await anyPromptShown(page, 2500)), '問的中間鎖上，不能跳儲存提示');
    check((await barInputs(page)).length === 0, '提示裡不能有打的密碼');
    await closePage(page);
  } finally {
    await w.eval("handlers['pending.get'] = globalThis.__originalHandler; true");
    check((await unlockPassword(MASTER)) === 'ok', '打自訂密碼要解得開');
  }
});

test('工具鎖定：帳號清單開著時鎖上，清單收起，再點欄位顯示已鎖定', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
  await noAutoFill();
  // 網頁拿到的帳號會留 5 秒，要在 5 秒內再點，才看得出鎖上時有沒有丟掉。開頁之前先記時間
  const openedAt = Date.now();
  const page = await open(T + 'harness.html', 1000);
  await openAccountList(page);
  await w.eval('setLocked(true)');
  check(await until(async () => !(await page.shadowTexts()).includes('test-user@example.test'), 3000), '鎖上時帳號清單要收起來');
  await page.click('#u');
  const elapsed = Date.now() - openedAt;
  const lockedText = await msgOf('cs_dropdown_locked');
  check(await until(async () => (await page.shadowTexts()).includes(lockedText), 3000), '再點欄位要顯示已鎖定');
  check(!(await page.shadowTexts()).includes('test-user@example.test'), '不能再顯示舊的帳號');
  if (elapsed >= 5000) console.log('  （再點時已經過了 ' + elapsed + 'ms，舊的帳號本來就過期了，這一次看不出來）');
  await closePage(page);
});

// 點鎖定提示就能解鎖。真的解鎖視窗由背景程式開，這裡接上去操作
const UNLOCK_PAGE = '/src/unlock/unlock.html';
const unlockWindows = async () => (await b.cdp.send('Target.getTargets')).targetInfos.filter((t) => t.url === 'chrome-extension://' + extId + UNLOCK_PAGE);

async function encryptWithPassword() {
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
}

// 鎖上，打開登入頁，點帳號欄，等到提示可以點
async function openLockedHint() {
  await w.eval('setLocked(true)');
  const page = await open(T + 'harness.html', 1000);
  await showLockedHint(page);
  return page;
}

async function showLockedHint(page) {
  const want = await msgOf('cs_dropdown_locked');
  await page.click('#u');
  if (!(await listShown(page, want))) check(false, '點欄位要顯示鎖定提示「' + want + '」，實際 ' + JSON.stringify(await page.shadowTexts()));
  // 剛出現的半秒不收點擊
  await sleep(700);
}

const clickLockedHint = async (page) => page.clickShadow(await msgOf('cs_dropdown_locked'), 'DIV');

async function attachUnlockWindow() {
  const target = await until(async () => (await unlockWindows())[0], 5000);
  check(target, '要開出解鎖視窗');
  const win = await attachPage(b.cdp, target.targetId);
  check(await until(() => win.eval(`document.getElementById('pwForm').checkVisibility()`), 5000), '要問自訂密碼');
  return win;
}

async function unlockInWindow() {
  const win = await attachUnlockWindow();
  await win.eval(`document.getElementById('pw').value = '${MASTER}'; document.getElementById('pwSubmit').click();`);
  check(await until(async () => !(await unlockWindows()).length, 5000), '解鎖後視窗要自己關掉');
  openPages.delete(win);
}

const filledIn = (page) => until(async () => (await fieldValues(page)).p === 'right', 5000);

test('鎖定提示：點了開解鎖視窗，打自訂密碼解鎖後，網頁自動填好', async () => {
  await seedEntry('right');
  await encryptWithPassword();
  const page = await openLockedHint();
  await clickLockedHint(page);
  await unlockInWindow();
  check(await filledIn(page), '解鎖後要填好：' + JSON.stringify(await fieldValues(page)));
  check((await fieldValues(page)).u === 'test-user@example.test', '帳號也要填好');
  await closePage(page);
});

test('鎖定提示：關掉自動填入時，解鎖後接著打開帳號清單', async () => {
  await seedEntry('right');
  await noAutoFill();
  await encryptWithPassword();
  const page = await openLockedHint();
  await clickLockedHint(page);
  await unlockInWindow();
  check(await listShown(page), '不用再點一次欄位就要看到帳號');
  check(!(await fieldValues(page)).p, '還沒選就不能填');
  await sleep(700);
  await page.clickShadow('test-user@example.test', 'DIV');
  check(await filledIn(page), '點了帳號要填：' + JSON.stringify(await fieldValues(page)));
  await closePage(page);
});

// 網站的「記住帳號」：打開登入頁時帳號已經在欄位裡
async function openLockedHintWithUsername() {
  await w.eval('setLocked(true)');
  const page = await open(T + 'harness.html', 1000);
  await page.eval(`(document.getElementById('u').value = 'test-user@example.test', true)`);
  await showLockedHint(page);
  return page;
}

test('鎖定提示：網站先填好帳號、關掉自動填入，解鎖後照樣打開帳號清單', async () => {
  await seedEntry('right');
  await noAutoFill();
  await encryptWithPassword();
  const page = await openLockedHintWithUsername();
  await clickLockedHint(page);
  await unlockInWindow();
  check(await listShown(page), '帳號本來就在，不能當成已經填好');
  await closePage(page);
});

test('鎖定提示：網站先填好帳號，解鎖後補上密碼，不跳清單擋住', async () => {
  await seedEntry('right');
  await encryptWithPassword();
  const page = await openLockedHintWithUsername();
  await clickLockedHint(page);
  await unlockInWindow();
  check(await filledIn(page), '要補上密碼：' + JSON.stringify(await fieldValues(page)));
  await sleep(500);
  check(!(await page.shadowTexts()).includes('test-user@example.test'), '填好了不能再跳清單');
  await closePage(page);
});

test('鎖定提示：解鎖後已經填好，回到網頁時不跳清單擋住，再點欄位照樣有', async () => {
  await seedEntry('right');
  await encryptWithPassword();
  const page = await openLockedHint();
  // 看不到視窗的瀏覽器，每個視窗都以為自己在最前面。這裡照真的情況做：解鎖視窗開著時網頁沒有焦點，回來時欄位會收到一次 focus
  const [contextId] = page.extContexts;
  await page.send('Runtime.evaluate', { contextId, expression: 'document.hasFocus = () => false' });
  await clickLockedHint(page);
  await unlockInWindow();
  check(await filledIn(page), '要先填好：' + JSON.stringify(await fieldValues(page)));
  await page.send('Runtime.evaluate', { contextId, expression: 'delete document.hasFocus' });
  await page.eval(`(document.getElementById('u').dispatchEvent(new FocusEvent('focus')), true)`);
  await sleep(600);
  check(!(await page.shadowTexts()).includes('test-user@example.test'), '已經填好了，不能跳清單擋住登入按鈕');
  await page.click('#u');
  check(await listShown(page), '使用者自己點欄位，照樣要有清單');
  await closePage(page);
});

test('鎖定提示：這個網站沒有存帳號，解鎖後說明', async () => {
  await seedEntry('right', 'other.example');
  await encryptWithPassword();
  const page = await openLockedHint();
  await clickLockedHint(page);
  const want = await msgOf('pop_empty');
  // 提示只出現幾秒，解鎖的同時就要開始看
  const said = until(async () => (await page.toastText()) === want, 10000);
  await unlockInWindow();
  check(await said, '要說明這個網站沒有存帳號，實際：' + (await page.toastText()));
  await closePage(page);
});

test('鎖定提示：按下鍵再按 Enter 也會開，登入表單不會送出去', async () => {
  await seedEntry('right');
  await encryptWithPassword();
  const page = await openLockedHint();
  await page.press('ArrowDown', 'ArrowDown', 40);
  await page.press('Enter', 'Enter', 13, '\r');
  check(await until(async () => (await unlockWindows()).length === 1, 5000), '要開出解鎖視窗');
  // harness.html 送出表單 0.3 秒後網址會變
  await sleep(500);
  check(!(await page.url()).includes('loggedin'), '表單不能送出去');
  await closePage(page);
});

test('鎖定提示：按了又取消、自己打帳密，之後解鎖不會蓋掉，也不跳清單', async () => {
  await seedEntry('right');
  await encryptWithPassword();
  const page = await openLockedHint();
  await clickLockedHint(page);
  const win = await attachUnlockWindow();
  await win.click('#close');
  check(await until(async () => !(await unlockWindows()).length, 5000), '按取消要關掉視窗');
  openPages.delete(win);
  await page.eval(`(() => { document.getElementById('u').value = 'typed-by-hand'; document.getElementById('p').value = 'typed-password'; document.getElementById('u').focus(); return true; })()`);
  check((await unlockPassword(MASTER)) === 'ok', '從別的地方解鎖');
  await sleep(1000);
  const v = await fieldValues(page);
  check(v.u === 'typed-by-hand' && v.p === 'typed-password', '自己打的不能蓋掉：' + JSON.stringify(v));
  check(!(await page.shadowTexts()).includes('test-user@example.test'), '不能跳清單擋住');
  await closePage(page);
});

test('鎖定提示：解鎖的同時又鎖上，再顯示鎖定提示，不會說沒有存帳號', async () => {
  await seedEntry('right');
  await encryptWithPassword();
  const page = await openLockedHint();
  await clickLockedHint(page);
  await attachUnlockWindow();
  // 網頁收到解鎖通知，回頭問的時候已經又鎖上了
  await w.eval(`PK.pages.notifyPages({ type: 'unlocked' }).then(() => true)`);
  check(await listShown(page, await msgOf('cs_dropdown_locked')), '要再顯示鎖定提示');
  check(!(await page.toastText()), '不能說沒有存帳號：' + (await page.toastText()));
  await closePage(page);
});

test('鎖定提示：已經在別的地方解鎖、網頁沒收到通知，點了直接打開帳號清單', async () => {
  await seedEntry('right');
  await encryptWithPassword();
  const page = await openLockedHint();
  await w.eval(`(globalThis.__notify = PK.pages.notifyPages, PK.pages.notifyPages = async () => {}, true)`);
  try {
    check((await unlockPassword(MASTER)) === 'ok', '從別的地方解鎖');
  } finally {
    await w.eval('(PK.pages.notifyPages = globalThis.__notify, true)');
  }
  await clickLockedHint(page);
  check(await listShown(page), '不能點了沒反應');
  check(!(await unlockWindows()).length, '已經解鎖了，不用再驗證');
  await closePage(page);
});

test('鎖定提示：解鎖視窗開著時再點，還是同一個，最小化的會還原，小視窗的按鈕也一樣', async () => {
  await seedEntry('right');
  await encryptWithPassword();
  const page = await openLockedHint();
  await clickLockedHint(page);
  check(await until(async () => (await unlockWindows()).length === 1, 5000), '要開出解鎖視窗');
  const stateOf = (change) => w.eval(`chrome.storage.session.get('unlockWindowId').then(({ unlockWindowId: id }) => ${change ? `chrome.windows.update(id, ${change}).then(() => chrome.windows.get(id))` : 'chrome.windows.get(id)'}).then((x) => x.state)`);
  await stateOf(`{ state: 'minimized' }`);
  check(await until(async () => (await stateOf()) === 'minimized', 5000), '先縮到最小');
  await showLockedHint(page);
  await clickLockedHint(page);
  check(await until(async () => (await stateOf()) === 'normal', 5000), '再點要還原，實際 ' + (await stateOf()));
  check((await unlockWindows()).length === 1, '不能多開');

  const popup = await openPage(b.cdp, 'about:blank', 'window.close = () => { window.__closed = true; };');
  await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
  await popup.click('#helloBtn');
  check(await until(() => popup.eval('window.__closed === true'), 5000), '按了之後小視窗要自己關掉');
  check((await unlockWindows()).length === 1, '從小視窗按也不能多開');
  await closePage(popup);
  await closePage(page);
});

test('鎖定提示：系統驗證加密，點了直接叫系統驗證，通過後網頁自動填好', async () => {
  await seedEntry('right');
  await w.eval(`handlers['autoBackup.set']({ password: 'backup-pass-123', enabled: true }).then(() => true)`);
  // 測試時不能叫出真的 Windows Hello，所以拿一個接好虛擬驗證器的分頁當解鎖視窗，鑰匙也在這個分頁建
  const win = await openPage(b.cdp, 'about:blank');
  await win.send('WebAuthn.enable', { enableUI: false });
  await win.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true },
  });
  await win.goto('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  const set = await win.eval(`(PK.helloSetup.waitSeconds = 0, renderLock().then(() => changeLockMode('hello')).then((r) => r, (e) => 'error: ' + e.message))`);
  check(set === 'done', '換成系統驗證加密：' + set);
  await w.eval(`(globalThis.__create = chrome.windows.create, chrome.windows.create = async (options) => { globalThis.__asked = options.url; return { id: 1 }; }, true)`);
  try {
    const page = await openLockedHint();
    await clickLockedHint(page);
    const url = await until(() => w.eval('globalThis.__asked || null'), 5000);
    check(url && url.endsWith(UNLOCK_PAGE), '要開解鎖視窗：' + url);
    await win.goto(url);
    check(await filledIn(page), '驗證通過後要填好：' + JSON.stringify(await fieldValues(page)));
    await closePage(page);
  } finally {
    await w.eval(`(chrome.windows.create = globalThis.__create, delete globalThis.__asked, true)`);
  }
});

test('安全：鎖定提示剛出現就點，不開解鎖視窗', async () => {
  await seedEntry('right');
  await encryptWithPassword();
  const page = await openLockedHint();
  const at = await page.shadowCenterOf(await msgOf('cs_dropdown_locked'), 'DIV');
  await page.press('Escape', 'Escape', 27);
  await page.click('#u');
  await page.clickAt(at.x, at.y);
  await sleep(800);
  check((await unlockWindows()).length === 0, '網頁可能趁使用者正要點別的東西時叫出提示，不能算');
  await closePage(page);
});

test('安全：網頁蓋住鎖定提示，點了不開解鎖視窗', async () => {
  await seedEntry('right');
  await encryptWithPassword();
  const page = await openLockedHint();
  await page.eval(COVER_HELPERS);
  const at = await page.shadowCenterOf(await msgOf('cs_dropdown_locked'), 'DIV');
  await page.eval(`(${COVERS['滑鼠按下才收掉的 popover']}, true)`);
  await sleep(400);
  await page.clickAt(at.x, at.y);
  await sleep(500);
  check((await unlockWindows()).length === 0, '看不見的提示不能點');
  check(/擋住/.test(await page.toastText()), '應該提示被擋住，實際 ' + (await page.toastText()));
  await closePage(page);
});

test('安全：網頁自己發的按鍵，不能按鎖定提示', async () => {
  await seedEntry('right');
  await encryptWithPassword();
  const page = await openLockedHint();
  await page.eval(`(() => {
    for (const key of ['ArrowDown', 'Enter']) document.getElementById('u').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    return true;
  })()`);
  await sleep(500);
  check((await unlockWindows()).length === 0, '不是真人按的不能算');
  await closePage(page);
});

// 從現在這一頁點「下一頁」，做 away，再按瀏覽器的「上一頁」。回傳瀏覽器是不是把原本那一頁從記憶體拿回來，重新載入的不算
async function comeBack(page, away) {
  const from = await page.url();
  await page.click('#next');
  check(await until(async () => (await page.url()).endsWith('/back-next')), '應該到下一頁');
  await page.waitReady();
  await away();
  await page.eval('setTimeout(() => history.back(), 0), true');
  check(await until(async () => (await page.url()) === from && (await page.eval('window.__shows.length > 0'))), '應該回到上一頁');
  return page.eval('window.__shows.at(-1)');
}

// 網頁留在瀏覽器的記憶體時收不到鎖上的通知，回來的時候要自己問
test('工具鎖定：鎖上之後按上一頁，密碼欄和儲存提示都清掉', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
  const lock = () => w.eval('setLocked(true).then(() => true)');
  const reasons = [];
  b.cdp.on((m) => {
    if (m.method === 'Page.backForwardCacheNotUsed') reasons.push(...m.params.notRestoredExplanations.map((x) => x.reason));
  });
  // 瀏覽器剛開的那幾秒可能清掉留著的網頁，回來時變成重新載入，什麼都測不到。解鎖再做一次，最多 5 次
  const onKeptPage = async (what, act) => {
    for (let i = 0; i < 5; i++) {
      const page = await open(ORIGIN + '/back-login', 800);
      const kept = await act(page);
      await closePage(page);
      check((await unlockPassword(MASTER)) === 'ok', '打自訂密碼要解得開');
      if (kept) return;
    }
    check(false, what + '：瀏覽器一直沒有從記憶體拿回上一頁，原因 ' + JSON.stringify(reasons));
  };

  await onKeptPage('密碼欄', async (page) => {
    const pass = () => page.eval(`document.getElementById('p').value`);
    check(await until(async () => (await pass()) === 'right'), '要先自動填好');
    if (!(await comeBack(page, async () => {}))) return false;
    await sleep(800);
    check((await pass()) === 'right', '沒鎖的話，填好的密碼要留著');
    if (!(await comeBack(page, lock))) return false;
    check(await until(async () => (await pass()) === ''), '鎖上之後按上一頁，小管家填的密碼要清空：' + (await pass()));
    return true;
  });

  await noAutoFill();
  await onKeptPage('儲存提示', async (page) => {
    await typeThenClick('#go')(page);
    check(await promptShown(page), '登入後要跳儲存提示');
    if (!(await comeBack(page, lock))) return false;
    check(await until(async () => (await barInputs(page)).length === 0), '鎖上之後按上一頁，儲存提示和裡面的密碼要收掉');
    return true;
  });
});

test('安全：網頁自己發的 pageshow 不理，不能一直叫背景程式解密', async () => {
  const page = await open(ORIGIN + '/back-login', 800);
  await w.eval(`(() => {
    globalThis.__asked = 0;
    globalThis.__originalHandler = handlers['entries.forHost'];
    handlers['entries.forHost'] = (...args) => {
      globalThis.__asked++;
      return globalThis.__originalHandler(...args);
    };
    return true;
  })()`);
  try {
    await page.eval(`(() => { for (let i = 0; i < 20; i++) dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); return true; })()`);
    check(await until(() => page.eval('window.__shows.length > 20')), '網頁要收得到自己發的事件，不然沒測到東西');
    await sleep(800);
    check((await w.eval('globalThis.__asked')) === 0, '背景程式被叫了 ' + (await w.eval('globalThis.__asked')) + ' 次');
  } finally {
    await w.eval("handlers['entries.forHost'] = globalThis.__originalHandler; true");
  }
  await closePage(page);
});

test('工具鎖定：鎖上之後，網頁不再叫醒背景程式', async () => {
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
  await w.eval(`(() => {
    globalThis.__pings = 0;
    globalThis.__originalPing = handlers.ping;
    handlers.ping = (...args) => {
      globalThis.__pings++;
      return globalThis.__originalPing(...args);
    };
    return true;
  })()`);
  const pings = () => w.eval('globalThis.__pings');
  try {
    const page = await open(ORIGIN + '/press-login?kind=plain', 800);
    // 打過字之後每 20 秒叫醒一次，等不了那麼久，把這支計時器的間隔換成 0.3 秒
    await evalInContentScript(page, `(() => {
      const real = globalThis.setInterval;
      globalThis.setInterval = (fn, ms) => real(fn, ms === 20000 ? 300 : ms);
      return true;
    })()`);
    const keepsPinging = async (from) => until(async () => (await pings()) >= from + 4, 4000);
    await typeInto(page, '#u', 'alice');
    check(await keepsPinging(0), '打過字之後要一直叫醒背景程式，不然這個案例沒測到東西');
    await w.eval('setLocked(true).then(() => true)');
    // 鎖上的通知到網頁要一點時間
    await sleep(700);
    const atLock = await pings();
    await sleep(1500);
    check((await pings()) === atLock, '鎖上之後不能再叫醒背景程式，又叫了 ' + ((await pings()) - atLock) + ' 次');
    await typeInto(page, '#p', 'Test-Only-1');
    check(await keepsPinging(atLock), '鎖上之後又打字，要重新開始');
    await closePage(page);
  } finally {
    await w.eval('handlers.ping = globalThis.__originalPing; true');
  }
});

// content script 的變數都在閉包裡，網頁和測試都碰不到，從除錯器讀 submit 監聽器看得到的變數
async function contentVariable(page, name) {
  const props = (objectId) => page.send('Runtime.getProperties', { objectId, ownProperties: true });
  for (const contextId of page.extContexts) {
    const { result: doc } = await page.send('Runtime.evaluate', { expression: 'globalThis.PK && PK.contentLoaded && document', contextId, objectGroup: 'peek' });
    if (!doc.objectId) continue;
    const { listeners } = await page.send('DOMDebugger.getEventListeners', { objectId: doc.objectId });
    const { handler } = listeners.find((l) => l.type === 'submit');
    const scopes = (await props(handler.objectId)).internalProperties.find((p) => p.name === '[[Scopes]]');
    for (const scope of (await props(scopes.value.objectId)).result) {
      const found = scope.value.objectId && (await props(scope.value.objectId)).result.find((v) => v.name === name);
      if (!found) continue;
      const { result } = await page.send('Runtime.callFunctionOn', { objectId: found.value.objectId, functionDeclaration: 'function () { return this; }', returnByValue: true });
      return result.value;
    }
  }
  throw new Error('content script 裡找不到 ' + name);
}

test('工具鎖定：交給背景程式的帳密不留在網頁的記憶體，鎖上時整個清掉', async () => {
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '換成自訂密碼加密');
  // 註冊成功後留在原地的網頁
  const page = await open(ORIGIN + '/press-login?kind=signupSingle', 800);
  await typeThenClick('#go')(page);
  const sent = () => contentVariable(page, 'lastSent');
  check(await until(async () => (await sent()).signup), '要記得這是註冊送出的');
  check(await until(async () => (await sent()).key === '', 3000), '避免重複送出用的帳密，過 1.5 秒要清掉：' + JSON.stringify(await sent()));
  check((await sent()).signup, '是不是註冊要留著，離開的時候要看');
  await w.eval('setLocked(true).then(() => true)');
  check(await until(async () => !(await sent()).signup, 3000), '鎖上時要整個清掉：' + JSON.stringify(await sent()));
  await closePage(page);
});

test('自訂密碼加密：瀏覽器重開還沒解鎖時，自動備份照樣存', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '設自訂密碼要成功');
  await seedEntry('second', 'b.example.test');
  await restartBrowser();
  const r = await w.eval(`(async () => {
    const realSave = saveFile;
    let saved = null;
    saveFile = async ({ content, filename }) => {
      saved = content;
      return { id: 0, path: 'fake/' + filename };
    };
    let result;
    try {
      result = await runAutoBackup(true);
    } finally {
      saveFile = realSave;
    }
    const body = JSON.parse(await decryptBackup('backup-pass-123', JSON.parse(saved)));
    return { ran: result.ran, locked: await isLocked(), hosts: body.entries.map((e) => e.host).sort() };
  })()`);
  check(r.ran && r.locked, '鎖著也要存得出備份：' + JSON.stringify(r));
  check(sameList(r.hosts, ['127.0.0.1', 'b.example.test']), '備份要帶到鎖之前最後的帳密：' + JSON.stringify(r.hosts));
});

// ---- 第一次安裝的引導頁 ----

const openWelcome = async (waitMs = 800) => {
  const page = await openPage(b.cdp, 'about:blank');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.goto('chrome-extension://' + extId + '/src/welcome/welcome.html', waitMs);
  return page;
};
const welcomeStep = (page) => page.eval(`['stepBackup', 'stepLock', 'stepDone'].filter((id) => document.getElementById(id).checkVisibility()).join()`);
const onStep = (page, id) => until(async () => (await welcomeStep(page)) === id, 8000);
const welcomeError = (page) => page.eval(`Array.from(document.querySelectorAll('.error'), (e) => e.textContent).join('')`);
const backupNow = () => w.eval(`handlers['autoBackup.get']({})`);
const lockModeNow = () => w.eval('getSettings().then((s) => s.lock.mode)');
const fillWelcome = async (page, prefix, first, second = first) => {
  await typeInto(page, '#' + prefix + '1', first);
  await typeInto(page, '#' + prefix + '2', second);
};
const doBackupStep = async (page) => {
  await fillWelcome(page, 'backup', 'backup-pass-123');
  await page.click('#stepBackup [type=submit]');
  check(await onStep(page, 'stepLock'), '設好備份要到第 2 步：' + (await welcomeError(page)));
};

test('引導頁：第一次安裝會自動打開', async () => {
  const lb = await launch(browserPath, extDir, { keepWelcome: true });
  try {
    const target = await findWelcome(lb.cdp);
    check(target, '裝好要自動打開引導頁');
    const page = await attachPage(lb.cdp, target.targetId);
    check(await onStep(page, 'stepBackup'), '先看到第 1 步：' + (await welcomeStep(page)));
    check((await page.eval('document.title')) === '開始使用密碼小管家', '分頁標題要翻好：' + (await page.eval('document.title')));
    const { targetInfos } = await lb.cdp.send('Target.getTargets');
    check(targetInfos.filter((t) => t.url.endsWith('/welcome.html')).length === 1, '只能開一頁');
  } finally {
    await lb.close();
  }
});

for (const [button, hash, tab] of [['#managerGo', '', 'tab-passwords'], ['#importGo', '#backup', 'tab-backup']]) {
  test('引導頁：兩步都跳過，什麼設定都沒動，最後一頁到' + (hash ? '備份分頁' : '管理頁'), async () => {
    const page = await openWelcome();
    check((await page.eval(`document.getElementById('summary').textContent`)) === '每天 12:00 存到「下載 \\ password-keeper」。', '要寫存到哪裡：' + (await page.eval(`document.getElementById('summary').textContent`)));
    await page.click('#skip');
    check(await onStep(page, 'stepLock'), '跳過要到第 2 步');
    await page.click('#stepLock [type=submit]');
    check(await onStep(page, 'stepDone'), '完成要到最後一頁');
    const ab = await backupNow();
    check(!ab.hasPassword && !ab.enabled && (await lockModeNow()) === 'off', '跳過不能動到設定：' + JSON.stringify(ab));
    await page.click(button);
    check(await until(async () => (await safeUrl(page)).includes('/src/options/options.html' + hash)), '要到管理頁：' + (await safeUrl(page)));
    check(await until(() => safeEval(page, `document.getElementById('${tab}').checkVisibility()`)), '要看得到對的分頁');
    await closePage(page);
  });
}

test('引導頁：備份密碼太短、兩次不一樣，寫出原因，留在第 1 步', async () => {
  for (const [first, second, want] of [['', '', 'opt_pw_required'], ['short-1', 'short-1', 'opt_pw_too_short'], ['backup-pass-123', 'backup-pass-124', 'opt_pw_mismatch']]) {
    const page = await openWelcome();
    if (first) await fillWelcome(page, 'backup', first, second);
    await page.click('#stepBackup [type=submit]');
    const text = await until(() => welcomeError(page));
    const expected = await page.eval(`${want === 'opt_pw_too_short' ? 'PK.i18n.tn' : 'PK.i18n.t'}('${want}', 8)`);
    check(text === expected, '原因要對：' + text);
    check((await welcomeStep(page)) === 'stepBackup', '要留在第 1 步');
    check(!(await backupNow()).hasPassword, '不能存');
    check(await page.eval(`!document.querySelector('#stepBackup fieldset').disabled`), '要能再按');
    await closePage(page);
  }
});

test('引導頁：按「更改」改成每週，在密碼欄按 Enter 送出，回到第 1 步看得到已經設好', async () => {
  const page = await openWelcome();
  await page.click('#change');
  await page.eval(`(() => { const e = document.getElementById('every'); e.value = 'week'; e.dispatchEvent(new Event('change', { bubbles: true })); document.getElementById('weekday').value = '5'; })()`);
  check(await page.eval(`document.getElementById('weekday').checkVisibility()`), '選每週要出現星期');
  await fillWelcome(page, 'backup', 'backup-pass-123');
  await page.press('Enter', 'Enter', 13, '\r');
  check(await onStep(page, 'stepLock'), '按 Enter 要送出：' + (await welcomeError(page)));
  const ab = await backupNow();
  check(ab.hasPassword && ab.enabled && ab.every === 'week' && ab.weekday === 5, '備份要打開、照改的存：' + JSON.stringify(ab));
  await page.click('#back');
  check(await onStep(page, 'stepBackup'), '按上一步要回第 1 步');
  check(await page.eval(`document.getElementById('backupReady').checkVisibility() && document.getElementById('backup1').value === ''`), '要寫已經設好，密碼不能留在欄位裡');
  await page.click('#stepBackup [type=submit]');
  check(await onStep(page, 'stepLock'), '不用重打也能到下一步：' + (await welcomeError(page)));
  await closePage(page);
});

test('引導頁：跳過備份就不能選加密，寫出原因，可以回去設定', async () => {
  const page = await openWelcome();
  await page.click('#skip');
  await onStep(page, 'stepLock');
  const radios = () => page.eval(`Array.from(document.querySelectorAll('input[name=lockMode]'), (r) => r.value + ':' + r.disabled).join()`);
  check((await radios()) === 'off:false,password:true,hello:true', '兩種加密不能選：' + (await radios()));
  check(await page.eval(`document.getElementById('needsBackup').checkVisibility()`), '要寫原因');
  await page.click('#goBackup');
  check(await onStep(page, 'stepBackup'), '要回第 1 步');
  await doBackupStep(page);
  check((await radios()) === 'off:false,password:false,hello:false', '設好備份就能選：' + (await radios()));
  check(!(await page.eval(`document.getElementById('needsBackup').checkVisibility()`)), '原因要收起來');
  await closePage(page);
});

test('引導頁：選自訂密碼加密，連按兩下只送一次，重新整理直接是最後一頁', async () => {
  const page = await openWelcome();
  await doBackupStep(page);
  check(!(await page.eval(`document.getElementById('master1').checkVisibility()`)), '沒選之前不顯示密碼欄');
  await page.click('input[value=password]');
  await fillWelcome(page, 'master', 'short');
  await page.click('#stepLock [type=submit]');
  check((await until(() => welcomeError(page))) && (await lockModeNow()) === 'off', '太短不能存');
  await page.eval(`(() => {
    for (const id of ['master1', 'master2']) document.getElementById(id).value = 'master-pass-1234';
    window.__sent = 0;
    const real = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (msg, cb) => { if (msg.type === 'lock.setMode') window.__sent++; return real(msg, cb); };
    const go = document.querySelector('#stepLock [type=submit]');
    go.click();
    go.click();
  })()`);
  check(await onStep(page, 'stepDone'), '要到最後一頁：' + (await welcomeError(page)));
  check((await page.eval('window.__sent')) === 1, '只能送一次');
  check((await lockModeNow()) === 'password', '保護方式要換好');
  check(await page.eval(`document.getElementById('master1').value === ''`), '密碼不能留在頁面上');
  await page.goto('chrome-extension://' + extId + '/src/welcome/welcome.html', 800);
  check((await welcomeStep(page)) === 'stepDone', '重新整理要直接是最後一頁：' + (await welcomeStep(page)));
  await closePage(page);
});

test('引導頁：選系統驗證加密，倒數時取消留在第 2 步，再試一次就設好', async () => {
  const page = await openWelcome();
  await page.send('WebAuthn.enable', { enableUI: false });
  await page.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true },
  });
  // 倒數只有 Windows 有
  await page.eval(`(PK.platform.osName = () => 'windows', PK.helloSetup.waitSeconds = 60, true)`);
  await doBackupStep(page);
  await page.click('input[value=hello]');
  await page.click('#stepLock [type=submit]');
  check(await until(() => page.eval(`document.getElementById('lockStepCancel').checkVisibility()`)), '第 1 次驗證後要倒數');
  await page.screenshot(path.join(SHOTS, 'welcome-hello.png'));
  await page.click('#lockStepCancel');
  check(await until(() => page.eval(`!document.querySelector('#stepLock fieldset').disabled`)), '取消後要能再按');
  check((await welcomeStep(page)) === 'stepLock' && (await lockModeNow()) === 'off', '取消要留在第 2 步，保護方式不變');
  check(!(await page.eval(`document.getElementById('lockStep').checkVisibility()`)), '取消後步驟要收起來');
  await page.eval('(PK.helloSetup.waitSeconds = 1, true)');
  await page.click('#stepLock [type=submit]');
  check(await onStep(page, 'stepDone'), '再試一次要設好：' + (await welcomeError(page)));
  check((await lockModeNow()) === 'hello', '保護方式要換好');
  await closePage(page);
});

test('引導頁：背景程式回錯誤，寫出原因，留在同一步，可以再按', async () => {
  const page = await openWelcome();
  await doBackupStep(page);
  await page.click('input[value=password]');
  await fillWelcome(page, 'master', 'master-pass-1234');
  await page.eval(`(() => {
    const real = chrome.runtime.sendMessage.bind(chrome.runtime);
    let failed = false;
    chrome.runtime.sendMessage = (msg, cb) => {
      if (msg.type !== 'lock.setMode' || failed) return real(msg, cb);
      failed = true;
      cb({ ok: false, error: '測試的錯誤' });
    };
  })()`);
  await page.click('#stepLock [type=submit]');
  check((await until(() => welcomeError(page))) === '測試的錯誤', '要寫出原因：' + (await welcomeError(page)));
  check((await welcomeStep(page)) === 'stepLock', '要留在第 2 步');
  await page.click('#stepLock [type=submit]');
  check(await onStep(page, 'stepDone'), '再按一次要成功：' + (await welcomeError(page)));
  await closePage(page);
});

test('系統驗證加密：虛擬驗證器給 PRF 秘密值，瀏覽器重開後按系統驗證就解得開', async () => {
  await seedEntry('right');
  // 自動備份已經啟用，選加密時才會直接進入系統驗證，不先問要不要啟用
  await w.eval(`handlers['autoBackup.set']({ password: 'backup-pass-123', enabled: true }).then(() => true)`);
  const page = await openPage(b.cdp, 'about:blank');
  await page.send('WebAuthn.enable', { enableUI: false });
  await page.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true },
  });
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await page.goto('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  // 卡片下面的 stepper 每變一次，記下兩個圓圈的狀態、下面那行字和提示，例如「done/busy 處理中，60 秒後…」。
  // 等待中出現按鈕時，照 window.__answer 按「直接開始」或「取消」；沒給就不按，等它自己跳第 2 次。
  await page.eval(`(() => {
    const step = document.getElementById('lockStep');
    const actions = document.getElementById('lockStepActions');
    const hint = document.getElementById('lockStepHint');
    new MutationObserver(() => {
      if (step.hidden) return;
      const now =
        Array.from(step.querySelectorAll('.step'), (li) => li.dataset.state).join('/') +
        ' ' + document.getElementById('lockStepText').textContent +
        (hint.hidden ? '' : ' | ' + hint.textContent);
      if (window.__steps[window.__steps.length - 1] !== now) window.__steps.push(now);
      if (!actions.hidden && window.__answer && !window.__waTimes.clicked) {
        window.__waTimes.clicked = performance.now();
        window.__goText = document.getElementById('lockStepGo').textContent;
        document.getElementById(window.__answer).click();
      }
    }).observe(step, { attributes: true, childList: true, characterData: true, subtree: true });
    // 記下建好鑰匙、跳第 2 次驗證的時間
    const create = navigator.credentials.create.bind(navigator.credentials);
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.create = (o) => create(o).then((c) => { window.__waTimes.created = performance.now(); return c; });
    navigator.credentials.get = (o) => {
      window.__waTimes.asked ??= performance.now();
      return get(o);
    };
    return true;
  })()`);
  const pickHello = (answer, waitSeconds) =>
    page.eval(`(window.__answer = ${JSON.stringify(answer)}, window.__steps = [], window.__waTimes = {},
      PK.helloSetup.waitSeconds = ${waitSeconds},
      renderLock().then(() => changeLockMode('hello')).then((r) => r, (e) => 'error: ' + e.message))`);
  const label = await page.eval('PK.webauthnClient.label()');
  const waitText = await msgOf('unl_wait_title', label);
  const savingText = await msgOf('opt_hello_step_saving');
  const countdown = (s) => msgOf('opt_hello_step_wait', s, label);
  const hintText = await msgOf('opt_hello_step_hint', await page.eval('PK.webauthnClient.keyUserName'));
  check(hintText.includes('password-keeper'), '提示要寫 Windows 選單上鑰匙的名稱：' + hintText);
  const stepsNow = () => page.eval('window.__steps');
  const stepperHidden = async () => !(await page.eval(`document.getElementById('lockStep').checkVisibility()`));

  // 等待中按「取消」：不跳第 2 次，保護方式不變
  const modeBefore = await w.eval(`chrome.storage.local.get('vaultKeyLock').then((x) => x.vaultKeyLock ? x.vaultKeyLock.mode : null)`);
  check((await pickHello('lockStepCancel', 60)) === 'cancelled', '等待中按取消，要當作取消');
  const cancelTimes = await page.eval('window.__waTimes');
  check(cancelTimes.created && !cancelTimes.asked, '按取消就不能跳第 2 次驗證：' + JSON.stringify(cancelTimes));
  check(
    JSON.stringify(await stepsNow()) === JSON.stringify(['active/todo ' + waitText, 'done/busy ' + (await countdown(60))]),
    '按取消前 stepper 要停在倒數：' + JSON.stringify(await stepsNow())
  );
  check(await stepperHidden(), '按取消後 stepper 要收起來');
  check(
    (await w.eval(`chrome.storage.local.get('vaultKeyLock').then((x) => x.vaultKeyLock ? x.vaultKeyLock.mode : null)`)) === modeBefore,
    '按取消不能換保護方式'
  );

  // 等待中按「直接開始」：馬上跳第 2 次，選單可能還沒有新鑰匙，要顯示提示
  check((await pickHello('lockStepGo', 60)) === 'done', '提早按直接開始，選系統驗證加密要成功');
  const early = await page.eval('window.__waTimes');
  check(early.created < early.clicked && early.clicked < early.asked, '按了直接開始才跳第 2 次驗證：' + JSON.stringify(early));
  check(early.asked - early.created < 5000, '按了直接開始就不用等倒數：' + JSON.stringify(early));
  const goText = await page.eval('window.__goText');
  check(goText === (await msgOf('opt_hello_step_go', label)), '直接開始按鈕要寫第 2 次用什麼驗證：' + goText);
  const earlySteps = await stepsNow();
  const earlyWant = ['active/todo ' + waitText, 'done/busy ' + (await countdown(60)), 'done/active ' + waitText + ' | ' + hintText, 'done/done ' + savingText];
  check(JSON.stringify(earlySteps) === JSON.stringify(earlyWant), '提早按時，第 2 次要顯示提示：' + JSON.stringify(earlySteps));
  check(await stepperHidden(), '設好之後 stepper 要收起來');

  // 不按按鈕：倒數完自動跳第 2 次，不顯示提示
  check((await pickHello(null, 2)) === 'done', '等倒數完自動跳第 2 次，選系統驗證加密要成功');
  const auto = await page.eval('window.__waTimes');
  check(!auto.clicked && auto.asked - auto.created >= 1900, '要等倒數完才自動跳第 2 次：' + JSON.stringify(auto));
  const steps = await stepsNow();
  const want = ['active/todo ' + waitText, 'done/busy ' + (await countdown(2)), 'done/busy ' + (await countdown(1)), 'done/active ' + waitText, 'done/done ' + savingText];
  check(JSON.stringify(steps) === JSON.stringify(want), 'stepper 要依序顯示第 1 次、倒數、第 2 次、存設定：' + JSON.stringify(steps));
  check(await stepperHidden(), '設好之後 stepper 要收起來');

  // 只有 Windows 的金鑰清單會慢：其他系統第 1 次完成就直接跳第 2 次，沒有倒數和按鈕
  const realOs = await page.eval('PK.platform.osName()');
  await page.eval(`(window.__realOsName = PK.platform.osName, PK.platform.osName = () => 'mac', true)`);
  try {
    check((await pickHello(null, 60)) === 'done', 'Mac 上選系統驗證加密要成功');
    const macLabel = await page.eval('PK.webauthnClient.label()');
    const macWait = await msgOf('unl_wait_title', macLabel);
    const macSteps = await stepsNow();
    check(
      JSON.stringify(macSteps) === JSON.stringify(['active/todo ' + macWait, 'done/active ' + macWait, 'done/done ' + savingText]),
      'Mac 上不能有倒數，第 1 次完成直接跳第 2 次：' + JSON.stringify(macSteps)
    );
  } finally {
    await page.eval(`(PK.platform.osName = window.__realOsName, true)`);
  }
  check((await page.eval('PK.platform.osName()')) === realOs, '測完要換回原本的系統');
  const disk = await w.eval(`Promise.all([chrome.storage.local.get(null), loadKey()]).then(([all, key]) => ({
    hasKey: 'keyB64' in all || !!key,
    mode: all.vaultKeyLock && all.vaultKeyLock.mode,
    sameKey: !!all.webauthn && all.webauthn.id === all.vaultKeyLock.hello.credentialId,
  }))`);
  check(!disk.hasKey && disk.mode === 'hello' && disk.sameKey, '硬碟上只能有用系統驗證加密過的金鑰：' + JSON.stringify(disk));
  // 重新設定失敗（鑰匙資料不對）時，原本的鑰匙和加密過的金鑰都不能動，不然重開後會解不開
  const before = await w.eval(`chrome.storage.local.get(['webauthn', 'vaultKeyLock']).then((x) => JSON.stringify(x))`);
  const bad = await setMode({ mode: 'hello', setup: { credential: { id: 'x', alg: -7, publicKey: 'x', clientDataJSON: 'bad' }, assertion: { prf: 'AAAA' }, prfSalt: 'AAAA' } });
  check(bad !== 'ok', '鑰匙資料不對要擋下來');
  check((await w.eval(`chrome.storage.local.get(['webauthn', 'vaultKeyLock']).then((x) => JSON.stringify(x))`)) === before, '失敗時不能動到原本的鑰匙和金鑰');
  await restartBrowser();
  check(await w.eval('isLocked()'), '瀏覽器重開要鎖著');
  check((await page.eval(`PK.webauthnClient.unlock().then(() => 'ok', (e) => e.message)`)) === 'ok', '按系統驗證要解得開');
  const after = await passwordsNow();
  check(!after.locked && after.passwords[0] === 'right', '解鎖後要讀得到帳密：' + JSON.stringify(after));
  await page.eval(`document.querySelector('#tab-settings > details.card').open = true; renderLock()`);
  await sleep(300);
  await page.eval(`document.querySelector('#tab-settings > details.card').scrollIntoView()`);
  await page.screenshot(path.join(SHOTS, 'lock-mode-hello.png'));

  // 加密的保護方式鎖上時管理頁會整頁重新載入，等新的一頁載好、叫得到系統驗證，才在這一頁解鎖
  const reloaded = () => until(() => safeEval(page, "!document.getElementById('lockScreen').hidden && !!(window.PK && PK.webauthnClient)"));

  // 系統驗證加密鎖上時記憶體的金鑰會刪掉，按系統驗證要用 PRF 秘密值再解開
  await w.eval('setLocked(true)');
  await reloaded();
  check((await page.eval(`PK.webauthnClient.unlock().then(() => 'ok', (e) => e.message)`)) === 'ok', '系統驗證加密鎖上後，按系統驗證要解得開');
  const afterRelock = await passwordsNow();
  check(!afterRelock.locked && afterRelock.passwords[0] === 'right', '鎖上再解鎖後要讀得到帳密：' + JSON.stringify(afterRelock));

  // 改成自訂密碼加密：系統驗證的鑰匙一起刪掉，之後只能打自訂密碼
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '改成自訂密碼加密要成功');
  check(!(await w.eval(`chrome.storage.local.get('webauthn').then((x) => 'webauthn' in x)`)), '系統驗證的鑰匙要刪掉');
  await w.eval('setLocked(true)');
  await reloaded();
  check((await page.eval(`PK.webauthnClient.unlock().then(() => 'ok', (e) => e.message)`)) !== 'ok', '系統驗證不能解開自訂密碼加密');
  check((await unlockPassword(MASTER)) === 'ok', '打自訂密碼要解得開');
  await closePage(page);
});

test('解鎖視窗：自訂密碼加密、瀏覽器重開過，直接問自訂密碼，不叫系統驗證', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '設自訂密碼要成功');
  // 就算留著系統驗證的鑰匙也一樣：自訂密碼加密不叫系統驗證
  await w.eval(`chrome.storage.local.set({ webauthn: { id: 'AAAA', alg: -7, publicKey: 'AAAA', transports: [], createdAt: 1 } }).then(() => true)`);
  await restartBrowser();
  const page = await openUnlock(FAKE_HELLO);
  check(await until(() => page.eval(`!document.getElementById('pwForm').hidden`), 3000), '要直接顯示自訂密碼輸入框');
  const st = await unlockState(page);
  check(st.calls.length === 0 && !st.waiting, '不能叫系統驗證：' + JSON.stringify(st));
  await page.screenshot(path.join(SHOTS, 'unlock-password.png'));
  await page.eval(`document.getElementById('pw').value = 'wrong-pass-12345'; document.getElementById('pwSubmit').click();`);
  const wrong = await until(() => page.eval(`document.getElementById('pwError').textContent`), 3000);
  check(wrong === (await msgOf('bg_master_password_wrong')), '打錯要顯示：' + wrong);
  await page.eval(`document.getElementById('pw').value = '${MASTER}'; document.getElementById('pwSubmit').click();`);
  check(await until(() => page.eval('window.__closed === true'), 5000), '解鎖後要自己關視窗');
  check(!(await w.eval('isLocked()')), '背景程式要解鎖');
  await closePage(page);
});

test('解鎖視窗：自訂密碼加密閒置鎖定時，也直接問自訂密碼，不叫系統驗證', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '設自訂密碼要成功');
  // 閒置鎖定：金鑰也會從記憶體清掉，跟瀏覽器重開過一樣
  await w.eval('setLocked(true)');
  const page = await openUnlock(FAKE_HELLO);
  check(await until(() => page.eval(`!document.getElementById('pwForm').hidden`), 3000), '要直接顯示自訂密碼輸入框');
  await sleep(300);
  const st = await unlockState(page);
  check(st.calls.length === 0 && !st.waiting, '不能叫系統驗證：' + JSON.stringify(st));
  await page.eval(`document.getElementById('pw').value = '${MASTER}'; document.getElementById('pwSubmit').click();`);
  check(await until(() => page.eval('window.__closed === true'), 5000), '解鎖後要自己關視窗');
  check(!(await w.eval('isLocked()')), '背景程式要解鎖');
  await closePage(page);
});

test('管理頁：自訂密碼加密的驗證畫面要打自訂密碼，也找得到忘了怎麼辦', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '設自訂密碼要成功');
  await restartBrowser();
  const page = await open('chrome-extension://' + extId + '/src/options/options.html', 1200);
  const seen = (id) => page.eval(`document.getElementById('${id}').checkVisibility()`);
  check(await seen('lockScreen'), '要先顯示驗證畫面');
  check((await seen('lockPwForm')) && !(await seen('helloRow')) && (await seen('lockForgot')), '要有自訂密碼輸入框和忘了怎麼辦，沒有系統驗證按鈕');
  await page.screenshot(path.join(SHOTS, 'options-lock-password.png'));
  await page.eval(`document.getElementById('lockPw').value = '${MASTER}'; document.getElementById('lockPwSubmit').click();`);
  check(await until(() => page.eval(`!document.getElementById('pageMain').hidden`), 5000), '打對要顯示管理頁：' + (await page.eval(`document.getElementById('lockError').textContent`)));
  await closePage(page);
});

test('管理頁：忘了自訂密碼要確認兩次，第二次寫出最近備份、照打「清除」才按得下去', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '設自訂密碼要成功');
  await restartBrowser();
  const page = await open('chrome-extension://' + extId + '/src/options/options.html', 1200);
  const dialog = () =>
    page.eval(`({
      open: document.getElementById('choiceDialog').open,
      text: document.getElementById('choiceText').textContent,
      typing: document.getElementById('choiceTypeRow').checkVisibility(),
      danger: (() => {
        const b = document.querySelector('#choiceButtons .danger');
        return b ? { label: b.textContent, disabled: b.disabled } : null;
      })(),
    })`);
  const openSecond = async () => {
    await page.click('#lockForgot');
    const first = await until(async () => ((await dialog()).open ? dialog() : null), 2000);
    check(first && !first.typing && first.danger.label === '繼續', '第一層不用打字，按鈕是「繼續」：' + JSON.stringify(first));
    await page.eval(`document.querySelector('#choiceButtons .danger').click()`);
    return until(async () => {
      const d = await dialog();
      return d.open && d.typing ? d : null;
    }, 2000);
  };
  const typeWord = (word) => page.eval(`(() => { const i = document.getElementById('choiceType'); i.value = ${JSON.stringify(word)}; i.dispatchEvent(new Event('input')); })()`);
  const encrypted = () => w.eval(`chrome.storage.local.get('vaultKeyLock').then((x) => !!x.vaultKeyLock)`);

  // 沒有備份紀錄：第二層要警告救不回來，打錯字或取消都不能清
  let d = await openSecond();
  check(d && d.text === (await msgOf('opt_lock_reset_no_backup')) && d.danger.disabled, '沒有備份要警告，按鈕先不能按：' + JSON.stringify(d));
  await typeWord('清掉');
  check((await dialog()).danger.disabled, '打錯字還是不能按');
  await page.eval(`document.querySelector('#choiceButtons button').click()`);
  await sleep(200);
  check(await encrypted(), '取消不能清掉');

  // 有備份紀錄：第二層寫出最近一次備份的時間，打對字才按得下去
  const lastAt = new Date(2026, 10, 18, 9, 30).getTime();
  await w.eval(`setSettings({ lastBackupAt: ${lastAt} }).then(() => true)`);
  d = await openSecond();
  const when = await page.eval(`fmtDate(${lastAt})`);
  check(d && d.text === (await msgOf('opt_lock_reset_last_backup', when)), '要寫出最近一次備份：' + JSON.stringify(d));
  await typeWord('清除');
  check(!(await dialog()).danger.disabled, '打對字要按得下去');
  await page.screenshot(path.join(SHOTS, 'lock-reset-confirm.png'));
  await page.eval(`document.querySelector('#choiceButtons .danger').click()`);
  check(await until(async () => !(await encrypted()), 3000), '按下去要清掉');
  await closePage(page);
});

test('管理頁：保護方式有三張卡片，沒設自動備份選加密會先引導設定', async () => {
  await seedEntry('right');
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  await page.eval(`document.querySelector('#tab-settings > details.card').open = true`);
  await sleep(200);
  const modes = await page.eval(`Array.from(document.querySelectorAll('input[name="lockMode"]')).map((r) => [r.value, r.checked, r.closest('label').textContent.trim()])`);
  check(sameList(modes.map((m) => m[0]), ['off', 'password', 'hello']), '要有三種，沒有只鎖畫面：' + JSON.stringify(modes));
  check(modes[0][1], '預設要是關閉：' + JSON.stringify(modes));
  // 每張卡片：[防旁人偷看, 防資料被拷走] 有沒有打勾、怎麼解鎖那行有沒有字
  const cards = await page.eval(`Array.from(document.querySelectorAll('label.lock-card')).map((c) => [
    c.querySelector('input').value,
    ...Array.from(c.querySelectorAll('.lock-check')).map((x) => !x.classList.contains('no')),
    !!c.querySelector('.lock-card-how').textContent.trim(),
  ])`);
  check(
    JSON.stringify(cards) === JSON.stringify([['off', false, false, true], ['password', true, true, true], ['hello', true, true, true]]),
    '卡片要標出擋得住什麼、怎麼解鎖：' + JSON.stringify(cards)
  );
  const notes = () => page.eval(`Array.from(document.querySelectorAll('.lock-card-note')).map((n) => [n.closest('label').querySelector('input').value, n.checkVisibility()])`);
  check(JSON.stringify(await notes()) === JSON.stringify([['password', true], ['hello', true]]), '沒設自動備份密碼，加密的卡片要直接寫出來：' + JSON.stringify(await notes()));
  await page.eval(`document.querySelector('#tab-settings > details.card').scrollIntoView()`);
  await page.screenshot(path.join(SHOTS, 'lock-cards-no-backup.png'));
  await page.click('input[name="lockMode"][value="password"]');
  check(await until(() => page.eval(`document.getElementById('pwDialog').open`), 3000), '沒設自動備份密碼，要直接打開設定備份密碼的視窗');
  const pwTitle = await page.eval(`document.getElementById('pwTitle').textContent`);
  check(pwTitle === (await msgOf('opt_backup_first_title')), '視窗標題要寫請先設定備份密碼：' + pwTitle);
  await page.screenshot(path.join(SHOTS, 'lock-backup-first.png'));
  await page.eval(`document.getElementById('pwCancel').click()`);
  check(await until(() => page.eval(`document.querySelector('input[name="lockMode"][value="off"]').checked`), 2000), '取消要回到關閉');
  check(!(await w.eval('getAutoBackupKey().then(Boolean)')), '取消不能存備份密碼');

  await setBackupPassword();
  await page.eval('renderLock()');
  check(await until(async () => (await notes()).every((n) => !n[1]), 2000), '設好自動備份密碼，提示要拿掉：' + JSON.stringify(await notes()));
  // 走管理頁選自訂密碼加密的流程：自動備份沒啟用，先問要不要啟用，按「啟用並繼續」。
  // 問密碼的對話框一打開就填好按確定，系統驗證一叫就記下來
  const viaPage = await page.eval(`(async () => {
    const calls = [];
    const opened = [];
    for (const name of ['create', 'setupHello', 'assertion']) PK.webauthnClient[name] = async () => { calls.push(name); throw new Error(name); };
    const dlg = document.getElementById('pwDialog');
    const choice = document.getElementById('choiceDialog');
    const answer = new MutationObserver(() => {
      if (choice.open && opened[opened.length - 1] !== 'choice') {
        opened.push('choice');
        document.querySelector('#choiceButtons .primary').click();
      }
      if (dlg.open && opened[opened.length - 1] !== 'pw') {
        opened.push('pw');
        document.getElementById('pw1').value = ${JSON.stringify(MASTER)};
        document.getElementById('pw2').value = ${JSON.stringify(MASTER)};
        document.getElementById('pwOk').click();
      }
    });
    for (const d of [dlg, choice]) answer.observe(d, { attributes: true, attributeFilter: ['open'] });
    const result = await changeLockMode('password').catch((e) => e.message);
    answer.disconnect();
    return { result, calls, opened };
  })()`);
  check(viaPage.result === 'done' && viaPage.calls.length === 0, '選自訂密碼加密不能叫系統驗證：' + JSON.stringify(viaPage));
  check(sameList(viaPage.opened, ['choice', 'pw']), '要先問啟用自動備份，再問自訂密碼：' + JSON.stringify(viaPage.opened));
  check((await w.eval(`handlers['autoBackup.get']()`)).enabled, '選加密時要順便啟用自動備份');
  const kinds = await w.eval('getSettings().then((s) => s.backupLog.map((x) => x.kind))');
  check(kinds[0] === 'now', '選加密前要馬上存一份備份：' + JSON.stringify(kinds));
  await page.eval('renderLock()');
  await sleep(200);
  const st = await page.eval(`({
    checked: document.querySelector('input[name="lockMode"]:checked').value,
    changePw: document.getElementById('lockChangePw').checkVisibility(),
    onStartup: [document.getElementById('lockOnStartup').checked, document.getElementById('lockOnStartup').disabled],
    state: document.getElementById('lockState').textContent,
    border: getComputedStyle(document.querySelector('input[name="lockMode"][value="password"]').closest('label')).borderTopWidth,
  })`);
  check(st.checked === 'password' && st.changePw && st.state === '自訂密碼加密', '要顯示自訂密碼加密和更改自訂密碼：' + JSON.stringify(st));
  check(st.onStartup[0] && st.onStartup[1], '加密時「瀏覽器重開就鎖」要固定勾著：' + JSON.stringify(st.onStartup));
  check(st.border === '2px', '選到的卡片要框起來：' + st.border);
  await page.eval(`document.querySelector('#tab-settings > details.card').scrollIntoView()`);
  await page.screenshot(path.join(SHOTS, 'lock-mode-password.png'));
  await closePage(page);
});

test('保護方式：舊的只鎖畫面照常用、有提示，改成加密後就不能再選回來', async () => {
  await seedEntry('right');
  check((await setMode({ mode: 'screen' })) === (await msgOf('bg_lock_mode_unknown')), '關閉時不能新選只鎖畫面');
  // 1.15.0 以前開了工具鎖定的樣子：有系統驗證的鑰匙、enabled: true
  await w.eval(`(async () => {
    await chrome.storage.local.set({ webauthn: { id: 'x', alg: -7, publicKey: 'x', transports: [], createdAt: 1 } });
    const s = await getSettings();
    await setSettings({ lock: { ...s.lock, enabled: true } });
  })()`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  await page.eval(`document.querySelector('#tab-settings > details.card').open = true`);
  await sleep(200);
  const st = await page.eval(`({
    main: !document.getElementById('pageMain').hidden,
    legacy: document.getElementById('lockLegacy').checkVisibility(),
    checked: Array.from(document.querySelectorAll('input[name="lockMode"]:checked')).map((r) => r.value),
    state: document.getElementById('lockState').textContent,
  })`);
  check(st.main, '沒鎖要直接打開管理頁：' + JSON.stringify(st));
  check(st.legacy && st.checked.length === 0 && st.state.startsWith('只鎖畫面'), '要提示改選，三張卡片都不選：' + JSON.stringify(st));
  await page.eval(`document.querySelector('#tab-settings > details.card').scrollIntoView()`);
  await page.screenshot(path.join(SHOTS, 'lock-legacy-screen.png'));
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '舊的只鎖畫面要能改成自訂密碼加密');
  check((await setMode({ mode: 'screen', proof: { password: MASTER } })) === (await msgOf('bg_lock_mode_unknown')), '改了就不能選回只鎖畫面');
  await page.eval('renderLock()');
  check(await until(() => page.eval(`!document.getElementById('lockLegacy').checkVisibility()`), 2000), '改了之後提示要拿掉');
  await closePage(page);
});

test('管理頁：工具沒鎖就直接打開，鎖著才要驗證，在別處解鎖後自己進去', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '設自訂密碼要成功');
  const page = await open('chrome-extension://' + extId + '/src/options/options.html', 1200);
  check(await page.eval(`!document.getElementById('pageMain').hidden && document.getElementById('lockScreen').hidden`), '沒鎖要直接顯示管理頁，不問驗證');
  await w.eval('setLocked(true)');
  check(await until(() => page.eval(`!document.getElementById('lockScreen').hidden && document.getElementById('pageMain').hidden`), 3000), '鎖上要回到驗證畫面');
  // 像是在小視窗的解鎖視窗打自訂密碼
  check((await unlockPassword(MASTER)) === 'ok', '在別處解鎖要成功');
  check(await until(() => page.eval(`!document.getElementById('pageMain').hidden`), 3000), '別處解鎖後，停在驗證畫面的管理頁要自己進去');
  await closePage(page);
});

test('忘了自訂密碼：清掉後回到不加密，自動備份的金鑰還在', async () => {
  await seedEntry('right');
  await setBackupPassword();
  check((await setMode({ mode: 'password', setup: { password: MASTER } })) === 'ok', '設自訂密碼要成功');
  await restartBrowser();
  const fromWeb = await w.eval(`handlers['lock.reset']({}, { url: 'https://example.test/' }).then(() => 'ok', (e) => e.message)`);
  check(fromWeb === (await msgOf('bg_extension_page_only')), '網頁裡的程式不能清：' + fromWeb);
  check((await w.eval(`handlers['lock.reset']({}, ${asPage}).then(() => 'ok', (e) => e.message)`)) === 'ok', '要清得掉');
  const r = await w.eval(`(async () => {
    const all = await chrome.storage.local.get(null);
    return { vault: 'vault' in all, lock: 'vaultKeyLock' in all, backupKey: 'autoBackupKey' in all, mode: (await getSettings()).lock.mode, locked: await isLocked(), count: (await loadEntries()).length };
  })()`);
  check(!r.vault && !r.lock && r.backupKey && r.mode === 'off' && !r.locked && r.count === 0, '清完要回到不加密、沒有帳密，自動備份金鑰留著：' + JSON.stringify(r));
});

// ---- 大區塊收合和立即備份 ----

const blocksOf = (page, tab) =>
  page.eval(`Array.from(document.querySelectorAll('#tab-${tab} details.card')).map((d) => [d.querySelector('summary').firstChild.textContent.trim(), d.open])`);

test('區塊：有好幾個區塊的分頁可以點標題收合，預設狀態照設計', async () => {
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  const expected = {
    backup: [['匯出與匯入', true], ['自動備份', true], ['備份紀錄', false]],
    settings: [['工具鎖定', false], ['填入', true], ['自動點選', true], ['危險區', false]],
    help: [['快速上手', true], ['常見問題', true]],
    versions: [['檢查新版', true], ['版本功能歷程', true]],
    about: [['你的資料', true], ['連結', true], ['擴充功能要的權限', false], ['授權與致謝', true]],
  };
  for (const [tab, want] of Object.entries(expected)) {
    const got = await blocksOf(page, tab);
    check(sameList(got, want), tab + ' 預設狀態：' + JSON.stringify(got));
    const plain = await page.eval(`Array.from(document.querySelectorAll('#tab-${tab} .card:not(details)')).map((c) => c.outerHTML.slice(0, 60))`);
    check(plain.length === 0, tab + ' 還有不能收合的區塊：' + JSON.stringify(plain));
  }
  await page.screenshot(path.join(SHOTS, 'blocks-settings.png'));

  // 分頁只有一個區塊就不用收合
  const trashTab = await page.eval(`(() => {
    const root = document.getElementById('tab-trash');
    return { details: root.querySelectorAll('details').length, blocks: root.querySelectorAll('.card').length, title: root.querySelector('h1').firstChild.textContent };
  })()`);
  check(trashTab.details === 0 && trashTab.blocks === 1 && trashTab.title === '回收桶', '回收桶只有一個區塊，不該有收合：' + JSON.stringify(trashTab));

  check((await page.eval(`document.getElementById('lockState').textContent`)) === '未啟用', '工具鎖定收著，標題旁邊要看得出沒開');
  check(!(await page.eval(`document.getElementById('deleteAll').checkVisibility()`)), '危險區收著時看不到刪除按鈕');

  // 真的點標題，收起來和打開
  const summaries = await page.eval(`Array.from(document.querySelectorAll('#tab-settings > details.card > summary')).length`);
  for (let i = 0; i < summaries; i++) {
    const selector = '#tab-settings > details.card:nth-of-type(' + (i + 1) + ') > summary';
    const state = () => page.eval(`document.querySelector(${JSON.stringify(selector)}).parentElement.open`);
    await page.eval(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
    const before = await state();
    await page.click(selector);
    await sleep(100);
    check((await state()) === !before, '第 ' + (i + 1) + ' 塊點標題要換狀態');
    await page.click(selector);
    await sleep(100);
    check((await state()) === before, '第 ' + (i + 1) + ' 塊再點要換回來');
  }

  // 自動點選收起來再打開，裡面的網站區塊不受影響，字也不能變大
  const sizes = await page.eval(`(() => {
    const out = {};
    out.block = getComputedStyle(document.querySelector('#tab-settings > details.card > summary')).fontSize;
    return out;
  })()`);
  check(sizes.block === '15px', '大區塊標題的字：' + JSON.stringify(sizes));

  // 換分頁再回來，開合要留著
  await page.eval(`document.querySelector('#tab-settings > details.card').open = true; showTab('backup'); showTab('settings')`);
  check(await page.eval(`document.querySelector('#tab-settings > details.card').open`), '換分頁不能把開合重設');
  await closePage(page);
});

test('區塊：工具鎖定標題旁邊看得出有沒有開，網站區塊的標題字不受影響', async () => {
  await seedRules([{ host: 'a.example.test', path: '/', selector: '#a', text: 'A', when: 'onLoad' }]);
  const page = await openRuleOptions();
  const size = await page.eval(`getComputedStyle(document.querySelector('.rule-site > summary')).fontSize`);
  check(size === '13px', '網站區塊標題的字不能跟著變大：' + size);
  await w.eval(`(async () => {
    await chrome.storage.local.set({ webauthn: { id: 'x', alg: -7, publicKey: 'x', transports: [], createdAt: 1 } });
    const s = await getSettings();
    await setSettings({ lock: { ...s.lock, enabled: true } });
  })()`);
  await page.eval('renderLock()');
  await sleep(200);
  const state = await page.eval(`document.getElementById('lockState').textContent`);
  check(state.startsWith('只鎖畫面'), '開了要顯示用哪種保護方式：' + state);
  await closePage(page);
});

test('立即備份：在備份分頁的標題旁邊，沒設密碼不能按；自動備份的開關在區塊標題上，切了不會收起區塊', async () => {
  await seedEntry('right');
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#backup', 1200);
  const info = await page.eval(`(() => {
    const btn = document.getElementById('abRunNow');
    return {
      text: btn.textContent,
      inHead: !!btn.closest('.page-head'),
      primary: btn.classList.contains('primary'),
      disabled: btn.disabled,
      switchInTitle: !!document.getElementById('abEnabled').closest('summary'),
    };
  })()`);
  check(info.text === '立即備份', '按鈕文字：' + info.text);
  check(info.inHead, '要在備份分頁的標題旁邊：' + JSON.stringify(info));
  check(info.primary, '要夠顯眼');
  check(info.disabled, '沒設密碼不能按');
  check(info.switchInTitle, '自動備份的開關要在區塊標題上');
  const block = `document.getElementById('abEnabled').closest('details')`;
  await page.click('#abEnabled');
  await sleep(200);
  check(await page.eval(block + '.open'), '點灰掉的開關不能把區塊收起來');

  await w.eval(`handlers['autoBackup.set']({ password: 'not-a-real-one' })`);
  await page.eval('renderBackup()');
  await sleep(300);
  check(!(await page.eval(`document.getElementById('abRunNow').disabled`)), '設了密碼要能按');

  // 不要真的寫檔到下載資料夾
  await w.eval(`(() => {
    self.__realRunNow = handlers['autoBackup.runNow'];
    self.__runNowCalls = 0;
    handlers['autoBackup.runNow'] = async () => {
      self.__runNowCalls++;
      return { ran: true, path: 'C:\\\\fake\\\\backup.pkbak', count: 1 };
    };
  })()`);
  await page.click('#abRunNow');
  await sleep(300);
  const calls = await w.eval('self.__runNowCalls');
  const toastText = await page.eval(`document.getElementById('toast').textContent`);
  await page.click(`#abRunNow ~ .tip`);
  await sleep(100);
  const tip = await tipBox(page);

  // 鍵盤按也一樣。按鈕要收到字元才會動，所以 Enter 和空白鍵都帶 text。
  const typeKey = async (key, code, vk, text) => {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(200);
  };
  await page.eval(`document.getElementById('abRunNow').focus()`);
  await typeKey('Enter', 'Enter', 13, '\r');
  const callsByKey = await w.eval('self.__runNowCalls');
  await typeKey(' ', 'Space', 32, ' ');
  const callsBySpace = await w.eval('self.__runNowCalls');
  await w.eval(`handlers['autoBackup.runNow'] = self.__realRunNow`);

  // 開關在區塊標題上：點了、按空白鍵都只切開關，區塊不收起來
  await page.click('#abEnabled');
  await sleep(400);
  const onByClick = await w.eval('getSettings().then((s) => s.autoBackup.enabled)');
  const openAfterClick = await page.eval(block + '.open');
  await page.eval(`document.getElementById('abEnabled').focus()`);
  await typeKey(' ', 'Space', 32, ' ');
  await sleep(200);
  const onAfterSpace = await w.eval('getSettings().then((s) => s.autoBackup.enabled)');
  const openAfterSpace = await page.eval(block + '.open');
  await page.screenshot(path.join(SHOTS, 'backup-head.png'));

  check(calls === 1, '按了要備份，實際 ' + calls + ' 次');
  check(toastText.includes('已備份到'), '要告訴使用者存到哪：' + toastText);
  check(tip && tip.text.includes('沒改過密碼也會存'), '點「?」要顯示說明：' + JSON.stringify(tip));
  check(callsByKey === 2, '按 Enter 要備份：' + callsByKey);
  check(callsBySpace === 3, '按空白鍵要備份：' + callsBySpace);
  check(onByClick === true && openAfterClick, '點開關要打開自動備份，區塊不能收起來：' + onByClick + ' ' + openAfterClick);
  check(onAfterSpace === false && openAfterSpace, '在開關上按空白鍵要關掉自動備份，區塊不能收起來：' + onAfterSpace + ' ' + openAfterSpace);
  await closePage(page);
});

// ---- 既有功能沒壞 ----

test('自動備份：預設存到「下載」底下的 password-keeper，存過舊名稱的照舊', async () => {
  check((await w.eval('getSettings().then((s) => s.autoBackup.folder)')) === 'password-keeper', '沒存過設定時預設要是 password-keeper');
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#backup', 1200);
  const shown = await page.eval(`document.getElementById('abFolder').value`);
  check(shown === 'password-keeper', '管理頁的資料夾欄要顯示 password-keeper：' + shown);
  await closePage(page);
  // 1.13.0 以前存過設定的人，settings 裡寫的是舊的預設名稱，不能被換掉
  await w.eval(`setSettings({ autoBackup: { ...DEFAULT_SETTINGS.autoBackup, folder: '密碼小管家備份' } }).then(() => true)`); // i18n-ignore：舊版的資料夾名稱
  check((await w.eval('getSettings().then((s) => s.autoBackup.folder)')) === '密碼小管家備份', '存過的舊資料夾名稱要照舊'); // i18n-ignore：舊版的資料夾名稱
  check((await w.eval(`safeFolder('')`)) === 'password-keeper', '資料夾名稱清空時要退回 password-keeper');
});

test('既有功能：沒規則的頁面登入後照常問要不要儲存', async () => {
  const page = await open(T + 'harness.html', 800);
  await page.click('#u');
  await page.eval(`(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const [id, v] of [['u', 'typed-user'], ['p', 'typed-pass']]) {
      const el = document.getElementById(id);
      set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);
  await page.click('button[type=submit]');
  const ok = await until(async () => (await page.shadowTexts()).some((t) => /要儲存這組密碼嗎/.test(t)), 5000);
  check(ok, '應該跳儲存提示');
  await closePage(page);
});

test('既有功能：自動填入照常，存的帳號會填到欄位', async () => {
  await seedEntry('right');
  const page = await open(T + 'harness.html', 1200);
  check((await page.eval(`document.getElementById('u').value`)) === 'test-user@example.test', '帳號要填');
  check((await page.eval(`document.getElementById('p').value`)) === 'right', '密碼要填');
  await closePage(page);
});

// ---- 網頁上的帳號清單和自動填入：擋點擊劫持、隱形表單、沒加密的網頁、sandbox ----

const fieldValues = (page) => page.eval(`({ u: document.getElementById('u').value, p: document.getElementById('p').value })`);

// 自動填入關掉，欄位才是空的，看得出是不是從清單填進去的
const noAutoFill = () => w.eval(`setSettings({ autoFill: false }).then(() => true)`);

const listShown = async (page, text = 'test-user@example.test') => until(async () => (await page.shadowTexts()).includes(text), 4000);

// 真人點帳號欄打開清單，再等過清單剛出現時不收點擊的那段時間
async function openAccountList(page) {
  await page.click('#u');
  check(await listShown(page), '帳號清單應該出現');
  await sleep(700);
}

// 清單被網頁收掉也算擋下來，找不到清單就不點
async function clickAccountIfShown(page) {
  try {
    await page.clickShadow('test-user@example.test', 'DIV');
  } catch {
    // 清單已經被收掉
  }
  await sleep(300);
}

test('帳號清單：真人點帳號照常填入，真人按下鍵和 Enter 也照常填入', async () => {
  await seedEntry('right');
  await noAutoFill();
  let page = await open(T + 'harness.html', 1000);
  await openAccountList(page);
  await page.clickShadow('test-user@example.test', 'DIV');
  await sleep(300);
  let v = await fieldValues(page);
  check(v.u === 'test-user@example.test' && v.p === 'right', '點清單應該填入：' + JSON.stringify(v));
  await closePage(page);

  page = await open(T + 'harness.html', 1000);
  await openAccountList(page);
  await page.press('ArrowDown', 'ArrowDown', 40);
  await page.press('Enter', 'Enter', 13);
  await sleep(300);
  v = await fieldValues(page);
  check(v.p === 'right', '真人按下鍵和 Enter 應該填入：' + JSON.stringify(v));
  await closePage(page);
});

test('安全：網頁用樣式表把整頁設成透明，點帳號清單不會填', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open(T + 'harness.html', 1000);
  await openAccountList(page);
  // 加樣式表不會改到 html 的屬性，要靠點下去那一刻的檢查擋
  await page.eval(`(() => { const s = document.createElement('style'); s.textContent = 'html { opacity: 0 !important; }'; document.head.appendChild(s); return true; })()`);
  await sleep(200);
  await clickAccountIfShown(page);
  const v = await fieldValues(page);
  check(!v.u && !v.p, '不應該填：' + JSON.stringify(v));
  check(/擋住/.test(await page.toastText()), '應該提示被擋住，實際 ' + (await page.toastText()));
  await closePage(page);
});

test('安全：網頁改 html 的 style 變透明，清單收掉，點了不會填', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open(T + 'harness.html', 1000);
  await openAccountList(page);
  await page.eval(`document.documentElement.style.opacity = '0.01'`);
  await sleep(300);
  await clickAccountIfShown(page);
  const v = await fieldValues(page);
  check(!v.u && !v.p, '不應該填：' + JSON.stringify(v));
  await closePage(page);
});

test('安全：網頁開點擊穿透的 popover 蓋住清單，點了不會填', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open(T + 'harness.html', 1000);
  await openAccountList(page);
  await page.eval(`(() => {
    const d = document.createElement('div');
    d.setAttribute('popover', 'manual');
    d.style.cssText = 'pointer-events: none; position: fixed; inset: 0; width: 100vw; height: 100vh; margin: 0; border: 0; background: #fff;';
    d.textContent = '接受 cookie';
    document.body.appendChild(d);
    d.showPopover();
    return true;
  })()`);
  await sleep(200);
  await clickAccountIfShown(page);
  const v = await fieldValues(page);
  check(!v.u && !v.p, '不應該填：' + JSON.stringify(v));
  await closePage(page);
});

// 在網頁裡準備蓋東西用的函式：style 加樣式表，cover 開一個點擊會穿過去的 popover
const COVER_HELPERS = `(() => {
  window.style = (css) => { const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); return s; };
  window.cover = (css, { kind = 'manual', hidden = false } = {}) => {
    let parent = document.body;
    if (hidden) {
      const host = document.createElement('div');
      document.body.appendChild(host);
      parent = host.attachShadow({ mode: 'closed' });
    }
    const d = document.createElement('div');
    d.id = 'cover';
    d.setAttribute('popover', kind);
    d.style.cssText = 'pointer-events: none; position: fixed; margin: 0; border: 0; padding: 0;' + css;
    parent.appendChild(d);
    d.showPopover();
    return d;
  };
  window.whenPressed = (fn) => addEventListener('pointerdown', fn, true);
  return true;
})()`;
const WHOLE = 'inset: 0; width: 100vw; height: 100vh; background: #fff;';
const DOT = 'inset: auto; right: 0; bottom: 0; width: 1px; height: 1px;';
const COVERS = {
  'shadow DOM 裡的 popover': `cover('${WHOLE}', { hidden: true })`,
  '1px 的 popover 配整頁的 ::backdrop': `(style('#cover::backdrop { background: #fff; opacity: 1 }'), cover('${DOT}'))`,
  '1px 的 popover 配很大的 box-shadow': `cover('${DOT} box-shadow: 0 0 0 3000px #fff;')`,
  '1px 的 popover 配超出範圍的子元素': `cover('${DOT} overflow: visible;').innerHTML = '<i style="position: fixed; inset: 0; background: #fff; pointer-events: none"></i>'`,
  '點一下就自己收掉的 popover': `cover('${WHOLE}', { kind: 'auto' })`,
  '滑鼠按下才收掉的 popover': `(() => { const d = cover('${WHOLE}', { hidden: true }); whenPressed(() => d.hidePopover()); })()`,
  '滑鼠按下才恢復的整頁透明': `(() => { const s = style('html { opacity: 0 !important }'); whenPressed(() => s.remove()); })()`,
  '整頁套灰階，滑鼠按下才收掉 popover': `(() => { style('html { filter: grayscale(1) }'); const d = cover('${WHOLE}', { hidden: true }); whenPressed(() => d.hidePopover()); })()`,
  '滑鼠按下才套灰階、收掉 popover': `(() => { const d = cover('${WHOLE}', { hidden: true }); whenPressed(() => { style('html { filter: grayscale(1) }'); d.hidePopover(); }); })()`,
};

for (const [name, code] of Object.entries(COVERS)) {
  test('安全：蓋住帳號清單，點了不會填：' + name, async () => {
    await seedEntry('right');
    await noAutoFill();
    const page = await open(T + 'harness.html', 1000);
    await page.eval(COVER_HELPERS);
    await openAccountList(page);
    await page.eval('(' + code + ', true)');
    await sleep(400);
    await clickAccountIfShown(page);
    const v = await fieldValues(page);
    check(!v.u && !v.p, '不應該填：' + JSON.stringify(v));
    check(/擋住/.test(await page.toastText()), '應該提示被擋住，實際 ' + (await page.toastText()));
    await closePage(page);
  });
}

test('安全：網頁蓋住清單之後卡住不動，等使用者點了才收掉，不會填', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open(T + 'harness.html', 1000);
  await page.eval(COVER_HELPERS);
  await openAccountList(page);
  const at = await page.shadowCenterOf('test-user@example.test', 'DIV');
  // 卡住時小管家的計時器也停著，看不到中間被蓋過。等蓋住的畫面畫出來才卡住。
  await page.eval(`(requestAnimationFrame(() => setTimeout(() => {
    const d = cover('${WHOLE}', { hidden: true });
    requestAnimationFrame(() => setTimeout(() => {
      const until = performance.now() + 900;
      while (performance.now() < until);
      d.hidePopover();
    }));
  })), true)`);
  await sleep(350);
  await page.clickAt(at.x, at.y);
  await sleep(500);
  const v = await fieldValues(page);
  check(!v.u && !v.p, '不應該填：' + JSON.stringify(v));
  await closePage(page);
});

test('帳號清單：整頁灰階、反白、放大，同網站的 iframe 裡，都照常填', async () => {
  await seedEntry('right');
  await noAutoFill();
  const pages = {
    灰階: `style('html { filter: grayscale(1) }')`,
    反白: `style('html { filter: invert(90%) hue-rotate(180deg) }')`,
    放大: `style('html { zoom: 1.25 }')`,
  };
  for (const [name, code] of Object.entries(pages)) {
    const page = await open(T + 'harness.html', 1000);
    await page.eval(COVER_HELPERS);
    await page.eval('(' + code + ', true)');
    await openAccountList(page);
    await clickAccountIfShown(page);
    const v = await fieldValues(page);
    check(v.p === 'right', name + '應該照常填：' + JSON.stringify(v) + '，提示 ' + (await page.toastText()));
    await closePage(page);
  }

  const page = await open(ORIGIN + '/wrap?src=' + encodeURIComponent(T + 'harness.html'), 1500);
  const inFrame = (expression) => page.eval(`(() => { const f = document.getElementById('f'); const doc = f.contentDocument; return ${expression}; })()`);
  const u = await inFrame(`(() => { const o = f.getBoundingClientRect(); const r = doc.getElementById('u').getBoundingClientRect(); return { x: o.left + f.clientLeft + r.left, y: o.top + f.clientTop + r.bottom }; })()`);
  await page.clickAt(u.x + 30, u.y - 8);
  await sleep(1200);
  // 清單畫在帳號欄正下方，第一個帳號在標題那一行下面
  await page.clickAt(u.x + 30, u.y + 2 + 24 + 16);
  await sleep(400);
  const p = await inFrame(`doc.getElementById('p').value`);
  check(p === 'right', '同網站的 iframe 裡應該照常填：' + p);
  await closePage(page);
});

test('安全：網頁在清單後面加一層蓋上去，清單會移回最上層', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open(T + 'harness.html', 1000);
  await openAccountList(page);
  const moved = await page.eval(`(async () => {
    const d = document.createElement('div');
    d.id = 'cover';
    d.style.cssText = 'pointer-events: none; position: fixed; inset: 0; z-index: 2147483647; background: #fff;';
    document.documentElement.appendChild(d);
    await new Promise((r) => setTimeout(r, 200));
    return document.documentElement.lastElementChild.id !== 'cover';
  })()`);
  check(moved, '小管家的畫面應該移回 html 的最後面');
  await closePage(page);
});

test('安全：網頁裡的程式讀不到也改不了擴充功能的儲存區', async () => {
  await seedEntry('right');
  const page = await open(T + 'harness.html', 1200);
  const inContentScript = async (expression) => {
    const r = await page.send('Runtime.evaluate', { expression, contextId: [...page.extContexts][0], awaitPromise: true, returnByValue: true });
    return r.exceptionDetails ? '例外 ' + r.exceptionDetails.text : r.result.value;
  };
  check((await inContentScript('!!(globalThis.PK && PK.contentLoaded)')) === true, '要在 content.js 的環境裡執行');
  const read = await inContentScript(`chrome.storage.local.get(null).then((all) => '讀到 ' + Object.keys(all), () => '被拒')`);
  const write = await inContentScript(`chrome.storage.local.set({ spike: 1 }).then(() => '寫進去了', () => '被拒')`);
  check(read === '被拒' && write === '被拒', '讀寫都要被拒：' + read + '、' + write);
  check((await inContentScript(`indexedDB.databases().then((list) => list.length)`)) === 0, '看不到擴充功能的 IndexedDB');
  check((await fieldValues(page)).p === 'right', '自動填入照常');
  await closePage(page);
});

// 網頁用瀏覽器內建的找字功能找不找得到。小管家的畫面在 closed shadow DOM 裡，找字照樣會找進去
const pageCanFind = (page, text) => page.eval(`(getSelection().removeAllRanges(), window.find(${JSON.stringify(text)}, false, false, true))`);

// 報讀軟體讀到的名稱
const spokenNames = async (page, role) => {
  const { nodes } = await page.send('Accessibility.getFullAXTree');
  return nodes.filter((n) => !n.ignored && n.role && n.role.value === role).map((n) => (n.name ? n.name.value : ''));
};

test('安全：網頁用找字功能猜不出帳號清單上的帳號，報讀和點選照常', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open(T + 'harness.html', 1000);
  await page.eval(`(document.body.append('page-own-text'), true)`);
  check(await pageCanFind(page, 'page-own-text'), '網頁自己的字要找得到，不然這個測試看不出什麼');
  await openAccountList(page);
  check(!(await pageCanFind(page, 'test-user')), '網頁不能找到清單上的帳號');
  check((await spokenNames(page, 'button')).includes('test-user@example.test'), '報讀軟體要讀得到帳號：' + JSON.stringify(await spokenNames(page, 'button')));
  await page.clickShadow('test-user@example.test', 'DIV');
  check(await until(async () => (await fieldValues(page)).p === 'right', 3000), '點清單上的帳號要照常填');
  await closePage(page);
});

test('安全：清單剛出現就被點，不會填', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open(T + 'harness.html', 1000);
  // 清單畫在帳號欄正下方，第一個帳號在標題那一行下面。先算好位置，focus 之後馬上點
  const r = await page.eval(`(() => { const r = document.getElementById('u').getBoundingClientRect(); return { x: r.left + 30, y: r.bottom + 2 + 24 + 16 }; })()`);
  const started = Date.now();
  await page.eval(`document.getElementById('u').focus()`);
  await sleep(120);
  await page.clickAt(r.x, r.y);
  const elapsed = Date.now() - started;
  await sleep(300);
  const v = await fieldValues(page);
  // 測試機太慢、點下去時已經過了 0.5 秒，這一次就看不出來，不算失敗
  if (elapsed < 450) check(!v.p, '清單剛出現就被點不應該填：' + JSON.stringify(v) + '，經過 ' + elapsed + 'ms');
  else console.log('  （點下去時已經過了 ' + elapsed + 'ms，這一次看不出來）');
  // 同一個位置等一下再點會填，證明上面點的位置是對的
  await page.click('#u');
  await sleep(700);
  await page.clickAt(r.x, r.y);
  await sleep(300);
  check((await fieldValues(page)).p === 'right', '等清單出現一陣子再點同一個位置應該填入');
  await closePage(page);
});

test('安全：網頁自己送的下鍵和 Enter 不會從清單填入', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open(T + 'harness.html', 1000);
  await page.eval(`document.getElementById('u').focus()`);
  check(await listShown(page), '帳號清單應該出現');
  await sleep(700);
  await page.eval(`(() => {
    const u = document.getElementById('u');
    for (const key of ['ArrowDown', 'Enter']) u.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    return true;
  })()`);
  await sleep(300);
  const v = await fieldValues(page);
  check(!v.p, '網頁送的假按鍵不應該填：' + JSON.stringify(v));
  await closePage(page);
});

test('安全：看不見的表單不自動填，淡入的登入框淡入後照常填', async () => {
  await seedEntry('right');
  const result = {};
  for (const mode of ['normal', 'opacity', 'faint', 'offscreen', 'fade']) {
    const page = await open(ORIGIN + '/hidden-login?mode=' + mode, 2800);
    result[mode] = (await fieldValues(page)).p;
    await closePage(page);
  }
  check(result.normal === 'right', '看得見的表單應該填：' + JSON.stringify(result));
  check(result.fade === 'right', '淡入的表單淡入後應該填：' + JSON.stringify(result));
  for (const mode of ['opacity', 'faint', 'offscreen']) check(result[mode] === '', mode + ' 的表單不應該填：' + JSON.stringify(result));
});

test('安全：HTTP 網頁不自動填 HTTPS 存的帳號，從清單選要先確認', async () => {
  await w.eval(`handlers['entries.save']({ entry: { host: '127.0.0.1', origin: 'https://127.0.0.1', username: 'test-user@example.test', password: 'right' } }, ${fromOptions}).then(() => true)`);
  const page = await open(T + 'harness.html', 1500);
  let v = await fieldValues(page);
  check(!v.p, 'HTTP 網頁不應該自動填 HTTPS 的帳號：' + JSON.stringify(v));
  await openAccountList(page);
  await page.clickShadow('test-user@example.test', 'DIV');
  await sleep(300);
  v = await fieldValues(page);
  check(!v.p, '選了帳號還沒確認，不應該填：' + JSON.stringify(v));
  const texts = await page.shadowTexts();
  check(texts.some((x) => /沒有加密/.test(x)), '應該問網頁沒有加密要不要填，實際 ' + JSON.stringify(texts));
  await sleep(600);
  await page.clickShadow('填入', 'DIV');
  await sleep(300);
  v = await fieldValues(page);
  check(v.p === 'right', '確認後應該填入：' + JSON.stringify(v));
  await closePage(page);
});

test('安全：HTTP 存的帳號在 HTTP 網頁照常自動填', async () => {
  await seedEntry('right');
  const page = await open(T + 'harness.html', 1500);
  check((await fieldValues(page)).p === 'right', '應該照常自動填');
  await closePage(page);
});

test('安全：sandbox iframe 裡不自動填，一般的同網站 iframe 照常填', async () => {
  await seedEntry('right');
  const got = {};
  for (const mode of ['plain', 'sandbox']) {
    const page = await open(ORIGIN + '/sandbox-wrap?' + mode, 3000);
    got[mode] = await page.eval(`window.__got && window.__got.p`);
    await closePage(page);
  }
  check(got.plain === 'right', '一般的同網站 iframe 應該照常填：' + JSON.stringify(got));
  check(got.sandbox === '', 'sandbox iframe 不應該填：' + JSON.stringify(got));
});

// 真的打開小視窗，按第一個帳號的「填入」。回傳小視窗有沒有關掉，沒關的話回傳提示的字
async function fillFromPopup() {
  const popup = await openPage(b.cdp, 'about:blank', POPUP_STUB);
  await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
  await popup.click('#list .entry button.primary');
  const closed = await until(() => popup.eval('window.__closed === true'), 2500);
  const text = closed ? '' : await popup.eval(`document.getElementById('toast').textContent`);
  await closePage(popup);
  return closed ? '關掉了' : text;
}

test('小視窗填入：登入框在同網站的 iframe 裡也填得進去，外面只有訂閱欄也一樣', async () => {
  await seedEntry('right');
  await noAutoFill();
  for (const url of [ORIGIN + '/wrap?src=' + encodeURIComponent(T + 'harness.html'), ORIGIN + '/newsletter-wrap']) {
    const page = await open(url, 1500);
    check((await fillFromPopup()) === '關掉了', '填好之後小視窗要關掉：' + url);
    const p = await page.eval(`document.getElementById('f').contentDocument.getElementById('p').value`);
    check(p === 'right', 'iframe 裡的密碼要填好：' + url + ' ' + p);
    await closePage(page);
  }
});

test('小視窗填入：一般的登入頁照常填，沒有登入框就說明', async () => {
  await seedEntry('right');
  await noAutoFill();
  let page = await open(T + 'harness.html', 1000);
  check((await fillFromPopup()) === '關掉了', '填好之後小視窗要關掉');
  check((await fieldValues(page)).p === 'right', '密碼要填好');
  await closePage(page);
  page = await open(ORIGIN + '/back-home', 1000);
  const text = await fillFromPopup();
  check(text === (await w.eval(`PK.i18n.t('cs_fill_no_fields')`)), '沒有登入框要說明：' + text);
  await closePage(page);
});

test('安全：小視窗填入時，別的網站的 iframe 收不到帳密', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open(ORIGIN + '/wrap?src=' + encodeURIComponent('http://localhost:' + PORT + '/test/harness.html'), 1500);
  const frame = await attachFrame(b.cdp, 'localhost');
  const inContentScript = async (expression) => {
    const r = await frame.send('Runtime.evaluate', { expression, contextId: [...frame.extContexts][0], returnByValue: true });
    check(!r.exceptionDetails, 'iframe 的 content.js 環境執行失敗：' + JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  // 模擬那個 iframe 的執行程序被攻破：記下 content.js 收到的每一個訊息，再自己拿代號去領
  await inContentScript(`(() => {
    globalThis.__got = [];
    chrome.runtime.onMessage.addListener((msg) => {
      __got.push(msg);
      if (msg.token) chrome.runtime.sendMessage({ type: 'fill.claim', token: msg.token }, (res) => __got.push(res));
      return false;
    });
    return true;
  })()`);
  const text = await fillFromPopup();
  check(text === (await w.eval(`PK.i18n.t('cs_fill_no_fields')`)), '填不了要說明：' + text);
  const got = JSON.parse(await inContentScript('JSON.stringify(__got)'));
  check(got.some((m) => m.type === 'fillOffer') && got.some((m) => m.ok === false), '要收到代號、領的時候被拒絕，不然這個測試看不出什麼：' + JSON.stringify(got));
  check(!JSON.stringify(got).includes('right') && !JSON.stringify(got).includes('test-user'), '收到的東西裡不能有帳密：' + JSON.stringify(got));
  check((await frame.eval(`document.getElementById('p').value`)) === '', 'iframe 裡不能填');
  await closePage(page);
});

test('安全：跨網站 iframe 裡從清單選帳號要先確認，小視窗的填入不會填進去', async () => {
  await w.eval(`handlers['entries.save']({ entry: { host: 'localhost', origin: 'http://localhost:${PORT}', username: 'test-user@example.test', password: 'right' } }, ${fromOptions}).then(() => true)`);
  const page = await open(ORIGIN + '/wrap?src=' + encodeURIComponent('http://localhost:' + PORT + '/test/harness.html'), 1500);
  const frame = await attachFrame(b.cdp, 'localhost');
  const off = await page.eval(`(() => { const e = document.getElementById('f'); const r = e.getBoundingClientRect(); return { x: r.left + e.clientLeft, y: r.top + e.clientTop }; })()`);
  const clickInFrame = async (text) => {
    const hit = (await frame.shadowNodes()).find((n) => n.name === 'DIV' && n.text.trim() === text);
    check(hit, 'iframe 裡找不到 ' + text);
    const { model } = await frame.send('DOM.getBoxModel', { nodeId: hit.nodeId });
    const q = model.content;
    await page.clickAt(off.x + (q[0] + q[2]) / 2, off.y + (q[1] + q[5]) / 2);
    await sleep(300);
  };
  const frameValues = () => frame.eval(`({ u: document.getElementById('u').value, p: document.getElementById('p').value })`);

  // 小視窗、快捷鍵送的填入，跨網站 iframe 不收
  await w.eval(`(async () => {
    const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(ORIGIN + '/wrap*')} });
    await fillPage(tab, { entry: { username: 'popup-user', password: 'popup-pass' } });
    return true;
  })()`);
  await sleep(600);
  check((await frameValues()).p === '', '跨網站 iframe 不應該收小視窗的填入：' + JSON.stringify(await frameValues()));

  const u = await frame.centerOf('#u');
  await page.clickAt(off.x + u.x, off.y + u.y);
  check(await until(async () => (await frame.shadowTexts()).includes('test-user@example.test'), 4000), 'iframe 裡應該跳帳號清單');
  await sleep(700);
  await clickInFrame('test-user@example.test');
  check(!(await frameValues()).p, '還沒確認不應該填');
  const texts = await frame.shadowTexts();
  check(texts.some((x) => /框進來/.test(x)), '應該問是別的網站框進來的，實際 ' + JSON.stringify(texts));
  await sleep(600);
  await clickInFrame('填入');
  check((await frameValues()).p === 'right', '確認後應該填入：' + JSON.stringify(await frameValues()));
  await closePage(page);
});

test('剪貼簿：時間到清掉小管家複製的密碼，使用者後來複製的不動', async () => {
  await w.eval(`setSettings({ clipboardClearSeconds: 30 }).then(() => true)`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const write = (text) => page.eval(`navigator.clipboard.writeText(${JSON.stringify(text)}).then(() => true)`);
  const read = () => page.eval(`navigator.clipboard.readText()`);

  await write('copied-secret-1');
  await w.eval(`handlers['clipboard.copied']({ text: 'copied-secret-1' }, ${fromOptions}).then(() => true)`);
  check((await w.eval(`chrome.alarms.get('clipboardClear').then((a) => !!a)`)) === true, '應該排好清除的時間');
  await w.eval(`clearClipboardIfOurs().then(() => true)`);
  check((await read()) === '', '時間到應該清掉，實際 ' + JSON.stringify(await read()));

  await write('copied-secret-2');
  await w.eval(`handlers['clipboard.copied']({ text: 'copied-secret-2' }, ${fromOptions}).then(() => true)`);
  await write('something the user copied later');
  await w.eval(`clearClipboardIfOurs().then(() => true)`);
  check((await read()) === 'something the user copied later', '使用者後來複製的不應該清，實際 ' + JSON.stringify(await read()));

  // 選「不清除」時不排時間
  await w.eval(`setSettings({ clipboardClearSeconds: 0 }).then(() => chrome.alarms.clear('clipboardClear'))`);
  await w.eval(`handlers['clipboard.copied']({ text: 'copied-secret-3' }, ${fromOptions}).then(() => true)`);
  check((await w.eval(`chrome.alarms.get('clipboardClear').then((a) => !!a)`)) === false, '不清除時不應該排時間');
  await closePage(page);
});

test('剪貼簿：管理頁選了秒數才要權限，不給就退回不清除', async () => {
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  // e2e 按不到瀏覽器的權限對話框，換成假的，記下要了哪些權限
  await page.eval(`(() => {
    window.__asked = [];
    chrome.permissions.request = async (p) => { window.__asked.push(p.permissions.join(',')); return window.__grant; };
    return true;
  })()`);
  const choose = async (value, grant) => {
    await page.eval(`(() => { window.__grant = ${grant}; const s = document.getElementById('clipClear'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change')); return true; })()`);
    await sleep(500);
    return {
      shown: await page.eval(`document.getElementById('clipClear').value`),
      saved: await w.eval(`getSettings().then((s) => s.clipboardClearSeconds)`),
      asked: await page.eval(`window.__asked.slice()`),
    };
  };
  let r = await choose('30', false);
  check(r.shown === '0' && r.saved === 0, '不給權限要退回不清除：' + JSON.stringify(r));
  check(r.asked.length === 1 && r.asked[0] === 'clipboardRead,clipboardWrite,offscreen', '要剪貼簿和 offscreen 的權限：' + JSON.stringify(r));
  r = await choose('60', true);
  check(r.shown === '60' && r.saved === 60, '給了權限要存 60 秒：' + JSON.stringify(r));
  r = await choose('0', true);
  check(r.saved === 0 && r.asked.length === 2, '選不清除不用再要權限：' + JSON.stringify(r));
  await closePage(page);
});

test('剪貼簿：鎖定時清掉小管家複製的密碼', async () => {
  await w.eval(`setSettings({ clipboardClearSeconds: 120 }).then(() => true)`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#settings', 1200);
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.eval(`navigator.clipboard.writeText('copied-secret-lock').then(() => true)`);
  await w.eval(`handlers['clipboard.copied']({ text: 'copied-secret-lock' }, ${fromOptions}).then(() => true)`);
  // 閒置、Windows 鎖定、按小視窗的鎖定，最後都是叫 setLocked(true)
  await w.eval(`setLocked(true).then(() => true)`);
  // 清除要另外開一個看不到的頁面來做，電腦忙的時候會超過半秒
  check(await until(async () => (await page.eval(`navigator.clipboard.readText()`)) === ''), '鎖定時應該清掉');
  await w.eval(`setLocked(false).then(() => true)`);
  await closePage(page);
});

// ---- 1.21.0：好記的密碼、產生紀錄、健檢、外洩檢查 ----

async function openPopup(waitMs = 1200) {
  const popup = await openPage(b.cdp, 'about:blank', POPUP_STUB);
  await popup.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 760, deviceScaleFactor: 1, mobile: false });
  await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', waitMs);
  return popup;
}

test('產生密碼：小視窗切到好記的密碼，網頁上的「產生強密碼」也照這個模式，用過的記在最近產生的', async () => {
  const target = await open(T + 'signup.html', 1000);
  let popup = await openPopup();
  await popup.click('#genBtn');
  await sleep(400);
  await popup.click('#genModeWords');
  await sleep(500);
  const view = await popup.eval(`({
    value: document.getElementById('genOut').value,
    charsHidden: document.getElementById('genChars').hidden,
    wordsHidden: document.getElementById('genWords').hidden,
    historyHidden: document.getElementById('genHistory').hidden,
  })`);
  check(view.value.split('-').length === 6, '預設 6 個字、用 - 隔開：' + view.value);
  check(view.charsHidden && !view.wordsHidden, '只顯示好記的密碼的選項：' + JSON.stringify(view));
  check(view.historyHidden, '還沒用過，不顯示最近產生的');
  await closePage(popup);

  await b.cdp.send('Target.activateTarget', { targetId: target.targetId });
  await target.send('Page.bringToFront');
  await target.click('#p1');
  check(await listShown(target, '產生強密碼'), '新密碼欄應該有產生強密碼');
  await sleep(700);
  await target.clickShadow('產生強密碼', 'DIV');
  await sleep(500);
  const filled = await target.eval(`document.getElementById('p1').value`);
  check(filled.split('-').length === 6, '網頁上產生的也要是好記的密碼：' + filled);
  const list = await w.eval(`handlers['generated.list']({}, ${fromOptions})`);
  check(list.length === 1 && list[0].password === filled && list[0].host === '127.0.0.1', '網頁上產生的要記下來：' + JSON.stringify(list));

  popup = await openPopup();
  await popup.click('#genBtn');
  await sleep(500);
  const history = await popup.eval(`({
    hidden: document.getElementById('genHistory').hidden,
    count: document.getElementById('genHistoryCount').textContent,
    masked: document.querySelector('#genHistoryList .gen-pw').firstChild.nodeValue,
  })`);
  check(!history.hidden && history.count === '1', '最近產生的要有 1 組：' + JSON.stringify(history));
  check(!history.masked.includes(filled), '密碼要先遮起來');
  await popup.eval(`document.getElementById('genHistory').open = true`);
  await sleep(200);
  await popup.screenshot(path.join(SHOTS, 'popup-passphrase.png'));
  // 改回隨機字元，不影響後面的測試
  await popup.click('#genModeChars');
  await sleep(400);
  await closePage(popup);
  await closePage(target);
});

// 離開欄位 0.15 秒後會收掉清單，馬上點回來的話，新開的清單也會被收掉，所以先等一下
async function openGenerateList(page) {
  await page.eval(`(document.activeElement.blur(), document.getElementById('p1').value = '', true)`);
  await sleep(250);
  await page.click('#p1');
}

// 點新密碼欄、從清單選一項，回傳填進去的密碼和清單上的字
async function generateOn(page, item = '產生強密碼') {
  await openGenerateList(page);
  check(await listShown(page, item), '新密碼欄的清單應該有「' + item + '」');
  const list = (await page.shadowTexts()).join('|');
  await sleep(700);
  await page.clickShadow(item, 'DIV');
  const filled = await until(() => page.eval(`document.getElementById('p1').value`), 4000);
  check(filled && filled === (await page.eval(`document.getElementById('p2').value`)), '新密碼和確認密碼要填一樣的：' + filled);
  return { filled, list, valid: await page.eval(`document.getElementById('p1').checkValidity()`) };
}

const PLAIN_12 = /^[A-Za-z0-9]{12}$/;

test('產生密碼照密碼欄的設定：上限、格式、一定要有的符號，選單寫出限制', async () => {
  const wants = {
    maxlength: [/^.{12}$/, '最多 12 碼'],
    pattern: [/^[A-Za-z0-9]{10}$/, '最多 10 碼，不含特殊符號'],
    needs: [/^(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{15}$/, '最多 15 碼'],
  };
  for (const [mode, [want, hint]] of Object.entries(wants)) {
    const page = await open(ORIGIN + '/limits?mode=' + mode, 800);
    const { filled, list, valid } = await generateOn(page);
    check(want.test(filled), mode + ' 產生的不符合：' + filled);
    check(valid, mode + ' 瀏覽器說不合格式：' + filled);
    check(list.includes('照網站的限制，' + hint), mode + ' 選單要寫出限制：' + list);
    if (mode === 'pattern') await page.screenshot(path.join(SHOTS, 'generate-limits.png'));
    await closePage(page);
  }
});

test('產生密碼：格式寫壞、或檢查起來很慢的網頁，照樣能產生', async () => {
  for (const mode of ['broken', 'slow']) {
    const page = await open(ORIGIN + '/limits?mode=' + mode, 800);
    const { filled } = await generateOn(page);
    check(filled.length >= 16 && filled.length <= 20, mode + ' 要照使用者的選項：' + filled);
    await closePage(page);
  }
});

test('產生密碼照旁邊的文字：帳號欄的說明不算，藏著的錯誤訊息也看', async () => {
  for (const mode of ['near', 'table', 'before', 'placeholder', 'described', 'hidden']) {
    const page = await open(ORIGIN + '/limits?mode=' + mode, 800);
    const { filled, list } = await generateOn(page);
    check(PLAIN_12.test(filled), mode + ' 應該是 12 碼英數字：' + filled);
    check(list.includes('照網站的限制，最多 12 碼，不含特殊符號'), mode + ' 選單要寫出限制：' + list);
    await closePage(page);
  }
});

test('產生密碼：網站送出後才說限制，再產生一次就符合。JS 檢查和後端退回來都可以', async () => {
  for (const mode of ['script', 'server']) {
    const page = await open(ORIGIN + '/limits?mode=' + mode, 800);
    const first = await generateOn(page);
    check(first.filled.length >= 16 && !first.list.includes('照網站的限制'), mode + ' 一開始看不出限制：' + first.list);
    await page.click('#send');
    check(await until(() => safeEval(page, `document.getElementById('err').textContent.includes('6～12 碼')`)), mode + ' 網站要說不符合');
    await sleep(800);
    const second = await generateOn(page);
    check(PLAIN_12.test(second.filled), mode + ' 要照錯誤訊息產生：' + second.filled);
    await page.click('#send');
    check(await until(async () => (await safeUrl(page)).includes('done.html')), mode + ' 這次網站要收：' + second.filled);
    await closePage(page);
  }
});

test('產生密碼：游標進了欄位才出現的說明，選的時候也要照著', async () => {
  const page = await open(ORIGIN + '/limits?mode=focus', 800);
  const { filled, list } = await generateOn(page);
  check(!list.includes('照網站的限制'), '開清單的時候說明還沒出現：' + list);
  check(PLAIN_12.test(filled), '選的時候已經出現了，要照著：' + filled);
  await closePage(page);
});

test('產生密碼：沒寫限制的照使用者的選項，選「產生短一點的」是 12 碼英數字', async () => {
  const page = await open(ORIGIN + '/limits?mode=none', 800);
  const strong = await generateOn(page);
  check(strong.filled.length >= 16 && /[^A-Za-z0-9]/.test(strong.filled), '沒有限制要照選項：' + strong.filled);
  check(strong.list.includes('選項在工具列小視窗') && strong.list.includes('12 碼英數字'), '清單的說明：' + strong.list);
  await page.screenshot(path.join(SHOTS, 'generate-filled.png'));
  const short = await generateOn(page, '產生短一點的');
  check(PLAIN_12.test(short.filled), '短一點的應該是 12 碼英數字：' + short.filled);
  const list = await w.eval(`handlers['generated.list']({}, ${fromOptions})`);
  check(list.length === 2 && list[0].password === short.filled, '兩組都要記在最近產生的：' + JSON.stringify(list));
  await openGenerateList(page);
  await listShown(page, '產生短一點的');
  await page.screenshot(path.join(SHOTS, 'generate-list.png'));
  await closePage(page);
});

// 點密碼欄，回傳清單上的字。有存過帳號，清單一定會出現，才看得出有沒有「產生強密碼」
async function onePasswordList(name) {
  const page = await open(ORIGIN + ONE_PASSWORD[name].route + '?name=' + encodeURIComponent(name), 700);
  await page.click('#p');
  check(await listShown(page), name + '：清單要列出存過的帳號');
  const list = (await page.shadowTexts()).join('|');
  if (/露天|標成新密碼/.test(name)) await page.screenshot(path.join(SHOTS, 'one-password-' + (ONE_PASSWORD[name].signup ? 'signup' : 'login') + '.png'));
  await closePage(page);
  return list;
}

for (const signup of [true, false]) {
  test('產生密碼：只有一個密碼欄的' + (signup ? '註冊頁，清單有「產生強密碼」，也有存過的帳號' : '登入頁，清單只有存過的帳號'), async () => {
    await seedEntry('right');
    await noAutoFill();
    const wrong = [];
    for (const name of Object.keys(ONE_PASSWORD).filter((n) => ONE_PASSWORD[n].signup === signup)) {
      if ((await onePasswordList(name)).includes('產生強密碼') !== signup) wrong.push(name);
    }
    check(!wrong.length, '認錯的：' + wrong.join('、'));
  });
}

test('自動填完按登入：認出是註冊頁就不按，按下去等於替使用者同意條款', async () => {
  await seedEntry('right');
  await w.eval(`handlers['autoSubmit.set']({ host: '127.0.0.1', enabled: true })`);
  const page = await open(ORIGIN + ONE_PASSWORD.Docker.route + '?name=Docker', 500);
  check(await until(() => page.eval(`document.getElementById('p').value === 'right'`)), '自動填入照舊');
  // 這裡要的就是盯著，看小管家有沒有自己按
  await sleep(2000);
  check((await page.eval('window.__sent')) === 0, '不能自己按註冊');
  await closePage(page);
});

test('小視窗的「填入頁面」：密碼比密碼欄的上限長就不填，說明最多幾碼', async () => {
  const page = await open(ORIGIN + '/limits?mode=maxlength', 800);
  const fill = (password) => w.eval(`(async () => {
    const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(ORIGIN + '/limits*')} });
    return fillPage(tab, { generatedPassword: ${JSON.stringify(password)} });
  })()`);
  const long = await fill('Test-Only-13!');
  check(!long.ok && long.error.includes('最多 12 碼'), '太長要說明：' + JSON.stringify(long));
  check((await page.eval(`document.getElementById('p1').value`)) === '', '太長不能填');
  check((await fill('Test-Only12!')).ok, '剛好 12 碼要能填');
  check((await page.eval(`document.getElementById('p2').value`)) === 'Test-Only12!', '確認欄也要填');
  await closePage(page);
});

// 只有一個密碼欄的表單。前面幾個照 2026-12-27 看過的真網站寫。網址也是線索，route 是放在哪個路徑
const oneUser = '<input id="u" name="email" type="email">';
const onePass = (attrs = '') => `<input id="p" name="password" type="password" ${attrs}>`;
const oneForm = (button, attrs) => `<form>${oneUser}${onePass(attrs)}${button}</form>`;
const ONE_PASSWORD = {
  露天: {
    signup: true, route: '/one/page', title: '註冊會員 | 市集',
    body: '<h2>註冊</h2><div><input id="u" name="userphone" placeholder="請輸入您的手機號碼"><input id="p" name="userpass1" type="password" placeholder="請輸入 6 ~ 15 字元的英數組合密碼"><button>註冊並同意</button></div>',
  },
  Docker: {
    signup: true, route: '/one/signup', title: 'Signup | Docker',
    body: `<h1>Create your account</h1><form><label>Email <input name="email" type="email"></label><label>Username <input id="u" name="username"></label><label>Password ${onePass()}</label><button type="button">Show password</button><button>Sign up</button></form>`,
  },
  Zoho: { signup: true, route: '/one/page', title: 'Start free', body: `<form id="signupform">${oneUser}${onePass()}<button>Sign Up for Free</button><button type="button">Google</button></form><a href="#">Sign in</a>` },
  Todoist: {
    signup: true, route: '/one/signup', title: '註冊一個免費的帳戶',
    body: '<h1>註冊</h1>' + oneForm('<button>使用電子郵箱帳號註冊</button>', 'autocomplete="current-password"') + '<p>已經註冊了？<a href="#">登入</a></p>',
  },
  彈出視窗: { signup: true, route: '/one/page', title: '我的商店', body: `<a href="#">登入</a><div role="dialog"><h2>建立帳號</h2>${oneForm('<button>建立帳號</button>')}</div>` },
  按鈕寫繼續: { signup: true, route: '/one/signup', title: '我的商店', body: oneForm('<button>繼續</button>') },
  密碼欄寫建立密碼: { signup: true, route: '/one/page', title: '我的商店', body: `<form>${oneUser}<label>建立密碼 ${onePass()}</label><button>下一步</button></form>` },
  '標了新密碼，旁邊有「登入」分頁': {
    signup: true, route: '/one/page', title: '建立帳號',
    body: oneForm('<button type="button">登入</button><button>下一頁</button><button>使用 Google 登入</button>', 'autocomplete="new-password"'),
  },
  // 設密碼的那一步常常沒有別的欄位，要找的範圍是整頁
  '整頁很多按鈕，最前面有登入': { signup: true, route: '/one/page', title: '我的商店', body: '<nav><button>登入</button>' + '<button>分類</button>'.repeat(60) + `</nav>${onePass()}<button>註冊</button>` },
  按鈕在欄位外面一層: { signup: true, route: '/one/page', title: '我的商店', body: `<div><div>${oneUser}${onePass()}</div><button>立即註冊</button></div>` },
  GitHub: { signup: false, route: '/one/login', title: 'Sign in to GitHub', body: '<h1>Sign in to GitHub</h1>' + oneForm('<button>Sign in</button>') + '<a href="#">Create an account</a>' },
  登入頁標成新密碼: { signup: false, route: '/one/page', title: '內部系統', body: oneForm('<button>登入</button>', 'autocomplete="new-password"') },
  '登入是連結，旁邊有註冊按鈕': { signup: false, route: '/one/login', title: '會員登入', body: oneForm('<a href="#">登入</a> <button>註冊</button>') },
  登入和註冊兩顆按鈕: { signup: false, route: '/one/page', title: '會員專區', body: oneForm('<button>登入</button><button>註冊</button>') },
  有忘記密碼: { signup: false, route: '/one/page', title: '註冊會員專區', body: oneForm('<button>確定</button><a href="#">忘記密碼？</a>') },
  會議密碼: { signup: false, route: '/one/page', title: '加入會議', body: '<h1>加入會議</h1><form><input id="u" name="name"><input id="p" name="passcode" type="password"><button>加入</button></form>' },
  再確認一次密碼: { signup: false, route: '/one/page', title: '帳號設定', body: `<h1>確認密碼</h1><form>${onePass()}<button>確認</button></form>` },
  按鈕看不出來: { signup: false, route: '/one/page', title: '內部系統', body: oneForm('<button>送出</button>') },
};

// 健檢的標籤在帳號清單上方，點了清單只列有那個問題的帳號；問題寫在右邊詳細資料的最上面
const healthChips = (page) => page.eval(`Array.from(document.querySelectorAll('#healthChips .chip-btn')).map((x) => x.textContent)`);
const listedHosts = (page) => page.eval(`Array.from(document.querySelectorAll('#rows .entry-row .host')).map((x) => x.textContent)`);
const detailIssues = (page) => page.eval(`Array.from(document.querySelectorAll('#detailPane .issue')).map((x) => x.innerText.replace(/\\s+/g, ' '))`);
const clickChip = (page, text) => page.eval(`Array.from(document.querySelectorAll('#healthChips .chip-btn')).find((x) => x.textContent.includes(${JSON.stringify(text)})).click()`);

test('健檢：列出還在用 HTTP 的網址和只差 www 的重複項目，點標籤只列那些帳號，HTTP 可以忽略、再恢復', async () => {
  await w.eval(`(async () => {
    const save = (entry) => handlers['entries.save']({ entry }, ${fromOptions});
    await save({ url: 'https://www.dup.example', username: 'u', password: 'Same-pass-123' });
    await save({ url: 'https://dup.example', username: 'u', password: 'Same-pass-123' });
    await save({ url: 'http://intranet.example', username: 'admin', password: 'Intranet-pass-456' });
    return true;
  })()`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#passwords', 1500);
  let chips = await healthChips(page);
  check(chips.includes('還在用 HTTP 1 筆') && chips.includes('重複的項目 1 組') && chips.includes('重複使用 1 組'), '標籤要列出三種問題：' + JSON.stringify(chips));

  await clickChip(page, '還在用 HTTP');
  await sleep(200);
  check(sameList(await listedHosts(page), ['intranet.example']), '點 HTTP 標籤，清單只列那一筆：' + JSON.stringify(await listedHosts(page)));
  let issues = await detailIssues(page);
  check(issues.some((x) => x.includes('還在用 HTTP')), '右邊要寫出問題：' + JSON.stringify(issues));
  check(await page.eval(`document.querySelector('#healthChips [aria-pressed="true"]').textContent.includes('HTTP')`), '選到的標籤要標出來');

  await clickChip(page, '重複的項目');
  await sleep(200);
  const dupHosts = await listedHosts(page);
  check(dupHosts.length === 2 && dupHosts.includes('dup.example') && dupHosts.includes('www.dup.example'), '重複的兩筆都要列：' + JSON.stringify(dupHosts));
  issues = await detailIssues(page);
  check(issues.some((x) => x.includes('重複的項目') && x.includes('dup.example')), '右邊要寫跟哪一筆重複：' + JSON.stringify(issues));
  await page.screenshot(path.join(SHOTS, 'options-health.png'));

  await clickChip(page, '還在用 HTTP');
  await sleep(200);
  await page.eval(`Array.from(document.querySelectorAll('#detailPane .issue button')).find((x) => x.textContent === '忽略').click()`);
  await sleep(500);
  chips = await healthChips(page);
  check(!chips.some((x) => x.includes('HTTP')), '忽略後不再列 HTTP：' + JSON.stringify(chips));
  check((await page.eval(`document.getElementById('healthChips').textContent`)).includes('已忽略 1 筆'), '要寫忽略了幾筆');
  check((await listedHosts(page)).length === 3, '篩選的問題沒了，清單要回到全部');
  await page.eval(`Array.from(document.querySelectorAll('#healthChips button')).find((x) => x.textContent === '全部恢復').click()`);
  await sleep(500);
  check((await healthChips(page)).includes('還在用 HTTP 1 筆'), '恢復後要再列出來');
  await closePage(page);
});

test('健檢：很多人用的密碼、單字加數字、連續的字、帳號加幾個字都算太弱，每筆寫出原因', async () => {
  const weak = [
    ['common.example', 'someone', 'a1b2c3d4', '太弱：很多人用的密碼'],
    ['name.example', 'wendell', 'wendell0101', '太弱：帳號或網站名稱，只多加幾個字'],
    ['pattern.example', 'someone', 'Zx!123456', '太弱：幾乎都是連續、重複的字或日期'],
    ['short.example', 'someone', 'Ab1!', '太弱：只有 4 個字'],
    ['word.example', 'someone', 'Taiwan2024', '太弱：常見的單字，只加了數字或符號'],
  ];
  await w.eval(`(async () => {
    const save = (host, username, password) => handlers['entries.save']({ entry: { url: 'https://' + host, username, password } }, ${fromOptions});
    for (const [host, username, password] of ${JSON.stringify(weak)}) await save(host, username, password);
    await save('strong.example', 'someone', 'Kx8#mQ2zTb7');
    return true;
  })()`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#passwords', 1500);
  check((await healthChips(page)).includes('太弱 5 筆'), '5 筆太弱，夠強的不算：' + JSON.stringify(await healthChips(page)));
  await clickChip(page, '太弱');
  await sleep(200);
  check(sameList(await listedHosts(page), weak.map(([host]) => host)), '只列太弱的：' + JSON.stringify(await listedHosts(page)));
  for (const [i, [host, , , reason]] of weak.entries()) {
    await page.eval(`document.querySelectorAll('#rows .entry-open')[${i}].click()`);
    await sleep(200);
    const issues = await detailIssues(page);
    check(issues.includes(reason), host + ' 要寫「' + reason + '」：' + JSON.stringify(issues));
  }
  await page.screenshot(path.join(SHOTS, 'options-weak.png'));
  await closePage(page);
});

// localhost 跟 127.0.0.1 連到同一台假伺服器，但不是放行的網址，被擋的話伺服器收不到
test('連線限制：背景程式和管理頁只連得到放行的網址，用圖片也連不出去', async () => {
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#about', 1500);
  const other = 'http://localhost:' + PORT + '/test/done.html?';
  hits.length = 0;
  for (const [name, target] of [['background', w], ['options', page]]) {
    check(await target.eval(`fetch('${T}done.html?ok-${name}').then((r) => r.ok)`), name + '：放行的要連得到');
    check((await target.eval(`fetch('${other}fetch-${name}').then(() => 'connected', () => 'blocked')`)) === 'blocked', name + '：沒放行的要擋掉');
  }
  const image = await page.eval(`new Promise((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => resolve(true);
    img.src = '${other}image';
  })`);
  check(image, '圖片要有結果');
  check(hitCount('?ok-') === 2 && hitCount('?fetch-') === 0 && hitCount('?image') === 0, '伺服器只收到放行的：' + JSON.stringify(hits));
  await closePage(page);
});

test('外洩檢查：打開管理頁不連，按了才連，只送雜湊值前 5 碼，結果列在健檢裡', async () => {
  await seedEntry('right');
  await w.eval(`useBreachApi(${JSON.stringify(ORIGIN + '/fake-hibp?p=')})`);
  try {
    hits.length = 0;
    const page = await open('chrome-extension://' + extId + '/src/options/options.html#passwords', 1500);
    check(hitCount('/fake-hibp') === 0, '打開管理頁不能連');
    await page.click('#breachCheck');
    const done = await until(async () => (await healthChips(page)).includes('外洩 1 筆'), 6000);
    check(done, '標籤要寫外洩 1 筆：' + JSON.stringify(await healthChips(page)));
    const asked = hits.filter((h) => h.startsWith('/fake-hibp'));
    check(asked.length === 1 && asked[0] === '/fake-hibp?p=' + RIGHT_SHA1.slice(0, 5), '只送前 5 碼：' + JSON.stringify(asked));
    check(sameList(await listedHosts(page), ['127.0.0.1']), '有外洩時清單只列外洩的帳號');
    const issues = await detailIssues(page);
    check(issues.some((x) => x.includes('在外洩名單出現過 42 次')), '要列出外洩次數：' + JSON.stringify(issues));
    await page.screenshot(path.join(SHOTS, 'options-breach.png'));
    await closePage(page);
  } finally {
    await w.eval(`useBreachApi('')`);
  }
});

// ---- 1.22.0：色系、管理頁兩欄、儲存橫條、帳號欄位的小鎖頭 ----

const classOf = (node) => {
  const i = node.attrs.indexOf('class');
  return i >= 0 ? node.attrs[i + 1].split(' ') : [];
};

// 小管家畫在網頁上的某一塊，實際的底色。closed shadow DOM 網頁的程式讀不到，用 CDP 讀
async function shadowBackground(page, className) {
  const hit = (await page.shadowNodes()).find((n) => classOf(n).includes(className));
  if (!hit) return '';
  await page.send('CSS.enable').catch(() => {
    // 已經開過就會丟錯，不用理
  });
  const { computedStyle } = await page.send('CSS.getComputedStyleForNode', { nodeId: hit.nodeId });
  return (computedStyle.find((p) => p.name === 'background-color') || {}).value || '';
}

const themeOf = (page) => page.eval(`document.documentElement.dataset.theme`);

async function pickTheme(page, choice) {
  await page.click('#themeButton');
  await sleep(250);
  await page.click(`#themeMenu [data-theme-choice="${choice}"]`);
  await sleep(500);
}

test('色系：管理頁選深色，各畫面和網頁上的清單一起換，選回跟著系統就照系統的深淺色', async () => {
  await seedEntry('right');
  const target = await open(T + 'harness.html', 800);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html', 1200);
  try {
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await sleep(200);
    check((await themeOf(page)) === 'teal', '預設跟著系統，淺色模式用青綠：' + (await themeOf(page)));
    await page.click('#themeButton');
    await sleep(250);
    check(await page.eval(`!document.getElementById('themeMenu').hidden`), '按「色系」要打開選單');
    check((await page.eval(`document.querySelector('#themeMenu [aria-checked="true"]').dataset.themeChoice`)) === 'system', '預設勾跟著系統');
    await page.screenshot(path.join(SHOTS, 'theme-menu.png'));
    await page.press('Escape', 'Escape', 27);
    await sleep(200);
    check(await page.eval(`document.getElementById('themeMenu').hidden && document.activeElement.id === 'themeButton'`), 'Esc 要關掉選單、回到按鈕');

    await pickTheme(page, 'dark');
    check((await themeOf(page)) === 'dark', '選深色，管理頁馬上換');
    check((await w.eval(`chrome.storage.local.get('uiTheme').then((r) => r.uiTheme)`)) === 'dark', '要存起來');
    check((await page.eval(`localStorage.getItem('pk.uiTheme')`)) === 'dark', '下次打開畫面要先用的那份也要存');
    await page.screenshot(path.join(SHOTS, 'theme-dark-options.png'));

    const popup = await openPopup();
    check((await themeOf(popup)) === 'dark', '小視窗打開就是深色');
    await popup.screenshot(path.join(SHOTS, 'theme-dark-popup.png'));
    await closePage(popup);
    const unlock = await open('chrome-extension://' + extId + '/src/unlock/unlock.html', 800);
    check((await themeOf(unlock)) === 'dark', '解鎖視窗打開就是深色');
    await closePage(unlock);

    await b.cdp.send('Target.activateTarget', { targetId: target.targetId });
    await target.send('Page.bringToFront');
    await target.click('#u');
    check(await listShown(target), '帳號清單應該出現');
    const dark = await shadowBackground(target, 'dropdown');
    check(dark === 'rgb(22, 27, 34)', '開著的網頁不用重新整理，清單就是深色：' + dark);
    await target.screenshot(path.join(SHOTS, 'theme-dark-inpage.png'));
    await target.press('Escape', 'Escape', 27);

    // 背景分頁不更新畫面，系統深淺色的變更要等分頁回到前面才收得到
    await b.cdp.send('Target.activateTarget', { targetId: page.targetId });
    await page.send('Page.bringToFront');
    await pickTheme(page, 'white');
    check((await themeOf(page)) === 'white', '選白色');
    await pickTheme(page, 'system');
    check((await themeOf(page)) === 'teal', '選回跟著系統，淺色模式用青綠');
    check((await w.eval(`chrome.storage.local.get('uiTheme').then((r) => r.uiTheme)`)) === undefined, '跟著系統時不存');
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await sleep(300);
    check((await themeOf(page)) === 'dark', '系統換成深色模式，畫面跟著換成深色');
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await sleep(300);
    check((await themeOf(page)) === 'teal', '系統換回淺色模式，畫面跟著換成青綠');
  } finally {
    await w.eval(`chrome.storage.local.remove('uiTheme').then(() => true)`);
    await safeEval(page, `(localStorage.removeItem('pk.uiTheme'), true)`);
    await closePage(page);
    await closePage(target);
  }
});

test('管理頁：密碼分頁左邊清單、右邊詳細資料，開關跟各網站的設定一樣，窄的視窗一次只顯示一邊', async () => {
  await w.eval(`(async () => {
    const save = (entry) => handlers['entries.save']({ entry }, ${fromOptions});
    await save({ url: 'https://a.example', username: 'alpha', password: 'Alpha-pass-123' });
    await save({ url: 'https://b.example', username: 'beta', password: 'Beta-pass-456', note: '測試用的備註' });
    return true;
  })()`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#passwords', 1500);
  const view = () =>
    page.eval(`({
      title: (document.querySelector('#detailPane h2') || {}).textContent,
      current: (document.querySelector('.entry-row.current .host') || {}).textContent,
      list: document.querySelector('.list-pane').checkVisibility(),
      detail: document.getElementById('detailPane').checkVisibility(),
      back: !!document.querySelector('#detailPane .back') && document.querySelector('#detailPane .back').checkVisibility(),
    })`);
  let v = await view();
  check(v.list && v.detail && !v.back && v.title === 'a.example' && v.current === 'a.example', '寬的視窗兩邊都顯示，右邊先顯示第一筆：' + JSON.stringify(v));

  await page.eval(`document.querySelectorAll('.entry-open')[1].click()`);
  await sleep(200);
  v = await view();
  check(v.title === 'b.example' && v.current === 'b.example', '點清單的帳號，右邊換成那一筆：' + JSON.stringify(v));
  check((await page.eval(`document.querySelector('#detailPane .value.note').textContent`)) === '測試用的備註', '備註要顯示');
  const masked = () => page.eval(`document.querySelector('#detailPane .value.mono').textContent`);
  check((await masked()) === '••••••••', '密碼先遮起來');
  await page.eval(`Array.from(document.querySelectorAll('#detailPane .field button')).find((x) => x.textContent === '顯示').click()`);
  check((await masked()) === 'Beta-pass-456', '按顯示才看得到');

  await page.eval(`document.querySelector('#detailPane input.switch').click()`);
  const off = await until(() => w.eval(`getSettings().then((s) => s.noAutoFillHosts.includes('b.example'))`), 3000);
  check(off, '關掉右邊的「自動填入」，這個網站就不自動填');
  await page.eval(`showTab('settings')`);
  const row = await page.eval(`Array.from(document.querySelectorAll('#siteRows tr')).find((tr) => tr.cells[0].textContent === 'b.example').cells[2].querySelector('input').checked`);
  check(row === false, '設定分頁各網站的表也要跟著關掉');
  await page.eval(`showTab('passwords')`);

  await page.send('Emulation.setDeviceMetricsOverride', { width: 700, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  v = await view();
  check(!v.list && v.detail && v.back, '窄的視窗正在看詳細資料時，只顯示詳細資料：' + JSON.stringify(v));
  await page.screenshot(path.join(SHOTS, 'options-narrow-detail.png'));
  await page.click('#detailPane .back');
  await sleep(200);
  v = await view();
  check(v.list && !v.detail, '按「回到清單」換回清單：' + JSON.stringify(v));
  check((await page.eval(`document.activeElement.closest('.entry-row.current') !== null`)), '回到清單時焦點在剛剛看的那一筆');
  await closePage(page);
});

test('儲存橫條：在畫面上方，按「修改內容」可以改帳號再存，展開後馬上按儲存不算', async () => {
  const page = await open(T + 'harness.html', 800);
  await page.click('#u');
  await page.eval(`(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const [id, v] of [['u', 'typed-user'], ['p', 'typed-pass']]) {
      const el = document.getElementById(id);
      set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);
  await page.click('button[type=submit]');
  check(await until(async () => (await page.shadowTexts()).some((t) => /要儲存這組密碼嗎/.test(t)), 5000), '應該跳儲存提示');
  const bar = (await page.shadowNodes()).find((n) => classOf(n).includes('bar'));
  check(bar, '儲存提示要是橫條');
  const { model } = await page.send('DOM.getBoxModel', { nodeId: bar.nodeId });
  const width = await page.eval('innerWidth');
  const center = (model.border[0] + model.border[2]) / 2;
  check(Math.abs(center - width / 2) < 2 && model.border[1] < 40, '橫條要在畫面上方正中間：' + JSON.stringify(model.border));
  const form = (await page.shadowNodes()).find((n) => classOf(n).includes('bar-form'));
  check(form && form.attrs.includes('hidden'), '帳號密碼欄位先收起來');
  await sleep(700);
  // 先找好「儲存」在哪裡。展開之後才找，電腦忙的時候會超過半秒，就不算馬上按了
  const save = await page.shadowCenterOf('儲存');
  await page.clickShadow('修改內容');
  await page.clickAt(save.x, save.y);
  await sleep(400);
  const after = await page.shadowCenterOf('儲存');
  check(after.x === save.x && after.y === save.y, '展開後「儲存」要在原來的位置，剛才那一下才真的按到：' + JSON.stringify([save, after]));
  check((await w.eval(`loadEntries().then((e) => e.length)`)) === 0, '展開後馬上按儲存不算');
  // 橫條在 closed shadow DOM 裡，網頁的程式碰不到，用 CDP 直接改帳號欄位的值
  const userBox = (await page.shadowNodes()).find((n) => n.name === 'INPUT' && n.attrs[n.attrs.indexOf('type') + 1] === 'text');
  check(userBox, '展開後要有帳號欄位');
  const { object } = await page.send('DOM.resolveNode', { nodeId: userBox.nodeId });
  await page.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function () { this.value = "edited-user"; }' });
  await page.screenshot(path.join(SHOTS, 'save-bar-edit.png'));
  await sleep(600);
  await page.clickShadow('儲存');
  const saved = await until(() => w.eval(`loadEntries().then((e) => e.map((x) => x.username).join())`), 4000);
  check(saved === 'edited-user', '存的要是改過的帳號：' + saved);
  await closePage(page);
});

test('帳號欄位的小鎖頭：游標在帳號欄位時出現，點下去落在欄位上，換到密碼欄就收掉', async () => {
  await seedEntry('right');
  const page = await open(T + 'harness.html', 800);
  await page.click('#u');
  check(await listShown(page), '帳號清單應該出現');
  const icon = (await page.shadowNodes()).find((n) => classOf(n).includes('field-icon'));
  check(icon, '帳號欄位要有小鎖頭');
  const { model } = await page.send('DOM.getBoxModel', { nodeId: icon.nodeId });
  const x = (model.border[0] + model.border[2]) / 2;
  const y = (model.border[1] + model.border[5]) / 2;
  const field = await page.eval(`(() => { const r = document.getElementById('u').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`);
  check(x > field.left && x < field.right && y > field.top && y < field.bottom, '小鎖頭要在欄位裡面：' + JSON.stringify({ x, y, field }));
  check((await page.eval(`document.elementFromPoint(${x}, ${y}).id`)) === 'u', '點小鎖頭的位置要點到欄位本身');
  await page.click('#p');
  await sleep(300);
  check(!(await page.shadowNodes()).some((n) => classOf(n).includes('field-icon')), '換到密碼欄，小鎖頭要收掉');
  await closePage(page);
});

// ---- 1.22.0 第二輪：其他分頁、關於、備註 ----

test('備份：最上面的狀態卡片照實際狀態換顏色和文字', async () => {
  await seedEntry('right');
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#backup', 1200);
  const hero = () =>
    page.eval(`({
      cls: document.getElementById('backupHero').className,
      title: document.getElementById('backupHeroTitle').textContent,
      count: document.getElementById('backupStatCount').textContent,
      next: document.getElementById('backupStatNext').textContent,
    })`);
  let h = await hero();
  check(h.cls.includes('warn') && h.title === '還沒備份過' && h.count === '1' && h.next === '沒打開', '沒備份過要是黃色：' + JSON.stringify(h));
  await w.eval('setSettings({ lastBackupAt: Date.now() })');
  await page.eval('renderBackup()');
  await sleep(300);
  h = await hero();
  check(h.cls.includes('ok') && h.title === '上次備份是今天', '剛備份過要是綠色：' + JSON.stringify(h));
  await closePage(page);
});

test('回收桶：剩 3 天以內用黃色標籤，空的時候寫會放幾天', async () => {
  await seedEntry('right');
  await w.eval(`(async () => {
    const [e] = await loadEntries();
    await handlers['entries.delete']({ id: e.id });
    await modifyVault((v) => {
      v.trash[0].deletedAt = Date.now() - 29 * DAY_MS;
    });
    return true;
  })()`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#trash', 1200);
  const tag = await page.eval(`(() => { const t = document.querySelector('#trashList .tag'); return { text: t.textContent, warn: t.classList.contains('warn') }; })()`);
  check(tag.text === '明天清掉' && tag.warn, '剩 1 天要寫明天清掉、用黃色：' + JSON.stringify(tag));
  check((await page.eval(`document.getElementById('trashTotal').textContent`)) === '1 筆', '標題旁邊要寫幾筆');
  await page.screenshot(path.join(SHOTS, 'trash-rows.png'));
  await w.eval(`handlers['trash.purgeAll']()`);
  // 網址一樣時 goto 不會重新整理，要明講重新載入
  await page.send('Page.reload');
  await sleep(1200);
  const empty = await page.eval(`({ shown: document.getElementById('trashEmpty').checkVisibility(), card: document.getElementById('trashCard').checkVisibility(), sub: document.getElementById('trashEmptySub').textContent })`);
  check(empty.shown && !empty.card && empty.sub.includes('30 天'), '空的時候要顯示空的樣子：' + JSON.stringify(empty));
  await closePage(page);
});

test('說明：九張卡片，快捷鍵照瀏覽器實際的設定，常見問題點了展開', async () => {
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#help', 1500);
  const view = await page.eval(`(async () => {
    const cmd = (await chrome.commands.getAll()).find((c) => c.name === 'fill-login');
    return {
      tiles: document.querySelectorAll('#helpCards .tile').length,
      keys: document.querySelector('#helpCards .keys').textContent,
      shortcut: cmd.shortcut,
      faq: document.querySelectorAll('#faqList details').length,
      open: document.querySelectorAll('#faqList details[open]').length,
    };
  })()`);
  check(view.tiles === 9, '要有九張卡片：' + view.tiles);
  check(view.shortcut ? view.keys === view.shortcut.replace(/\+/g, '') : view.keys === '沒有設定快捷鍵', '快捷鍵要照實際的設定：' + JSON.stringify(view));
  check(view.faq === 5 && view.open === 0, '常見問題五題，預設收著：' + JSON.stringify(view));
  await page.eval(`document.querySelector('#faqList summary').scrollIntoView({ block: 'center' })`);
  await page.click('#faqList summary');
  await sleep(200);
  check(await page.eval(`document.querySelector('#faqList details').open`), '點題目要展開');
  await closePage(page);
});

test('版本：歷程預設只列最近 3 版，按了才展開全部', async () => {
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#versions', 1200);
  const count = () => page.eval(`document.querySelectorAll('#versionList .ver').length`);
  check((await count()) === 3, '預設只列 3 版：' + (await count()));
  check(await page.eval(`document.querySelector('#versionList .ver').classList.contains('current')`), '目前版本要標出來');
  const total = await page.eval('PK.changelog.length');
  await page.eval(`document.getElementById('versionMore').scrollIntoView({ block: 'center' })`);
  await page.click('#versionMore');
  await sleep(200);
  check((await count()) === total, '按了要列全部 ' + total + ' 版：' + (await count()));
  await closePage(page);
});

test('關於：版本、資料在哪、連結都對得上，權限照實際的狀態列', async () => {
  await seedEntry('right');
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#about', 1500);
  const view = await page.eval(`(() => ({
    badges: Array.from(document.querySelectorAll('#aboutBadges span')).map((x) => x.textContent),
    facts: Array.from(document.querySelectorAll('#aboutFacts .tile')).map((x) => x.innerText.replace(/\\s+/g, ' ')),
    links: Array.from(document.querySelectorAll('#aboutSource, #aboutIssues, #aboutLinks a')).map((a) => [a.href, a.target, a.rel]),
    perms: Array.from(document.querySelectorAll('#aboutPerms .perm-row')).map((r) => [r.querySelector('code').textContent, r.lastElementChild.textContent]),
    credits: Array.from(document.querySelectorAll('#aboutCredits .credit')).map((x) => x.innerText.replace(/\\s+/g, ' ')),
  }))()`);
  const version = await w.eval('chrome.runtime.getManifest().version');
  check(view.badges.includes('v' + version), '要寫目前版本：' + JSON.stringify(view.badges));
  check(view.facts.length === 3 && view.facts[0].includes('帳號 1 個'), '存在哪裡要寫帳號數：' + JSON.stringify(view.facts));
  check(view.facts[1].includes('關閉'), '保護方式要寫目前的方式：' + view.facts[1]);
  const repo = 'https://github.com/Mukula1221/PasswordKeeperExtension';
  check(view.links.length === 8 && view.links.every(([href, target, rel]) => href.startsWith(repo) && target === '_blank' && rel === 'noopener'), '連結都要指向 GitHub 的專案、開新分頁：' + JSON.stringify(view.links));
  const storage = view.perms.find(([code]) => code === 'storage');
  check(storage && storage[1] === '一直有', '必要的權限要寫一直有：' + JSON.stringify(view.perms));
  check(view.perms.every(([, state]) => ['一直有', '已允許', '沒用到'].includes(state)), '每個權限都要有狀態：' + JSON.stringify(view.perms));
  const lists = view.credits.findIndex((text) => /^常見密碼清單 密碼健檢用，\d{4}-\d\d-\d\d 整理，共 [\d,]{7,} 筆/.test(text));
  check(lists >= 0, '要寫常見密碼清單的日期和筆數：' + JSON.stringify(view.credits));
  const sources = view.credits.slice(lists + 1).map((text) => text.split(' ')[0]);
  check(sameList(sources, ['NCSC', 'SecLists', 'Pwdb', 'Chinese-Common-Password-List']), '要列四份清單的來源：' + JSON.stringify(view.credits));
  await page.screenshot(path.join(SHOTS, 'about.png'));
  await page.eval(`document.getElementById('aboutCredits').scrollIntoView()`);
  await sleep(200);
  await page.screenshot(path.join(SHOTS, 'about-credits.png'));
  await page.eval(`Array.from(document.querySelectorAll('#aboutFacts button')).find((b) => b.textContent.startsWith('改保護方式')).click()`);
  await sleep(500);
  check(await page.eval(`location.hash === '#settings' && document.getElementById('lockBlock').open`), '改保護方式要到設定分頁、打開工具鎖定');
  await closePage(page);
});

test('密碼分頁的備註：沒寫時也看得到，原地寫完存起來，舊密碼不會多一筆，Esc 放棄', async () => {
  await seedEntry('right');
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#passwords', 1500);
  const note = () =>
    page.eval(`(() => {
      const row = Array.from(document.querySelectorAll('#detailPane .field')).find((f) => f.querySelector('.label').textContent === '備註');
      if (!row) return null;
      const value = row.querySelector('.value');
      const button = row.querySelector('button');
      return { text: value ? value.textContent : '', button: button ? button.textContent : '' };
    })()`);
  let n = await note();
  check(n && n.text === '沒有備註' && n.button === '寫備註', '沒寫備註也要看得到那一列：' + JSON.stringify(n));
  const clickNoteButton = (text) => page.eval(`Array.from(document.querySelectorAll('#detailPane .field button')).find((x) => x.textContent === ${JSON.stringify(text)}).click()`);
  await clickNoteButton('寫備註');
  await sleep(200);
  await page.eval(`document.querySelector('#detailPane textarea').value = '公司 VPN 用的帳號'`);
  await page.eval(`Array.from(document.querySelectorAll('#detailPane .note-edit button')).find((x) => x.textContent === '儲存').click()`);
  const saved = await until(() => w.eval(`loadEntries().then(([e]) => e.note === '公司 VPN 用的帳號' && e.history.length === 0)`), 4000);
  check(saved, '備註要存起來，舊密碼不能多一筆');
  await sleep(500);
  n = await note();
  check(n && n.text === '公司 VPN 用的帳號' && n.button === '修改', '存完要顯示備註：' + JSON.stringify(n));
  await clickNoteButton('修改');
  await sleep(200);
  await page.eval(`document.querySelector('#detailPane textarea').value = '不要存這段'`);
  await page.press('Escape', 'Escape', 27);
  await sleep(300);
  n = await note();
  check(n && n.text === '公司 VPN 用的帳號', '按 Esc 要放棄：' + JSON.stringify(n));
  await closePage(page);
});

// ---- 被截成「…」的字：滑鼠移上去看得到全文 ----

// 小視窗用分頁開，「目前的分頁」換成指定網址的假分頁
async function popupOn(url) {
  const popup = await openPage(b.cdp, 'about:blank', `{
    const q = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (info) => (info && info.active && info.currentWindow ? [{ id: -1, url: ${JSON.stringify(url)}, incognito: false }] : q(info));
    window.close = () => {};
  }`);
  await popup.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 620, deviceScaleFactor: 1, mobile: false });
  await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
  return popup;
}

// 滑鼠移到文字開頭是 startsWith 的那個元素正中間，回傳說明框
async function hoverText(page, selector, startsWith = '') {
  const c = await page.eval(`(() => {
    const e = Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find((n) => n.textContent.startsWith(${JSON.stringify(startsWith)}));
    if (!e) return null;
    e.scrollIntoView({ block: 'center' });
    const r = e.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, cut: e.scrollWidth > e.clientWidth, hit: hit ? hit.tagName + '.' + hit.className : null, inside: e.contains(hit) };
  })()`);
  if (!c) throw new Error('找不到 ' + selector + ' ' + startsWith);
  // 沒跳說明框時，失敗訊息附上滑鼠底下是什麼、字有沒有被截掉
  hoverText.last = c;
  // 先移到角落再移過去，跟真人一樣從外面移進來。畫面變動時，滑鼠可能早就停在那個元素上，只在裡面移動不會再有 mouseover。
  await page.moveTo(1, 1);
  await page.moveTo(c.x, c.y);
  await sleep(50);
  return tipBox(page);
}

const saveEntry = (host, username) =>
  w.eval(`handlers['entries.save']({ entry: { host: ${JSON.stringify(host)}, origin: ${JSON.stringify('http://' + host + ':' + PORT)}, username: ${JSON.stringify(username)}, password: 'right' } }, ${fromOptions}).then(() => true)`);

const LONG_HOST = 'sign-in.accounts.a-very-long-subdomain-for-testing.example.com';
const LONG_USER = 'a-very-long-username-for-checking-truncation@an-example-company-with-a-long-domain.test';

test('小視窗的網站標籤：不能用的頁面整句說明都看得到；網站名稱太長只截網站名稱，滑鼠移上去看得到全文', async () => {
  const chip = (popup) =>
    popup.eval(`(() => {
      const text = document.getElementById('site');
      const count = document.getElementById('count');
      const chipBox = text.parentElement.getBoundingClientRect();
      const countBox = count.getBoundingClientRect();
      return {
        text: text.textContent,
        cut: text.scrollWidth > text.clientWidth,
        count: count.textContent,
        countOneLine: countBox.height < parseFloat(getComputedStyle(count).fontSize) * 2,
        apart: chipBox.right <= countBox.left,
      };
    })()`);

  let popup = await popupOn('edge://extensions/');
  let c = await chip(popup);
  const msg = '這個頁面不能用，只支援 http 和 https 的網頁';
  check(c.text === msg && !c.cut, '不能用的頁面要整句顯示，不能截成「…」：' + JSON.stringify(c));
  const shown = await hoverText(popup, '#site');
  check(!shown, '整句看得到，滑鼠移上去不用再跳說明：' + JSON.stringify(shown));
  await popup.screenshot(path.join(SHOTS, 'popup-unsupported.png'));
  await closePage(popup);

  await seedEntry('right', LONG_HOST);
  popup = await popupOn('http://' + LONG_HOST + ':' + PORT + '/login');
  c = await chip(popup);
  check(c.text === LONG_HOST && c.cut && c.count === '1 組帳號' && c.countOneLine && c.apart, '網站名稱太長時只截網站名稱，帳號數維持一行：' + JSON.stringify(c));
  const box = await hoverText(popup, '#site');
  check(box && box.text === LONG_HOST, '滑鼠移上去要馬上顯示完整網站名稱：' + JSON.stringify(box));
  await popup.screenshot(path.join(SHOTS, 'popup-long-host.png'));
  await closePage(popup);
});

test('小視窗：帳號名稱、按了顯示的最近產生密碼被截成「…」時，滑鼠移上去看得到全文，移開就清掉', async () => {
  await saveEntry('127.0.0.1', LONG_USER);
  await saveEntry('127.0.0.1', 'bob');
  const longPw = 'Correct-Horse-Battery-Staple-Orbit-Lantern-Velvet-Meadow-Quartz-Ripple-Saddle7';
  await w.eval(`handlers['generated.note']({ password: ${JSON.stringify(longPw)}, host: 'shop.example.com' }, { url: extensionOrigin() + '/src/popup/popup.html' }).then(() => true)`);
  const popup = await popupOn('http://127.0.0.1:' + PORT + '/test/harness.html');
  let box = await hoverText(popup, '.entry .u', LONG_USER);
  check(box && box.text === LONG_USER, '帳號名稱被截掉，滑鼠移上去要顯示全文：' + JSON.stringify(box));
  await popup.screenshot(path.join(SHOTS, 'popup-clipped-user.png'));
  box = await hoverText(popup, '.entry .u', 'bob');
  check(!box, '沒被截掉的不跳說明：' + JSON.stringify(box));

  await popup.click('#genBtn');
  await sleep(400);
  await popup.eval(`document.getElementById('genHistory').open = true`);
  await popup.eval(`Array.from(document.querySelectorAll('#genHistoryList button')).find((x) => x.textContent === '顯示').click()`);
  await sleep(100);
  box = await hoverText(popup, '.gen-pw');
  check(box && box.text.startsWith(longPw), '按了顯示的密碼被截掉，滑鼠移上去要顯示全文：' + JSON.stringify(box) + ' ' + JSON.stringify(hoverText.last));
  await popup.moveTo(5, 5);
  await sleep(100);
  const left = await popup.eval(`(() => { const b = document.querySelector('.tip-box'); return { hidden: b.hidden, text: b.textContent }; })()`);
  check(left.hidden && left.text === '', '滑鼠移開，說明框要收起來，密碼不能留在框裡：' + JSON.stringify(left));
  await closePage(popup);
});

test('管理頁：清單的網站和帳號、關於分頁的連結說明被截成「…」時，滑鼠移上去看得到全文', async () => {
  await saveEntry(LONG_HOST, LONG_USER);
  await seedEntry('right');
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#passwords', 1500);
  let box = await hoverText(page, '.entry-open .host', LONG_HOST);
  check(box && box.text === LONG_HOST, '清單裡的網站被截掉，要顯示全文：' + JSON.stringify(box));
  box = await hoverText(page, '.entry-open .user', LONG_USER);
  check(box && box.text === LONG_USER, '清單裡的帳號被截掉，要顯示全文：' + JSON.stringify(box));
  await page.screenshot(path.join(SHOTS, 'options-clipped-user.png'));
  box = await hoverText(page, '.entry-open .host', '127.0.0.1');
  check(!box, '沒被截掉的不跳說明：' + JSON.stringify(box));

  await page.eval(`location.hash = '#about'`);
  await sleep(600);
  // 繁中的說明放得下，換成一段長的，當作其他語言比較長的說明
  const longDesc = 'A much longer description, like one in another language, that cannot fit on a single line of this card';
  await page.eval(`document.querySelector('.link-card .desc').textContent = ${JSON.stringify(longDesc)}`);
  box = await hoverText(page, '.link-card .desc', longDesc);
  check(box && box.text === longDesc, '連結卡片的說明被截掉，要顯示全文：' + JSON.stringify(box));
  await closePage(page);
});

// name 的處理函式換成一律失敗，跑完 body 再換回來
async function withFailing(name, body) {
  await w.eval(`(() => {
    globalThis.__originalHandler = handlers[${JSON.stringify(name)}];
    handlers[${JSON.stringify(name)}] = async () => { throw new Error('測試用的失敗'); };
    return true;
  })()`);
  try {
    await body();
  } finally {
    await w.eval(`(handlers[${JSON.stringify(name)}] = globalThis.__originalHandler, true)`);
  }
}

test('儲存橫條：按「永遠不問」被拒絕時說明原因，橫條留著，再按一次照常', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/jump-login?kind=post', 500);
  await typeLogin(page);
  await page.click('#go');
  check(await promptShown(page), '登入後應該跳儲存提示');
  await sleep(700);
  const never = await msgOf('cs_banner_never');
  const failed = await msgOf('cs_save_failed', '測試用的失敗');
  await withFailing('neverSave.add', async () => {
    await page.clickShadow(never);
    check(await until(async () => (await page.toastText()) === failed, 3000), '要顯示「' + failed + '」，實際 ' + (await page.toastText()));
    check((await page.shadowTexts()).includes(never), '橫條要留著');
  });
  check((await w.eval('getSettings().then((s) => s.neverSave.length)')) === 0, '沒設成功');
  await page.clickShadow(never);
  const done = await msgOf('cs_banner_never_done', '127.0.0.1');
  check(await until(async () => (await page.toastText()) === done, 3000), '要顯示「' + done + '」，實際 ' + (await page.toastText()));
  check(!(await page.shadowTexts()).includes(never), '橫條要收掉');
  check((await w.eval('getSettings().then((s) => s.neverSave.join())')) === '127.0.0.1', '要設成功');
  await closePage(page);
});

test('儲存橫條：網站和帳號太長被截成「…」時，滑鼠停在上面有完整文字', async () => {
  const page = await open(T + 'harness.html', 800);
  await page.click('#u');
  await page.eval(`(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const [id, v] of [['u', ${JSON.stringify(LONG_USER)}], ['p', 'typed-pass']]) {
      const el = document.getElementById(id);
      set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);
  await page.click('button[type=submit]');
  check(await until(async () => (await page.shadowTexts()).some((t) => /要儲存這組密碼嗎/.test(t)), 5000), '應該跳儲存提示');
  const whoNode = async () => (await page.shadowNodes()).find((n) => classOf(n).includes('who'));
  const { model } = await page.send('DOM.getBoxModel', { nodeId: (await whoNode()).nodeId });
  const q = model.content;
  await page.moveTo((q[0] + q[2]) / 2, (q[1] + q[5]) / 2);
  await sleep(100);
  const who = await whoNode();
  const i = who.attrs.indexOf('title');
  check(i >= 0 && who.attrs[i + 1] === who.text && who.text.endsWith(LONG_USER), '被截掉時要有完整文字：' + JSON.stringify(who.attrs));
  await closePage(page);
});

// ---- 1.22.3：登入後馬上跳頁，儲存提示照樣跳 ----

const JUMP_KINDS = ['post', 'fetch', 'js'];

// 登入後馬上跳頁的網站，三種跳法各登入一次。登入前不碰背景程式，看提示會不會跳。
async function jumpLogin(page, kind) {
  await page.goto(ORIGIN + '/jump-login?kind=' + kind, 500);
  await typeInto(page, '#u', 'test-user@example.test');
  await typeInto(page, '#p', 'Test-Only-Jump-1');
}

test('儲存提示：背景程式還在存，登入後的網頁就來問，照樣跳', async () => {
  await w.eval(`(() => {
    const original = chrome.storage.session.set;
    globalThis.__pkOriginalSessionSet = original;
    chrome.storage.session.set = function (items, ...rest) {
      const slow = items && Object.keys(items).some((k) => k.startsWith('pending:'));
      return slow ? new Promise((r) => setTimeout(r, 600)).then(() => original.call(this, items, ...rest)) : original.call(this, items, ...rest);
    };
    return true;
  })()`);
  try {
    for (const kind of JUMP_KINDS) {
      const page = await open();
      await jumpLogin(page, kind);
      await page.click('#go');
      check(await promptShown(page), kind + '：背景程式還在存的時候，登入後的網頁應該跳儲存提示');
      await closePage(page);
    }
  } finally {
    // 用指派換回原本的函式，delete 會讓整個 chrome.storage.session.set 不見
    await w.eval('(chrome.storage.session.set = globalThis.__pkOriginalSessionSet, true)');
  }
});

test('儲存提示：背景程式睡著時登入，動一下滑鼠再按，照樣跳', async () => {
  await withPlainBrowser(async ({ cdp, stopWorker, workerAlive }) => {
    for (const kind of JUMP_KINDS) {
      const page = await open(undefined, 0, cdp);
      await jumpLogin(page, kind);
      // 超過 10 秒的間隔，滑鼠移動才會再送一次叫醒
      await sleep(11000);
      await stopWorker();
      const c = await page.centerOf('#go');
      await page.moveTo(c.x, c.y);
      // 只盯 5 秒。打過字之後每 20 秒也會自己叫醒一次，等太久就分不出是不是滑鼠叫醒的
      check(await until(workerAlive, 5000 / WAIT_FACTOR), kind + '：動滑鼠應該叫醒背景程式');
      // 剛醒來還要一點時間才收得到訊息，電腦忙的時候要半秒以上。等到有回應再按
      await evalInContentScript(page, `new Promise((r) => chrome.runtime.sendMessage({ type: 'ping' }, r))`);
      await page.clickAt(c.x, c.y);
      check(await promptShown(page), kind + '：背景程式睡著時動滑鼠再按登入，應該跳儲存提示');
      await closePage(page, cdp);
    }
  });
});

test('儲存提示：打完停 45 秒，什麼都不碰直接按 Enter，照樣跳', async () => {
  await withPlainBrowser(async ({ cdp, workerAlive }) => {
    const page = await open(undefined, 0, cdp);
    await jumpLogin(page, 'post');
    await sleep(45000);
    check(await workerAlive(), '打完停 45 秒，背景程式應該還醒著');
    await page.press('Enter', 'Enter', 13, '\r');
    check(await promptShown(page), '停 45 秒直接按 Enter，應該跳儲存提示');
  });
});

test('儲存提示：瀏覽器預先載入的下一頁，打開後照樣跳', async () => {
  // 接著除錯器的分頁，瀏覽器不會預先載入。按完登入就放開，等頁面自己跳到下一頁再接回來
  const page = await open();
  await page.goto(ORIGIN + '/pre-login', 500);
  await typeInto(page, '#u', 'test-user@example.test');
  await typeInto(page, '#p', 'Test-Only-Pre-1');
  await page.click('#go');
  openPages.delete(page);
  await b.cdp.send('Target.detachFromTarget', { sessionId: page.sessionId });
  const onNext = async () => (await b.cdp.send('Target.getTargets')).targetInfos.some((t) => t.targetId === page.targetId && t.url.endsWith('/pre-next'));
  // 網頁等到瀏覽器來要下一頁才跳，最多等 20 秒
  check(await until(onNext, 30000, 200), '登入後的網頁沒有跳到下一頁');
  await sleep(2500);
  const next = await attachPage(b.cdp, page.targetId);
  check(await next.eval('performance.getEntriesByType("navigation")[0].activationStart > 0'), '瀏覽器沒有預先載入下一頁，這個案例什麼都證明不了');
  check(await promptShown(next), '預先載入的下一頁，打開後應該跳儲存提示');
  await closePage(next);
});

// 首頁有兩個登入框（例如會員和廠商），欄位名稱每次開都換。登入會員成功後回到首頁，只剩廠商的。ok=1 是登入成功
function twoBoxPage(url) {
  const r = () => 'f' + Math.random().toString(36).slice(2);
  const box = (id) => `<form id="${id}" action="/two-boxes"><input name="${r()}" class="u"><input name="${r()}" class="p" type="password"><input type="hidden" name="ok" value="${url.searchParams.get('fail') ? '' : 1}"><input type="hidden" name="signup" value="${url.searchParams.get('signup') || ''}"><button>登入</button></form>`;
  return '<!doctype html><meta charset="utf-8"><title>首頁</title><link rel="icon" href="data:,">' + (url.searchParams.get('ok') ? '<p>會員您好</p>' : box('member')) + (url.searchParams.get('signup') ? '<form><input name="' + r() + '"><input type="password" name="' + r() + '"><input type="password" name="' + r() + '"><button>註冊</button></form>' : '') + box('vendor') + '<a href="/question/home">關於我們</a>';
}

test('儲存提示：首頁有兩個登入框，登入成功回到首頁只剩一個，照樣問；登入失敗兩個都還在，不問', async () => {
  const login = async (query) => {
    const page = await open(ORIGIN + '/two-boxes' + query, 800);
    await typeInto(page, '#member .u', 'alice');
    await typeInto(page, '#member .p', 'Test-Only-Two');
    await page.press('Escape', 'Escape', 27);
    await page.click('#member button');
    await until(async () => (await safeUrl(page)).includes('ok='));
    return page;
  };
  let page = await login('');
  check(await promptShown(page), '登入成功要問');
  await closePage(page);
  // 沒按儲存就點連結離開，下一頁還是要問
  page = await login('');
  await sleep(500);
  await page.click('a');
  await until(async () => (await safeUrl(page)).includes('/question/home'));
  check(await promptShown(page), '離開首頁之後還是要問');
  await closePage(page);
  // 旁邊還有註冊框的也一樣
  for (const query of ['?fail=1', '?fail=1&signup=1']) {
    page = await login(query);
    check(!(await anyPromptShown(page, 2500)), query + ' 登入失敗不能問');
    await page.click('a');
    await until(async () => (await safeUrl(page)).includes('/question/home'));
    check(!(await anyPromptShown(page, 2500)), query + ' 登入失敗後離開，也不能問');
    await closePage(page);
  }
});

// 首頁有一個登入框，按「會員登入」又彈出另一個。登入失敗回到首頁，彈出的那個是關著的。ok=1 是登入成功，兩個都不見
function modalLoginPage(url) {
  const r = () => 'f' + Math.random().toString(36).slice(2);
  const box = (id, more) => `<form id="${id}" action="/modal-login" ${more}><input name="${r()}" class="u"><input name="${r()}" class="p" type="password"><input type="hidden" name="ok" value="${url.searchParams.get('fail') ? '' : 1}"><button>登入</button></form>`;
  const boxes = box('header', '') + '<button id="open" type="button">會員專區</button>' + box('modal', 'hidden');
  return '<!doctype html><meta charset="utf-8"><title>首頁</title><link rel="icon" href="data:,">' + (url.searchParams.get('ok') ? '<p>會員您好</p>' : boxes) + "<a href=\"/question/home\">關於我們</a><script>const o = document.getElementById('open'); if (o) o.onclick = () => { document.getElementById('modal').hidden = false; };</script>";
}

test('儲存提示：按了才彈出來的登入框，登入失敗後關掉了也不問；登入成功照樣問', async () => {
  for (const [query, asks] of [['?fail=1', false], ['', true]]) {
    const page = await open(ORIGIN + '/modal-login' + query, 800);
    await page.click('#open');
    await sleep(700);
    await typeInto(page, '#modal .u', 'alice');
    await typeInto(page, '#modal .p', 'Test-Only-Modal');
    await page.press('Escape', 'Escape', 27);
    await page.click('#modal button');
    await until(async () => (await safeUrl(page)).includes('ok='));
    if (asks) check(await promptShown(page), '登入成功要問');
    else {
      check(!(await anyPromptShown(page, 2500)), '登入失敗不能問');
      await page.click('a');
      await until(async () => (await safeUrl(page)).includes('/question/home'));
      check(!(await anyPromptShown(page, 2500)), '登入失敗後離開，也不能問');
    }
    await closePage(page);
  }
});

test('帳號清單：超過 8 個帳號全部都列，用滾輪和方向鍵都捲得到，選得到最後一個', async () => {
  await noAutoFill();
  await w.eval(`handlers['entries.import']({ rows: Array.from({ length: 12 }, (_, i) => ({ url: '${ORIGIN}', username: 'user' + String(i + 1).padStart(2, '0'), password: 'Pw-' + (i + 1) })) }, ${fromOptions}).then(() => true)`);
  const value = (page) => page.eval("[document.getElementById('u').value, document.getElementById('p').value].join()");
  const boxOf = async (page, node) => { const { model } = await page.send('DOM.getBoxModel', { nodeId: node.nodeId }); return { left: model.border[0], top: model.border[1], bottom: model.border[5] }; };
  const listed = async (page) => {
    const nodes = await page.shadowNodes();
    return { list: nodes.find((n) => n.attrs.includes('accounts')), last: nodes.find((n) => n.attrs.includes('u') && n.text === 'user12') };
  };
  let page = await open(ORIGIN + '/question', 800);
  await page.click('#u');
  check(await until(async () => (await listed(page)).last, 4000), '12 個都要列：' + JSON.stringify(await page.shadowTexts()));
  await sleep(700);
  let { list, last } = await listed(page);
  const outer = await boxOf(page, list);
  check((await boxOf(page, last)).top > outer.bottom, '一開始第 12 個在下面，看不到');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: outer.left + 60, y: outer.top + 100, deltaX: 0, deltaY: 1500 });
  await sleep(700);
  ({ list, last } = await listed(page));
  check(last, '捲動時清單不能收起來');
  check((await boxOf(page, last)).bottom <= outer.bottom + 1, '用滾輪要捲得到第 12 個');
  await page.clickShadow('user12', 'DIV');
  check(await until(async () => (await value(page)) === 'user12,Pw-12'), '滑鼠要選得到第 12 個：' + (await value(page)));
  await closePage(page);
  page = await open(ORIGIN + '/question', 800);
  await page.click('#u');
  check(await until(async () => (await listed(page)).last, 4000), '要有清單');
  await sleep(700);
  await page.press('ArrowUp', 'ArrowUp', 38);
  await sleep(200);
  ({ list, last } = await listed(page));
  check((await boxOf(page, last)).bottom <= (await boxOf(page, list)).bottom + 1, '按上鍵跳到最後一個，要捲到看得見');
  await page.press('Enter', 'Enter', 13);
  check(await until(async () => /^user\d\d,Pw-\d+$/.test(await value(page))), '鍵盤要選得到：' + (await value(page)));
  await closePage(page);
});

test('小視窗搜尋：找到的比列出來的多，要寫共有幾筆；沒有更多就不寫', async () => {
  await w.eval(`handlers['entries.import']({ rows: Array.from({ length: 25 }, (_, i) => ({ url: 'https://site' + i + '.example', username: 'u' + i, password: 'Pw-' + i })) }, ${fromOptions}).then(() => true)`);
  const popup = await openPopup();
  const search = async (text) => {
    await popup.eval(`(() => { const s = document.getElementById('search'); s.value = '${text}'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(500);
    return popup.eval("({ rows: document.querySelectorAll('#searchList .entry').length, text: document.getElementById('searchList').innerText })");
  };
  const many = await search('site');
  check(many.rows === 20 && many.text.includes('共 25 筆，只列前 20 筆'), JSON.stringify(many));
  const few = await search('site1');
  check(few.rows === 11 && !few.text.includes('只列前'), JSON.stringify(few));
  await closePage(popup);
});

test('管理頁：新增已經存過的帳號會先問，按取消什麼都不改，按確定才更新，備註都還在', async () => {
  await w.eval(`handlers['entries.save']({ entry: { url: 'https://dup.example', username: 'someone', password: 'Old-1', note: '重要備註' } }, ${fromOptions}).then(() => true)`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html', 1200);
  const saved = () => w.eval("loadEntries().then((l) => l.map((e) => [e.password, e.note, e.history.length].join()).join('|'))");
  for (const [answer, want] of [[false, 'Old-1,重要備註,0'], [true, 'New-2,重要備註,1']]) {
    await page.eval(`(() => { window.__asked = []; window.confirm = (text) => (window.__asked.push(text), ${answer}); if (!document.getElementById('dialog').open) document.getElementById('add').click(); const v = { fUrl: 'dup.example/login', fUser: 'someone', fPass: 'New-2', fNote: '' }; for (const k in v) document.getElementById(k).value = v[k]; document.getElementById('fSave').click(); })()`);
    await sleep(800);
    const asked = await page.eval('window.__asked');
    check(asked.length === 1 && asked[0].includes('dup.example 的「someone」已經存過'), '要先問：' + JSON.stringify(asked));
    check((await saved()) === want, (answer ? '確定' : '取消') + '之後：' + (await saved()));
    check((await page.eval("document.getElementById('dialog').open")) === !answer, '取消要留在對話框，剛才打的還在');
  }
  await closePage(page);
});

// 對話框和表單用鍵盤打字，跟真人一樣
async function fillBy(page, values) {
  for (const [selector, text] of Object.entries(values)) {
    await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.select(); })()`);
    await page.send('Input.insertText', { text });
  }
}
const pressEnter = (page) => page.press('Enter', 'Enter', 13, '\r');

test('管理頁：新增密碼時在欄位按 Enter 就儲存，連按兩下只存一次；備註裡是換行，在「取消」上按是取消', async () => {
  const page = await open('chrome-extension://' + extId + '/src/options/options.html', 1200);
  const dialogOpen = () => page.eval("document.getElementById('dialog').open");
  const saved = () => w.eval("loadEntries().then((l) => l.map((e) => [e.host, e.username, e.password, e.note].join()).join('|'))");
  await page.eval("(window.__asked = [], window.confirm = (text) => (window.__asked.push(text), false), true)");
  await page.click('#add');
  await fillBy(page, { '#fUrl': 'enter.example', '#fUser': 'someone', '#fPass': 'Test-Only-1', '#fNote': '第一行' });
  await pressEnter(page);
  await page.send('Input.insertText', { text: '第二行' });
  check((await dialogOpen()) && (await saved()) === '', '在備註按 Enter 不能儲存');
  await page.eval("document.getElementById('fPass').focus()");
  // 存檔慢的時候，第二下會在第一下存好之後才檢查有沒有存過
  await w.eval("(PK.__save = PK.vault.modifyEntries, PK.vault.modifyEntries = async (fn) => { await new Promise((r) => setTimeout(r, 400)); return PK.__save(fn); }, true)");
  try {
    await pressEnter(page);
    await pressEnter(page);
    check(await until(async () => !(await dialogOpen()), 4000), '在密碼欄按 Enter 要儲存');
    await sleep(900);
  } finally {
    await w.eval('(PK.vault.modifyEntries = PK.__save, delete PK.__save, true)');
  }
  check((await saved()) === 'enter.example,someone,Test-Only-1,第一行\n第二行', '只存一次：' + (await saved()));
  check(!(await page.eval('window.__asked')).length, '不能問「已經存過」：' + JSON.stringify(await page.eval('window.__asked')));
  await page.click('#add');
  await fillBy(page, { '#fUrl': 'cancel.example', '#fPass': 'Test-Only-2' });
  await page.eval("document.getElementById('fCancel').focus()");
  await pressEnter(page);
  await sleep(400);
  check(!(await dialogOpen()) && !(await saved()).includes('cancel.example'), '在「取消」上按 Enter 是取消');
  await page.eval("window.__pw = 'waiting'; askPassword({ title: '測試', confirm: false }).then((v) => { window.__pw = v; }); document.getElementById('pw1').value = 'Test-Only-3'; document.getElementById('pwCancel').focus(); true");
  await pressEnter(page);
  await sleep(300);
  check((await page.eval('window.__pw')) === null, '備份密碼的視窗，在「取消」上按 Enter 也是取消');
  await closePage(page);
});

// Edge、Chrome 會把網站裡的空白換成 %20，看起來像真的網站，Node 不會，單元測試測不到
test('管理頁：網站打「abc def」不能新增，要說格式不對', async () => {
  const page = await open('chrome-extension://' + extId + '/src/options/options.html', 1200);
  await page.click('#add');
  await fillBy(page, { '#fUrl': 'abc def', '#fPass': 'Test-Only-1' });
  await page.click('#fSave');
  await sleep(600);
  check((await page.eval("document.getElementById('fError').textContent")) === '網站的格式不對', '要說格式不對：' + (await page.eval("document.getElementById('fError').textContent")));
  check((await w.eval('loadEntries().then((l) => l.length)')) === 0, '不能存');
  await closePage(page);
});

test('小視窗：新增已經存過的帳號先問，改了帳號重新算，再按一次才更新；按 Enter 也能儲存', async () => {
  await seedEntry('right');
  const popup = await popupOn(ORIGIN + '/question');
  const state = () => popup.eval("({ open: !document.getElementById('addForm').hidden, error: document.getElementById('addError').textContent, button: document.getElementById('addSave').textContent })");
  const saved = () => w.eval("loadEntries().then((l) => l.map((e) => [e.username, e.password].join()).sort().join('|'))");
  await popup.click('#addBtn');
  await fillBy(popup, { '#addUser': 'test-user@example.test', '#addPass': 'Test-Only-new' });
  await popup.click('#addSave');
  check(await until(async () => (await state()).error.includes('「test-user@example.test」已經存過，要更新嗎'), 3000), '要先問：' + JSON.stringify(await state()));
  check((await state()).button === '更新' && (await saved()) === 'test-user@example.test,right', '問的時候不能改：' + (await saved()));
  check((await popup.eval('document.activeElement.id')) === 'addSave', '焦點要留在按鈕上，才能接著用鍵盤按');
  // 習慣連點兩下的人，第二下不能當成回答「更新」。問句會把按鈕往下推，用座標點不一定點得到，所以直接送
  await popup.eval("document.getElementById('addSave').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))");
  await sleep(500);
  check((await saved()) === 'test-user@example.test,right', '連點兩下的第二下不算：' + (await saved()));
  await popup.screenshot(path.join(SHOTS, 'popup-add-existing.png'));
  await fillBy(popup, { '#addUser': 'second' });
  check((await state()).error === '' && (await state()).button === '儲存', '改了帳號要重新算：' + JSON.stringify(await state()));
  await popup.eval("document.getElementById('addPass').focus()");
  await pressEnter(popup);
  check(await until(async () => !(await state()).open, 3000), '沒存過的，按 Enter 直接新增：' + JSON.stringify(await state()));
  await popup.click('#addBtn');
  check((await state()).button === '儲存', '重新打開要是「儲存」');
  await fillBy(popup, { '#addUser': 'test-user@example.test', '#addPass': 'Test-Only-new' });
  await popup.click('#addSave');
  await until(async () => (await state()).button === '更新', 3000);
  await popup.click('#addSave');
  check(await until(async () => (await saved()) === 'second,Test-Only-new|test-user@example.test,Test-Only-new', 3000), '再按一次才更新：' + (await saved()));
  await closePage(popup);
});

// 清單會蓋住下面的欄位，跟真人一樣用滑鼠點
test('帳號清單：自己打字就收起來，用滑鼠點得到下面的密碼欄和登入；按下鍵再打開', async () => {
  await seedEntry('right');
  const page = await open(ORIGIN + '/question', 1000);
  const listed = async () => (await page.shadowTexts()).includes('test-user@example.test');
  await page.click('#u');
  check(await until(listed), '點欄位要有清單');
  await sleep(700);
  await fillBy(page, { '#u': 'other-user' });
  check(await until(async () => !(await listed()), 3000), '打字之後清單要收起來');
  await page.click('#p');
  await sleep(700);
  await fillBy(page, { '#p': 'Test-Only-other' });
  check((await fieldValues(page)).u === 'other-user', '打好的帳號不能被換掉：' + JSON.stringify(await fieldValues(page)));
  await page.press('ArrowDown', 'ArrowDown', 40);
  check(await until(listed, 3000), '按下鍵要能再打開');
  await fillBy(page, { '#p': 'Test-Only-other' });
  await until(async () => !(await listed()), 3000);
  await page.click('button');
  check(await until(async () => (await safeUrl(page)).includes('/question/home')), '用滑鼠要按得到登入');
  await closePage(page);
});

test('帳號清單：背景程式回得慢，使用者已經開始打字，清單就不要再跳出來', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open(ORIGIN + '/question', 6000);
  await w.eval(`(globalThis.__forHost = handlers['entries.forHost'], handlers['entries.forHost'] = async (...a) => { await new Promise((r) => setTimeout(r, 900)); return globalThis.__forHost(...a); }, true)`);
  try {
    await typeInto(page, '#u', 'other-user');
    await sleep(1800);
    check(!(await page.shadowTexts()).includes('test-user@example.test'), '清單不能跳出來');
  } finally {
    await w.eval(`(handlers['entries.forHost'] = globalThis.__forHost, delete globalThis.__forHost, true)`);
  }
  await closePage(page);
});

test('產生強密碼：自己打密碼就收起清單，點「確認密碼」不會換成產生的', async () => {
  const page = await open(ORIGIN + '/limits?mode=none', 1000);
  const value = () => page.eval("[document.getElementById('p1').value, document.getElementById('p2').value].join()");
  await page.click('#p1');
  check(await listShown(page, '產生強密碼'), '新密碼欄要有「產生強密碼」');
  await sleep(700);
  await page.send('Input.insertText', { text: 'My-Own-Pass-1' });
  await sleep(300);
  await page.click('#p2');
  await sleep(700);
  check((await value()) === 'My-Own-Pass-1,', '自己打的不能被換掉：' + (await value()));
  await closePage(page);
});

test('找登入欄位：同一個表單有幾百個帳號欄時，每一欄只看一次', async () => {
  const page = await open(ORIGIN + '/users-table', 1000);
  const r = await page.send('Runtime.evaluate', {
    contextId: [...page.extContexts][0],
    returnByValue: true,
    expression: `(() => {
      const real = globalThis.getComputedStyle;
      let n = 0;
      globalThis.getComputedStyle = (...a) => (n++, real(...a));
      try { PK.contentFields.detectGroups(); } finally { globalThis.getComputedStyle = real; }
      return n;
    })()`,
  });
  check(r.result.value > 0 && r.result.value <= 300 * 3, '300 個欄位看了 ' + r.result.value + ' 次');
  await closePage(page);
});

test('帳號清單：捲軸跟著色系，深色的不能是白的', async () => {
  await w.eval(`handlers['entries.import']({ rows: Array.from({ length: 12 }, (_, i) => ({ url: '${ORIGIN}', username: 'user' + i, password: 'Pw-' + i })) }, ${fromOptions}).then(() => true)`);
  await w.eval(`handlers['theme.set']({ theme: 'dark' }).then(() => true)`);
  const page = await open(ORIGIN + '/question', 1000);
  await page.click('#u');
  check(await listShown(page, 'user3'), '要有清單');
  const list = (await page.shadowNodes()).find((n) => classOf(n).includes('accounts'));
  await page.send('CSS.enable');
  const { computedStyle } = await page.send('CSS.getComputedStyleForNode', { nodeId: list.nodeId });
  const color = (computedStyle.find((p) => p.name === 'scrollbar-color') || {}).value;
  check(color === 'rgb(62, 72, 85) rgb(22, 27, 34)', '捲軸要用深色的框線色和底色：' + color);
  await closePage(page);
});

test('管理頁：視窗矮又不寬時（放大到 200%），帳號清單用到視窗最下面，整頁不多一條捲軸', async () => {
  await w.eval(`handlers['entries.import']({ rows: Array.from({ length: 30 }, (_, i) => ({ url: 'https://s' + i + '.example', username: 'u' + i, password: 'Pw-' + i })) }, ${fromOptions}).then(() => true)`);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html#passwords', 1200);
  for (const [width, height] of [[683, 384], [880, 700], [600, 700]]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await sleep(300);
    const v = await page.eval("({ bottom: Math.round(document.querySelector('.entry-scroll').getBoundingClientRect().bottom), page: document.documentElement.scrollHeight })");
    check(Math.abs(v.bottom - height) <= 1 && v.page <= height, width + '×' + height + '：' + JSON.stringify(v));
  }
  await closePage(page);
});

// 有些網頁一按下滑鼠、或游標一離開密碼欄，就把密碼換成別的，等到點擊已經來不及。odd 是看不出加密過的字串
function earlySwapPage(url) {
  const [on, kind] = url.searchParams.get('mode').split('-');
  const swapped = kind === 'odd' ? 'HASHED-0123456789' : '0123456789abcdef0123456789abcdef';
  const target = on === 'blur' ? "document.getElementById('p')" : "document.querySelector('button')";
  return `<!doctype html><meta charset="utf-8"><title>early</title><link rel="icon" href="data:,"><form action="/question/home"><input id="u" name="username"><input id="p" name="password" type="password"><button>登入</button></form>
<script>${target}.addEventListener('${on}', () => { document.getElementById('p').value = '${swapped}'; });</script>`;
}

for (const mode of ['pointerdown-md5', 'mousedown-odd', 'blur-md5', 'blur-odd']) {
  test('儲存提示：按登入之前就把密碼換掉的網站（' + mode + '），存的是使用者打的', async () => {
    const page = await open(ORIGIN + '/early-swap?mode=' + mode, 800);
    await typeInto(page, '#u', 'alice');
    await typeInto(page, '#p', 'Test-Only-Early');
    await page.press('Escape', 'Escape', 27);
    await page.click('button');
    check(await promptShown(page), '要問要不要儲存');
    const pending = await pendingNow();
    check(pending && pending.password === 'Test-Only-Early', '要記使用者打的：' + JSON.stringify(pending));
    await closePage(page);
  });
}

test('儲存提示：德文、俄文、窄視窗，按鈕不超出橫條', async () => {
  for (const lang of ['de', 'ru', 'zh_TW']) {
    await reset();
    await w.eval(`handlers['language.set']({ language: '${lang}' }).then(() => true)`);
    const page = await open(ORIGIN + '/early-swap?mode=none-odd', 800);
    await typeInto(page, '#u', 'alice');
    await typeInto(page, '#p', 'Test-Only-Narrow');
    await page.press('Escape', 'Escape', 27);
    await page.click('button');
    const barOf = async () => (await page.shadowNodes()).find((n) => n.attrs.includes('banner bar'));
    check(await until(barOf, 8000), lang + ' 要問要不要儲存');
    for (const width of [360, 320]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
      const edges = async (node) => { const { model } = await page.send('DOM.getBoxModel', { nodeId: node.nodeId }); return [model.border[0], model.border[2]]; };
      const [left, right] = await edges(await barOf());
      const nodes = (await page.shadowNodes()).filter((n) => n.name === 'BUTTON' && n.text.trim());
      const boxes = [];
      for (const n of nodes) boxes.push([n.text.trim(), ...(await edges(n).catch(() => [left, right]))]);
      const out = boxes.filter(([, l, r]) => l < left || r > right);
      check(!out.length, lang + ' 寬 ' + width + '，超出橫條的按鈕：' + JSON.stringify({ left, right, out }));
    }
    await closePage(page);
  }
});

// ---- 1.22.3：按過「顯示密碼」的欄位照樣算密碼欄 ----

// 欄位已經有字時接著打。點的位置不一定在最後面，要把游標移到最後再打
async function typeAtEnd(page, selector, text) {
  await page.click(selector);
  await page.press('End', 'End', 35);
  await page.send('Input.insertText', { text });
}

// 背景程式現在暫存的那一筆登入（任何分頁），沒有就是 null
const pendingNow = () =>
  w.eval(`chrome.storage.session.get(null).then((all) => {
    const list = Object.keys(all).filter((k) => k.startsWith('pending:')).map((k) => all[k]);
    return list.length === 1 ? { username: list[0].username, password: list[0].password } : null;
  })`);

test('儲存提示：打到一半按「顯示密碼」，補打完再登入，記到完整的密碼', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=eyeButton', 500);
  await typeInto(page, '#u', 'alice');
  await typeInto(page, '#p', 'Test-');
  await page.click('#eye');
  await sleep(700);
  await typeAtEnd(page, '#p', 'Only-1');
  await sleep(1600);
  await page.click('#go');
  check(await promptShown(page), '按過「顯示密碼」再登入，應該跳儲存提示');
  const got = await pendingNow();
  check(got && got.username === 'alice' && got.password === 'Test-Only-1', '背景程式要記到完整的帳密：' + JSON.stringify(got));
  await closePage(page);
});

test('儲存提示：按 span 做的「顯示」再登入，照樣跳', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=eyeSpan', 500);
  await typeInto(page, '#u', 'alice');
  await typeInto(page, '#p', 'Test-Only-1');
  await page.click('#eye');
  await sleep(700);
  await page.click('#go');
  check(await promptShown(page), '按過 span 做的「顯示」再登入，應該跳儲存提示');
  const got = await pendingNow();
  check(got && got.username === 'alice' && got.password === 'Test-Only-1', '背景程式要記到完整的帳密：' + JSON.stringify(got));
  await closePage(page);
});

// ---- 1.22.3：登入後跳到別的網址時的儲存提示 ----

// 儲存橫條裡的輸入框，依序是帳號、密碼（沒有密碼欄時只有帳號）
const barInputs = async (page) => (await page.shadowNodes()).filter((n) => n.name === 'INPUT');
const attrOf = (node, name) => {
  const i = node.attrs.indexOf(name);
  return i >= 0 ? node.attrs[i + 1] : undefined;
};
const savedLogins = () => w.eval(`loadEntries().then((list) => list.map((e) => ({ host: e.host, username: e.username, password: e.password })))`);

test('儲存提示：登入後跳到別的網址，看不到密碼，存的是打的那組', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/jump-login?kind=other', 500);
  await typeInto(page, '#u', 'alice');
  await typeInto(page, '#p', 'Test-Only-1');
  await page.click('#go');
  check(await promptShown(page), '登入後跳到別的網址，應該跳儲存提示');
  check((await page.eval('location.origin')) === 'http://localhost:' + PORT, '登入後要在 localhost 的網頁上');
  const res = await evalInContentScript(page, `chrome.runtime.sendMessage({ type: 'pending.get' })`);
  check(res && res.ok && res.data.pending && !('password' in res.data.pending), '別的來源問 pending.get，回答裡不能有密碼：' + JSON.stringify(res));
  await sleep(700);
  await page.clickShadow('修改內容');
  await sleep(200);
  const inputs = await barInputs(page);
  check(inputs.length === 1 && attrOf(inputs[0], 'type') === 'text', '展開後只有帳號欄，沒有密碼欄：' + JSON.stringify(inputs.map((n) => n.attrs)));
  const note = await w.eval(`chrome.i18n.getMessage('cs_banner_password_kept')`);
  check(note === '密碼用剛才登入的那組，要改請存完再到管理頁改。', '瀏覽器語言是繁體中文，文字要對：' + note);
  const texts = await page.shadowTexts();
  check(texts.includes(note), '要顯示說明文字：' + JSON.stringify(texts));
  check(!texts.includes('顯示'), '沒有「顯示」按鈕：' + JSON.stringify(texts));
  await page.screenshot(path.join(SHOTS, 'save-bar-other-site.png'));
  await sleep(700);
  await page.clickShadow('儲存');
  const saved = await until(async () => {
    const list = await savedLogins();
    return list.length ? list : null;
  }, 4000);
  check(saved && saved.length === 1 && saved[0].host === '127.0.0.1' && saved[0].username === 'alice' && saved[0].password === 'Test-Only-1', '存的要是 127.0.0.1、alice、打的那組密碼：' + JSON.stringify(saved));
  await closePage(page);
});

test('安全：登入後跳到的別的網站，用找字功能猜不出剛登入的網站和帳號', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/jump-login?kind=other', 500);
  await typeInto(page, '#u', 'alice');
  await typeInto(page, '#p', 'Test-Only-1');
  await page.click('#go');
  check(await promptShown(page), '登入後應該跳儲存提示');
  check(!(await pageCanFind(page, 'alice')), '不能找到帳號');
  check(!(await pageCanFind(page, '127.0.0.1')), '不能找到剛登入的網站');
  const names = await spokenNames(page, 'dialog');
  check(names.some((name) => name.includes('127.0.0.1') && name.includes('alice')), '報讀軟體要讀得到網站和帳號：' + JSON.stringify(names));
  await sleep(700);
  await page.clickShadow(await msgOf('cs_banner_never'));
  const done = await msgOf('cs_banner_never_done', '127.0.0.1');
  check(await until(async () => (await page.toastText()) === done, 3000), '要顯示「' + done + '」');
  check(!(await pageCanFind(page, '127.0.0.1')), '「永遠不問」的提示訊息裡也不能找到網站');
  await closePage(page);
});

test('安全：網頁一直送假的登入通知，照樣按得到「儲存」', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/jump-login?kind=post', 500);
  await typeLogin(page);
  await page.click('#go');
  check(await promptShown(page), '登入後應該跳儲存提示');
  await page.eval(`(setInterval(() => postMessage({ __pk: 'captured' }, '*'), 100), true)`);
  await sleep(1800);
  await page.clickShadow('儲存');
  check(await until(async () => (await savedLogins()).length === 1, 3000), '要存得進去');
  await closePage(page);
});

test('安全：沒人碰過的 iframe 自己送假的登入，換不掉剛登入的那組', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/jump-login?kind=post', 500);
  await typeInto(page, '#u', 'alice');
  await typeInto(page, '#p', 'Test-Only-1');
  await page.click('#go');
  check(await promptShown(page), '登入後應該跳儲存提示');
  await page.eval(`(() => { const f = document.createElement('iframe'); f.src = 'http://localhost:${PORT}/frame-login'; document.body.appendChild(f); })()`);
  await sleep(1500);
  const frame = await attachFrame(b.cdp, 'localhost');
  await frame.eval(`(document.getElementById('u').value = 'mallory', document.getElementById('p').value = 'Test-Only-ad', document.getElementById('go').click(), true)`);
  await sleep(1500);
  const pending = await w.eval(`chrome.storage.session.get(null).then((all) => Object.entries(all).filter(([k]) => k.startsWith('pending:')).map(([, p]) => p.username))`);
  check(pending.join() === 'alice', '暫存的要還是剛登入的那組：' + JSON.stringify(pending));
  await page.clickShadow('儲存');
  const saved = await until(async () => {
    const list = await savedLogins();
    return list.length ? list : null;
  }, 3000);
  check(saved && saved[0].username === 'alice' && saved[0].password === 'Test-Only-1', '存的要是剛登入的那組：' + JSON.stringify(saved));
  await closePage(page);
});

test('儲存提示：真人在別的網站的 iframe 裡登入，最外層沒換頁也會問', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/wrap?src=' + encodeURIComponent('http://localhost:' + PORT + '/frame-login'), 1500);
  const frame = await attachFrame(b.cdp, 'localhost');
  const off = await page.eval(`(() => { const e = document.getElementById('f'); const r = e.getBoundingClientRect(); return { x: r.left + e.clientLeft, y: r.top + e.clientTop }; })()`);
  const clickInFrame = async (selector) => {
    const c = await frame.centerOf(selector);
    await page.clickAt(off.x + c.x, off.y + c.y);
  };
  await clickInFrame('#u');
  await frame.send('Input.insertText', { text: 'alice' });
  await clickInFrame('#p');
  await frame.send('Input.insertText', { text: 'Test-Only-1' });
  await clickInFrame('#go');
  check(await promptShown(page), 'iframe 裡登入完，最外層應該跳儲存提示');
  check((await page.shadowTexts()).includes('localhost · alice'), '要寫出是哪個網站的哪個帳號：' + JSON.stringify(await page.shadowTexts()));
  await closePage(page);
});

test('儲存提示：框在網頁裡的別的網站問不到剛登入的帳密', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/jump-login?kind=post', 500);
  await typeInto(page, '#u', 'alice');
  await typeInto(page, '#p', 'Test-Only-1');
  await page.click('#go');
  check(await promptShown(page), '登入後應該跳儲存提示');
  await page.eval(`(() => { const f = document.createElement('iframe'); f.src = 'http://localhost:${PORT}/jump-home'; document.body.appendChild(f); })()`);
  await sleep(1500);
  const frame = await attachFrame(b.cdp, 'localhost');
  const res = await evalInContentScript(frame, `chrome.runtime.sendMessage({ type: 'pending.get' })`);
  check(res && res.ok && res.data.pending === null, '別的網站的 iframe 問 pending.get，要拿到 null：' + JSON.stringify(res));
  await closePage(page);
});

test('儲存提示：同網站 iframe 裡登入，最上層換頁後照常跳，密碼改得了', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/wrap?src=' + encodeURIComponent('/jump-login?kind=top'), 1000);
  await clickFrameElement(page, '#u');
  await page.send('Input.insertText', { text: 'alice' });
  await clickFrameElement(page, '#p');
  await page.send('Input.insertText', { text: 'Test-Only-1' });
  await clickFrameElement(page, '#go');
  check(await promptShown(page), '同網站 iframe 裡登入、最上層換頁後，應該跳儲存提示');
  await sleep(700);
  await page.clickShadow('修改內容');
  await sleep(200);
  const inputs = await barInputs(page);
  check(inputs.length === 2 && attrOf(inputs[1], 'type') === 'password', '展開後要有密碼欄：' + JSON.stringify(inputs.map((n) => n.attrs)));
  const { object } = await page.send('DOM.resolveNode', { nodeId: inputs[1].nodeId });
  const value = await page.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function () { return this.value; }', returnByValue: true });
  check(value.result.value === 'Test-Only-1', '密碼欄的值要是打的那組：' + value.result.value);
  await closePage(page);
});

test('儲存提示：把密碼欄清空再按「儲存」，不會存，焦點回到密碼欄', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/jump-login?kind=post', 500);
  await typeInto(page, '#u', 'alice');
  await typeInto(page, '#p', 'Test-Only-1');
  await page.click('#go');
  check(await promptShown(page), '登入後應該跳儲存提示');
  await sleep(700);
  await page.clickShadow('修改內容');
  await sleep(200);
  check((await barInputs(page))[1], '展開後要有密碼欄');
  // 每次重抓節點，shadowNodes 重新取過 DOM 後，舊的 nodeId 就不能用了
  const onPw = async (fn) => {
    const pw = (await barInputs(page))[1];
    const { object } = await page.send('DOM.resolveNode', { nodeId: pw.nodeId });
    return (await page.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: fn, returnByValue: true })).result.value;
  };
  await onPw('function () { this.value = ""; }');
  await sleep(700);
  await page.clickShadow('儲存');
  await sleep(600);
  check((await savedLogins()).length === 0, '密碼是空的，不能存');
  check((await page.shadowTexts()).some((t) => /要儲存這組密碼嗎/.test(t)), '橫條還要在');
  check(await onPw('function () { return this.getRootNode().activeElement === this; }'), '焦點要回到密碼欄');
  await page.send('Input.insertText', { text: 'Test-Only-2' });
  await sleep(700);
  await page.clickShadow('儲存');
  const saved = await until(async () => {
    const list = await savedLogins();
    return list.length ? list : null;
  }, 4000);
  check(saved && saved.length === 1 && saved[0].password === 'Test-Only-2', '打了密碼再按「儲存」要存進去：' + JSON.stringify(saved));
  await closePage(page);
});

test('自動填入：切成明碼的密碼欄不會被當成帳號欄', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=eyeButton', 500);
  await page.click('#eye');
  await sleep(700);
  await openAccountList(page);
  await page.clickShadow('test-user@example.test', 'DIV');
  await sleep(300);
  const v = await fieldValues(page);
  check(v.u === 'test-user@example.test' && v.p === 'right', '帳號要填進 #u、密碼填進 #p，不能填反：' + JSON.stringify(v));
  await closePage(page);
});

test('自動填入：切到「簡訊登入」時，密碼不會填進驗證碼欄', async () => {
  await seedEntry('right');
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=smsInPlace', 500);
  const pass = () => page.eval(`(({ type, value }) => ({ type, value }))(document.querySelector('.pass'))`);
  check(await until(async () => (await pass()).value === 'right'), '密碼要先自動填好');
  await page.click('#tab');
  check((await pass()).type === 'text', '密碼欄應該換成驗證碼欄');
  await sleep(2500);
  check((await pass()).value === '', '驗證碼欄不能填密碼：' + JSON.stringify(await pass()));
  await closePage(page);
});

// 等一段時間，欄位都沒有被填，點了也不會跳出小管家的清單
async function staysUntouched(page, selector) {
  await sleep(2500);
  const value = await page.eval(`document.querySelector(${JSON.stringify(selector)}).value`);
  check(value === '', '一次性密碼欄不能填東西：' + JSON.stringify(value));
  await page.click(selector);
  await sleep(1200);
  check(!(await hasShadowClass(page, 'dropdown')), '點一次性密碼欄不能跳出清單：' + JSON.stringify(await page.shadowTexts()));
}

test('自動填入：登入後下一頁的一次性密碼欄（CAS），不填登入密碼，點了也不跳清單', async () => {
  await seedEntry('right');
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=cas', 500);
  check(await until(async () => (await fieldValues(page)).p === 'right'), '登入頁要照常自動填');
  await page.click('#go');
  check(await until(async () => (await page.url()).includes('kind=casCode')), '登入後應該到一次性密碼那一頁');
  await page.waitReady();
  await staysUntouched(page, '#code');
  await closePage(page);
});

test('自動填入：直接打開的一次性密碼頁（privacyIDEA），欄位寫著 otp，不填也不跳清單', async () => {
  await seedEntry('right');
  const page = await open();
  await page.goto(ORIGIN + '/press-code?kind=otp', 500);
  await staysUntouched(page, '#code');
  await closePage(page);
});

test('自動填入：帳號、密碼、一次性密碼在同一頁，只填帳號和密碼，不會自己按登入', async () => {
  await autoSubmitOn();
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=withOtp', 500);
  check(await until(async () => (await fieldValues(page)).p === 'right'), '帳號和密碼要照常自動填：' + JSON.stringify(await fieldValues(page)));
  await sleep(1500);
  check((await page.eval('document.getElementById("otp").value')) === '', '一次性密碼欄要空著');
  check((await page.url()).includes('/press-login'), '一次性密碼還沒打，不能自己按登入');
  await closePage(page);
});

test('自動填入：切成明碼的密碼欄不自動填，切回去才填', async () => {
  await seedEntry('right');
  await noAutoFill();
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=eyeButton', 500);
  // 打開自動填入，再送解鎖的通知，網頁收到會重新填一次
  const fillAgain = () => w.eval(`(async () => {
    await setSettings({ autoFill: true });
    const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(ORIGIN + '/press-login*')} });
    return (await chrome.tabs.sendMessage(tab.id, { type: 'unlocked' })).ok;
  })()`);
  await page.click('#eye');
  check(await fillAgain(), '網頁要收到解鎖的通知');
  await sleep(1500);
  const shown = await fieldValues(page);
  check(shown.u === '' && shown.p === '', '存著的密碼不能自己顯示在畫面上：' + JSON.stringify(shown));
  await page.click('#eye');
  await fillAgain();
  check(await until(async () => (await fieldValues(page)).p === 'right'), '切回去之後要照常自動填');
  await closePage(page);
});

// ---- 1.22.3：分得出按的是登入、離開還是不理，記使用者打的密碼 ----

const ALICE = { username: 'alice', password: 'Test-Only-1' };

async function typeLogin(page, password = ALICE.password, username = ALICE.username) {
  await typeInto(page, '#u', username);
  await typeInto(page, '#p', password);
}

const typeThenClick = (selector) => async (page) => {
  await typeLogin(page);
  await page.click(selector);
};

const typeThenEnter = async (page) => {
  await typeLogin(page);
  await page.press('Enter', 'Enter', 13, '\r');
};

// 密碼的最後三個字用網頁上的小鍵盤按，按完馬上按 selector。小鍵盤改的值沒有真人的 input 事件
const typeByKeypad = (selector) => async (page) => {
  await typeLogin(page, 'Test-Only-');
  for (const key of ['#k1', '#k2', '#k3', selector]) if (key) await page.click(key);
};

// 表單送到同一個路徑的網站。等送出後的那一頁載好才往下
async function waitSamePath(page) {
  check(await until(async () => (await page.url()).includes('try=1')), '送出後應該還在同一個路徑');
  await page.waitReady();
}

// 登入，網頁在原地顯示密碼錯誤，表單還在
async function failInPlace(page, password, username) {
  await typeLogin(page, password, username);
  await page.click('#go');
  await sleep(1500);
  check(await until(() => page.eval('!document.getElementById("err").hidden')), '應該顯示密碼錯誤');
}

// 整欄選起來重打
async function retypeInto(page, selector, text) {
  await page.click(selector);
  await page.eval(`document.querySelector(${JSON.stringify(selector)}).select()`);
  await page.send('Input.insertText', { text });
}

// 驗證碼打錯，網站在原地退回，只改驗證碼再按一次
async function retryCaptcha(page) {
  await typeInto(page, '#cap', 'xxxx');
  await failInPlace(page);
  await retypeInto(page, '#cap', '7788');
  await page.click('#go');
}

// 設新密碼的表單，新密碼打兩次再按送出
async function typeNewPassword(page) {
  await typeInto(page, '#p', 'Test-Only-1');
  await typeInto(page, '#p2', 'Test-Only-1');
  await page.click('#go');
}

// 只有密碼欄的表單，打好按送出
async function typePasswordOnly(page) {
  await typeInto(page, '#p', 'Test-Only-1');
  await page.click('#go');
}

// 先打了字，按網站的「產生密碼」，隔 1.5 秒再按送出
async function generateThenSubmit(page) {
  await typeInto(page, '#p', 'abc');
  await page.click('#make');
  check(await until(() => page.eval('document.getElementById("p").value === "Test-Only-made-1"')), '網站應該產生密碼');
  await sleep(1500);
  await page.click('#go');
}

// 先打 typed，網站的「產生密碼」按 times 次，再按註冊
const generateThenSignUp = (times, typed) => async (page) => {
  await typeInto(page, '#u', 'alice');
  if (typed) await typeInto(page, '#p', typed);
  for (let i = 1; i <= times; i++) {
    await page.click('#make');
    check(await until(() => page.eval('document.getElementById("p").value === "Test-Only-made-' + i + '"')), '網站應該產生第 ' + i + ' 次的密碼');
    // 隔 1 秒以上才是另一次，太快會當成同一次
    await sleep(1200);
  }
  await page.click('#go');
};

async function signUp(page) {
  await typeLogin(page);
  await typeInto(page, '#p2', ALICE.password);
  await page.click('#go');
}

// submit 填好註冊表單送出，成功後網頁原地多一行訊息，再點選單離開
const leaveAfterSignUp = (submit) => async (page) => {
  await submit(page);
  check(await until(() => page.eval('!document.getElementById("ok").hidden')), '應該註冊成功');
  await page.click('#menu');
};

async function changePassword(page) {
  await typeInto(page, '#p0', 'Test-Only-old');
  await typeInto(page, '#p', 'Test-Only-1');
  await typeInto(page, '#p2', 'Test-Only-1');
  await page.click('#go');
  await sleep(1200);
  check(await until(() => page.eval('!document.getElementById("ok").hidden')), '應該已經變更密碼');
  await page.click('#menu');
}

// 等網頁開的新分頁出現，再關掉
async function closeNewTab(urlEnd) {
  const tab = await until(async () => (await b.cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.endsWith(urlEnd)));
  check(tab, '連結應該開在新分頁');
  await b.cdp.send('Target.closeTarget', { targetId: tab.targetId });
}

// 有些測試頁停在「網站還在處理」，等這個訊號才往下。電腦再慢，測試也來得及先點別的東西
const siteGoesOn = (page) => page.eval('__goOn()');

// 同網站的 iframe 在同一個行程裡，從外層算出元素的位置再點
async function clickFrameElement(page, selector) {
  const c = await page.eval(`(() => {
    const frame = document.getElementById('f');
    const o = frame.getBoundingClientRect();
    const r = frame.contentDocument.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: o.left + frame.clientLeft + r.left + r.width / 2, y: o.top + frame.clientTop + r.top + r.height / 2 };
  })()`);
  await page.clickAt(c.x, c.y);
}

// 帳號存好，而且開了「這個網站自動填完就按登入」
async function autoSubmitOn() {
  await seedEntry('right');
  await w.eval("handlers['autoSubmit.set']({ host: '127.0.0.1', enabled: true }).then(() => true)");
}

// 帳號存好，而且有一條「自動填完才點登入鈕」的規則
async function clickRuleOn() {
  await seedEntry('right');
  await seedRules([{ path: '/press-login', selector: '#go', text: '登入', when: 'afterFill' }]);
}

// 小管家替使用者按過登入，網站才說要驗證碼，使用者打完再按登入
async function typeCaptchaAfterAutoLogin(page) {
  check(await until(() => page.eval('!document.getElementById("box").hidden')), '小管家按過登入之後，網站應該要驗證碼');
  // 隔 1 秒以上才是另一次，太快會當成同一次
  await sleep(1200);
  await typeInto(page, '#cap', '7788');
  await page.click('#go');
}

// 登入後密碼欄原地換成驗證碼欄，打完驗證碼再按一次
async function typeCodeInPlace(page) {
  check(await until(() => page.eval('document.querySelector(".pass").type === "text"')), '密碼欄應該換成驗證碼欄');
  // 隔 1 秒以上才是另一次，太快會當成同一次
  await sleep(1200);
  await typeInto(page, '.pass', '135790');
  await page.click('#go');
}

async function loginThenCode(page) {
  await typeInto(page, '.name', ALICE.username);
  await typeInto(page, '.pass', ALICE.password);
  await page.click('#go');
  await typeCodeInPlace(page);
}

// 登入，到了要打一次性密碼的下一頁，打好再送出
const loginThenOtp = (codePath) => async (page) => {
  await typeThenClick('#go')(page);
  check(await until(async () => (await page.url()).includes(codePath)), '登入後應該到一次性密碼那一頁，實際 ' + (await safeUrl(page)));
  await page.waitReady();
  await typeInto(page, '#code', '135790');
  await page.click('#go');
};

// 不換頁的網站：登入框收掉，換成一次性密碼的表單
async function loginThenSpaCode(page) {
  await typeThenClick('#go')(page);
  check(await until(() => page.eval('!!document.getElementById("code")')), '應該換成一次性密碼的表單');
  // 等 content script 重新找一次登入欄位
  await sleep(1500);
  const filled = await page.eval('document.getElementById("code").value');
  check(filled === '', '一次性密碼欄不能填東西：' + JSON.stringify(filled));
  await typeInto(page, '#code', '135790');
  await page.click('#go');
}

const aliceSaved = async () => {
  await seedEntry(ALICE.password, '127.0.0.1', ALICE.username);
  await noAutoFill();
};

// 密碼打錯，失敗頁換了一個網址，登入框還在
async function failElsewhere(page) {
  await typeLogin(page, 'Test-Only-wrong');
  await page.click('#go');
  check(await until(async () => new URL(await page.url()).pathname === '/press-fail'), '密碼錯應該到失敗頁');
  await page.waitReady();
  check(!(await anyPromptShown(page, 3000 / WAIT_FACTOR)), '登入失敗不能問要不要儲存');
}

// 一列一個案例，名稱是「儲存提示：」加 name。
// kind 是 /press-login 的哪一種頁面，framed 的放在同網站的 iframe 裡。prepare 在開頁面之前做。
// act 是打字和按的東西，沒寫就是小管家自己填、自己按。ends 是最後停在哪一頁，確定真的按到了。
// saved 是背景程式要記到的帳密，有寫就要跳提示。沒寫就不能跳，背景程式也不能留著打過的密碼。
// stored 是存著的密碼，做完不能變。
const PRESS_CASES = [
  { name: '標準按鈕，點按鈕', kind: 'plain', act: typeThenClick('#go'), saved: ALICE },
  { name: '標準按鈕，按 Enter', kind: 'plain', act: typeThenEnter, saved: ALICE },
  {
    name: '標準按鈕，Tab 到按鈕按空白鍵',
    kind: 'plain',
    act: async (page) => {
      await typeLogin(page);
      await page.press('Tab', 'Tab', 9);
      check((await page.eval('document.activeElement.id')) === 'go', 'Tab 應該移到登入按鈕');
      await page.press(' ', 'Space', 32, ' ');
    },
    saved: ALICE,
  },
  { name: 'div 做的按鈕', kind: 'divButton', act: typeThenClick('#go'), saved: ALICE },
  { name: '連結做的登入按鈕', kind: 'linkButton', act: typeThenClick('#go'), saved: ALICE },
  { name: '沒有文字的圖片連結', kind: 'imageLink', act: typeThenClick('#go'), saved: ALICE },
  { name: '表單外面的登入按鈕', kind: 'outside', act: typeThenClick('#go'), saved: ALICE },
  { name: '送出表單時把密碼換掉，點按鈕', kind: 'hashOnSubmit', act: typeThenClick('#go'), saved: ALICE },
  { name: '送出表單時把密碼換掉，按 Enter', kind: 'hashOnSubmit', act: typeThenEnter, saved: ALICE },
  { name: '按鈕自己把密碼換掉', kind: 'hashOnClick', act: typeThenClick('#go'), saved: ALICE },
  { name: '按下去 1.3 秒後才換掉再送出', kind: 'hashLate', act: typeThenClick('#go'), saved: ALICE },
  { name: '按下去先清空密碼欄，再用 fetch 登入', kind: 'clearFirst', act: typeThenClick('#go'), saved: ALICE },
  {
    // 帳號用按下去那一刻的，密碼那時還是空的，用後來的
    name: '按下去才填密碼欄，同時清空帳號欄',
    kind: 'fillOnClick',
    act: async (page) => {
      await typeInto(page, '#u', 'alice');
      await page.click('#go');
    },
    saved: ALICE,
  },
  { name: '按下去馬上把表單換成「登入中…」', kind: 'loading', act: typeThenClick('#go'), saved: ALICE },
  {
    name: '同一頁先打帳號再出現密碼欄',
    kind: 'twoStep',
    act: async (page) => {
      await typeInto(page, '#u', 'alice');
      await page.click('#next');
      await sleep(700);
      await page.click('#p');
      await typeInto(page, '#p', 'Test-Only-1');
      await page.click('#go');
    },
    saved: ALICE,
  },
  {
    name: '同一個欄位先當帳號再當密碼，退回去重打帳號',
    kind: 'oneField',
    act: async (page) => {
      for (const [text, button] of [['bob', '#next'], ['', '#back'], ['alice', '#next'], ['Test-Only-1', '#next']]) {
        if (text) await typeInto(page, '#x', text);
        await page.click(button);
        // 等 content script 重新找一次登入欄位。最後一次按完就離開這一頁了
        await sleep(700);
      }
    },
    saved: ALICE,
  },
  {
    name: '兩段式登入共用同一個欄位，打了密碼才按「上一步」改帳號，記到改過的帳號',
    kind: 'oneFieldKept',
    act: async (page) => {
      const step = async (text, button) => {
        await retypeInto(page, '#x', text);
        await page.click(button);
        // 等 content script 重新找一次登入欄位。最後一次按完就離開這一頁了
        await sleep(700);
      };
      await step('alice', '#next');
      await step('Test-Only-wrong', '#back');
      check((await page.eval('x.type + " " + x.value')) === 'text alice', '網頁應該把帳號填回同一個欄位');
      await step('bob', '#next');
      await step('Test-Only-bob', '#next');
    },
    saved: { username: 'bob', password: 'Test-Only-bob' },
  },
  { name: '改密碼成功，表單還在，點選單離開', kind: 'changePassword', act: changePassword, saved: { password: 'Test-Only-1' } },
  { name: '改密碼成功，表單還在，點只改網址的選單離開', kind: 'changePasswordSpa', act: changePassword, saved: { password: 'Test-Only-1' } },
  {
    name: '先打錯被退回，再打對',
    kind: 'retry',
    act: async (page) => {
      await typeLogin(page, 'Test-Only-wrong');
      await page.click('#go');
      await waitSamePath(page);
      await typeLogin(page);
      await page.click('#go');
    },
    saved: ALICE,
  },
  { name: '打完點「忘記密碼」', kind: 'forgotLink', act: typeThenClick('#forgot'), ends: '/press-forgot' },
  { name: '打完點只改網址的「忘記密碼」', kind: 'forgotSpa', act: typeThenClick('#forgot'), ends: '/press-forgot' },
  { name: '打完點「找回密碼」，登入那一層收起來', kind: 'findPassword', act: typeThenClick('#find'), ends: '/press-login' },
  { name: '在登入視窗打了密碼，按 × 關掉', kind: 'closeDialog', act: typeThenClick('#close'), ends: '/press-login' },
  { name: '打完按另一個表單的按鈕', kind: 'otherForm', act: typeThenClick('#lang') },
  {
    name: '密碼錯被退回登入頁，再點「忘記密碼」',
    kind: 'wrong',
    act: async (page) => {
      await typeLogin(page);
      await page.click('#go');
      await waitSamePath(page);
      await page.click('#forgot');
    },
    ends: '/press-forgot',
  },
  {
    name: '原地顯示密碼錯誤，再點「忘記密碼」',
    kind: 'wrongInPlace',
    act: async (page) => {
      await failInPlace(page);
      await page.click('#forgot');
    },
    ends: '/press-forgot',
  },
  {
    name: 'iframe 裡密碼錯，再點「忘記密碼」',
    kind: 'wrongFrame',
    framed: true,
    act: async (page) => {
      await clickFrameElement(page, '#u');
      await page.send('Input.insertText', { text: 'alice' });
      await clickFrameElement(page, '#p');
      await page.send('Input.insertText', { text: 'Test-Only-1' });
      await clickFrameElement(page, '#go');
      // 同網站的 iframe，外層的 content script 看得到 iframe 裡那一份準備好了沒
      const back = () => evalInContentScript(page, `!!(top.frames[0].location.search.includes('try=1') && top.frames[0].PK && top.frames[0].PK.contentLoaded)`);
      check(await until(back), 'iframe 應該被退回登入頁');
      await clickFrameElement(page, '#forgot');
    },
    ends: '/press-forgot',
  },
  {
    name: 'div 做的「簡訊登入」切換分頁',
    kind: 'smsTab',
    act: async (page) => {
      await typeThenClick('#sms')(page);
      check(await page.eval('document.getElementById("f").hidden'), '應該切到簡訊登入');
    },
    ends: '/press-login',
  },
  {
    name: '按「重填」再用網址列離開',
    kind: 'refill',
    act: async (page) => {
      await typeThenClick('#refill')(page);
      await sleep(300);
      await page.goto(ORIGIN + '/press-home', 500);
    },
  },
  { name: '按「取消」離開', kind: 'cancel', act: typeThenClick('#cancel') },
  { name: '登入成功後網頁自己點連結換頁', kind: 'clickHome', act: typeThenClick('#go'), saved: ALICE },
  { name: '登入鈕是沒有字的 div，登入成功後網頁自己點連結換頁', kind: 'blankClickHome', act: typeThenClick('#go'), saved: ALICE },
  {
    name: '按了登入、網站還在處理時，點會開新分頁的連結',
    kind: 'slow',
    act: async (page) => {
      await typeThenClick('#go')(page);
      await sleep(300);
      await page.click('#help');
      await closeNewTab('/press-help');
      await siteGoesOn(page);
    },
    saved: ALICE,
  },
  {
    name: '按了登入、網站還在處理時，按著 Ctrl 點連結',
    kind: 'slow',
    act: async (page) => {
      await typeThenClick('#go')(page);
      await sleep(300);
      const c = await page.centerOf('#orders');
      const ctrl = { button: 'left', clickCount: 1, modifiers: 2 };
      await page.mouse('mousePressed', c.x, c.y, { ...ctrl, buttons: 1 });
      await page.mouse('mouseReleased', c.x, c.y, { ...ctrl, buttons: 0 });
      await closeNewTab('/press-help');
      await siteGoesOn(page);
    },
    saved: ALICE,
  },
  {
    // 點了「忘記密碼」，背景程式會丟掉剛才那組。網站接著還是送出了，要重新交一次
    name: '按了登入、網站還沒送出時，點「忘記密碼」又留在原地',
    kind: 'hashLateForgot',
    act: async (page) => {
      await typeThenClick('#go')(page);
      await sleep(300);
      await page.click('#forgot');
      check(await page.eval('!document.getElementById("tip").hidden'), '應該在原地顯示說明');
      await siteGoesOn(page);
    },
    saved: ALICE,
  },
  { name: '按 Enter 時網頁先把密碼換掉，再自己點登入按鈕', kind: 'enterHashClick', act: typeThenEnter, saved: ALICE },
  { name: '按 Enter 1.3 秒後網頁才把密碼換掉，再自己點登入按鈕', kind: 'enterHashLateClick', act: typeThenEnter, saved: ALICE },
  { name: '按 Enter 時網頁先把密碼換掉，再讓瀏覽器送出', kind: 'enterHash', act: typeThenEnter, saved: ALICE },
  {
    name: '先打錯，再從清單選存著的帳號，由網頁自己送出',
    kind: 'autoGo',
    prepare: async () => {
      await seedEntry('right');
      await noAutoFill();
    },
    act: async (page) => {
      await failInPlace(page, 'Test-Only-wrong');
      await openAccountList(page);
      await page.clickShadow('test-user@example.test', 'DIV');
    },
  },
  {
    name: '先打錯，再重打，由網頁自己送出',
    kind: 'autoGo',
    act: async (page) => {
      await failInPlace(page, 'Test-Only-wrong');
      await retypeInto(page, '#p', 'right');
    },
    saved: { username: 'alice', password: 'right' },
  },
  {
    name: '先打錯，網頁換了一個新的密碼欄，馬上重打，由網頁自己送出',
    kind: 'freshField',
    act: async (page) => {
      await failInPlace(page, 'Test-Only-wrong');
      // 新的密碼欄過 0.4 秒才會歸到登入框，要在那之前打字
      await page.eval('freshField()');
      await page.send('Input.insertText', { text: 'right' });
    },
    saved: { username: 'alice', password: 'right' },
  },
  {
    name: '登入後沒理提示，從也有密碼欄的網頁點連結到下一頁，繼續問',
    kind: 'toBox',
    act: async (page) => {
      await typeThenClick('#go')(page);
      check(await promptShown(page), '登入後應該先問一次');
      await page.click('#more');
    },
    ends: '/press-help',
    saved: ALICE,
  },
  {
    name: '登入成功後登入框只是變透明，點連結離開',
    kind: 'fadeOut',
    act: async (page) => {
      await typeThenClick('#go')(page);
      check(await until(() => page.eval('document.getElementById("f").style.opacity === "0"')), '登入框應該變透明');
      await page.click('#menu');
    },
    saved: ALICE,
  },
  {
    name: '註冊成功，旁邊還有登入框，點連結離開',
    kind: 'signupBeside',
    act: leaveAfterSignUp(signUp),
    saved: ALICE,
  },
  {
    name: '註冊送到同一個路徑，成功頁上有登入框，點連結離開',
    kind: 'signupSamePath',
    act: async (page) => {
      await signUp(page);
      await waitSamePath(page);
      await page.click('#menu');
    },
    saved: ALICE,
  },
  { name: '只有一個密碼欄的註冊，成功後表單還在原地，點連結離開', kind: 'signupSingle', act: leaveAfterSignUp(typeThenClick('#go')), saved: ALICE },
  { name: '只有一個密碼欄的註冊，成功後表單還在原地，點只改網址的連結離開', kind: 'signupSingleSpa', act: leaveAfterSignUp(typeThenClick('#go')), saved: ALICE },
  {
    name: '只有一個密碼欄的註冊，送到同一個路徑，表單還在，點連結離開',
    kind: 'signupSingleSamePath',
    act: async (page) => {
      await typeThenClick('#go')(page);
      await waitSamePath(page);
      await page.click('#menu');
    },
    saved: ALICE,
  },
  { name: '用網頁上的小鍵盤打密碼，馬上按登入', kind: 'keypad', act: typeByKeypad('#go'), saved: { username: 'alice', password: 'Test-Only-123' } },
  { name: '用網頁上的小鍵盤打密碼，打滿就自己送出', kind: 'keypadAuto', act: typeByKeypad(), saved: { username: 'alice', password: 'Test-Only-123' } },
  { name: '自動填完按登入，網站送出時把密碼換掉', kind: 'hashOnSubmit', prepare: autoSubmitOn, stored: 'right' },
  { name: '自動填完按登入，按鈕自己把密碼換掉', kind: 'hashOnClick', prepare: autoSubmitOn, stored: 'right' },
  { name: '自動填完按登入，網站才說要驗證碼，打完再按登入', kind: 'captchaLater', prepare: autoSubmitOn, act: typeCaptchaAfterAutoLogin, stored: 'right' },
  { name: '自動點選登入鈕，網站才說要驗證碼，打完再按登入', kind: 'captchaLater', prepare: clickRuleOn, act: typeCaptchaAfterAutoLogin, stored: 'right' },
  { name: '表單裡的「忘記密碼」是送出按鈕', kind: 'forgotSubmit', act: typeThenClick('#forgot'), ends: '/press-forgot' },
  {
    name: '密碼錯被退回，再按表單裡的「忘記密碼」送出按鈕',
    kind: 'wrongForgotSubmit',
    act: async (page) => {
      await typeThenClick('#go')(page);
      await waitSamePath(page);
      await typeThenClick('#forgot')(page);
    },
    ends: '/press-forgot',
  },
  { name: '表單裡的「取消」是送出按鈕', kind: 'cancelSubmit', act: typeThenClick('#cancel') },
  { name: '設新密碼的表單，送出按鈕是「重設」', kind: 'resetSubmit', act: typeNewPassword, saved: { password: 'Test-Only-1' } },
  { name: '設新密碼的表單，送出按鈕上有「忘記密碼」', kind: 'resetForgot', act: typeNewPassword, saved: { password: 'Test-Only-1' } },
  {
    name: '改密碼的表單按「取消」送出按鈕',
    kind: 'changeCancel',
    act: async (page) => {
      await typeInto(page, '#p0', 'Test-Only-old');
      await typeInto(page, '#p', 'Test-Only-1');
      await typeInto(page, '#p2', 'Test-Only-1');
      await page.click('#cancel');
    },
  },
  { name: '只有一個密碼欄的重設密碼頁，送出按鈕是「重設」', kind: 'resetOne', act: typePasswordOnly, saved: { password: 'Test-Only-1' } },
  {
    name: '重設密碼頁的送出按鈕是「重設」，先打了字，按網站的「產生密碼」再送出',
    kind: 'resetGenerate',
    act: generateThenSubmit,
    saved: { password: 'Test-Only-made-1' },
  },
  {
    name: '設新密碼的表單由「忘記密碼」按鈕送出，先打了字，按網站的「產生密碼」再送出',
    kind: 'resetForgotGenerate',
    act: generateThenSubmit,
    saved: { password: 'Test-Only-made-1' },
  },
  {
    name: '在重設密碼頁按 Enter，1.3 秒後網頁把密碼換掉，再自己按「重設」',
    kind: 'resetEnterThenScript',
    act: async (page) => {
      await typeInto(page, '#p', 'Test-Only-1');
      await typeInto(page, '#p2', 'Test-Only-1');
      await page.press('Enter', 'Enter', 13, '\r');
    },
    saved: { password: 'Test-Only-1' },
  },
  { name: '只有密碼欄的保護頁，送出按鈕是「顯示」', kind: 'protectedPage', act: typePasswordOnly, saved: { password: 'Test-Only-1' } },
  {
    name: '兩段式登入，第二步點「忘記密碼」再回來登入，帳號還在',
    kind: 'twoStepForgot',
    act: async (page) => {
      await typeInto(page, '#u', 'alice');
      for (const button of ['#next', '#forgot', '#back']) {
        await page.click(button);
        // 等 content script 重新找一次登入欄位
        await sleep(700);
      }
      await typeInto(page, '#p', 'Test-Only-1');
      await page.click('#go');
    },
    saved: ALICE,
  },
  {
    name: '按了登入再打驗證碼，打滿就由網頁換掉密碼送出',
    kind: 'captchaAuto',
    act: async (page) => {
      await typeThenClick('#go')(page);
      await typeInto(page, '#cap', '7788');
    },
    saved: ALICE,
  },
  {
    name: '在驗證碼欄按 Enter，網頁自己點登入按鈕並換掉密碼',
    kind: 'captchaByScript',
    act: async (page) => {
      await typeLogin(page);
      await typeInto(page, '#cap', '7788');
      await page.press('Enter', 'Enter', 13, '\r');
    },
    saved: ALICE,
  },
  {
    name: '在驗證碼欄按 Enter，打錯一次，改了再按 Enter',
    kind: 'captchaByScript',
    act: async (page) => {
      await typeLogin(page);
      for (const code of ['xxxx', '7788']) {
        await typeInto(page, '#cap', code);
        await page.press('Enter', 'Enter', 13, '\r');
        // 隔 1 秒以上才是另一次，太快會當成同一次
        await sleep(1200);
      }
    },
    saved: ALICE,
  },
  {
    name: '驗證碼打錯一次，按「換一張」，只改驗證碼再按登入',
    kind: 'captchaRetry',
    act: async (page) => {
      await typeLogin(page);
      await typeInto(page, '#cap', 'xxxx');
      for (const button of ['#go', '#renew']) {
        await page.click(button);
        // 隔 1 秒以上才是另一次，太快會當成同一次
        await sleep(1200);
      }
      check(await until(() => page.eval('!document.getElementById("err").hidden')), '驗證碼打錯應該在原地顯示錯誤');
      await typeInto(page, '#cap', '7788');
      await page.click('#go');
    },
    saved: ALICE,
  },
  {
    name: '帳號打錯一次，只改帳號再按登入',
    kind: 'wrongName',
    act: async (page) => {
      await failInPlace(page, ALICE.password, 'alcie');
      await retypeInto(page, '#u', ALICE.username);
      await page.click('#go');
    },
    saved: ALICE,
  },
  {
    name: '同一頁有兩個登入框，在一個登入失敗，改到另一個打，由網頁自己按登入',
    kind: 'twoBoxes',
    act: async (page) => {
      await typeInto(page, '#staffName', 'bob');
      await typeInto(page, '#staffPass', 'Test-Only-wrong');
      await page.click('#staffGo');
      check(await until(() => page.eval('!document.getElementById("err").hidden')), '應該顯示密碼錯誤');
      await typeLogin(page);
    },
    saved: ALICE,
  },
  {
    name: '登入失敗，網頁把帳號還原成預先帶好的，再打那個帳號的密碼',
    kind: 'resetName',
    act: async (page) => {
      await retypeInto(page, '#u', 'alice');
      await typeInto(page, '#p', 'Test-Only-wrong');
      await page.click('#go');
      check(await until(() => page.eval('document.getElementById("u").value === "bob"')), '帳號應該還原成 bob');
      // 隔 1 秒以上才是另一次，太快會當成同一次
      await sleep(1200);
      await typePasswordOnly(page);
    },
    saved: { username: 'bob', password: 'Test-Only-1' },
  },
  { name: '登入鈕用程式送出，驗證碼打錯一次再按', kind: 'captchaByScript', act: retryCaptcha, saved: ALICE },
  { name: '按下去 1.3 秒後才換掉密碼，驗證碼打錯一次再按', kind: 'captchaLate', act: retryCaptcha, saved: ALICE },
  { name: '按鈕是「註冊」，驗證碼打錯一次再按', kind: 'signupCaptcha', act: retryCaptcha, saved: ALICE },
  { name: '登入按鈕只有圖示，驗證碼打錯一次再按', kind: 'iconCaptcha', act: retryCaptcha, saved: ALICE },
  {
    name: '打了字、按網站的「產生密碼」，馬上按註冊',
    kind: 'siteGenerator',
    act: async (page) => {
      await typeLogin(page, 'abc');
      for (const button of ['#make', '#go']) await page.click(button);
    },
    saved: { username: 'alice', password: 'Test-Only-made-1' },
  },
  { name: '網站自己的「產生密碼」按兩次，再註冊', kind: 'siteGenerator', act: generateThenSignUp(2), saved: { username: 'alice', password: 'Test-Only-made-2' } },
  { name: '「產生密碼」是送出按鈕，先打了字，產生後再註冊', kind: 'siteGeneratorSubmit', act: generateThenSignUp(1, 'abc'), saved: { username: 'alice', password: 'Test-Only-made-1' } },
  { name: '「產生密碼」是送出按鈕，按兩次再註冊', kind: 'siteGeneratorSubmit', act: generateThenSignUp(2), saved: { username: 'alice', password: 'Test-Only-made-2' } },
  {
    name: '註冊被退回，改用小管家產生的密碼，由網頁自己送出',
    kind: 'weakSignup',
    act: async (page) => {
      await failInPlace(page);
      const filled = await w.eval(`(async () => {
        const [tab] = await chrome.tabs.query({ url: ${JSON.stringify(ORIGIN + '/press-login*')} });
        const res = await fillPage(tab, { generatedPassword: 'Test-Only-made-1234' });
        return !!(res && res.ok);
      })()`);
      check(filled, '產生的密碼要填得進去');
    },
    saved: { username: 'alice', password: 'Test-Only-made-1234' },
  },
  { name: '自動點選登入鈕，1.3 秒後才把密碼換掉', kind: 'hashLate', prepare: clickRuleOn, stored: 'right' },
  { name: '登入後密碼欄原地變成驗證碼欄，記的是密碼', kind: 'codeInPlace', act: loginThenCode, saved: ALICE },
  { name: '同上，換的時候只清空，其他屬性都一樣', kind: 'codeInPlaceBare', act: loginThenCode, saved: ALICE },
  {
    name: '帳號已經存過，登入後密碼欄變成驗證碼欄，不問要不要更新',
    kind: 'codeInPlace',
    prepare: async () => {
      await seedEntry(ALICE.password, '127.0.0.1', ALICE.username);
      await noAutoFill();
    },
    act: loginThenCode,
    stored: ALICE.password,
  },
  { name: '自動填完按登入，密碼欄原地變成驗證碼欄，打完再按', kind: 'codeInPlaceBare', prepare: autoSubmitOn, act: typeCodeInPlace, stored: 'right' },
  {
    name: '從登入切到註冊，密碼欄變成 Email 欄',
    kind: 'signupInPlace',
    act: async (page) => {
      await page.click('#tab');
      // 等 content script 重新找一次登入欄位
      await sleep(700);
      await typeInto(page, '.name', 'alice');
      await typeInto(page, '.pass', 'alice@example.test');
      await typeInto(page, '.fresh', 'Test-Only-1');
      await page.click('#go');
    },
    saved: { username: 'alice@example.test', password: 'Test-Only-1' },
  },
  {
    name: '登入失敗，網站只清空密碼欄，先按「顯示密碼」再打',
    kind: 'eyeAfterFail',
    act: async (page) => {
      await typeLogin(page, 'Test-Only-wrong');
      await page.click('#go');
      check(await until(() => page.eval('document.getElementById("p").value === ""')), '登入失敗應該清空密碼欄');
      await page.click('#eye');
      // 等 content script 重新找一次登入欄位
      await sleep(700);
      await typeInto(page, '#p', ALICE.password);
      await page.click('#go');
    },
    saved: ALICE,
  },
  {
    name: '密碼欄還是空的就先按「顯示密碼」，再打',
    kind: 'eyeButton',
    act: async (page) => {
      await page.click('#eye');
      // 等 content script 重新找一次登入欄位
      await sleep(700);
      await typeThenClick('#go')(page);
    },
    saved: ALICE,
  },
  {
    name: '按「顯示密碼」時連提示文字一起換的網站，照樣記到打的密碼',
    kind: 'eyeHint',
    act: async (page) => {
      await typeLogin(page);
      await page.click('#eye');
      // 等 content script 重新找一次登入欄位
      await sleep(700);
      await page.click('#go');
    },
    saved: ALICE,
  },
  {
    name: '游標進密碼欄就清掉 placeholder 的網站，打到一半按「顯示密碼」',
    kind: 'eyePlaceholder',
    act: async (page) => {
      await typeLogin(page, 'Test-');
      await page.click('#eye');
      // 等 content script 重新找一次登入欄位
      await sleep(700);
      await typeAtEnd(page, '#p', 'Only-1');
      await page.click('#go');
    },
    saved: ALICE,
  },
  { name: '下一頁是遮起來的一次性密碼，網址跟登入頁一樣（CAS）', kind: 'cas', act: loginThenOtp('kind=casCode'), saved: ALICE },
  { name: '帳號存過，下一頁是遮起來的一次性密碼（CAS），不問要不要更新', kind: 'cas', prepare: aliceSaved, act: loginThenOtp('kind=casCode'), stored: ALICE.password },
  { name: '下一頁的一次性密碼欄跟密碼欄同名（GlobalProtect、F5 的 VPN）', kind: 'vpn', act: loginThenOtp('/press-code'), saved: ALICE },
  { name: '帳號存過，下一頁的一次性密碼欄跟密碼欄同名，不問要不要更新', kind: 'vpn', prepare: aliceSaved, act: loginThenOtp('/press-code'), stored: ALICE.password },
  { name: '帳號、密碼、一次性密碼在同一頁，都遮起來', kind: 'withOtp', act: async (page) => { await typeLogin(page); await typeInto(page, '#otp', '135790'); await page.click('#go'); }, saved: ALICE },
  { name: '不換頁，登入框換成遮起來、叫 token 的一次性密碼欄', kind: 'codeSpa', act: loginThenSpaCode, saved: ALICE },
  { name: '帳號存過，不換頁，登入框換成叫 token 的一次性密碼欄，不問要不要更新', kind: 'codeSpa', prepare: aliceSaved, act: loginThenSpaCode, stored: ALICE.password },
  {
    name: '下一頁的驗證碼遮起來，一格打一個字',
    kind: 'boxes',
    act: async (page) => {
      await typeThenClick('#go')(page);
      check(await until(async () => (await page.url()).includes('/press-code')), '登入後應該到驗證碼那一頁');
      await page.waitReady();
      for (const i of [1, 2, 3, 4]) await typeInto(page, '#c' + i, '7');
      await page.click('#go');
    },
    saved: ALICE,
  },
  { name: '下一頁是寄到信箱的驗證碼，記的帳號不能變成驗證碼', kind: 'mailCode', act: loginThenOtp('/press-code'), saved: ALICE },
  { name: '註冊完到登入頁，欄位名稱都一樣，照樣問', kind: 'signupToLogin', act: async (page) => { await typeInto(page, '#u', ALICE.username); await typeNewPassword(page); }, ends: '/press-fail', saved: ALICE },
  { name: '只有一個密碼欄的註冊，註冊完到登入頁，欄位名稱都一樣，照樣問', kind: 'signupOne', act: typeThenClick('#go'), ends: '/press-fail', saved: ALICE },
  { name: '只有一個密碼欄的註冊，按 Enter，註冊完到登入頁，照樣問', kind: 'signupOne', act: typeThenEnter, ends: '/press-fail', saved: ALICE },
  { name: '只有一個密碼欄的註冊，一按按鈕就變成「處理中」，註冊完到登入頁，照樣問', kind: 'signupOneBusy', act: typeThenClick('#go'), ends: '/press-fail', saved: ALICE },
  {
    name: '看不出是註冊的頁面，用小視窗填了產生的密碼，送出後到登入頁，照樣問',
    kind: 'unclear',
    act: async (page) => {
      await typeInto(page, '#u', ALICE.username);
      await w.eval(`chrome.tabs.query({ url: ${JSON.stringify(ORIGIN + '/press-login*')} }).then(([tab]) => fillPage(tab, { generatedPassword: 'Test-Only-gen-1' }))`);
      await page.click('#go');
    },
    ends: '/press-fail',
    saved: { username: ALICE.username, password: 'Test-Only-gen-1' },
  },
  {
    name: '看不出是註冊的頁面，沒有送出按鈕，用小視窗填了產生的密碼，按 Enter，註冊完到登入頁，照樣問',
    kind: 'unclearNoButton',
    act: async (page) => {
      await typeInto(page, '#u', ALICE.username);
      await w.eval(`chrome.tabs.query({ url: ${JSON.stringify(ORIGIN + '/press-login*')} }).then(([tab]) => fillPage(tab, { generatedPassword: 'Test-Only-gen-1' }))`);
      await page.press('Enter', 'Enter', 13, '\r');
    },
    ends: '/press-fail',
    saved: { username: ALICE.username, password: 'Test-Only-gen-1' },
  },
  {
    name: '看不出是註冊的頁面，填了產生的密碼又自己改掉，送出後到登入頁，當成登入失敗',
    kind: 'unclear',
    act: async (page) => {
      await typeInto(page, '#u', ALICE.username);
      await w.eval(`chrome.tabs.query({ url: ${JSON.stringify(ORIGIN + '/press-login*')} }).then(([tab]) => fillPage(tab, { generatedPassword: 'Test-Only-gen-1' }))`);
      await retypeInto(page, '#p', ALICE.password);
      await page.click('#go');
      check(await until(async () => new URL(await page.url()).pathname === '/press-fail'), '應該到登入頁');
      await page.waitReady();
      check(!(await anyPromptShown(page, 3000 / WAIT_FACTOR)), '不能問要不要儲存');
      await page.click('#forgot');
    },
    ends: '/press-forgot',
  },
  {
    name: '登入頁把密碼欄標成新密碼，密碼打錯不能問',
    kind: 'markedLogin',
    act: async (page) => {
      await typeThenClick('#go')(page);
      check(await until(async () => new URL(await page.url()).pathname === '/press-fail'), '密碼錯應該到失敗頁');
      await page.waitReady();
      check(!(await anyPromptShown(page, 3000 / WAIT_FACTOR)), '登入失敗不能問要不要儲存');
      await page.click('#forgot');
    },
    ends: '/press-forgot',
  },
  // 固定的登入金鑰也叫 token（Kubernetes Dashboard、Vault），前面沒有登入過就是登入
  { name: '只有一個叫 token 的欄位的登入頁', kind: 'tokenOnly', act: typePasswordOnly, saved: { password: 'Test-Only-1' } },
  // 有些網站把密碼欄標成 one-time-code，只是不想讓瀏覽器自動填
  { name: '密碼欄標成 one-time-code 的登入頁', kind: 'fakeOneTime', act: typeThenClick('#go'), saved: ALICE },
  {
    name: '剛登入過一個帳號，馬上用兩段式登入換另一個，密碼欄的名稱看不出是密碼',
    kind: 'plain',
    act: async (page) => {
      await typeLogin(page, 'Test-Only-first', 'first');
      await page.click('#go');
      check(await until(async () => new URL(await page.url()).pathname === '/press-home'), '先登入第一個帳號');
      await page.goto(ORIGIN + '/press-login?kind=stepOne', 500);
      await typeInto(page, '#u', ALICE.username);
      await page.click('#go');
      check(await until(async () => (await page.url()).includes('kind=stepTwo')), '應該到第二步');
      await page.waitReady();
      await typeInto(page, '#p', ALICE.password);
      await page.click('#go');
    },
    saved: ALICE,
  },
  {
    name: '密碼錯，失敗頁的網址不一樣（Keycloak），再點「忘記密碼」',
    kind: 'failElsewhere',
    act: async (page) => {
      await failElsewhere(page);
      await page.click('#forgot');
    },
    ends: '/press-forgot',
  },
  {
    name: '密碼錯，失敗頁的網址不一樣（Keycloak），重打對了才問',
    kind: 'failElsewhere',
    act: async (page) => {
      await failElsewhere(page);
      await typeLogin(page);
      await page.click('#go');
    },
    saved: ALICE,
  },
];

// 測試頁上方留白，不然儲存提示會蓋住送出按鈕
const SPACER = '<p style="height: 160px"></p>';

async function pressCase({ kind, framed, prepare, act, ends = '/press-home', saved, stored }) {
  if (prepare) await prepare();
  const page = await open();
  const login = '/press-login?kind=' + kind;
  await page.goto(ORIGIN + (framed ? '/wrap?src=' + encodeURIComponent(login) : login), framed ? 1500 : 500);
  if (act) await act(page);
  check(await until(async () => new URL(await page.url()).pathname === ends), '最後應該停在 ' + ends + '，實際 ' + (await safeUrl(page)));
  if (saved) {
    check(await promptShown(page), '應該跳儲存提示');
    const got = await pendingNow();
    check(got && Object.keys(saved).every((k) => got[k] === saved[k]), '背景程式要記到打的帳密：' + JSON.stringify(got));
  } else {
    // until 會把時間放寬，這裡要的就是盯著 4 秒
    check(!(await anyPromptShown(page, 4000 / WAIT_FACTOR)), '不應該跳儲存提示');
    const got = await pendingNow();
    check(got === null, '背景程式不應該留著帳密：' + JSON.stringify(got));
  }
  if (stored) {
    const now = await w.eval('loadEntries().then((list) => list.map((e) => e.password).join())');
    check(now === stored, '存著的密碼不能變：' + now);
  }
  await closePage(page);
}

for (const c of PRESS_CASES) test('儲存提示：' + c.name, () => pressCase(c));

test('儲存提示：點「忘記密碼」時丟不掉剛才那組，主控台要有警告', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=hashLateForgot', 500);
  await typeLogin(page);
  await withFailing('pending.clear', async () => {
    await page.click('#forgot');
    check(await until(() => page.console.some((line) => line.startsWith('warning:') && line.includes('測試用的失敗')), 3000), '主控台：' + JSON.stringify(page.console));
  });
  await closePage(page);
});

// [HTML, 算什麼]。按的是 data-hit，沒寫就是最外層那個元素。登入欄位在另外的表單 #f 裡，第三個是 true 就當作不在任何表單裡。
const PRESS_KINDS = [
  // 1. 整段是重填、取消、顯示密碼這類字，或 reset 按鈕
  ['<button>重 填</button>', null],
  ['<a href="/press-home">取消</a>', null],
  ['<button aria-label="Show password"></button>', null],
  ['<span style="cursor:pointer">顯示密碼</span>', null],
  ['<input type="reset" value="登入">', null],
  ['<button type="reset">送出</button>', null],
  ['<button>×</button>', null],
  ['<button aria-label="Close"><svg data-hit width="16" height="16"></svg></button>', null],
  ['<span style="cursor:pointer">關閉</span>', null],
  // 2. 有忘記密碼這類字
  ['<button>忘記密碼？</button>', 'leave'],
  ['<a href="#">忘記密碼？</a>', 'leave'],
  ['<a href="/press-forgot" target="_blank">忘記密碼？</a>', 'leave'],
  ['<a href="javascript:;">找回密碼</a>', 'leave'],
  ['<a href="/press-home" role="button">無法登入？</a>', 'leave'],
  ['<div style="cursor:pointer">忘記<b data-hit>帳號或密碼</b></div>', 'leave'],
  ['<span onclick="">Forgot password?</span>', 'leave'],
  // 自己沒有字時看圖片的 alt，看得出是登入、離開、取消才用
  ['<a href="/press-forgot"><img data-hit alt="忘記密碼"></a>', 'leave'],
  ['<a href="/press-home"><img data-hit alt="取消"></a>', null],
  ['<a href="/press-home"><img data-hit alt="登入"></a>', 'login'],
  ['<a href="/press-home"><img data-hit alt="公司標誌"></a>', 'login'],
  ['<a href="/press-home"><img alt=""><img data-hit alt="忘記密碼"></a>', 'leave'],
  ['<button><img data-hit alt="忘記密碼">登入</button>', 'login'],
  // 3. 標準按鈕或連結，沒有文字
  ['<button><svg data-hit width="16" height="16"></svg></button>', 'login'],
  ['<input type="image" alt="" width="20" height="20">', 'login'],
  ['<a href="/press-home"><img data-hit alt="" width="20" height="20"></a>', 'login'],
  ['<a href="/press-home">→</a>', 'login'],
  // 4. 標準按鈕或連結，有登入的字
  ['<a href="/press-home">會員登入</a>', 'login'],
  ['<a href="/press-home">GO</a>', 'login'],
  ['<a href="/press-home" target="_blank">簡訊登入</a>', 'login'],
  ['<form><button data-hit>使用 Google 登入</button></form>', 'login'],
  // 5. 連到另一個網頁的連結
  ['<a href="/press-home">我的訂單</a>', 'leave'],
  ['<a href="/press-home" target="_top"><b data-hit>我的訂單</b></a>', 'leave'],
  ['<a href="/press-login?kind=other">English</a>', 'leave'],
  ['<a href="http://localhost:' + PORT + '/press-login?kind=plain">另一台</a>', 'leave'],
  // 開在別的分頁或視窗，使用者還在登入頁
  ['<a href="/press-home" target="_blank">使用說明</a>', null],
  ['<a href="/press-home" target="help">使用說明</a>', null],
  // 6. 另一個表單裡的按鈕
  ['<form><button data-hit>換成英文</button></form>', 'leave'],
  ['<form><span data-hit role="button">換成英文</span></form>', 'leave'],
  ['<div><button data-hit form="lang">換成英文</button><form id="lang"></form></div>', 'leave'],
  ['<form><a data-hit href="/press-home" role="button">換成英文</a></form>', 'leave'],
  // 7. 其他標準按鈕或連結
  ['<form><button data-hit>換成英文</button></form>', 'login', true],
  ['<button>換成英文</button>', 'login'],
  ['<button form="f">換一張</button>', 'login'],
  ['<a href="/press-home" role="button">我的訂單</a>', 'login'],
  ['<a href="/press-login?kind=plain#more">進階</a>', 'login'],
  ['<form><a data-hit href="#more">進階</a></form>', 'login'],
  ['<a href="javascript:void 0">進階</a>', 'login'],
  ['<a href="mailto:help@example.test">聯絡我們</a>', 'login'],
  ['<a>進階</a>', 'login'],
  // 8. 按得下去的 div、span，整段是登入的意思
  ['<div style="cursor:pointer"><b data-hit>登 入</b></div>', 'login'],
  ['<span onclick="">登入系統</span>', 'login'],
  ['<img onclick="" alt="登入" width="20" height="20">', 'login'],
  // 9. 其他
  ['<div style="height:20px"></div>', null],
  ['<div>登入</div>', null],
  ['<div style="cursor:pointer">簡訊登入</div>', null],
  ['<div style="cursor:pointer">註冊</div>', null],
  ['<div style="cursor:pointer">忘記密碼的話請帶身分證件到一樓服務台辦理重設</div>', null],
  ['<label style="cursor:pointer">登入</label>', null],
  ['<label style="cursor:pointer"><input data-hit type="checkbox">登入</label>', null],
  ['<input value="登入" style="cursor:pointer">', null],
  ['<select style="cursor:pointer"><option>登入</option></select>', null],
  ['<details><summary data-hit style="cursor:pointer">登入</summary></details>', null],
];

// [HTML, 登入框由這顆按鈕送出要不要記, 設新密碼的表單由這顆按鈕送出要不要記]
const SUBMIT_BUTTONS = [
  ['<button>登入</button>', true, true],
  ['<button>訂閱</button>', true, true],
  ['<button><svg width="16" height="16"></svg></button>', true, true],
  // 真的會送出表單的「顯示」「重設」「清除」，是看內容或重設密碼的按鈕
  ['<button>顯示</button>', true, true],
  ['<input type="submit" value="Show">', true, true],
  ['<button>重設</button>', true, true],
  ['<input type="submit" value="Reset">', true, true],
  ['<button>清 除</button>', true, true],
  ['<button>取 消</button>', false, false],
  ['<input type="submit" value="Cancel">', false, false],
  ['<button>關閉</button>', false, false],
  ['<button><img alt="取消"></button>', false, false],
  // 有些重設密碼頁的按鈕上就有「忘記密碼」
  ['<button>忘記密碼？</button>', false, true],
  ['<input type="image" alt="Forgot password?">', false, true],
  ['<button>無法登入</button>', false, true],
];

test('儲存提示：分得出按的東西算登入、離開還是不理', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=plain', 500);
  const wrong = await evalInContentScript(
    page,
    `(() => {
      const box = document.body.appendChild(document.createElement('div'));
      const pressOn = (html, noForm) => {
        box.innerHTML = html;
        return PK.loginPress.pressKind(box.querySelector('[data-hit]') || box.firstElementChild, () => (noForm ? null : document.getElementById('f')));
      };
      const kind = (press) => press && press.kind;
      return [
        ...${JSON.stringify(PRESS_KINDS)}.filter(([html, want, noForm]) => kind(pressOn(html, noForm)) !== want),
        ...${JSON.stringify(SUBMIT_BUTTONS)}.filter(([html, ...want]) => {
          box.innerHTML = html;
          return [false, true].some((newPassword, i) => PK.loginPress.submitCounts(box.firstElementChild, newPassword) !== want[i]);
        }),
      ];
    })()`
  );
  check(wrong.length === 0, '算錯的（後面是應該算什麼）：' + JSON.stringify(wrong));
  await closePage(page);
});

// [密碼欄裡的字, 網頁依序做的事, 最後還算不算密碼欄]。x 是那個欄位，一開始是 type="password"，沒有別的屬性
const REUSE_CASES = [
  // 網站的「顯示密碼」
  ['Test-Only-1', ['x.type = "text"'], true],
  ['', ['x.type = "text"'], true],
  ['Test-Only-1', ['x.type = "text"', 'x.value = ""'], true],
  ['Test-Only-1', ['x.type = "text"', 'x.type = "password"', 'x.type = "text"'], true],
  // 「顯示密碼」連提示文字這些一起換，字還在就算，切回去再切過來也算。之後又換別的就不算了
  ...['placeholder', 'aria-label', 'name', 'autocomplete'].flatMap((attr) => {
    const set = (value) => 'x.setAttribute("' + attr + '", "' + value + '")';
    return [
      ['Test-Only-1', ['x.type = "text"; ' + set('shown')], true],
      ['Test-Only-1', ['x.type = "text"; ' + set('shown'), 'x.type = "password"; ' + set('hidden'), 'x.type = "text"; ' + set('shown')], true],
      ['Test-Only-1', ['x.type = "text"; ' + set('shown'), set('code')], false],
      ['Test-Only-1', ['x.type = "text"; x.value = ""; ' + set('code')], false],
    ];
  }),
  // 換成別的用途，同時填上別的字，例如兩段式登入退回去填帳號。第二列的字剛好跟密碼一樣長
  ['Test-Only-1', ['x.type = "text"; x.name = "username"; x.value = "alice"'], false],
  ['Test-Only-1', ['x.type = "text"; x.name = "username"; x.value = "alice-login"'], false],
  // 換成驗證碼欄，晚一步才清空。名稱本來就像驗證碼的不算換用途
  ['Test-Only-1', ['x.type = "text"; x.name = "otp"', 'x.value = ""'], false],
  ...['簡訊驗證碼', '验证码', '認証コード', '인증번호'].map((hint) => ['Test-Only-1', ['x.type = "text"; x.placeholder = "' + hint + '"', 'x.value = ""'], false]),
  ['Test-Only-1', ['x.type = "password"; x.name = "verify_password"', 'x.type = "text"; x.placeholder = "shown"'], true],
  // 網站的「產生密碼」同一刻填上新密碼、切成明碼、換提示文字。換上的名稱還寫著密碼，字不一樣也算
  ['Test-Only-1', ['x.type = "text"; x.setAttribute("aria-label", "密碼，已顯示"); x.value = "Site-Made-99"'], true],
  ...['New password', 'passwd', 'pwd_text', '密码', 'パスワードを表示中', '비밀번호 표시됨'].map((hint) => ['Test-Only-1', ['x.type = "text"; x.placeholder = "' + hint + '"; x.value = "Site-Made-99"'], true]),
  // 一次性密碼也有「密碼」兩個字，不管是晚一步才清空，還是已經填上別的字
  ...['一次性密碼', '動態密碼', '簡訊密碼', '一次性密码', '动态密码', '短信密码', 'ワンタイムパスワード', '일회용 비밀번호', '일회용비밀번호', 'one-time password', 'One time password', 'oneTimePassword'].flatMap((hint) => [
    ['Test-Only-1', ['x.type = "text"; x.placeholder = "' + hint + '"', 'x.value = ""'], false],
    ['Test-Only-1', ['x.type = "text"; x.placeholder = "' + hint + '"; x.value = "135790"'], false],
  ]),
  // name 一直是 password，這次換掉的是提示文字，換成了帳號或別的
  ['Test-Only-1', ['x.type = "password"; x.name = "password"; x.placeholder = "密碼"', 'x.type = "text"; x.placeholder = "帳號"; x.value = "alice"'], false],
  ['Test-Only-1', ['x.type = "password"; x.name = "password"; x.placeholder = "密碼"', 'x.type = "text"; x.placeholder = "裝置名稱"; x.value = "Edge on Windows"'], false],
  // 換成帳號欄，晚一步才填帳號。id 裡有 login 的密碼欄也一樣
  ['Test-Only-1', ['x.type = "text"; x.name = "username"', 'x.value = "alice"'], false],
  ['Test-Only-1', ['x.type = "text"; x.placeholder = "帳號"', 'x.value = "alice"'], false],
  ['Test-Only-1', ['x.type = "password"; x.id = "login-password"; x.name = "password"', 'x.type = "text"; x.name = "username"', 'x.value = "alice"'], false],
  // 換成只寫 code 的驗證碼欄，晚一步才清空
  ['Test-Only-1', ['x.type = "text"; x.name = "code"; x.placeholder = "6-digit code"', 'x.value = ""'], false],
  // 「顯示密碼」換上的名稱有 code、login、account，但那個屬性本來就有，或自己寫著密碼
  ['Test-Only-1', ['x.type = "password"; x.placeholder = "Passcode"', 'x.type = "text"; x.placeholder = "Passcode (shown)"'], true],
  ['Test-Only-1', ['x.type = "password"; x.name = "login_pass"', 'x.type = "text"; x.name = "login_text"'], true],
  ['Test-Only-1', ['x.type = "text"; x.setAttribute("aria-label", "Password for your account, shown")'], true],
  // 名稱沒變，只換了別的字，分不出來，照樣算
  ['Test-Only-1', ['x.type = "text"; x.value = "alice"'], true],
  // 換成別的用途，同時清空
  ['Test-Only-1', ['x.type = "text"; x.value = ""'], false],
  ['Test-Only-1', ['x.type = "text"', 'x.type = "password"', 'x.type = "text"; x.value = ""'], false],
  // 欄位本來就是空的，換成別的用途時名稱變了。先按過「顯示密碼」的也一樣
  ...['name', 'id', 'autocomplete', 'placeholder', 'aria-label', 'maxlength', 'inputmode'].flatMap((attr) => [
    ['', ['x.type = "text"; x.setAttribute("' + attr + '", "6")'], false],
    ['', ['x.type = "text"', 'x.setAttribute("' + attr + '", "6")'], false],
  ]),
  // 名稱變過就不算了，之後換回來也一樣，例如游標進欄位就清掉 placeholder
  ['', ['x.type = "text"; x.placeholder = "驗證碼"', 'x.placeholder = ""'], false],
  // 換成 text 以外的，之後再換成 text 也不算
  ...['email', 'tel', 'number'].flatMap((type) => [
    ['', ['x.type = "' + type + '"'], false],
    ['', ['x.type = "' + type + '"', 'x.type = "text"'], false],
  ]),
];

// [遮起來的欄位（type="password"）的屬性, 算不算登入密碼欄]。這裡沒有登入過，像不像要看名稱寫得清不清楚
const CODE_NAMES = [
  // 清楚寫著一次性密碼、驗證碼
  ...['otp', 'OTP', 'otpCode', 'otp_code', 'user_otp', 'userOtp', 'txtOTP', 'totp', 'totpCode', 'otpPassword', 'OTPPassword', 'one_time_password', 'oneTimePassword', 'one-time-code',
    'smsCode', 'sms_code', 'verifyCode', 'verification_code', 'vcode', 'captcha'].map((name) => ['name="' + name + '"', false]),
  ...['一次性密碼', '請輸入動態密碼', '簡訊密碼', '驗證碼', '一次性密码', '验证码', 'ワンタイムパスワード', '認証コード', '일회용 비밀번호', '인증번호', 'One-time password', 'Enter the OTP'].map((hint) => ['placeholder="' + hint + '"', false]),
  ['aria-label="One-time password"', false],
  // 不想讓瀏覽器自動填的寫法，不影響
  ['name="otp" autocomplete="new-password"', false],
  // 一格一個字：驗證碼，或「請輸入密碼的第 3、5、7 個字」
  ['name="password" maxlength="1"', false],
  // 登入密碼欄。名稱裡剛好有這些字母的也是
  ...['', 'password', 'passwd', 'pwd', 'pass', 'user_pass', 'rootPassword', 'rootpassword', 'root_password', 'rootpass', 'ROOTPASS', 'secret', 'verify_password', 'passwordVerification'].map((name) => ['name="' + name + '"', true]),
  // 有些網站的登入密碼就叫這個，要剛登入過才算一次性密碼
  ...['token', 'code', 'passcode', 'pin', 'accessCode', 'securityCode'].map((name) => ['name="' + name + '"', true]),
  // 同時寫了密碼，分不出來的照舊
  ['name="password" placeholder="一次性密碼"', true],
  ['name="otp" placeholder="密碼"', true],
  ['name="otp" autocomplete="current-password"', true],
  ['placeholder="密碼或一次性密碼"', true],
  ['placeholder="Password or OTP"', true],
  ['name="password" autocomplete="one-time-code"', true],
];

test('自動填入：遮起來的欄位，看名稱分得出是登入密碼還是一次性密碼', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=plain', 500);
  const wrong = await evalInContentScript(
    page,
    `(() => {
      const box = document.body.appendChild(document.createElement('div'));
      return ${JSON.stringify(CODE_NAMES)}.filter(([attrs, want]) => {
        box.innerHTML = '<input type="password" ' + attrs + '>';
        return PK.contentFields.isPasswordField(box.firstChild) !== want;
      });
    })()`
  );
  check(wrong.length === 0, '算錯的（後面是應該算不算登入密碼欄）：' + JSON.stringify(wrong));
  await closePage(page);
});

// 讓網頁改過欄位之後，content script 收到通知
const observed = 'await new Promise((r) => setTimeout(r, 0));';

test('儲存提示：分得出密碼欄是按了「顯示密碼」，還是換成別的用途', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=plain', 500);
  const rows = REUSE_CASES.map(([value, steps, want]) => `[${JSON.stringify([value, steps, want])}, [${steps.map((step) => '() => { ' + step + '; }').join(', ')}]]`);
  const wrong = await evalInContentScript(
    page,
    `(async () => {
      const wrong = [];
      let x;
      for (const [row, steps] of [${rows.join(', ')}]) {
        x = document.createElement('input');
        x.type = 'password';
        x.value = row[0];
        document.getElementById('f').append(x);
        // 跟重新掃描一樣，記下還是密碼欄時的樣子
        PK.contentFields.detectGroups();
        for (const step of steps) {
          step();
          ${observed}
        }
        if (PK.contentFields.isPasswordField(x) !== row[2]) wrong.push(row);
        x.remove();
      }
      return wrong;
    })()`
  );
  check(wrong.length === 0, '算錯的（最後是應該算不算密碼欄）：' + JSON.stringify(wrong));
  await closePage(page);
});

// 網頁用程式改密碼欄的內容時，小管家不會重新掃描，要靠真人的動作才知道裡面還有沒有字
test('儲存提示：真人一有動作，就記下密碼欄裡有沒有字', async () => {
  const page = await open();
  await page.goto(ORIGIN + '/press-login?kind=plain', 500);
  const onPage = (code) => evalInContentScript(page, `(async () => { const p = document.getElementById('p'); ${code} ${observed} return PK.contentFields.isPasswordField(p); })()`);
  // 換 type 會重新掃描一次，等掃描記完，之後只改內容
  const startWith = async (value) => {
    await onPage(`p.type = 'password'; p.value = '${value}';`);
    await sleep(700);
  };
  for (const [what, act] of [
    ['按下滑鼠', () => page.clickAt(600, 500)],
    ['按鍵', () => page.press('Shift', 'ShiftLeft', 16)],
  ]) {
    await startWith('Test-Only-1');
    await onPage(`p.value = '';`);
    await act();
    check(await onPage(`p.type = 'text';`), what + '時密碼欄已經是空的，切成 text 是「顯示密碼」');
  }
  await startWith('');
  await onPage('p.focus();');
  await page.send('Input.insertText', { text: 'Test-Only-1' });
  check(!(await onPage(`p.type = 'text'; p.value = '';`)), '打過字，切成 text 時清空，是換成別的用途');
  await closePage(page);
});

// ---- 多國語系：另外開繁中以外介面的瀏覽器 ----

// 同一個擴充功能、同一個測試伺服器，只換瀏覽器的介面語言。用完就關。
// pick 是開好之後從語言選單選的語言：瀏覽器沒有台語介面，台語要用繁中瀏覽器開再選。
async function withLang(lang, fn, { pick } = {}) {
  await inOwnBrowser(lang, { lang }, async (lb) => {
    const sw = await findServiceWorker(lb.cdp);
    if (!sw) throw new Error(lang + ' 的瀏覽器沒裝起來擴充功能');
    const lw = await attachWorker(lb.cdp, sw);
    await until(() => lw.eval("typeof handlers === 'object'"), 10000);
    await quietIdle(lw);
    if (pick) await lw.eval(`handlers['language.set']({ language: ${JSON.stringify(pick)} }).then(() => true)`);
    await fn({ cdp: lb.cdp, lw, base: 'chrome-extension://' + sw.url.split('/')[2] + '/' });
  });
}

// 另外開一個瀏覽器跑 body，用完一定關掉。沒過時，關之前先把這個瀏覽器裡的頁面截圖。
async function inOwnBrowser(tag, launchOptions, body) {
  const lb = await launch(browserPath, extDir, launchOptions);
  const pagesBefore = new Set(openPages);
  const mine = () => [...openPages].filter((p) => !pagesBefore.has(p));
  try {
    await body(lb);
  } catch (err) {
    // 瀏覽器關掉之後就截不到圖了，要在關之前存
    await dumpPages(mine(), currentCaseNo, tag);
    throw err;
  } finally {
    // 這個瀏覽器關掉之後，裡面的頁面截不了圖，不留在 openPages 裡
    for (const page of mine()) openPages.delete(page);
    await lb.close();
  }
}

// 不接除錯器到背景程式的瀏覽器。接了除錯器的背景程式不會被瀏覽器關掉，測不到睡著的情形。
// stopWorker() 把背景程式關掉，跟瀏覽器閒置 30 秒關掉它一樣，等到它不見了才回來。
async function withPlainBrowser(fn) {
  await inOwnBrowser('plain', {}, async (lb) => {
    const workers = async () =>
      (await lb.cdp.send('Target.getTargets')).targetInfos.filter((t) => t.type === 'service_worker' && t.url.endsWith('/src/background/background.js'));
    const workerAlive = async () => (await workers()).length > 0;
    const stopWorker = async () => {
      for (const t of await workers()) await lb.cdp.send('Target.closeTarget', { targetId: t.targetId });
      check(await until(async () => !(await workerAlive()), 5000), '背景程式關不掉');
    };
    check(await findServiceWorker(lb.cdp), '沒接除錯器的瀏覽器沒裝起來擴充功能');
    await fn({ cdp: lb.cdp, stopWorker, workerAlive });
  });
}

// 點欄位，再用 Input.insertText 打字，input 事件的 isTrusted 是 true，跟真人打的一樣
async function typeInto(page, selector, text) {
  await page.click(selector);
  await page.send('Input.insertText', { text });
}

// 等網頁上出現「要儲存這組密碼嗎？」
async function promptShown(page, ms = 8000) {
  return !!(await until(async () => (await page.shadowTexts()).some((t) => /要儲存這組密碼嗎/.test(t)), ms));
}

// 「不應該跳」的檢查用這個，「要更新這個帳號的密碼嗎？」也算跳
async function anyPromptShown(page, ms) {
  return !!(await until(async () => (await page.shadowTexts()).some((t) => /要儲存這組密碼嗎|要更新這個帳號的密碼嗎/.test(t)), ms));
}

// 日文本來就有漢字，改找只有繁體中文才用的字，出現了就是漏翻
const ZH_ONLY = /[這們嗎沒說點會關號讓從與對傳檔實擇麼幫啟稱單錄數據變顯腦碼]/;
const HAN = /[㐀-鿿]/;
// 台語也寫漢字，改找只有華語才用、台語不用的字（們、嗎、給、把……），出現了就是直接沿用華語原文
const MANDARIN_ONLY = /[們嗎麼沒吧給把什誰]/;

// browser：開瀏覽器用的介面語言，pick：開好之後從語言選單選的，tag：html 的 lang 應該是什麼（沒寫就跟 locale 一樣）
const I18N_CASES = [
  { locale: 'en', browser: 'en', bad: HAN },
  { locale: 'ja', browser: 'ja', bad: ZH_ONLY },
  { locale: 'ko', browser: 'ko', bad: HAN },
  { locale: 'de', browser: 'de', bad: HAN },
  { locale: 'ru', browser: 'ru', bad: HAN },
  { locale: 'th', browser: 'th', bad: HAN },
  { locale: 'nan_TW', browser: 'zh-TW', pick: 'nan_TW', tag: 'nan-Hant-TW', bad: MANDARIN_ONLY },
];

// 整頁的文字（藏起來的對話框、分頁也算）、title、placeholder、aria-label、「?」說明，挑出有問題的字詞
const scanPage = (page, bad) =>
  page.eval(`(() => {
    const body = document.body.cloneNode(true);
    // 語言選單的選項一律寫各語言自己的名稱（繁體中文、日本語），英文介面出現這兩個詞是對的
    body.querySelectorAll('script, style, #langMenu').forEach((x) => x.remove());
    const attrs = Array.from(document.querySelectorAll('[placeholder], [title], [aria-label], [data-tip]'))
      .flatMap((e) => ['placeholder', 'title', 'aria-label', 'data-tip'].map((a) => e.getAttribute(a)).filter(Boolean));
    const bad = ${bad.toString()};
    const words = [document.title, ...body.textContent.split(/\\s+/), ...attrs].filter((x) => bad.test(x));
    return { lang: document.documentElement.lang, words: Array.from(new Set(words)).slice(0, 15) };
  })()`);

for (const { locale: lang, browser, pick, tag, bad } of I18N_CASES) {
  test('多國語系：' + lang + ' 介面沒有漏翻的中文', async () => {
    const problems = [];
    const look = async (page, name) => {
      const r = await scanPage(page, bad);
      if (r.lang !== (tag || lang)) problems.push(name + ' 的 lang 是 ' + r.lang);
      if (r.words.length) problems.push(name + '：' + JSON.stringify(r.words));
      await page.screenshot(path.join(SHOTS, 'i18n-' + lang + '-' + name + '.png'));
    };
    await withLang(browser, async ({ cdp, lw, base }) => {
      if ((await lw.eval('uiLocale()')) !== lang) problems.push('背景程式用的是 ' + (await lw.eval('uiLocale()')));
      // 俄文 1、21 用 _one，2～4 用 _few，5～20 用 _many
      if (lang === 'ru') {
        const ru = JSON.parse(fs.readFileSync(path.join(extDir, '_locales', 'ru', 'messages.json'), 'utf8'));
        const want = [[1, 'one'], [2, 'few'], [5, 'many'], [21, 'one']].map(([n, form]) => ru['pop_account_count_' + form].message.replace(/\$1/g, n));
        const got = await lw.eval(`[1, 2, 5, 21].map((n) => tn('pop_account_count', n))`);
        if (JSON.stringify(got) !== JSON.stringify(want)) problems.push('俄文的數量寫法：' + JSON.stringify(got) + '，應該是 ' + JSON.stringify(want));
      }
      await lw.eval(`(async () => {
        await handlers['entries.save']({ entry: { host: '127.0.0.1', origin: ${JSON.stringify(ORIGIN)}, username: 'test-user@example.test', password: 'right' } }, ${fromOptions});
        await setSettings({ clickRules: [{ id: 'r1', host: '127.0.0.1', enabled: true, createdAt: 1, path: '/order', selector: '#nope', text: 'nope', when: 'onLoad' }] });
        await chrome.storage.local.set({ webauthn: { id: 'AAAA', alg: -7, publicKey: 'AAAA', transports: [], createdAt: 1 } });
        const s = await getSettings();
        await setSettings({ lock: { ...s.lock, enabled: true } });
        return true;
      })()`);
      // 按鈕文字是英文的測試頁：選取模式的卡片會顯示網頁上的按鈕文字，用中文的頁面會誤判成漏翻
      const target = await openPage(cdp, ORDER);
      await sleep(1500);

      // 小視窗：工具鎖定開著沒鎖，右上角才有「鎖定」。電腦閒置時背景程式會自己鎖上，打開前再解一次
      await lw.eval('setLocked(false)');
      const popup = await openPage(cdp, 'about:blank', POPUP_STUB);
      await popup.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 620, deviceScaleFactor: 1, mobile: false });
      await popup.goto(base + 'src/popup/popup.html', 1200);
      await look(popup, 'popup');

      // 解鎖視窗：第一次假裝按了取消，再按「再試一次」回到等驗證
      await lw.eval('setLocked(true)');
      const unlock = await openPage(cdp, 'about:blank', FAKE_HELLO_CANCEL_FIRST);
      await unlock.send('Emulation.setDeviceMetricsOverride', { width: 460, height: 268, deviceScaleFactor: 1, mobile: false });
      await unlock.goto(base + 'src/unlock/unlock.html', 1000);
      await look(unlock, 'unlock-failed');
      await unlock.click('#hello');
      await sleep(400);
      await look(unlock, 'unlock-waiting');

      // 管理頁：關掉工具鎖定，表格和版本紀錄才會畫出來
      await lw.eval(`(async () => {
        const s = await getSettings();
        await setSettings({ lock: { ...s.lock, enabled: false } });
        await setLocked(false);
        return true;
      })()`);
      const options = await openPage(cdp, 'about:blank');
      await options.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
      await options.goto(base + 'src/options/options.html#settings', 1500);
      await look(options, 'options');

      // 網頁上的選取模式：提示和選好按鈕後的確認卡片
      const started = await lw.eval(`(async () => {
        const tabs = await chrome.tabs.query({});
        const tab = tabs.find((x) => x.url && x.url.startsWith(${JSON.stringify(ORDER)}));
        const res = tab && (await chrome.tabs.sendMessage(tab.id, { type: 'pickStart' }));
        return !!(res && res.ok);
      })()`);
      if (!started) problems.push('網頁進不了選取模式');
      await cdp.send('Target.activateTarget', { targetId: target.targetId });
      await target.send('Page.bringToFront');
      // 提示或卡片沒出現的話，後面掃到的只是空的畫面，什麼都沒測到也會過，所以沒出現要記成問題
      if (!(await pickHint(target))) problems.push('網頁上的選取模式沒有出現提示');
      await target.click('#a');
      if (!(await pickCard(target))) problems.push('選好按鈕後沒有出現確認卡片');
      const shadow = (await target.shadowTexts()).filter((x) => bad.test(x));
      if (shadow.length) problems.push('網頁上的選取模式：' + JSON.stringify(shadow.slice(0, 15)));
      await target.screenshot(path.join(SHOTS, 'i18n-' + lang + '-pick.png'));

      // 網頁上的「要儲存這組密碼嗎？」：用還沒存過的帳號登入一次。英文、日文的按鈕比較寬，要截圖看排得下
      const login = await openPage(cdp, T + 'harness.html');
      await sleep(1500);
      await cdp.send('Target.activateTarget', { targetId: login.targetId });
      await login.send('Page.bringToFront');
      await login.eval(`(() => {
        for (const [id, value] of [['u', 'new-user@example.test'], ['p', 'not-a-real-one']]) {
          const box = document.getElementById(id);
          box.value = value;
          box.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return true;
      })()`);
      await login.click('#login button');
      const banner = (await until(async () => {
        const texts = await login.shadowTexts();
        return texts.length ? texts : null;
      }, 6000)) || [];
      if (!banner.length) problems.push('登入後沒有問要不要儲存');
      const bannerBad = banner.filter((x) => bad.test(x));
      if (bannerBad.length) problems.push('要不要儲存：' + JSON.stringify(bannerBad.slice(0, 15)));
      await login.screenshot(path.join(SHOTS, 'i18n-' + lang + '-save.png'));
      // 放在瀏覽器關掉之前檢查，沒過時 withLang 才存得到截圖
      check(problems.length === 0, problems.join(' / '));
    }, { pick });
  });
}

// ---- 介面語言：管理頁右上角的語言選單 ----

// 改語言選單，等管理頁重新整理好。重新整理前先在頁面上做記號，記號不見了才算整理完。
async function switchLanguage(page, language) {
  await page.eval(`(() => {
    window.__beforeSwitch = true;
    document.querySelector('#langMenu [data-lang=' + JSON.stringify(${JSON.stringify(language)}) + ']').click();
    return true;
  })()`);
  const done = await until(() => safeEval(page, `!window.__beforeSwitch && document.readyState === 'complete' && !!document.querySelector('#langMenu [aria-checked="true"]')`), 8000);
  check(done, '換成 ' + language + ' 之後，管理頁要重新整理');
  await sleep(300);
}

const headerOf = (page) =>
  page.eval(`({ lang: document.documentElement.lang, title: document.title, picked: (document.querySelector('#langMenu [aria-checked="true"]') || {}).dataset?.lang })`);

test('語言：管理頁選日文，各畫面和背景程式都換成日文，選回跟著瀏覽器就恢復', async () => {
  await seedEntry('right');
  // 先開著一個網頁：換語言之後不用重新整理，網頁上的提示就要換
  const target = await open(ORDER, 800);
  const page = await open('chrome-extension://' + extId + '/src/options/options.html', 1200);
  try {
    await until(() => page.eval(`!!document.querySelector('#langMenu [aria-checked="true"]')`), 3000);
    check((await page.eval(`document.querySelector('#langMenu [aria-checked="true"]').dataset.lang`)) === 'auto', '預設要跟著瀏覽器');
    const autoText = await page.eval(`document.getElementById('langAuto').textContent`);
    check(autoText === '跟著瀏覽器（繁體中文）', '跟著瀏覽器要寫出目前是哪一種：' + autoText);
    await page.screenshot(path.join(SHOTS, 'lang-picker.png'));

    await switchLanguage(page, 'ja');
    const ja = await headerOf(page);
    check(ja.lang === 'ja' && ja.title.startsWith('パスワードキーパー') && ja.picked === 'ja', '管理頁要換成日文：' + JSON.stringify(ja));
    await page.screenshot(path.join(SHOTS, 'lang-options-ja.png'));

    const err = await w.eval(`handlers['clickRules.add']({ rule: { host: '', path: '/x', selector: '#a', when: 'onLoad' } }).then(() => 'ok', (e) => e.message)`);
    check(err === 'サイトを入力してください', '背景程式的錯誤訊息要是日文：' + err);

    const popup = await openPage(b.cdp, 'about:blank', POPUP_STUB);
    await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
    const pop = await popup.eval(`({ lang: document.documentElement.lang, add: document.getElementById('addBtn').textContent })`);
    check(pop.lang === 'ja' && /アカウント/.test(pop.add), '小視窗打開就要是日文：' + JSON.stringify(pop));
    await closePage(popup);

    await enableLock(true);
    const unlock = await openUnlock(FAKE_HELLO);
    const wait = await unlock.eval(`document.getElementById('waitTitle').textContent`);
    check(/認証/.test(wait), '解鎖視窗打開就要是日文：' + wait);
    await closePage(unlock);
    await w.eval('setLocked(false)');

    check((await startPick(ORDER)) === 'ok', '開著的網頁要進得了選取模式');
    await sleep(400);
    const hint = (await target.shadowTexts()).join(' ');
    check(/[぀-ヿ]/.test(hint) && !ZH_ONLY.test(hint), '開著的網頁不用重新整理，提示就要是日文：' + hint);
    await target.press('Escape', 'Escape', 27);

    await switchLanguage(page, 'auto');
    const back = await headerOf(page);
    check(back.lang === 'zh-Hant-TW' && back.title.startsWith('密碼小管家') && back.picked === 'auto', '選回跟著瀏覽器要恢復繁中：' + JSON.stringify(back));
    check((await w.eval('uiLocale()')) === 'zh_TW', '背景程式要回到繁中');
    check((await page.eval(`localStorage.getItem('pk.uiLanguage')`)) === null, '頁面先用的那份語言要清掉');
  } finally {
    // 沒過也要清掉，不然後面的案例畫面會是日文
    await w.eval(`chrome.storage.local.remove('uiLanguage').then(() => true)`);
    await safeEval(page, `(localStorage.removeItem('pk.uiLanguage'), true)`);
    await closePage(page);
    await closePage(target);
  }
});

test('語言：英文的瀏覽器也能選繁體中文', async () => {
  await withLang('en', async ({ cdp, lw, base }) => {
    const page = await openPage(cdp, 'about:blank');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
    await page.goto(base + 'src/options/options.html', 1200);
    const auto = await page.eval(`document.getElementById('langAuto').textContent`);
    check(auto === 'Browser default (English)', '跟著瀏覽器要寫出目前是英文：' + auto);
    await page.screenshot(path.join(SHOTS, 'lang-picker-en.png'));
    await switchLanguage(page, 'zh_TW');
    const zh = await headerOf(page);
    check(zh.lang === 'zh-Hant-TW' && zh.title.startsWith('密碼小管家') && zh.picked === 'zh_TW', '英文瀏覽器選繁中要換成繁中：' + JSON.stringify(zh));
    check((await lw.eval('uiLocale()')) === 'zh_TW', '背景程式要換成繁中');
  });
});

// ---- 檢查新版：背景程式的 updateApi 換成本機的假 GitHub（ROUTES 的 /fake-gh/latest） ----

const FAKE_GH = ORIGIN + '/fake-gh/latest';
const GH_RELEASES = 'https://github.com/Mukula1221/PasswordKeeperExtension/releases/';
const useFakeGitHub = (url) => w.eval(`(useUpdateApi(${JSON.stringify(url)}), true)`);
const checkNow = () => w.eval(`handlers['update.check']()`);

test('檢查新版：開發版不自動問，按立即檢查才問；有新版時小視窗和管理頁都會提醒', async () => {
  const current = await w.eval('chrome.runtime.getManifest().version');
  let options = null;
  let popup = null;
  try {
    await useFakeGitHub(FAKE_GH + '?v=99.0.0');
    const before = hitCount('/fake-gh/');
    await w.eval('updateTick()');
    check(hitCount('/fake-gh/') === before, '開發版不該自動到 GitHub 問');

    const info = await checkNow();
    check(hitCount('/fake-gh/') === before + 1, '按立即檢查要問一次');
    check(info.available && info.latest.version === '99.0.0' && !info.release, '要看出有新版：' + JSON.stringify(info));
    check(info.latest.zipUrl === GH_RELEASES + 'download/v99.0.0/password-keeper-99.0.0.zip', '下載網址要是那一版的 zip：' + info.latest.zipUrl);
    check(info.latest.pageUrl === GH_RELEASES + 'tag/v99.0.0', '說明頁網址：' + info.latest.pageUrl);

    options = await open('chrome-extension://' + extId + '/src/options/options.html#versions', 1200);
    const view = await options.eval(`(() => {
      const shown = (id) => document.getElementById(id).checkVisibility();
      return {
        state: document.getElementById('updateState').textContent,
        download: shown('updateDownload'),
        extensions: shown('updateExtensions'),
        page: shown('updatePage'),
        steps: shown('updateSteps'),
        header: shown('headerUpdate'),
        dev: shown('updateDev'),
        autoDisabled: document.getElementById('updateAuto').disabled,
        autoShown: shown('updateAutoWrap'),
        summary: document.getElementById('updateSummary').textContent,
      };
    })()`);
    check(view.state.includes('99.0.0'), '要寫出新版的版本號：' + view.state);
    check(view.download && view.extensions && view.page && view.steps, '有新版時要有下載、管理頁、說明和步驟：' + JSON.stringify(view));
    check(view.header, '左側欄「版本」要有綠點');
    check(view.dev && view.autoDisabled && !view.autoShown, '開發版要說明不會自動檢查，不顯示自動檢查的勾選框：' + JSON.stringify(view));
    check(view.summary.includes('99.0.0'), '標題旁邊要寫有新版：' + view.summary);
    await options.screenshot(path.join(SHOTS, 'update-available.png'));

    popup = await open('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
    const bar = await popup.eval(`(() => { const b = document.getElementById('updateBar'); return b.checkVisibility() ? b.textContent : ''; })()`);
    check(bar.includes('99.0.0'), '小視窗要提醒有新版：' + bar);
    await closePage(popup);
    popup = null;

    // 一樣的版本：在管理頁按「立即檢查」，提醒要收掉
    await useFakeGitHub(FAKE_GH + '?v=' + current);
    await options.click('#updateCheckNow');
    const stateNow = () => options.eval(`document.getElementById('updateState').textContent`);
    check(await until(async () => (await stateNow()) === '已經是最新版', 4000), '一樣的版本要寫已經是最新版：' + (await stateNow()));
    const after = await options.eval(`(() => ({
      header: document.getElementById('headerUpdate').checkVisibility(),
      download: document.getElementById('updateDownload').checkVisibility(),
      checkedAt: document.getElementById('updateCheckedAt').textContent,
      button: document.getElementById('updateCheckNow').textContent,
    }))()`);
    check(!after.header && !after.download, '沒新版時不提醒、不給下載：' + JSON.stringify(after));
    check(after.checkedAt.startsWith('上次檢查：') && after.button === '立即檢查', '要寫上次檢查的時間，按鈕恢復：' + JSON.stringify(after));

    // 回傳的下載網址不是這個 repo 的：不給下載
    await useFakeGitHub(FAKE_GH + '?v=99.0.1&evil=1');
    const evil = await checkNow();
    check(evil.available && evil.latest.zipUrl === '' && evil.latest.pageUrl === '', '別的網站的網址不能收：' + JSON.stringify(evil.latest));
    const blocked = await w.eval(`handlers['update.download']().then(() => 'downloaded', (e) => e.message)`);
    check(blocked.includes('zip'), '沒有可以下載的 zip 要擋下來：' + blocked);

    // 還沒有發布過（GitHub 回 404）：不算錯
    await useFakeGitHub(ORIGIN + '/fake-gh/none');
    const none = await checkNow();
    check(!none.available && !none.error && none.latest === null, '還沒發布不算錯誤：' + JSON.stringify(none));

    // 連不上：寫錯誤，之前知道的新版留著
    await useFakeGitHub(FAKE_GH + '?v=99.0.0');
    await checkNow();
    await useFakeGitHub('http://127.0.0.1:1/');
    const offline = await checkNow();
    check(offline.error === '連不到 GitHub，檢查網路之後再試。', '連不上要寫原因：' + offline.error);
    check(offline.available && offline.latest.version === '99.0.0', '一時連不上不能把新版提醒弄掉');
  } finally {
    await w.eval(`(useUpdateApi(null), chrome.storage.local.remove('updateInfo').then(() => true))`);
    if (popup) await closePage(popup);
    if (options) await closePage(options);
  }
});

test('檢查新版：存著的下載網址被換掉時，不顯示也不下載', async () => {
  const fakeInfo = (pageUrl, zipUrl) => `chrome.storage.local.set({ updateInfo: { checkedAt: Date.now(), error: '', latest: { version: '99.0.0', publishedAt: '', pageUrl: ${pageUrl}, zipUrl: ${zipUrl} } } }).then(() => true)`;
  try {
    await w.eval(fakeInfo(`'https://evil.example/releases/tag/v99.0.0'`, `'https://evil.example/x.zip'`));
    const st = await w.eval(`handlers['update.status']({}, ${fromOptions})`);
    check(st.latest.pageUrl === '' && st.latest.zipUrl === '', '別的網站的網址要換成空的：' + JSON.stringify(st.latest));
    const dl = await w.eval(`handlers['update.download']({}, ${fromOptions}).then(() => 'ok', (e) => e.message)`);
    check(dl === (await msgOf('bg_update_no_download')), '要拒絕下載：' + dl);
    check((await w.eval(`chrome.downloads.search({ urlRegex: 'evil' }).then((list) => list.length)`)) === 0, '不能開始下載');
    // 開頭是本專案的 Releases，瀏覽器解析之後往上跳到別的 repo
    for (const up of ['../', '%2e%2e/', '..\\', '..;/', '..%2F']) {
      const escaped = (kind) => JSON.stringify(GH_RELEASES + kind + '/' + up.repeat(4) + 'attacker/evil/releases/' + kind + '/v99.0.0/x.zip');
      await w.eval(fakeInfo(escaped('tag'), escaped('download')));
      const st2 = await w.eval(`handlers['update.status']({}, ${fromOptions})`);
      check(st2.latest.pageUrl === '' && st2.latest.zipUrl === '', up + ' 跳到別的 repo 的網址要換成空的：' + JSON.stringify(st2.latest));
      const dl2 = await w.eval(`handlers['update.download']({}, ${fromOptions}).then(() => 'ok', (e) => e.message)`);
      check(dl2 === (await msgOf('bg_update_no_download')), up + ' 要拒絕下載：' + dl2);
    }
    check((await w.eval(`chrome.downloads.search({ urlRegex: 'attacker' }).then((list) => list.length)`)) === 0, '跳到別的 repo 的網址不能開始下載');
    // 本專案的網址照常留著
    await w.eval(fakeInfo(`'https://github.com/' + UPDATE_REPO + '/releases/tag/v99.0.0'`, `'https://github.com/' + UPDATE_REPO + '/releases/download/v99.0.0/password-keeper-99.0.0.zip'`));
    const good = await w.eval(`handlers['update.status']({}, ${fromOptions})`);
    check(good.latest.zipUrl === GH_RELEASES + 'download/v99.0.0/password-keeper-99.0.0.zip', '本專案的下載網址要留著：' + JSON.stringify(good.latest));
  } finally {
    await w.eval(`chrome.storage.local.remove('updateInfo').then(() => true)`);
  }
});

// ---- 三種版本：商店版由商店更新。從商店裝的測不到，把 management.getSelf 換成回 normal ----

test('商店版：不連 GitHub，版本分頁只寫由商店更新', async () => {
  const kind = await w.eval(`typeof (chrome.management && chrome.management.getSelf)`);
  check(kind === 'function', '沒要 management 權限也要叫得到 management.getSelf：' + kind);
  const dev = await w.eval(`handlers['update.status']().then((s) => s.channel)`);
  check(dev === 'dev', '載入原始碼資料夾的要算開發版：' + dev);
  let options = null;
  try {
    await w.eval(`(globalThis.__pkRealGetSelf = chrome.management.getSelf, chrome.management.getSelf = async () => ({ installType: 'normal' }), true)`);
    await useFakeGitHub(FAKE_GH + '?v=99.0.0');
    const before = hitCount('/fake-gh/');
    const blocked = await w.eval(`handlers['update.check']().then(() => 'checked', (e) => e.message)`);
    check(blocked === '從商店安裝的版本由商店更新，不會到 GitHub 檢查。', '商店版不能到 GitHub 檢查：' + blocked);
    await w.eval(`handlers['update.setAuto']({ enabled: true }).then(() => true)`);
    check(hitCount('/fake-gh/') === before, '商店版打開自動檢查也不能連 GitHub');

    options = await open('chrome-extension://' + extId + '/src/options/options.html#versions', 1200);
    const view = await options.eval(`(() => {
      const shown = (id) => document.getElementById(id).checkVisibility();
      return {
        state: document.getElementById('updateState').textContent,
        check: shown('updateCheckNow'),
        auto: shown('updateAutoWrap'),
        dev: shown('updateDev'),
        hintHidden: document.getElementById('browserHint').hidden,
        versionNow: document.getElementById('versionNow').textContent,
        summary: document.getElementById('updateSummary').textContent,
      };
    })()`);
    check(view.state === '商店會自動更新。', '要寫由商店更新：' + view.state);
    check(view.summary.startsWith('商店版 v'), '標題旁邊要寫是商店版：' + view.summary);
    check(view.versionNow === '目前版本 ' + (await w.eval('chrome.runtime.getManifest().version')) + '。', '目前版本那一行不提重新載入：' + view.versionNow);
    check(!view.check && !view.auto && !view.dev && view.hintHidden, '檢查新版的按鈕、勾選框、開發版說明、重新載入說明都不顯示：' + JSON.stringify(view));
    await options.screenshot(path.join(SHOTS, 'update-store.png'));
  } finally {
    await w.eval(`(chrome.management.getSelf = globalThis.__pkRealGetSelf, useUpdateApi(null), chrome.storage.local.remove('updateInfo').then(() => true))`);
    if (options) await closePage(options);
  }
});

// ---- 網站存取權：使用者在瀏覽器收回網站權限時，小視窗提示要權限 ----

test('網站存取權：被收回時小視窗提示，按了只要這個網站的權限', async () => {
  const target = await open(T + 'harness.html', 800);
  // 小視窗用分頁開，「目前的分頁」改成測試網站那一頁
  const asPopup = `const q = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (info) => (info && info.active && info.currentWindow ? q({ url: '*://127.0.0.1/*' }) : q(info));
    window.close = () => {};`;
  let popup = null;
  try {
    // 真的權限：安裝時就給了所有網站，不該提示。也確認不帶連接埠的網址規則瀏覽器收。
    popup = await openPage(b.cdp, 'about:blank', `{ ${asPopup} }`);
    await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
    const site = await popup.eval(`document.getElementById('site').textContent`);
    check(site === '127.0.0.1', '小視窗要對到測試網站：' + site);
    const real = await popup.eval(`chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] })`);
    check(real === true, '安裝時給的權限要包含測試網站');
    check(!(await popup.eval(`document.getElementById('accessBar').checkVisibility()`)), '有權限不該提示');
    await closePage(popup);

    const revoked = `{ ${asPopup}
      window.__pkRequests = [];
      chrome.permissions.contains = async () => false;
      chrome.permissions.request = async (p) => (window.__pkRequests.push(p), true);
    }`;
    popup = await openPage(b.cdp, 'about:blank', revoked);
    await popup.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 480, deviceScaleFactor: 1, mobile: false });
    await popup.goto('chrome-extension://' + extId + '/src/popup/popup.html', 1200);
    const bar = await popup.eval(`(() => { const b = document.getElementById('accessBar'); return b.checkVisibility() ? b.textContent : ''; })()`);
    check(bar === '密碼小管家不能在這個網站填入和儲存密碼，點這裡允許。', '沒權限要提示：' + bar);
    await popup.screenshot(path.join(SHOTS, 'popup-site-access.png'));
    await popup.click('#accessBar');
    const asked = await until(() => popup.eval(`window.__pkRequests.length ? JSON.stringify(window.__pkRequests) : ''`), 3000);
    check(asked === JSON.stringify([{ origins: ['http://127.0.0.1/*'] }]), '只要這個網站、不帶連接埠：' + asked);
    const after = await popup.eval(`({ bar: document.getElementById('accessBar').checkVisibility(), toast: document.getElementById('toast').textContent })`);
    check(!after.bar && after.toast === '已允許，重新整理網頁後就能用。', '允許後收掉提示、說要重新整理：' + JSON.stringify(after));
  } finally {
    if (popup) await closePage(popup);
    await closePage(target);
  }
});

// 要求瀏覽器自己跳帳密視窗（HTTP Basic）的假設備，記下每個路徑收到的帳號。
// 每個案例用不同的 realm：瀏覽器會記住通過驗證的帳密，同一個 realm 下一次會直接帶上，測不到小管家有沒有回答。
// 每個案例也用不同的目錄，不能只換檔名：Chrome 會把通過驗證的帳密預先帶給同一個目錄底下的網址。
function startAuthDevice() {
  const seen = {};
  const server = http.createServer((req, res) => {
    const pathname = req.url.split('?')[0];
    if (pathname === '/page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<!doctype html><meta charset="utf-8"><script>fetch("/same/auth").then((r) => { window.__status = r.status; });</script>');
    }
    const auth = req.headers.authorization || '';
    const [user, pass] = auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString().split(':') : [];
    (seen[pathname] ??= []).push(user || '');
    if (user === 'test-user@example.test' && pass === 'right') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<p id="ok">ok</p>');
    }
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="pk-' + pathname.split('/')[1] + '"' });
    res.end('need auth');
  });
  return new Promise((resolve) => server.listen(AUTH_PORT, '127.0.0.1', () => resolve({ server, seen })));
}

test('瀏覽器的帳密視窗：自己開的頁面回答，別的網站框進來、表單送過來、fetch 都不回答', async () => {
  await seedEntry('right');
  const device = await startAuthDevice();
  const DEVICE = 'http://127.0.0.1:' + AUTH_PORT;
  const OTHER = 'http://localhost:' + PORT;
  const pages = [];
  try {
    // 直接開：帳密視窗會讓載入一直不結束，所以不等 navigate，看頁面內容
    const direct = await open(null);
    pages.push(direct);
    direct.send('Page.navigate', { url: DEVICE + '/direct/auth' }).catch(() => {});
    const ok = await until(() => direct.eval(`document.getElementById('ok') ? document.getElementById('ok').textContent : ''`), 8000);
    check(ok === 'ok', '自己開的頁面要用存的帳密通過驗證：' + JSON.stringify(device.seen));

    // 別的網站（localhost 跟 127.0.0.1 主機名稱不同）的三種做法
    for (const name of ['iframe', 'post', 'fetch']) {
      const other = await open(null);
      pages.push(other);
      other.send('Page.navigate', { url: OTHER + '/x-' + name }).catch(() => {});
    }
    // 先等三個頁面的請求都到了假設備，再多等 2 秒看有沒有被回答
    await until(() => ['iframe', 'post', 'fetch'].every((n) => device.seen['/' + n + '/auth']), 8000);
    await sleep(2000);
    // 三項都收集完再檢查，一項沒過不會蓋住另外兩項
    const results = ['iframe', 'post', 'fetch'].map((name) => [name, device.seen['/' + name + '/auth'] || []]);
    const problems = [];
    for (const [name, got] of results) {
      if (!got.length) problems.push(name + '：假設備要收到請求，不然測不到什麼');
      else if (got.includes('test-user@example.test')) problems.push(name + '：別的網站發的請求不能用存的帳密回答：' + JSON.stringify(got));
    }
    check(!problems.length, problems.join('；'));

    // 設備自己的頁面用 fetch，照常回答
    const same = await open(null);
    pages.push(same);
    same.send('Page.navigate', { url: DEVICE + '/page' }).catch(() => {});
    const status = await until(() => same.eval('window.__status'), 8000);
    check(status === 200, '設備自己發的 fetch 要用存的帳密通過驗證：' + JSON.stringify(status) + JSON.stringify(device.seen));
  } finally {
    for (const p of pages) await closePage(p);
    device.server.close();
  }
});

// ---- 跑 ----

// 只有這份腳本用得到的頁面
// 測試帳號的密碼 right 的 SHA-1，假的 HIBP 用它決定回什麼
const RIGHT_SHA1 = createHash('sha1').update('right').digest('hex').toUpperCase();

// /pre-next 被要過幾次，瀏覽器預先載入的那一次也算
let preNextHits = 0;

// 瀏覽器按「上一頁」時會從記憶體拿回來的網頁。測試伺服器預設的 no-store 會讓瀏覽器不留著，所以換掉。
// __shows 記每次 pageshow 的 persisted，true 才是從記憶體拿回來的
const keptPage = (body) => ({
  headers: { 'Cache-Control': 'max-age=600' },
  body:
    '<!doctype html><meta charset="utf-8"><title>back</title><link rel="icon" href="data:,"><script>window.__shows = []; addEventListener("pageshow", (e) => window.__shows.push(e.persisted));</script>' +
    body + '<p><a id="next" href="/back-next">下一頁</a></p>',
});

const ROUTES = {
  '/back-login': () =>
    keptPage('<input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button id="go" type="button" onclick="location.href = \'/back-home\'">登入</button>'),
  '/back-home': () => keptPage('<h1>home</h1>'),
  '/back-next': () => keptPage('<h1>next</h1>'),
  // 登入後的網頁叫瀏覽器預先載入 /pre-next。等瀏覽器真的來要了，再過 1.5 秒才跳過去，最多等 20 秒。
  // 慢的電腦上瀏覽器可能很晚才開始預先載入，固定等幾秒的話，跳頁時下一頁還沒開始載入
  '/early-swap': earlySwapPage,
  '/modal-login': modalLoginPage,
  '/two-boxes': twoBoxPage,
  '/pre-login': () => {
    preNextHits = 0;
    return '<!doctype html><meta charset="utf-8"><title>pre login</title><link rel="icon" href="data:,"><form method="post" action="/pre-home"><input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button id="go">登入</button></form>';
  },
  '/pre-home': () =>
    '<!doctype html><meta charset="utf-8"><title>pre home</title><link rel="icon" href="data:,"><h1>home</h1><script type="speculationrules">{"prerender":[{"source":"list","urls":["' + ORIGIN + '/pre-next"],"eagerness":"immediate"}]}</script><script>const next = () => { location.href = "' + ORIGIN + '/pre-next"; }; setTimeout(next, 20000); const timer = setInterval(() => fetch("/pre-count").then((r) => r.text()).then((n) => { if (+n > 0) { clearInterval(timer); setTimeout(next, 1500); } }), 300);</script>',
  '/pre-next': () => {
    preNextHits++;
    return '<!doctype html><meta charset="utf-8"><title>pre next</title><link rel="icon" href="data:,"><h1>next</h1>';
  },
  '/pre-count': () => String(preNextHits),
  // 登入後馬上跳頁的網站。kind：post 用表單送出，fetch 先呼叫 API 再跳頁，js 直接跳頁。伺服器都立刻回應
  '/jump-login': (url) => {
    const kind = url.searchParams.get('kind');
    const go = {
      post: '<form method="post" action="/jump-home"><input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button id="go">登入</button></form>',
      fetch: '<input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button id="go" type="button">登入</button><script>go.onclick = () => fetch("/jump-api").then(() => { location.href = "/jump-home"; });</script>',
      js: '<input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button id="go" type="button">登入</button><script>go.onclick = () => { location.href = "/jump-home"; };</script>',
      // other：表單送到另一個來源（localhost 跟 127.0.0.1 不同源）。top：放在 iframe 裡用，送出後換掉最上層的網頁
      other: '<form method="post" action="http://localhost:' + PORT + '/jump-home"><input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button id="go">登入</button></form>',
      top: '<form method="post" action="/jump-home" target="_top"><input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button id="go">登入</button></form>',
    }[kind];
    return '<!doctype html><meta charset="utf-8"><title>jump login</title><link rel="icon" href="data:,">' + go;
  },
  // 登入後不換頁，登入框收掉就算登入成功
  '/frame-login': () =>
    '<!doctype html><meta charset="utf-8"><title>frame login</title><link rel="icon" href="data:,"><div id="box"><input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button id="go" type="button">登入</button></div>' +
    '<script>document.getElementById("go").onclick = () => setTimeout(() => { document.getElementById("box").textContent = "welcome"; }, 200);</script>',
  '/jump-api': () => ({ headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  '/jump-home': () => '<!doctype html><meta charset="utf-8"><title>jump home</title><link rel="icon" href="data:,"><h1>home</h1>',
  // 各種寫法的登入頁，登入成功到 /press-home。新增一種就在 kinds 加一筆：
  // form 是一般登入表單裡多出來的內容，整頁自己寫的改用 body，script 是頁面的程式。
  // ?try= 是第幾次送出。這裡只拿得到網址，密碼錯要退回同一個路徑的登入頁，靠它分出是剛打開還是送出後回來
  '/press-login': (url) => {
    const tries = Number(url.searchParams.get('try'));
    const fields = '<input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password">';
    const form = (inside, action = '/press-home') => '<form id="f" method="post" action="' + action + '">' + fields + inside + '</form>';
    const go = '<button id="go">登入</button>';
    const goByScript = '<button type="button" id="go">登入</button>';
    const forgot = (attrs = '') => '<p><a id="forgot" href="/press-forgot"' + attrs + '>忘記密碼？</a></p>';
    // 登入表單裡的送出按鈕，送到別的地方
    const forgotSubmit = '<button id="forgot" formaction="/press-forgot">忘記密碼？</button>';
    const err = '<p id="err" hidden>帳號或密碼錯誤</p>';
    const keypad = '<p>' + [1, 2, 3].map((n) => '<button type="button" id="k' + n + '" onclick="typeKey(' + n + ')">' + n + '</button>').join('') + '</p>';
    const menu = '<nav><a id="menu" href="/press-home">我的訂單</a></nav>';
    const changeForm =
      '<form id="f"><input id="p0" name="old" type="password"><input id="p" name="new" type="password" autocomplete="new-password"><input id="p2" name="confirm" type="password" autocomplete="new-password"><button id="go">變更密碼</button></form>' +
      '<p id="ok" hidden>已變更</p>' + menu;
    // confirm 是確認密碼那一欄。給空字串的話，整個表單只有一個密碼欄
    const signupForm = (attrs = '', confirm = '<input id="p2" name="confirm" type="password" autocomplete="new-password">') =>
      '<form id="f"' + attrs + '>' + fields.replace('current-password', 'new-password') + confirm + '<button id="go">註冊</button></form>';
    const newPasswordForm = (text, beforeGo = '') =>
      '<form id="f" method="post" action="/press-home"><input id="p" name="new" type="password" autocomplete="new-password"><input id="p2" name="confirm" type="password" autocomplete="new-password">' + beforeGo + '<button id="go">' + text + '</button></form>';
    const makePassword = '<button type="button" id="make">產生密碼</button>';
    const makeScript = 'make.onclick = () => { p.value = "Test-Only-made-1"; p2.value = p.value; };';
    const loginBeside = '<form><input name="id"><input name="pw" type="password"><button>登入</button></form>';
    // 兩段式登入的兩步共用同一個欄位。kept 是按「上一步」時把打過的帳號填回去，不然是空的
    const oneField = (kept) => ({
      body: '<form id="f"><input id="x"><button type="button" id="next"></button><button type="button" id="back">上一步</button></form>',
      script: `
        const next = document.getElementById("next");
        const back = document.getElementById("back");
        let step = 0;
        let typed = "";
        const show = (n) => {
          step = n;
          x.type = n === 1 ? "text" : "password";
          x.name = n === 1 ? "username" : "password";
          x.setAttribute("autocomplete", n === 1 ? "username" : "current-password");
          x.value = n === 1 ? typed : "";
          next.textContent = n === 1 ? "下一步" : "登入";
          back.hidden = n === 1;
        };
        next.onclick = () => {
          if (step === 2) return goHome();
          if (${kept}) typed = x.value;
          show(2);
        };
        back.onclick = () => show(1);
        show(1);`,
    });
    const oneSignup = '<h1>建立帳號</h1><form id="f" method="post" action="/press-fail"><input id="u" name="username"><input id="p" name="password" type="password"><button id="go">註冊</button></form>';
    // 很多 Vue、React 的網站，登入框的欄位沒有 name、id。passAttrs 是密碼欄多寫的屬性，tab 是切換成別的用途的字
    const bareForm = (passAttrs = '', tab = '') =>
      '<form id="f">' + (tab && '<p id="tab" style="cursor:pointer">' + tab + '</p>') + '<input class="name" placeholder="帳號"><input class="pass" type="password"' + passAttrs + '>' + goByScript + '</form>';
    const barePass = 'const pass = document.querySelector(".pass");';
    // 伺服器說要驗證碼，同一個密碼欄原地換成驗證碼欄再清空，按「驗證」才登入成功。change 是清空以外還換了什麼
    const codeInPlace = (change = '') =>
      barePass + 'go.onclick = () => { if (pass.type === "text") return goHome(); api().then(() => { pass.type = "text"; ' + change + 'pass.value = ""; go.textContent = "驗證"; }); };';
    // goOn 等測試叫 __goOn() 才往下，見 siteGoesOn()
    const shared =
      'const hash = () => { p.value = "HASHED-0123456789"; }; const api = () => fetch("/press-api"); const goHome = () => { location.href = "/press-home"; };' +
      // 加密後看得出來的字串
      'const md5 = () => { p.value = "0123456789abcdef0123456789abcdef"; };' +
      'const goOn = new Promise((r) => { window.__goOn = r; });';
    const toggle = 'document.getElementById("eye").onclick = () => { const p = document.getElementById("p"); p.type = p.type === "password" ? "text" : "password"; };';
    const loginByFetch = 'f.onsubmit = (e) => { e.preventDefault(); api().then(goHome); };';
    const failByFetch = 'f.onsubmit = (e) => { e.preventDefault(); api().then(() => { err.hidden = false; }); };';
    // 跟 Discuz 一樣：送出時把密碼換成 MD5，之後就留在密碼欄。ok 是伺服器說可以的條件，不行就在原地顯示錯誤
    const md5ByFetch = (ok) => 'f.onsubmit = (e) => { e.preventDefault(); md5(); api().then(() => { if (' + ok + ') goHome(); else err.hidden = false; }); };';
    const captcha = '<input id="cap" name="captcha">';
    const captchaRight = 'cap.value === "7788"';
    // 同上，但登入鈕叫 login() 用程式送出。驗證碼不對就清掉，顯示 shown 那個元素
    const md5ByScript = (shown) => 'const login = () => { md5(); if (' + captchaRight + ') f.submit(); else { cap.value = ""; ' + shown + '.hidden = false; } };';
    const changeByFetch = 'f.onsubmit = (e) => { e.preventDefault(); api().then(() => { ok.hidden = false; }); };';
    // 選單只改網址、換掉畫面，不載入新的網頁
    const menuInPlace = 'menu.onclick = (e) => { e.preventDefault(); history.pushState({}, "", "/press-home"); f.remove(); };';
    const kinds = {
      eyeButton: { form: '<button type="button" id="eye">顯示密碼</button>', script: toggle },
      eyeSpan: { form: '<span id="eye" style="cursor:pointer">顯示</span>', script: toggle },
      // 登入失敗只清空密碼欄，畫面上沒有別的變化，小管家不會重新掃描
      eyeAfterFail: {
        form: '<button type="button" id="eye">顯示密碼</button>',
        script: toggle + 'f.onsubmit = (e) => { e.preventDefault(); api().then(() => { if (p.value === "Test-Only-1") goHome(); else p.value = ""; }); };',
      },
      // 藏起來時提示是一排點，顯示時換成字
      eyeHint: {
        form: '<button type="button" id="eye">顯示</button>',
        script: 'const show = (on) => { p.type = on ? "text" : "password"; p.placeholder = on ? "password" : "••••••••"; }; show(false); eye.onclick = () => show(p.type === "password");',
      },
      // 游標進欄位就清掉 placeholder，離開再放回去
      eyePlaceholder: {
        form: '<button type="button" id="eye">顯示密碼</button>',
        script: toggle + 'p.placeholder = "密碼"; p.onfocus = () => { p.placeholder = ""; }; p.onblur = () => { p.placeholder = "密碼"; };',
      },
      codeInPlace: { body: bareForm(' placeholder="密碼"'), script: codeInPlace('pass.placeholder = "6 位數驗證碼"; ') },
      codeInPlaceBare: { body: bareForm(), script: codeInPlace() },
      // 密碼欄原地換成 Email 欄，其他屬性都一樣，後面多一個新的密碼欄
      signupInPlace: {
        body: bareForm('', '註冊新帳號'),
        script:
          barePass + 'go.onclick = goHome;' +
          'tab.onclick = () => { pass.type = "email"; const fresh = document.createElement("input"); fresh.type = "password"; fresh.className = "fresh"; pass.after(fresh); go.textContent = "註冊"; };',
      },
      // 帳號欄換成新的手機欄，密碼欄原地換成驗證碼欄再清空
      smsInPlace: {
        body: bareForm(' placeholder="密碼"', '簡訊登入'),
        script:
          barePass +
          'tab.onclick = () => { const phone = document.createElement("input"); phone.type = "tel"; phone.placeholder = "手機號碼"; document.querySelector(".name").replaceWith(phone); pass.type = "text"; pass.placeholder = "簡訊驗證碼"; pass.value = ""; };',
      },
      plain: {},
      divButton: { body: form('<div id="go" style="cursor:pointer" onclick="f.submit()">登 入</div>') },
      linkButton: { body: form('<a id="go" href="/press-home" onclick="f.submit(); return false">登入</a>') },
      imageLink: { body: form('<a id="go" href="/press-home" onclick="f.submit(); return false"><img width="60" height="24" alt=""></a>') },
      outside: { body: form('') + '<button type="button" id="go" onclick="f.submit()">登入</button>' },
      hashOnSubmit: { script: 'f.onsubmit = hash;' },
      hashOnClick: { body: form('<input type="button" id="go" value="登入">'), script: 'go.onclick = () => { hash(); f.submit(); };' },
      hashLate: { body: form('<input type="button" id="go" value="登入">'), script: 'go.onclick = () => setTimeout(() => { hash(); f.requestSubmit(); }, 1300);' },
      clearFirst: { body: form('') + goByScript, script: 'go.onclick = () => { p.value = ""; api().then(goHome); };' },
      fillOnClick: { body: form(goByScript), script: 'go.onclick = () => { u.value = ""; p.value = "Test-Only-1"; api().then(goHome); };' },
      loading: { body: form(goByScript), script: 'go.onclick = () => { f.textContent = "登入中…"; api().then(goHome); };' },
      twoStep: {
        body:
          '<form id="f"><div id="s1"><input id="u" name="username" autocomplete="username"><button type="button" id="next">下一步</button></div>' +
          '<div id="s2" hidden><input id="p" name="password" type="password" autocomplete="current-password"><button id="go">登入</button></div></form>',
        script: 'document.getElementById("next").onclick = () => { s1.hidden = true; s2.hidden = false; };' + loginByFetch,
      },
      oneField: oneField(false),
      oneFieldKept: oneField(true),
      changePassword: { body: changeForm, script: changeByFetch },
      changePasswordSpa: { body: changeForm, script: changeByFetch + menuInPlace },
      // 第一次送出回登入頁，第二次到 /press-home
      retry: { body: form(go, '/press-login?kind=retry&try=' + (tries + 1)) },
      wrong: { body: form(go, '/press-login?kind=wrong&try=1') + forgot() },
      wrongFrame: { body: form(go, '/press-login?kind=wrongFrame&try=1') + forgot(' target="_top"') },
      wrongInPlace: { body: form(go) + err + forgot(), script: failByFetch },
      forgotLink: { body: form(go) + forgot() },
      forgotSpa: { body: form(go) + forgot(), script: 'forgot.onclick = (e) => { e.preventDefault(); history.pushState({}, "", "/press-forgot"); f.remove(); };' },
      // 跟 Discuz! X 一樣：連結不換頁，把登入那一層收起來，換成找回密碼那一層
      findPassword: {
        body: '<div id="loginLayer">' + form(go) + '<a id="find" href="javascript:;">找回密碼</a></div><div id="findLayer" hidden><form><input name="email"><button>提交</button></form></div>',
        script: 'document.getElementById("find").onclick = () => { loginLayer.hidden = true; findLayer.hidden = false; };',
      },
      closeDialog: {
        body: '<div id="dialog"><button type="button" id="close" aria-label="Close">×</button>' + form(go) + '</div><h1>商品</h1>',
        script: 'document.getElementById("close").onclick = () => dialog.remove();',
      },
      otherForm: { body: form(go) + '<form method="post" action="/press-home"><button id="lang">換成英文</button></form>' },
      smsTab: { body: '<div id="sms" style="cursor:pointer" onclick="f.hidden = true">簡訊登入</div>' + form(go) },
      refill: { form: '<input type="reset" id="refill" value="重填">' },
      cancel: { form: '<button type="button" id="cancel" onclick="goHome()">取消</button>' },
      clickHome: {
        body: form(go) + '<a id="home" href="/press-home">首頁</a>',
        script: 'f.onsubmit = (e) => { e.preventDefault(); api().then(() => document.getElementById("home").click()); };',
      },
      blankClickHome: {
        body: form('<div id="go" style="cursor:pointer;width:60px;height:24px"></div>') + '<a id="home" href="/press-home">首頁</a>',
        script: 'go.onclick = () => api().then(() => document.getElementById("home").click());',
      },
      slow: {
        body: form(go) + '<p><a id="help" href="/press-help" target="_blank">使用說明</a> <a id="orders" href="/press-help">我的訂單</a></p>',
        script: 'f.onsubmit = (e) => { e.preventDefault(); api().then(() => goOn).then(goHome); };',
      },
      // 按了登入過一會兒才送出，中間點「忘記密碼」只在原地多一行說明
      hashLateForgot: {
        body: form('<input type="button" id="go" value="登入">') + forgot() + '<p id="tip" hidden>請洽櫃台</p>',
        script: 'go.onclick = () => goOn.then(() => { hash(); f.requestSubmit(); }); forgot.onclick = (e) => { e.preventDefault(); tip.hidden = false; };',
      },
      enterHash: { script: 'p.onkeydown = (e) => { if (e.key === "Enter") hash(); };' },
      enterHashClick: { body: form(goByScript), script: 'p.onkeydown = (e) => { if (e.key === "Enter") { hash(); go.click(); } }; go.onclick = () => f.submit();' },
      enterHashLateClick: {
        body: form(goByScript),
        script: 'p.onkeydown = (e) => { if (e.key === "Enter") setTimeout(() => { hash(); go.click(); }, 1300); }; go.onclick = () => f.submit();',
      },
      toBox: { body: form(go, '/press-box') },
      cas: { body: form(go, '/press-login?kind=casCode') },
      casCode: { body: SPACER + '<form method="post" action="/press-home"><input id="code" name="token" type="password" size="25" autocomplete="off"><button id="go">登入</button></form>' },
      vpn: { body: form(go, '/press-code?kind=same') },
      boxes: { body: form(go, '/press-code?kind=boxes') },
      mailCode: { body: form(go, '/press-code?kind=mail') },
      codeSpa: {
        body: '<div id="box">' + form(go) + '</div>',
        script:
          'f.onsubmit = (e) => { e.preventDefault(); setTimeout(() => { box.innerHTML = \'' + SPACER + '<form method="post" action="/press-home"><input id="code" name="token" type="password"><button id="go">登入</button></form>\'; }, 300); };',
      },
      signupToLogin: { body: '<form method="post" action="/press-fail"><input id="u" name="username"><input id="p" name="password" type="password"><input id="p2" name="confirm" type="password"><button id="go">註冊</button></form>' },
      signupOne: { body: oneSignup },
      // React 這類網站，按下去按鈕的字馬上就換掉，過一下才換頁
      signupOneBusy: { body: oneSignup, script: 'go.onclick = () => { go.textContent = "處理中…"; }; f.onsubmit = (e) => { e.preventDefault(); api().then(() => { location.href = "/press-fail"; }); };' },
      unclear: { body: oneSignup.replace('<h1>建立帳號</h1>', '').replace('註冊', '→') },
      // 沒有送出按鈕，也只有一個一般的文字欄時，按 Enter 瀏覽器才會送出
      unclearNoButton: { body: '<form id="f" method="post" action="/press-fail"><input id="u" name="username"><input id="p" name="password" type="password"></form>', script: 'u.onkeydown = (e) => { if (e.key === "Enter") f.requestSubmit(); };' },
      markedLogin: { body: form(go, '/press-fail').replace('current-password', 'new-password') },
      withOtp: { form: '<input id="otp" name="otp" type="password" autocomplete="off">' + go },
      tokenOnly: { body: '<form method="post" action="/press-home"><input id="p" name="token" type="password"><button id="go">登入</button></form>' },
      fakeOneTime: { body: form(go).replace('current-password', 'one-time-code') },
      stepOne: { body: '<form method="post" action="/press-login?kind=stepTwo"><input id="u" name="username" autocomplete="username"><button id="go">下一步</button></form>' },
      stepTwo: { body: '<form method="post" action="/press-home"><input id="p" name="secret" type="password"><button id="go">登入</button></form>' },
      failElsewhere: { body: form(go, '/press-fail') },
      // 註冊成功後原地顯示訊息，註冊表單不見了，旁邊一直有一個登入框
      signupBeside: {
        body: loginBeside + signupForm() + '<p id="ok" hidden>註冊成功</p>' + menu,
        script: 'f.onsubmit = (e) => { e.preventDefault(); api().then(() => { f.remove(); ok.hidden = false; }); };',
      },
      // 註冊送到同一個路徑，成功頁上只剩訊息和登入框
      signupSamePath: { body: loginBeside + (tries ? '<p>註冊成功</p>' : signupForm(' method="post" action="/press-login?kind=signupSamePath&try=1"')) + menu },
      // 只有一個密碼欄的註冊表單，成功後表單還在，只多一行訊息
      signupSingle: { body: signupForm('', '') + '<p id="ok" hidden>註冊成功</p>' + menu, script: changeByFetch },
      signupSingleSpa: { body: signupForm('', '') + '<p id="ok" hidden>註冊成功</p>' + menu, script: changeByFetch + menuInPlace },
      signupSingleSamePath: { body: (tries ? '<p>註冊成功</p>' : '') + signupForm(' method="post" action="/press-login?kind=signupSingleSamePath&try=1"', '') + menu },
      // 登入成功後登入框沒有拿掉，只是變成透明的
      fadeOut: {
        body: form(go) + menu,
        script: 'f.onsubmit = (e) => { e.preventDefault(); api().then(() => { f.style.opacity = "0"; }); };',
      },
      keypad: { body: form(go) + keypad, script: 'const typeKey = (n) => { p.value += n; };' },
      keypadAuto: { body: form('') + keypad, script: 'const typeKey = (n) => { p.value += n; if (n === 3) f.requestSubmit(); };' },
      forgotSubmit: { form: forgotSubmit },
      wrongForgotSubmit: { body: form(go + forgotSubmit, '/press-login?kind=wrongForgotSubmit&try=1') },
      cancelSubmit: { body: form(go + '<button id="cancel" name="act" value="cancel">取消</button>') },
      resetSubmit: { body: newPasswordForm('重設') },
      resetForgot: { body: newPasswordForm('完成忘記密碼') },
      // 兩個登入框都不是表單，登入鈕都在框外面。上面那個登入失敗，網頁清空欄位。下面那個打完密碼，網頁自己按登入
      twoBoxes: {
        body:
          '<div><input id="staffName" name="username"><input id="staffPass" name="password" type="password"></div><button type="button" id="staffGo">員工登入</button>' + err +
          '<div>' + fields + '</div><button type="button" id="go">會員登入</button>',
        script: 'staffGo.onclick = () => api().then(() => { staffName.value = ""; staffPass.value = ""; err.hidden = false; }); go.onclick = () => api().then(goHome); p.oninput = () => { if (p.value === "Test-Only-1") go.click(); };',
      },
      // 帳號預先帶好 bob，用別的帳號登入失敗就整個表單還原
      resetName: {
        body: '<form id="f">' + fields.replace('id="u"', 'id="u" value="bob"') + go + '</form>',
        script: 'f.onsubmit = (e) => { e.preventDefault(); api().then(() => { if (u.value === "bob") goHome(); else f.reset(); }); };',
      },
      changeCancel: { body: changeForm.replace('<form id="f">', '<form id="f" method="post" action="/press-home">').replace('</form>', '<button id="cancel" name="act" value="cancel">取消</button></form>') },
      resetOne: { body: '<form id="f" method="post" action="/press-home"><input id="p" name="password" type="password"><button id="go">重設</button></form>' },
      resetGenerate: { body: newPasswordForm('重設', makePassword), script: makeScript },
      resetForgotGenerate: { body: newPasswordForm('完成忘記密碼', makePassword), script: makeScript },
      // 按 Enter 送出被網頁攔下，1.3 秒後網頁把密碼換成看不出加密的字串，再自己按「重設」
      resetEnterThenScript: {
        body: newPasswordForm('重設'),
        script:
          'let again = false; f.onsubmit = (e) => { if (again) return; e.preventDefault(); setTimeout(() => { p.value = "HASHED-0123456789"; p2.value = p.value; again = true; go.click(); }, 1300); };',
      },
      // 打對密碼才看得到內容的網頁
      protectedPage: { body: '<form id="f" method="post" action="/press-home"><input id="p" name="post_password" type="password"><button id="go">顯示</button></form>' },
      // 第二步的「忘記密碼」換到別的畫面，按「改用密碼」再回到第二步
      twoStepForgot: {
        body:
          '<form id="f"><div id="s1"><input id="u" name="username" autocomplete="username"><button type="button" id="next">下一步</button></div>' +
          '<div id="s2" hidden><input id="p" name="password" type="password" autocomplete="current-password"><button id="go">登入</button><button type="button" id="forgot">忘記密碼？</button></div>' +
          '<div id="s3" hidden><button type="button" id="back">改用密碼</button></div></form>',
        script:
          'const show = (step) => { for (const x of [s1, s2, s3]) x.hidden = x !== step; };' +
          'document.getElementById("next").onclick = () => show(s2); forgot.onclick = () => show(s3); document.getElementById("back").onclick = () => show(s2);' +
          loginByFetch,
      },
      // 按了登入才出現驗證碼欄，打滿四個字就由網頁換掉密碼送出
      captchaAuto: {
        body: form(goByScript) + '<p id="box" hidden>' + captcha + '</p>',
        script: 'go.onclick = () => { box.hidden = false; }; cap.oninput = () => { if (cap.value.length === 4) { hash(); f.requestSubmit(); } };',
      },
      // 登入鈕不是送出按鈕，用程式送出，網頁上不會有 submit 事件
      captchaByScript: {
        body: form(captcha + goByScript) + err,
        script: md5ByScript('err') + 'go.onclick = login; cap.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); go.click(); } };',
      },
      captchaLate: { body: form(captcha + goByScript) + err, script: md5ByScript('err') + 'go.onclick = () => setTimeout(login, 1300);' },
      captchaRetry: {
        body: form(captcha + '<button type="button" id="renew">換一張</button>' + go) + err,
        script: md5ByFetch(captchaRight) + 'renew.onclick = () => { cap.value = ""; };',
      },
      signupCaptcha: { body: signupForm('', captcha) + err, script: md5ByFetch(captchaRight) },
      iconCaptcha: { body: form(captcha + '<button id="go"><svg width="40" height="20"></svg></button>') + err, script: md5ByFetch(captchaRight) },
      wrongName: { body: form(go) + err, script: md5ByFetch('u.value === "alice"') },
      // 第一次按登入才出現驗證碼欄，密碼這時已經換掉。一開始就看得到驗證碼欄的話，小管家不會自己按
      captchaLater: { body: form('<p id="box" hidden>' + captcha + '</p>' + goByScript), script: md5ByScript('box') + 'go.onclick = login;' },
      siteGenerator: {
        body: signupForm(' method="post" action="/press-home"', '<button type="button" id="make">產生密碼</button>'),
        script: 'let made = 0; make.onclick = () => { p.value = "Test-Only-made-" + ++made; };',
      },
      // 「產生密碼」沒寫 type，就是送出按鈕。網頁攔下 submit 自己處理，ASP.NET 的 UpdatePanel 也是這樣
      siteGeneratorSubmit: {
        body: signupForm(' method="post" action="/press-home"', '<button id="make">產生密碼</button>'),
        script: 'let made = 0; f.onsubmit = (e) => { if (e.submitter !== make) return; e.preventDefault(); api().then(() => { p.value = "Test-Only-made-" + ++made; }); };',
      },
      // 密碼太短在原地退回。密碼欄的內容夠長了，不用按按鈕，網頁自己送出
      weakSignup: {
        body: signupForm('', '') + err,
        script:
          'f.onsubmit = (e) => { e.preventDefault(); if (p.value.length > 15) goHome(); else api().then(() => { err.hidden = false; }); };' +
          'p.oninput = () => { if (p.value.length > 15) f.requestSubmit(); };',
      },
      // 測試叫 freshField() 換一個新的密碼欄，打完 1 秒後網頁自己送出
      freshField: {
        body: form(go) + err,
        script:
          'f.onsubmit = (e) => { e.preventDefault(); if (p.value === "right") goHome(); else api().then(() => { err.hidden = false; }); };' +
          'const freshField = () => { const x = p.cloneNode(); x.value = ""; x.oninput = () => setTimeout(() => f.requestSubmit(), 1000); p.replaceWith(x); x.focus(); };',
      },
      // 密碼欄的內容變成 right，不用按按鈕，網頁自己送出
      autoGo: {
        body: form(go) + err,
        script:
          'f.onsubmit = (e) => { e.preventDefault(); if (p.value === "right") goHome(); else api().then(() => { err.hidden = false; }); };' +
          'p.oninput = () => { if (p.value === "right") f.requestSubmit(); };',
      },
    };
    const name = url.searchParams.get('kind');
    if (name === 'retry' && tries === 2) return { status: 302, headers: { Location: '/press-home' } };
    const { body, form: extra = '', script = '' } = kinds[name];
    return '<!doctype html><meta charset="utf-8"><title>press login</title><link rel="icon" href="data:,">' + (body || form(extra + go)) + '<script>' + shared + script + '</script>';
  },
  '/press-api': () => ({ headers: { 'Content-Type': 'application/json' }, body: '{}' }),
  '/press-home': () => '<!doctype html><meta charset="utf-8"><title>press home</title><link rel="icon" href="data:,"><h1>home</h1>',
  // 一次性密碼在另一個網址，欄位也遮起來。same 跟密碼欄同名，otp 是 privacyIDEA 的寫法
  '/press-code': (url) => {
    const fields = {
      same: '<input id="code" name="password" type="password">',
      otp: '<input id="code" name="otp" type="password" autocomplete="new-password">',
      mail: '<input id="code" name="emailCode" placeholder="請輸入信箱驗證碼">',
      boxes: [1, 2, 3, 4].map((i) => '<input id="c' + i + '" type="password" maxlength="1" size="1">').join(''),
    }[url.searchParams.get('kind')];
    return '<!doctype html><meta charset="utf-8"><title>press code</title><link rel="icon" href="data:,">' + SPACER + '<form method="post" action="/press-home">' + fields + '<button id="go">驗證</button></form>';
  },
  // 密碼錯的那一頁換了網址，登入框跟登入頁一樣（Keycloak、JSP 常這樣）
  '/press-fail': () =>
    '<!doctype html><meta charset="utf-8"><title>press fail</title><link rel="icon" href="data:,"><p>帳號或密碼錯誤</p><form method="post" action="/press-home"><input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button id="go">登入</button></form><p><a id="forgot" href="/press-forgot">忘記密碼？</a></p>',
  // 登入後的網頁，裡面也有一個密碼欄
  '/press-box': () =>
    '<!doctype html><meta charset="utf-8"><title>press box</title><link rel="icon" href="data:,"><form><input name="pin" type="password"><button>解鎖</button></form><a id="more" href="/press-help">使用說明</a>',
  '/press-forgot': () => '<!doctype html><meta charset="utf-8"><title>press forgot</title><link rel="icon" href="data:,"><h1>forgot</h1>',
  '/press-help': () => '<!doctype html><meta charset="utf-8"><title>press help</title><link rel="icon" href="data:,"><h1>help</h1>',
  // 別的網站（用 localhost 開，主機名稱跟 127.0.0.1 不同）去碰要帳密的假設備：iframe、自動送出的 POST 表單、fetch
  '/x-iframe': () => '<!doctype html><meta charset="utf-8"><title>x iframe</title><iframe src="http://127.0.0.1:' + AUTH_PORT + '/iframe/auth"></iframe>',
  '/x-post': () => '<!doctype html><meta charset="utf-8"><title>x post</title><form method="post" action="http://127.0.0.1:' + AUTH_PORT + '/post/auth"><input name="a" value="1"></form><script>document.forms[0].submit();</script>',
  '/x-fetch': () => '<!doctype html><meta charset="utf-8"><title>x fetch</title><script>fetch("http://127.0.0.1:' + AUTH_PORT + '/fetch/auth", { mode: "no-cors", credentials: "include" }).catch(() => {});</script>',
  // 假的 HIBP range API：?p= 是雜湊值前 5 碼。right 那段回 42 次，另外補一行次數 0 的假資料，跟 Add-Padding 一樣
  '/fake-hibp': (url) => {
    const p = url.searchParams.get('p');
    const pad = 'F'.repeat(35) + ':0';
    return p === RIGHT_SHA1.slice(0, 5) ? [RIGHT_SHA1.slice(5) + ':42', pad].join(String.fromCharCode(13, 10)) : pad;
  },
  // 登入表單包在看不見的外框裡。mode：normal 看得見、opacity 全透明、faint 幾乎透明、offscreen 移到畫面外、fade 0.6 秒後淡入
  '/hidden-login': (url) => {
    const mode = url.searchParams.get('mode');
    const style = { normal: '', opacity: 'opacity: 0', faint: 'opacity: 0.05', offscreen: 'position: absolute; left: -9999px; top: 0', fade: 'opacity: 0; transition: opacity 0.3s' }[mode];
    return `<!doctype html><meta charset="utf-8"><title>hidden</title>
<div id="w" style="${style}">
  <form><input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button>登入</button></form>
</div>
${mode === 'fade' ? `<script>setTimeout(() => { document.getElementById('w').style.opacity = '1'; }, 600);</script>` : ''}`;
  },
  // ?sandbox 的 iframe 有 sandbox 屬性，來源變成 null；?plain 是一般的同網站 iframe。iframe 裡的欄位值用 postMessage 傳出來
  '/sandbox-wrap': (url) =>
    `<!doctype html><meta charset="utf-8"><title>sandbox</title>
<script>window.__got = null; addEventListener('message', (e) => { window.__got = e.data; });</script>
<iframe id="f" width="600" height="300" ${url.searchParams.has('sandbox') ? 'sandbox="allow-scripts allow-forms"' : ''} src="/sandbox-login"></iframe>`,
  '/sandbox-login': () => `<!doctype html><meta charset="utf-8"><title>sandbox login</title>
<form><input id="u" name="username" autocomplete="username"><input id="p" name="password" type="password" autocomplete="current-password"><button>登入</button></form>
<script>setInterval(() => parent.postMessage({ u: document.getElementById('u').value, p: document.getElementById('p').value }, '*'), 300);</script>`,
  // 假的 GitHub /releases/latest。?v= 是版本號，?evil=1 的網址指到別的網站
  '/fake-gh/latest': (url) => {
    const v = url.searchParams.get('v');
    const base = url.searchParams.has('evil') ? 'https://evil.example/' : GH_RELEASES;
    return JSON.stringify({
      tag_name: 'v' + v,
      html_url: base + 'tag/v' + v,
      published_at: '2026-11-07T04:00:00Z',
      assets: [
        { name: 'password-keeper-' + v + '.zip.sha256', browser_download_url: base + 'download/v' + v + '/password-keeper-' + v + '.zip.sha256' },
        { name: 'password-keeper-' + v + '.zip', browser_download_url: base + 'download/v' + v + '/password-keeper-' + v + '.zip' },
      ],
    });
  },
  // 點過的按鈕記在 sessionStorage，頁面重新載入後還在。
  // ?hide=a 那顆不出現；?late=a&ms=2000 那顆晚一點才出現；?reload=a 點了整頁重新載入，之後那顆就不見了；?form=毫秒 晚一點才出現登入表單
  '/order': () => `<!doctype html><meta charset="utf-8"><title>order</title><div id="app"></div>
<script>
  const q = new URLSearchParams(location.search);
  const app = document.getElementById('app');
  window.__clicks = () => JSON.parse(sessionStorage.clicks || '[]');
  function add(name, parent) {
    const btn = document.createElement('button');
    btn.id = name;
    btn.type = 'button';
    btn.textContent = name;
    btn.addEventListener('click', () => {
      sessionStorage.clicks = JSON.stringify([...window.__clicks(), name]);
      if (q.get('reload') !== name) return;
      sessionStorage.gone = name;
      location.reload();
    });
    parent.appendChild(btn);
  }
  for (const name of ['a', 'b', 'c']) {
    if (q.get('hide') === name || sessionStorage.gone === name) continue;
    if (q.get('late') === name) setTimeout(() => add(name, app), Number(q.get('ms')));
    else add(name, app);
  }
  if (q.has('form')) {
    setTimeout(() => {
      const form = document.createElement('form');
      form.innerHTML = '<input id="u" name="username" type="text"><input id="p" name="password" type="password">';
      add('go', form);
      app.appendChild(form);
    }, Number(q.get('form')));
  }
</script>`,
  '/newsletter-wrap': () => '<!doctype html><meta charset="utf-8"><h1>外框頁</h1><form><input id="news" type="email" name="email" autocomplete="email" placeholder="訂閱電子報"><button>訂閱</button></form><iframe id="f" width="700" height="400" src="/test/harness.html"></iframe>',
  '/wrap': (url) => '<!doctype html><meta charset="utf-8"><h1>外框頁</h1><iframe id="f" width="700" height="400" src="' + url.searchParams.get('src') + '"></iframe>',
  '/dup': (url) => `<!doctype html><meta charset="utf-8"><title>dup</title>
<script>function hit(el) { window.__clicked = el.textContent.trim(); }</script>
<style>.item { padding: 6px 16px; margin: 6px; background: #eef; cursor: pointer; width: 200px; }</style>
${url.searchParams.has('shift') ? '<div class="item" onclick="hit(this)">A0</div>' : ''}
<div class="item" onclick="hit(this)">A</div>
<div class="item" onclick="hit(this)">B</div>
<div class="item" onclick="hit(this)">C</div>`,
  '/spa': () => `<!doctype html><meta charset="utf-8"><title>spa</title><div id="app"></div>
<script>
  function render() {
    const app = document.getElementById('app');
    if (location.hash === '#/login') {
      app.innerHTML = '<button id="ssoBtn">SSO</button>';
      document.getElementById('ssoBtn').addEventListener('click', () => { window.__clicked = true; });
    } else {
      app.innerHTML = '<p>home</p>';
    }
  }
  window.addEventListener('hashchange', render);
  render();
</script>`,
  '/twins': () => `<!doctype html><meta charset="utf-8"><title>twins</title>
<script>window.__clicks = 0;</script>
<button onclick="window.__clicks++">送出</button>
<button onclick="window.__clicks++">送出</button>`,
  // 同網站的 iframe 裡開會自動填的測試頁，工具鎖定鎖上時 iframe 裡的密碼也要清
  '/lock-frame': () => '<!doctype html><meta charset="utf-8"><title>lock frame</title><iframe id="f" width="700" height="400" src="/test/harness.html"></iframe>',
  // 設新密碼的表單，兩欄都標了 new-password，「產生強密碼」會兩欄都填
  '/lock-signup': () => `<!doctype html><meta charset="utf-8"><title>lock signup</title>
<form><input id="p1" name="password" type="password" autocomplete="new-password"><input id="p2" name="confirm" type="password" autocomplete="new-password"><button>註冊</button></form>`,
  '/limits': (url) => limitPage(url.searchParams),
  '/one/signup': onePasswordPage,
  '/one/login': onePasswordPage,
  '/one/page': onePasswordPage,
  '/press': pressPage,
  '/question': questionPage,
  // 後台的使用者列表，整頁包在同一個表單裡，沒有密碼欄
  '/users-table': () => '<!doctype html><meta charset="utf-8"><title>users</title><link rel="icon" href="data:,"><form>' + Array.from({ length: 300 }, (_, i) => '<p><input name="email_' + i + '" value="a' + i + '@example.test"></p>').join('') + '</form>',
  '/menu': menuPage,
  '/many': manyPage,
  '/many/home': () => '<!doctype html><meta charset="utf-8"><title>首頁</title><link rel="icon" href="data:,"><h1>首頁</h1>',
  '/question/home': () => '<!doctype html><meta charset="utf-8"><title>論壇</title><link rel="icon" href="data:,"><h1>首頁</h1>',
};

function onePasswordPage(url) {
  const { title, body } = ONE_PASSWORD[url.searchParams.get('name')];
  return `<!doctype html><meta charset="utf-8"><title>${title}</title><link rel="icon" href="data:,">${body}
<script>window.__sent = 0; document.addEventListener('submit', (e) => { e.preventDefault(); window.__sent++; }); document.addEventListener('click', (e) => { if (e.target.matches('a')) e.preventDefault(); });</script>`;
}

// 註冊頁，網站把密碼的限制寫在不同的地方。attrs 是兩個密碼欄的屬性，before、after 是新密碼欄前後的網頁
const LIMIT_MODES = {
  // 別的表單、服務條款、離密碼欄很遠又沒提到密碼的，都不是這個密碼欄的限制
  none: { bottom: `<form style="display: none">密碼長度需為 6～8 碼</form><p>${'服務條款'.repeat(80)}密碼最多 8 碼</p><div style="height: 500px"></div><p>暱稱最多 10 個字</p>` },
  focus: { after: '<small id="tip"></small><script>document.getElementById("p1").addEventListener("focus", () => setTimeout(() => { document.getElementById("tip").textContent = "6～12 碼英數字"; }, 500));</script>' },
  maxlength: { attrs: 'maxlength="12"' },
  pattern: { attrs: 'pattern="[A-Za-z0-9]{6,10}"' },
  needs: { attrs: 'pattern="(?=.*\\d)(?=.*[a-z])(?=.*[A-Z])(?=.*[@$!%*?&])[A-Za-z\\d@$!%*?&]{8,15}"' },
  broken: { attrs: 'pattern="[A-Za-z0-9"' },
  // 不符合時要試 2 的次方次，64 碼的字串永遠比不完
  slow: { attrs: 'pattern="(([A-Za-z0-9])+)+!"' },
  near: { after: '<label><input type="checkbox"> 顯示</label> <small>6～<b>12</b> 碼英數字</small>' },
  table: { wrap: (label, input, after) => `<table><tr><td>${label}</td><td>${input}${after}</td></tr></table>`, after: ' (6-12個字元，限英文及數字)' },
  before: { before: '<div style="margin-top: 24px">6 to 12 characters, letters and numbers only</div>' },
  placeholder: { attrs: 'placeholder="請輸入 6-12 碼英數字"' },
  described: { attrs: 'aria-describedby="rule"', bottom: '<div style="height: 500px"></div><p id="rule">6-12 碼，不可使用特殊符號</p>' },
  // 舊的 ASP.NET 網站，錯誤訊息一開始就在網頁裡，不符合才顯示
  hidden: { after: '<span style="color: red; visibility: hidden">密碼長度需為 6~12 碼英數字</span>' },
  script: { script: true },
  server: { server: true },
};

function limitPage(query) {
  const { attrs = '', before = '', after = '', bottom = '', wrap = (...parts) => `<p>${parts.join(' ')}</p>`, script, server } = LIMIT_MODES[query.get('mode')];
  const refused = '密碼長度需為 6～12 碼，不可使用特殊符號';
  const accepts = (password) => /^[A-Za-z0-9]{6,12}$/.test(password);
  const sent = query.get('password');
  if (sent && accepts(sent)) return '<!doctype html><meta charset="utf-8"><script>location.replace("/test/done.html")</script>';
  return `<!doctype html><meta charset="utf-8"><title>limits</title>
<div id="err" style="height: 200px">${server && sent ? refused : ''}</div>
<form id="f" action="/limits">
  <input type="hidden" name="mode" value="${query.get('mode')}">
  <p>帳號 <input id="u" name="username" autocomplete="username"> <small>4～8 碼英數字</small></p>
  ${before}
  ${wrap('新密碼', `<input id="p1" name="password" type="password" autocomplete="new-password" ${attrs}>`, after)}
  <p>確認密碼 <input id="p2" name="confirm" type="password" autocomplete="new-password"></p>
  <button id="send">註冊</button>
</form>${bottom}
${script ? `<script>document.getElementById('f').addEventListener('submit', (e) => {
  const accepts = ${accepts};
  if (accepts(document.getElementById('p1').value)) return;
  e.preventDefault();
  document.getElementById('err').textContent = '${refused}';
});</script>` : ''}`;
}

// 平常幾秒就好。電腦忙、或第一次開瀏覽器時，30 秒不夠，整套測試會一個案例都沒跑就停掉。
// connectBackground() 裡面兩段等待加起來不能超過這個數字，錯誤訊息才說得出卡在哪一步
const BACKGROUND_WAIT = 90000;

async function connectBackground() {
  const sw = await findServiceWorker(b.cdp, 30000);
  if (!sw) throw new Error('擴充功能沒裝起來，找不到背景程式');
  extId = sw.url.split('/')[2];
  w = await attachWorker(b.cdp, sw);
  const ready = await until(() => within(w.eval("typeof handlers === 'object' && typeof chrome === 'object'"), 3000), 20000);
  if (!ready) throw new Error('背景程式載入後一直沒有 handlers');
}

(async () => {
  browserPath = findBrowser(process.argv[2] || 'edge');
  const names = cases.map((c) => c.name);
  const dealt = process.argv.includes('--dealt');
  const shardAt = process.argv.indexOf('--shard');
  const only = (process.argv[3] || '').startsWith('--') ? '' : process.argv[3];
  // 開瀏覽器之前先挑，份數或關鍵字寫錯馬上就知道
  const picked = dealt ? dealtCases(names) : pickCases(names, { only, shard: shardAt < 0 ? undefined : process.argv[shardAt + 1] || '' });
  extDir = copyExtension();
  // 剪貼簿的權限是選用的，要使用者在瀏覽器的對話框按允許，e2e 按不到，所以測試用的複本直接給
  const manifestFile = path.join(extDir, 'manifest.json');
  const testManifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  testManifest.permissions = [...testManifest.permissions, ...(testManifest.optional_permissions || [])];
  fs.writeFileSync(manifestFile, JSON.stringify(allowTestServer(testManifest, ORIGIN), null, 2));
  const srv = await startServer(PORT, ROUTES);
  hits = srv.hits;
  b = await launch(browserPath, extDir);
  // 背景程式有語法錯誤之類的問題載不起來時，不能一直卡著什麼都不印，在 GitHub 上只會看到 45 分鐘後逾時
  try {
    await within(connectBackground(), BACKGROUND_WAIT);
  } catch (err) {
    const logs = w ? w.console.map((line) => '\n  背景程式 ' + line.split('\n')[0]).join('') : '';
    throw new Error('開跑後 ' + BACKGROUND_WAIT / 1000 + ' 秒內背景程式沒準備好：' + err.message + logs);
  }
  await quietIdle(w);
  await countHandlers(w);
  console.log('版本', await w.eval('chrome.runtime.getManifest().version'), path.basename(browserPath));
  for await (const index of picked) {
    const c = cases[index];
    openPages.clear();
    currentCaseNo = index + 1;
    await reset();
    w.console.length = 0;
    const started = Date.now();
    try {
      await c.fn();
      results.push({ name: c.name, ok: true });
      console.log('PASS', c.name, '(' + (Date.now() - started) + 'ms)');
    } catch (err) {
      results.push({ name: c.name, ok: false, err: err.message });
      console.log('FAIL', c.name, '=>', err.message);
      reportFailure(c.name, err.message);
      await dumpPages([...openPages], index + 1);
    }
    const { ok, err: error } = results.at(-1);
    if (dealt) reportDone(index, ok ? null : error);
    for (const line of w.console) console.log('  背景程式', line.split('\n')[0]);
    // 清掉這個案例留下的分頁
    const { targetInfos } = await b.cdp.send('Target.getTargets');
    for (const t of targetInfos) {
      if (t.type === 'page' && !t.url.startsWith('about:blank')) await b.cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
    }
  }
  const failed = results.filter((r) => !r.ok);
  console.log('結果：' + (results.length - failed.length) + ' 過、' + failed.length + ' 沒過，共 ' + results.length);
  console.log('截圖在 ' + SHOTS);
  await b.close();
  srv.server.close();
  process.exit(failed.length ? 1 : 0);
})().catch(async (err) => {
  console.error('跑不起來：', err);
  reportFailure('跑不起來', String(err && err.message ? err.message : err));
  if (b) await b.close();
  process.exit(2);
});
