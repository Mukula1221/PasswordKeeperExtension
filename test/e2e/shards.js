// 把 run.js 分成幾批同時跑，每一批開自己的瀏覽器、用自己的連接埠和暫存資料夾。
//   node test/e2e/shards.js             Edge，4 批
//   node test/e2e/shards.js chrome 3    Chrome，3 批
// 電腦的記憶體不夠時批數改少一點，一批大約要 1 GB。結束代碼跟 run.js 一樣：0 全過、1 有案例沒過、2 跑不起來。
const { spawn } = require('child_process');
const path = require('path');
const { WORK } = require('./lib');

const FIRST_PORT = 8800;
// run.js 另外用 PORT + 7，所以隔開一點
const PORT_GAP = 20;

const browser = process.argv[2] || 'edge';
const count = Number(process.argv[3] || 4);
if (!Number.isInteger(count) || count < 1) throw new Error('批數要是 1 以上的整數：' + process.argv[3]);

function runShard(n) {
  const env = { ...process.env, PK_E2E_PORT: String(FIRST_PORT + n * PORT_GAP), PK_E2E_WORK: path.join(WORK, 'shard-' + n) };
  const child = spawn(process.execPath, [path.join(__dirname, 'run.js'), browser, '--shard', n + '/' + count], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = [];
  for (const stream of [child.stdout, child.stderr]) {
    let rest = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      const parts = (rest + chunk).split('\n');
      rest = parts.pop();
      for (const line of parts) {
        lines.push(line);
        console.log('[' + n + '] ' + line);
      }
    });
    stream.on('end', () => rest && lines.push(rest));
  }
  return new Promise((resolve) => child.on('close', (code) => resolve({ n, code, lines })));
}

(async () => {
  const started = Date.now();
  const shards = await Promise.all(Array.from({ length: count }, (_, i) => runShard(i + 1)));
  const passed = shards.flatMap((s) => s.lines.filter((line) => line.startsWith('PASS ')));
  const failed = shards.flatMap((s) => s.lines.filter((line) => line.startsWith('FAIL ')));
  // 瀏覽器中途關掉之類的，沒有印出案例的結果
  const broken = shards.filter((s) => s.code !== 0 && s.code !== 1);
  console.log('\n' + browser + ' 合計：' + passed.length + ' 過、' + failed.length + ' 沒過，' + Math.round((Date.now() - started) / 1000) + ' 秒');
  for (const line of failed) console.log('  ' + line);
  for (const s of broken) console.log('  第 ' + s.n + ' 批跑不起來，結束代碼 ' + s.code);
  process.exit(broken.length ? 2 : failed.length ? 1 : 0);
})();
