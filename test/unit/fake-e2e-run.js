// e2e-deal.test.js 用的假 run.js：領案例和回報都跟真的一樣，只是不開瀏覽器，照案例的名稱做事。
const fs = require('fs');
const path = require('path');
const { dealtCases, reportDone } = require('../e2e/deal');

const names = JSON.parse(process.env.PK_FAKE_CASES);

// 還沒領案例就掛掉，例如連接埠被別的程式占住
if (names.includes('第 1 個開不起來') && process.env.PK_E2E_WORK.endsWith('shard-1')) process.exit(1);

(async () => {
  for await (const index of dealtCases(names)) {
    if (names[index] === '掛掉') process.exit(2);
    // 每跑一次多一行，看得出跑了幾次
    const tried = path.join(process.env.PK_FAKE_DIR, String(index));
    const before = fs.existsSync(tried);
    fs.appendFileSync(tried, names[index] + '\n');
    if (names[index].startsWith('沒過 ') || names[index] === '沒過') reportDone(index, '測試用的失敗');
    else if (names[index] === '偶發') reportDone(index, before ? null : '電腦太忙');
    else if (names[index] === '沒過，沒有訊息') reportDone(index, '');
    else reportDone(index, null);
  }
  // 說有案例沒過，卻沒講是哪個
  process.exit(names.includes('只有結束代碼') ? 1 : 0);
})();
