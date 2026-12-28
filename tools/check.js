// 推上 GitHub 前的檢查，CI 每次都會跑：node tools/check.js
// 發布流程另外加 --tag v1.2.3，確認標籤跟 manifest.json 的版本一樣。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const FILES = require('./files');
const { ROOT, CHANGELOG_JS, readManifest, readChangelog, packageFiles, renderChangelogMd } = require('./lib/project');
const { LOCALES, CHANGELOG_LOCALES, checkMessages, checkLocaleLists, checkShortName, usedKeys, untranslatedInJs, checkHtml } = require('./lib/i18n-check');
const { checkGlobals, checkNames } = require('./lib/globals-check');
const { targetManifest, TARGETS } = require('./build');

const problems = [];
const SEMVER = /^\d+\.\d+\.\d+$/;

function compareVersions(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

// Windows 的 git 可能把換行換成 CRLF，比對前先統一
const readText = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

function checkVersions(manifest) {
  if (!SEMVER.test(manifest.version)) problems.push('manifest.json 的版本號要是 X.Y.Z：' + manifest.version);
  const changelog = readChangelog();
  const top = changelog[0] && changelog[0].version;
  if (top !== manifest.version) problems.push('changelog.js 最上面一版是 ' + top + '，manifest.json 是 ' + manifest.version + '，要一樣');
  changelog.forEach((v, i) => {
    if (!SEMVER.test(v.version)) problems.push('changelog.js 的版本號要是 X.Y.Z：' + v.version);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date) || isNaN(new Date(v.date))) problems.push(v.version + ' 的日期要是 YYYY-MM-DD：' + v.date);
    checkLocalizedLines(v, 'items');
    if (v.notes !== undefined) checkLocalizedLines(v, 'notes');
    if (i > 0 && compareVersions(changelog[i - 1].version, v.version) <= 0) {
      problems.push('changelog.js 要新的版本在前面：' + changelog[i - 1].version + ' 排在 ' + v.version + ' 前面');
    }
  });
  const tag = process.argv.indexOf('--tag');
  if (tag >= 0 && process.argv[tag + 1] !== 'v' + manifest.version) {
    problems.push('標籤 ' + process.argv[tag + 1] + ' 跟 manifest.json 的版本對不上，標籤要是 v' + manifest.version);
  }
  if (!fs.existsSync(path.join(ROOT, 'CHANGELOG.md')) || readText('CHANGELOG.md') !== renderChangelogMd(changelog)) {
    problems.push('CHANGELOG.md 沒跟上 changelog.js，執行 node tools/changelog.js');
  }
}

// 每一版的說明要繁中、英文、日文三種都寫，條數一樣、順序對應。其他介面語言看英文的
function checkLocalizedLines(v, field) {
  const byLocale = v[field];
  if (!byLocale || typeof byLocale !== 'object' || Array.isArray(byLocale)) {
    problems.push(v.version + ' 的 ' + field + ' 要分語言寫：{ zh_TW: [...], en: [...], ja: [...] }');
    return;
  }
  const counts = CHANGELOG_LOCALES.map((loc) => (Array.isArray(byLocale[loc]) ? byLocale[loc].length : -1));
  if (counts.includes(-1)) problems.push(v.version + ' 的 ' + field + ' 少了 ' + CHANGELOG_LOCALES.filter((loc, i) => counts[i] < 0).join('、'));
  else if (new Set(counts).size > 1) problems.push(v.version + ' 的 ' + field + ' 三種語言的條數不一樣：' + counts.join(' / '));
  else if (!counts[0]) problems.push(v.version + ' 的 ' + field + ' 是空的');
  for (const loc of CHANGELOG_LOCALES) {
    for (const line of byLocale[loc] || []) if (typeof line !== 'string' || !line.trim()) problems.push(v.version + ' 的 ' + field + '.' + loc + ' 有空的一條');
  }
}

function readMessages() {
  const messages = {};
  for (const loc of LOCALES) {
    const rel = '_locales/' + loc + '/messages.json';
    if (!fs.existsSync(path.join(ROOT, rel))) {
      problems.push(rel + ' 不存在');
      continue;
    }
    try {
      messages[loc] = Object.fromEntries(Object.entries(JSON.parse(readText(rel))).map(([k, v]) => [k, v && v.message]));
    } catch (err) {
      problems.push(rel + ' 不是正確的 JSON：' + err.message);
    }
  }
  return messages;
}

// 每種語言的 key 要一樣、程式用到的 key 都要有、沒用到的不要留、不能還有沒翻到的中文
function checkI18n(manifest) {
  if (!manifest.default_locale) problems.push('manifest.json 要有 default_locale');
  const messages = readMessages();
  if (LOCALES.some((loc) => !messages[loc])) return;
  problems.push(...checkMessages(messages));
  problems.push(...checkShortName(messages));
  problems.push(...checkLocaleLists(readText('src/shared/i18n.js'), readText('src/options/options.html')));
  // i18n.js 直接用 chrome.i18n.getMessage 拿這兩個，不經過 t()
  const used = new Set(['locale_code', 'lang_tag']);
  for (const file of packageFiles()) {
    if (file.startsWith('_locales/') || !/\.(js|html|json)$/.test(file)) continue;
    const text = readText(file);
    for (const key of usedKeys(text)) used.add(key);
    if (file.endsWith('.html')) problems.push(...checkHtml(file, text, messages.zh_TW));
    else if (file.endsWith('.js') && file !== CHANGELOG_JS) problems.push(...untranslatedInJs(file, text));
  }
  for (const key of used) if (messages.zh_TW[key] === undefined) problems.push(key + ' 有用到，但 _locales 裡沒有');
  for (const key of Object.keys(messages.zh_TW)) if (!used.has(key)) problems.push('_locales 裡的 ' + key + ' 沒有用到');
}

// manifest.json、HTML 和程式裡用到的檔案，都要列在 tools/files.js，不然打包出來的 zip 會缺檔
function referencedFiles(manifest) {
  const refs = new Set();
  const add = (p) => p && refs.add(p.replace(/^\//, '').split(/[#?]/)[0]);
  add(manifest.background && manifest.background.service_worker);
  for (const cs of manifest.content_scripts || []) [...(cs.js || []), ...(cs.css || [])].forEach(add);
  if (manifest.action) {
    add(manifest.action.default_popup);
    Object.values(manifest.action.default_icon || {}).forEach(add);
  }
  if (manifest.options_ui) add(manifest.options_ui.page);
  Object.values(manifest.icons || {}).forEach(add);
  for (const file of packageFiles()) {
    if (file.endsWith('.html')) {
      for (const m of readText(file).matchAll(/\b(?:src|href)="([^"]+)"/g)) {
        if (!/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(m[1])) add(path.posix.join(path.posix.dirname(file), m[1]));
      }
    }
    if (file.endsWith('.js')) {
      // 只認整個參數就是一個固定字串的；'_locales/' + 語言 這種拼出來的路徑不算。
      // importScripts 的相對路徑從那個 js 檔所在的資料夾算，getURL 一律從擴充功能最外層算
      for (const m of readText(file).matchAll(/\b(importScripts|getURL)\(\s*'([^']+)'\s*\)/g)) {
        add(m[1] === 'importScripts' && !m[2].startsWith('/') ? path.posix.join(path.posix.dirname(file), m[2]) : m[2]);
      }
    }
  }
  return refs;
}

function checkPackage(manifest) {
  for (const rel of FILES) if (!fs.existsSync(path.join(ROOT, rel))) problems.push('tools/files.js 列了 ' + rel + '，但檔案不存在');
  if (problems.length) return;
  const packaged = new Set(packageFiles());
  for (const ref of referencedFiles(manifest)) {
    if (!packaged.has(ref)) problems.push(ref + ' 有用到，但沒列在 tools/files.js，打包會漏掉');
  }
  // Firefox 版的背景程式清單是從 background.js 的 importScripts 產生的
  for (const ref of targetManifest('firefox', manifest).background.scripts) {
    if (!packaged.has(ref)) problems.push('Firefox 版的背景程式要載入 ' + ref + '，但打包裡沒有這個檔');
  }
}

// 各版本的 manifest，見 tools/build.js 的 TARGETS。
// 權限要一樣：哪個商店版多要了權限，使用者在那個商店看到的說明就跟其他地方不一樣。
const PERMISSION_FIELDS = ['permissions', 'host_permissions', 'optional_permissions', 'optional_host_permissions'];

function checkTargets(manifest) {
  if ('key' in manifest) problems.push('manifest.json 不能放 key：開發版的 ID 跟資料夾綁在一起，GitHub 版的 key 由 tools/build.js 加');
  const permissionsOf = (m) => JSON.stringify(PERMISSION_FIELDS.map((f) => m[f] || []));
  for (const target of Object.keys(TARGETS)) {
    const m = targetManifest(target, manifest);
    if (permissionsOf(m) !== permissionsOf(manifest)) problems.push(target + ' 版要的權限跟 manifest.json 不一樣，各版本要一樣');
    if (target !== 'github' && 'key' in m) problems.push(target + ' 版不能有 key，商店會給自己的 ID');
  }
  const gecko = ((targetManifest('firefox', manifest).browser_specific_settings || {}).gecko) || {};
  if (!gecko.id) problems.push('Firefox 版要有 browser_specific_settings.gecko.id，上架後不能換');
  // 上架 AMO 的版本由 AMO 更新，有 update_url 會被退
  if (gecko.update_url) problems.push('Firefox 版不能有 gecko.update_url，AMO 不收');
  const data = gecko.data_collection_permissions;
  if (!data || !Array.isArray(data.required)) problems.push('Firefox 版要宣告 gecko.data_collection_permissions，AMO 才收');
  else if (data.required.join() !== 'none') problems.push('Firefox 版的 data_collection_permissions 要是 ["none"]，擴充功能不蒐集任何資料。要改的話先改 PRIVACY.md');
}

function jsFilesUnder(rel) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) return [];
  if (!fs.statSync(full).isDirectory()) return rel.endsWith('.js') ? [rel] : [];
  return fs.readdirSync(full).flatMap((name) => jsFilesUnder(rel + '/' + name));
}

// 擴充功能會碰到網頁上的字串，這幾種寫法會讓字串被當成 HTML 或程式執行，一律不准出現在要打包的程式裡。
// 畫面一律用 textContent、createElement 建。
const UNSAFE_CODE = [
  [/\.(?:innerHTML|outerHTML)\b|\binsertAdjacentHTML\s*\(|\bsetHTMLUnsafe\s*\(|\bcreateContextualFragment\s*\(/, '用 HTML 字串建畫面'],
  [/\beval\s*\(|\bnew\s+Function\s*\(/, '把字串當程式執行'],
  [/\bdocument\.write(?:ln)?\s*\(/, '用 document.write'],
  [/\bset(?:Timeout|Interval)\s*\(\s*['"`]/, '把字串傳給 setTimeout、setInterval'],
];

function checkUnsafeCode() {
  for (const file of packageFiles().filter((f) => f.endsWith('.js'))) {
    readText(file)
      .split('\n')
      .forEach((line, i) => {
        for (const [re, what] of UNSAFE_CODE) if (re.test(line)) problems.push(file + ':' + (i + 1) + ' 不能' + what);
      });
  }
}

// 每個檔都開嚴格模式，而且不定義全域的名稱（只留 PK），見 tools/lib/globals-check.js
function checkScopes() {
  for (const file of packageFiles().filter((f) => f.endsWith('.js'))) {
    const text = readText(file);
    if (!/^(\s*\/\/[^\n]*\n)*\s*'use strict';/.test(text)) problems.push(file + ' 第一句要是 \'use strict\';');
    problems.push(...checkGlobals(file, text));
  }
  problems.push(...checkNames(packageFiles().filter((f) => f.endsWith('.js')).map((file) => ({ file, src: readText(file) }))));
}

// 瀏覽器、作業系統的判斷集中在 platform.js，換瀏覽器時只要改那一個檔。註解裡提到不算。
const PLATFORM_FILE = 'src/shared/platform.js';
const PLATFORM_ONLY = /\buserAgent(?:Data)?\b|\bnavigator\.platform\b|\b(?:chrome|moz)-extension:/;

function checkPlatformCode() {
  for (const file of packageFiles().filter((f) => f.endsWith('.js') && f !== PLATFORM_FILE)) {
    readText(file)
      .split('\n')
      .forEach((line, i) => {
        if (!line.trim().startsWith('//') && PLATFORM_ONLY.test(line)) problems.push(file + ':' + (i + 1) + ' 判斷瀏覽器或作業系統要寫在 ' + PLATFORM_FILE);
      });
  }
}

// 擴充功能自己的畫面要在 <head> 先載入 platform.js 和 theme.js，畫面還沒畫就把色系設好，不然打開時會先閃一下別的顏色
const THEMED_PAGES = ['src/popup/popup.html', 'src/options/options.html', 'src/unlock/unlock.html', 'src/welcome/welcome.html'];

function checkThemeScripts() {
  for (const file of THEMED_PAGES) {
    const head = (readText(file).match(/<head>([\s\S]*?)<\/head>/) || [])[1] || '';
    const scripts = [...head.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    if (scripts.join() !== '../shared/platform.js,../shared/theme.js') problems.push(file + ' 的 <head> 要依序載入 ../shared/platform.js、../shared/theme.js，見 src/shared/theme.js');
    const sheet = head.indexOf('ui.css');
    if (sheet >= 0 && sheet < head.indexOf('theme.js')) problems.push(file + ' 的 theme.js 要放在 ui.css 前面');
  }
}

// 管理頁「關於」的 GitHub 連結，要跟檢查新版問的是同一個專案
function checkRepoUrl() {
  const repo = (readText('src/background/update.js').match(/const UPDATE_REPO = '([^']+)'/) || [])[1];
  const url = (readText('src/options/about.js').match(/const REPO_URL = '([^']+)'/) || [])[1];
  if (!repo || !url) problems.push('找不到 update.js 的 UPDATE_REPO 或 about.js 的 REPO_URL');
  else if (url !== 'https://github.com/' + repo) problems.push('about.js 的 REPO_URL（' + url + '）要是 https://github.com/' + repo);
}

// 擴充功能自己的畫面和背景程式只能連這幾個地方，要跟程式裡用到的一樣：少了會連不上，多了等於沒擋
function checkConnectHosts(manifest) {
  const policy = (manifest.content_security_policy || {}).extension_pages || '';
  const allowed = (policy.match(/connect-src ([^;]*)/) || ['', ''])[1].split(' ').filter((s) => s && s !== "'self'").sort();
  const used = ['src/background/update.js', 'src/background/breach.js'].map((file) => new URL(readText(file).match(/const (?:UPDATE|BREACH)_API = '([^']+)'/)[1]).origin).sort();
  if (allowed.join() !== used.join()) problems.push('manifest.json 的 connect-src 是 ' + allowed.join('、') + '，程式連的是 ' + used.join('、') + '，要一樣');
}

// 設定分頁的數字欄，HTML 寫的上限要跟程式擋的一樣，見 src/shared/limits.js
const INPUT_MAX = { lockMinutes: 'IDLE_MINUTES_MAX', clickInterval: 'CLICK_SEC_MAX', logoutPause: 'CLICK_SEC_MAX', reminderDays: 'DAYS_MAX', trashDays: 'DAYS_MAX' };

function checkInputLimits() {
  const sandbox = {};
  vm.runInNewContext(readText('src/shared/limits.js'), sandbox);
  const html = readText('src/options/options.html');
  for (const [id, name] of Object.entries(INPUT_MAX)) {
    const max = (html.match(new RegExp('<input id="' + id + '"[^>]*\\bmax="(\\d+)"')) || [])[1];
    if (Number(max) !== sandbox.PK.limits[name]) problems.push('options.html 的 ' + id + ' 上限是 ' + max + '，要跟 limits.js 的 ' + name + '（' + sandbox.PK.limits[name] + '）一樣');
  }
}

function checkSyntax() {
  const files = [...packageFiles().filter((f) => f.endsWith('.js')), ...jsFilesUnder('tools'), ...jsFilesUnder('test')];
  for (const file of files) {
    try {
      // 只編譯不執行。包成函式，跟 Node 載入 tools/、test/ 的檔案時一樣
      vm.compileFunction(readText(file), ['exports', 'require', 'module', '__filename', '__dirname'], { filename: file });
    } catch (err) {
      problems.push(file + ' 語法錯誤：' + String(err.stack).split('\n').slice(0, 4).join(' / '));
    }
  }
  return files.length;
}

const manifest = readManifest();
checkVersions(manifest);
checkPackage(manifest);
checkTargets(manifest);
checkI18n(manifest);
checkUnsafeCode();
checkScopes();
checkPlatformCode();
checkThemeScripts();
checkRepoUrl();
checkInputLimits();
checkConnectHosts(manifest);
const checked = checkSyntax();
if (problems.length) {
  console.error('檢查沒過：');
  for (const p of problems) console.error('- ' + p);
  process.exit(1);
}
console.log('檢查通過：版本 ' + manifest.version + '，打包 ' + packageFiles().length + ' 個檔案，' + checked + ' 個程式檔語法正確');
