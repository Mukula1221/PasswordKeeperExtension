'use strict';
// 排隊一次做一個：讀出來、改一改、再寫回去的動作同時跑兩個，後寫的會蓋掉先寫的。
(() => {
  const PK = (globalThis.PK ??= {});

  // run(job) 排到最後面，回傳 job 的結果。job 失敗只拋給叫它的地方，後面排的照跑。
  // idle() 等目前排著的都做完，不會 reject。
  // 陷阱：job 裡面不能等同一條佇列的 run()，會排到自己後面，永遠等不到。
  function createQueue() {
    let last = Promise.resolve();
    return {
      run(job) {
        const result = last.then(job);
        last = result.catch(() => {
          // 已經往外拋給呼叫者了，這裡只是不要讓佇列卡住
        });
        return result;
      },
      idle: () => last,
    };
  }

  PK.queue = { createQueue };
})();
