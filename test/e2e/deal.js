// 瀏覽器測試的案例誰跑哪幾個。案例用編號講，照 run.js 裡寫的順序從 0 開始。
//   GitHub：好幾台機器各跑一份，每一份事先切好（--shard 2/9），見 .github/workflows/e2e.yml
//   這台電腦：同時開好幾個瀏覽器，誰先跑完誰領下一個，見 shards.js
// 這裡不碰瀏覽器，test/unit/e2e-deal.test.js 會檢查每個案例都剛好跑一次。

// 照編號輪流分。寫在一起的案例常常一樣慢，切成一段一段的話，有一份會特別久。
// 一個都沒挑到要報錯：不報的話什麼都沒跑，結果卻是全過
function pickCases(names, { only = '', shard = '1/1' } = {}) {
  const [part, total] = (/^(\d+)\/(\d+)$/.exec(shard) || []).slice(1).map(Number);
  if (!(part >= 1 && part <= total)) throw new Error('--shard 要寫成「第幾份/共幾份」，例如 2/9，收到的是：' + shard);
  const picked = [...names.keys()].filter((i) => names[i].includes(only) && i % total === part - 1);
  if (!picked.length) throw new Error('沒有案例可以跑，關鍵字是「' + only + '」，份數是 ' + shard);
  return picked;
}

// ---- shards.js 發，run.js 領 ----
// run.js 送 { names } 說有哪些案例，{ next: true } 要下一個，{ done, error } 回報跑完哪一個，error 是 null 就是過了。
// shards.js 回 { index }，null 是沒有了。

// run.js 這一邊
async function* dealtCases(names) {
  // shards.js 被關掉時不能自己留著跑，瀏覽器會一直開著
  process.on('disconnect', () => process.exit(2));
  process.send({ names });
  for (;;) {
    const { index } = await new Promise((resolve) => {
      process.once('message', resolve);
      process.send({ next: true });
    });
    if (index === null) return;
    yield index;
  }
}

const reportDone = (index, error) => process.send({ done: index, error });

// 把寫在一起的案例散開來發。它們常常一樣重，例如「多國語系」每個都另外開一個瀏覽器，同時跑會互相拖慢。
// 編號乘上黃金比例再取小數，相鄰的會離得很遠
const GOLDEN = 0.618034;
const spreadOut = (indexes) => [...indexes].sort((a, b) => ((a * GOLDEN) % 1) - ((b * GOLDEN) % 1));

// shards.js 這一邊。pick(names) 回傳要跑的編號
function createDealer(pick) {
  let names = [];
  let picked = null;
  let problem = null;
  const waiting = [];
  const results = new Map();

  function start(list) {
    if (picked) return;
    names = list;
    picked = [];
    try {
      picked = pick(names);
      waiting.push(...spreadOut(picked));
    } catch (err) {
      problem = err.message;
    }
  }

  // 回傳還有沒有案例可以發
  function dealTo(child) {
    const index = waiting.length ? waiting.shift() : null;
    child.send({ index }, (err) => {
      // 要了之後就掛掉的收不到，放回去給別人跑
      if (err && index !== null) waiting.unshift(index);
    });
    return index !== null;
  }

  return {
    // 回傳的函式說 child 有沒有跑到沒案例可領，沒有就是中途掛掉
    serve(child) {
      let reachedEnd = false;
      child.on('message', (m) => {
        if (m.names) start(m.names);
        else if (m.next) reachedEnd = !dealTo(child);
        else results.set(m.done, m.error);
      });
      return () => reachedEnd;
    },
    // passed、failed、unfinished 都是編號
    summary() {
      const list = picked || [];
      const finished = list.filter((i) => results.has(i));
      return {
        problem,
        total: list.length,
        passed: finished.filter((i) => results.get(i) === null),
        failed: finished.filter((i) => results.get(i) !== null),
        // 沒有人領，或領走的瀏覽器掛掉了
        unfinished: list.filter((i) => !results.has(i)),
        nameOf: (i) => names[i],
        errorOf: (i) => results.get(i),
      };
    },
  };
}

module.exports = { createDealer, dealtCases, pickCases, reportDone };
