# 測試加速和單元測試補強：計畫

> 在主對話用 superpowers:executing-plans 一項一項做，不派子 agent。

**目標：** 發版和手動 E2E 從半小時降到 5 分鐘左右，本機整套 Edge 5 到 6 分鐘，案例一個不少。單元測試靠運氣的、改壞了不會變紅的都修好。

**設計：** `docs/superpowers/specs/2026-12-28-faster-tests-design.md`

## 每一項都要遵守

- 不裝套件。不改 `run.js` 裡任何一個案例，不改 `src/` 底下的正式程式。
- 先寫會失敗的測試，再改程式。補既有規則的測試時，把正式程式改壞一次，確認測試會變紅。
- `node tools/check.js` 和單元測試過了才 commit，訊息開頭寫 `測試：`。

## 最容易出錯的地方

1. 份數寫錯或變數是空的：不能一個案例都沒跑卻是綠燈。
2. 瀏覽器領了案例之後掛掉：那個案例不能不見，要說沒跑完。
3. `shards.js` 被關掉：開出來的瀏覽器不能留著。
4. 只跑 Edge 時，`exclude` 裡的 Firefox 對不到東西：不能讓整個工作失敗。
5. 補的單元測試不能靠時間：一律用放行的方式排先後，或換掉背景程式的時鐘。

## 第 1 項：切份和領案例

- `test/e2e/deal.js`：
  - `pickCases(names, { only, shard })` 回傳要跑的編號，份數不對或一個都沒有就丟錯。
  - `createDealer(pick)` 回傳 `{ serve(child), summary() }`，`pick(names)` 挑要跑的編號，`summary()` 說哪些過、沒過、沒跑完。
  - `dealtCases(names)`、`reportDone(index, error)` 給 `run.js` 用。
- `test/e2e/shards.js`：匯出 `runShards({ browser, count, only, runner, log })`，回傳 `{ code, passed }`。指令是 `shards.js [瀏覽器] [同時幾個] [關鍵字]`，預設 Edge、6 個。連接埠自動找沒人用的。沒過的 10 個以內，最後單獨重跑一次。
- `test/e2e/run.js`：主迴圈改用 `pickCases` 或 `dealtCases`，`--dealt` 是 `shards.js` 叫起來的。
- `.github/workflows/e2e.yml`：`part` 1 到 9，Firefox 只留第 1 份。
- 測試 `test/unit/e2e-deal.test.js`，用 `fake-e2e-run.js` 代替真的 `run.js`。

驗證：`node --test test/unit/e2e-deal.test.js`、`node test/e2e/run.js edge --shard 9/9`、`node test/e2e/shards.js edge 6 自動按登入`。跑到一半關掉一個瀏覽器，結束代碼要是 2。

## 第 2 項：單元測試的共用工具

- `test/unit/load-background.js`：
  - `settle()` 等到加解密都算完，不是只等一輪。
  - `send()` 檢查背景程式有回傳 `true`。
  - 假的 `alarms` 記得排了哪些，假的 `idle` 記下閒置秒數。
  - `setNow(ms)` 換掉背景程式的時鐘。
- 用到固定等待的測試改用 `settle()` 或放行。

驗證：單元測試全過，總時間不變長。把 `messages.js` 的 `return true` 改掉，測試要變紅。

## 第 3 項：補強既有的測試

- `weak-passwords`、`backup-restore`、`targets`、`messages`、`vault-key`、`theme`、`csv`、`login-press`、`generator`、`import`、`save-existing`、`settings`，照設計文件「改壞了也不會變紅」那一段。

## 第 4 項：補沒測到的規則

- 新增 `auto-backup.test.js`、`lock-mode.test.js`、`webauthn.test.js`、`shortcut.test.js`，加在既有檔案的是 `http-auth`、`lock`、`messages`。

驗證：設計文件列的每一條，把對應的正式程式改壞，至少有一個測試變紅。CPU 壓滿跑 24 套都要全過。

## 第 5 項：說明文件

- `CONTRIBUTING.md`「檢查和測試」「發布新版」和檔案表，`package.json` 的 `test`、`test:chrome`。

## 第 6 項：收尾

- 本機整套 Edge、Chrome，加上 Firefox、打包。
- 重新看一次整個分支的改動。
- 推上去之後在 GitHub 手動跑一次 E2E，再勾「只跑 Edge」跑一次。要先問過使用者能不能 push。
