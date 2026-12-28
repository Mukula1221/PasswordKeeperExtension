// 同時開好幾個瀏覽器跑 run.js 的案例，誰先跑完誰領下一個。每個瀏覽器用自己的連接埠和暫存資料夾。
//   node test/e2e/shards.js                     Edge，同時 6 個
//   node test/e2e/shards.js chrome 4            Chrome，同時 4 個
//   node test/e2e/shards.js edge 6 儲存提示     只跑名稱含「儲存提示」的案例
// 沒過的案例最後會單獨重跑一次，過了就算過，但是會列出來。
// 電腦的記憶體不夠時改少一點，一個大約要 1 GB。結束代碼跟 run.js 一樣：0 全過、1 有案例沒過、2 跑不起來，有案例沒跑完也是 2。
const { spawn } = require('child_process');
const net = require('net');
const path = require('path');
const { createDealer, pickCases } = require('./deal');
const { WORK } = require('./lib');

const DEFAULT_COUNT = 6;
// 沒過的比這個多就是真的壞了，不單獨重跑
const RETRY_MAX = 10;
const FIRST_PORT = 8800;
// run.js 另外用 PORT + 7 當要輸入帳密的設備
const AUTH_OFFSET = 7;
const PORT_GAP = 20;

const isFree = (port) =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });

// 從 from 開始找 run.js 能用的連接埠，別的程式占住的跳過
async function freePort(from) {
  let port = from;
  while (!((await isFree(port)) && (await isFree(port + AUTH_OFFSET)))) port++;
  return port;
}

function startRunner(n, port, { browser, runner, dealer, log }) {
  const env = { ...process.env, PK_E2E_PORT: String(port), PK_E2E_WORK: path.join(WORK, 'shard-' + n) };
  const child = spawn(process.execPath, [runner, browser, '--dealt'], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const reachedEnd = dealer.serve(child);
  for (const stream of [child.stdout, child.stderr]) {
    let rest = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      const parts = (rest + chunk).split('\n');
      rest = parts.pop();
      for (const line of parts) log('[' + n + '] ' + line);
    });
    stream.on('end', () => rest && log('[' + n + '] ' + rest));
  }
  return new Promise((resolve) => child.on('close', (code) => resolve({ n, code, crashed: !reachedEnd() || (code !== 0 && code !== 1) })));
}

// 同時開 count 個瀏覽器，跑 pick 挑的案例
async function runTogether(count, pick, { browser, runner, log }) {
  const dealer = createDealer(pick);
  const ports = [];
  for (let n = 0; n < count; n++) ports.push(await freePort(n ? ports[n - 1] + PORT_GAP : FIRST_PORT));
  const runners = await Promise.all(ports.map((port, i) => startRunner(i + 1, port, { browser, runner, dealer, log })));
  return { ...dealer.summary(), runners };
}

async function runShards({ browser, count, only = '', runner = path.join(__dirname, 'run.js'), log = console.log }) {
  const started = Date.now();
  const options = { browser, runner, log };
  const { problem, total, passed, failed, unfinished, nameOf, errorOf, runners } = await runTogether(count, (names) => pickCases(names, { only }), options);
  const crashed = runners.filter((r) => r.crashed);
  // 有 run.js 說沒過，卻沒講是哪個
  const unexplained = !failed.length && runners.some((r) => r.code !== 0);

  // 同時跑時電腦比較擠，偶爾會誤報，單獨跑過才準
  let recovered = [];
  if (failed.length && failed.length <= RETRY_MAX) {
    log('\n單獨重跑沒過的 ' + failed.length + ' 個案例');
    recovered = (await runTogether(1, () => failed, options)).passed;
  }
  const stillFailed = failed.filter((i) => !recovered.includes(i));

  const names = (indexes) => indexes.map(nameOf).join('、');
  log('\n' + browser + ' 合計：' + (passed.length + recovered.length) + ' 過、' + stillFailed.length + ' 沒過，共 ' + total + '，' + Math.round((Date.now() - started) / 1000) + ' 秒');
  for (const i of stillFailed) log('  FAIL ' + nameOf(i) + ' => ' + errorOf(i));
  if (recovered.length) log('  同時跑時沒過、單獨重跑就過的，多半是電腦太忙，常常出現的話要查：' + names(recovered));
  if (unfinished.length) log('  沒跑完：' + names(unfinished));
  for (const r of crashed) log('  第 ' + r.n + ' 個瀏覽器跑不起來，或中途掛掉，結束代碼 ' + r.code);
  if (problem) log('  ' + problem);
  const incomplete = problem || unfinished.length || crashed.length || !total;
  return { code: incomplete ? 2 : stillFailed.length || unexplained ? 1 : 0, passed: [...passed, ...recovered].map(nameOf) };
}

if (require.main === module) {
  const [browser = 'edge', count = DEFAULT_COUNT, only] = process.argv.slice(2);
  if (!(Number.isInteger(Number(count)) && Number(count) >= 1)) throw new Error('同時開幾個要是 1 以上的整數：' + count);
  runShards({ browser, count: Number(count), only }).then(({ code }) => process.exit(code));
}

module.exports = { freePort, runShards };
