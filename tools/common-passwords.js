// 整理密碼健檢用的常見密碼清單，產生 src/options/common-passwords.js。
//   node tools/common-passwords.js          重新下載四份清單，改寫檔案
//   node tools/common-passwords.js check    只比現在的檔案跟來源差多少，不改檔。.github/workflows/common-passwords.yml 每個月跑
// 只印筆數，不印清單的內容。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('./lib/project');

const TARGET = path.join(ROOT, 'src', 'options', 'common-passwords.js');
const SECLISTS = 'https://github.com/danielmiessler/SecLists/blob/master/Passwords/Common-Credentials/';
const DOWNLOAD = 'https://raw.githubusercontent.com/danielmiessler/SecLists/master/Passwords/Common-Credentials/';
// 四份都是最常見的 10 萬筆，由多到少排好，SecLists 都有收
const SOURCES = [
  { name: 'NCSC', file: '100k-most-used-passwords-NCSC.txt', url: SECLISTS + '100k-most-used-passwords-NCSC.txt', license: 'Contains public sector information licensed under the Open Government Licence v3.0.' },
  { name: 'SecLists (xato-net)', file: 'xato-net-10-million-passwords-100000.txt', url: 'https://github.com/danielmiessler/SecLists', license: 'MIT, Copyright (c) 2018 Daniel Miessler' },
  { name: 'Pwdb', file: 'Pwdb_top-100000.txt', url: 'https://github.com/ignis-sec/Pwdb-Public', license: 'MIT, Copyright (c) 2020 Ata Hakçıl' },
  { name: 'Chinese-Common-Password-List', file: 'Language-Specific/Chinese-common-password-list-top-100000.txt', url: 'https://github.com/NihaoKangkang/Chinese-Common-Password-List', license: 'MIT, Copyright (c) 2024 Kyi Wong' },
];

// 單獨的單字只取每份的前幾名。全部都收的話，檔案會大一倍
const WORD_RANK = 20000;
// 少於這個數字的，多半是下載到錯的東西
const MIN_ROWS = 50000;

// 清單是從外洩資料整理的，像 email、電話、證號的可能是真人的，不收
const looksPersonal = (p) => /@[^@]+\.[a-z]{2,}/i.test(p) || /\d{9,}/.test(p);
const usable = (p) => /^[!-~]+$/.test(p) && !looksPersonal(p);

// 用健檢的規則挑：規則抓得到的不用放進清單
function weakReasonWith(words) {
  const sandbox = { PK: { commonPasswords: { words: words.join(' '), list: '' } } };
  vm.createContext(sandbox);
  for (const file of ['src/shared/domain.js', 'src/options/weak-passwords.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  return (password) => sandbox.PK.weakPasswords.weakReason({ password, username: '', host: '' });
}

// texts 是每一份清單的內容，一行一筆
function buildLists(texts) {
  const rows = texts.map((text) => text.split(/\r?\n/).filter(usable));
  const lower = (list) => [...new Set(list.map((p) => p.toLowerCase()))].sort();
  const words = lower(rows.flatMap((list) => list.slice(0, WORD_RANK)).filter((p) => /^[a-z]{4,}$/i.test(p)));
  const weakReason = weakReasonWith(words);
  const all = rows.flat();
  return { count: lower(all).length, words, list: lower(all.filter((p) => !weakReason(p))) };
}

// 開頭兩個字一樣的放同一行，改了幾筆只會動到那幾行
function lines(list) {
  const groups = new Map();
  for (const p of list) groups.set(p.slice(0, 2), [...(groups.get(p.slice(0, 2)) || []), p]);
  return [...groups.values()].map((group) => '      ' + JSON.stringify(group.join(' ')) + ',').join('\n');
}

function render({ count, words, list }, date) {
  const credits = SOURCES.map((s) => `// - ${s.name}：${s.url}，${s.license}`).join('\n');
  const sources = SOURCES.map(({ name, url, license }) => '      ' + JSON.stringify({ name, url, license }) + ',').join('\n');
  return `'use strict';
// 密碼健檢用的常見密碼清單，weak-passwords.js 用。由 node tools/common-passwords.js 產生，不要手改。
// 內容是從外洩資料統計出來、很多人用的密碼，有些是髒話。只用來比對，不會顯示在畫面上。
// 來源：
${credits}
// MIT 授權條款的全文跟這個專案的 LICENSE 一樣，只有著作權人不同。
(() => {
  const PK = (globalThis.PK ??= {});
  PK.commonPasswords = {
    date: '${date}',
    // 四份合起來有幾筆不一樣的
    count: ${count},
    sources: [
${sources}
    ],
    // 單獨的常見單字
    words: [
${lines(words)}
    ].join(' '),
    // 健檢的規則抓不到的，都轉成小寫
    list: [
${lines(list)}
    ].join(' '),
  };
})();
`;
}

function parse(source) {
  if (!source) return { words: [], list: [] };
  const sandbox = {};
  vm.runInNewContext(source, sandbox, { filename: TARGET });
  const { date, count, words, list } = sandbox.PK.commonPasswords;
  return { date, count, words: words.split(' '), list: list.split(' ') };
}

// 多幾筆、少幾筆。一樣就回傳空字串
function describeChange(before, after) {
  const missing = (a, b) => {
    const has = new Set(b);
    return a.filter((p) => !has.has(p)).length;
  };
  const added = missing(after.words, before.words) + missing(after.list, before.list);
  const removed = missing(before.words, after.words) + missing(before.list, after.list);
  return added || removed ? `多 ${added} 筆，少 ${removed} 筆` : '';
}

async function download({ name, file }) {
  const res = await fetch(DOWNLOAD + file);
  if (!res.ok) throw new Error(name + ' 下載失敗：' + res.status + ' ' + DOWNLOAD + file);
  const text = await res.text();
  const rows = text.split('\n').length;
  if (rows < MIN_ROWS) throw new Error(name + ' 只有 ' + rows + ' 筆，不像原本的清單');
  return text;
}

async function main() {
  const lists = buildLists(await Promise.all(SOURCES.map(download)));
  const source = fs.existsSync(TARGET) ? fs.readFileSync(TARGET, 'utf8') : '';
  const current = parse(source);
  const change = describeChange(current, lists);
  console.log(`四份合起來 ${lists.count} 筆，單字 ${lists.words.length} 筆，清單 ${lists.list.length} 筆。${change ? '跟現在的檔案比：' + change : '跟現在的檔案一樣'}`);
  if (process.argv[2] === 'check') {
    // 給 GitHub Actions 的下一步用
    if (change && process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'change=' + change + '\n');
    return;
  }
  // 清單沒變，只改了來源的說明時，日期照舊
  const today = new Date().toLocaleDateString('sv-SE');
  const next = render(lists, change ? today : current.date);
  if (next === source) return;
  fs.writeFileSync(TARGET, next);
  console.log('已改寫 ' + path.relative(ROOT, TARGET));
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { buildLists, describeChange, parse, render };
