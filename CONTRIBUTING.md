# 參與開發

## 開發環境

- Edge 或 Chrome，版本 111 以上。
- 要測 Firefox 版的話，Firefox 140 以上。
- Node.js 22 以上，建議用目前的 LTS 版（2026 年 11 月是 26）。只用來跑檢查、測試和打包，不用 `npm install`，也沒有要裝的套件。GitHub Actions 一律用最新的 LTS 和最新的修補版。

## 載入開發中的版本

1. 打開擴充功能管理頁（`edge://extensions` 或 `chrome://extensions`），打開「開發人員模式」。
2. 按「載入解壓縮」，選這個專案的資料夾，也就是有 `manifest.json` 的那一層。
3. 改了 `src/background/` 或 `src/content/` 之後，在擴充功能管理頁按「重新載入」，開著的網頁也要重新整理。只改小視窗或管理頁的話，重新打開那一頁就好。

直接載入專案資料夾的是開發版。開發版的擴充功能 ID 跟資料夾位置綁在一起，跟從 Releases 下載的正式版是兩個不同的擴充功能，存的資料不互通。同一個瀏覽器不要同時開著開發版和正式版，不然兩個都會自動填入。

Firefox 不能直接載入專案資料夾，因為專案的 `manifest.json` 是 Edge、Chrome 的寫法。要先打包 Firefox 版：

1. 執行 `node tools/build.js firefox`，檔案在 `dist/store/password-keeper-<版本>-firefox.zip`。
2. Firefox 網址列輸入 `about:debugging#/runtime/this-firefox`，按「載入暫時附加元件」，選那個 zip，不用解壓縮。
3. 改了程式要重新打包，再按那個附加元件的「重新載入」。關掉 Firefox 後暫時附加元件就會移除，下次要再載入一次。

給一般使用者試用的步驟寫在 README 的「Firefox（測試用）」，zip 從 Releases 下載。

## 專案結構

`manifest.json` 放在最外層，專案資料夾本身就能直接載入。擴充功能的程式都在 `src/`，照畫面分資料夾。`_locales/` 一定要跟 `manifest.json` 在同一層，這是瀏覽器的規定。

```text
manifest.json        擴充功能的設定檔
src/
  background/        背景程式
  content/           注入到網頁的腳本
  popup/             工具列圖示點開的小視窗
  options/           管理頁
  unlock/            獨立的解鎖視窗
  welcome/           第一次安裝的引導頁
  shared/            好幾個畫面共用的程式和樣式
_locales/            介面文字，一種語言一個資料夾
icons/               工具列圖示
docs/                英文、日文版的 README，和三種語言的截圖
platforms/           各瀏覽器 manifest.json 不一樣的地方
tools/               檢查、打包、產生版本紀錄的腳本
test/                測試頁、單元測試和 e2e 測試
```

| 路徑 | 負責什麼 |
| --- | --- |
| `manifest.json` | 擴充功能的設定檔，宣告權限、快捷鍵和要注入哪些網頁。版本號以這裡為準。 |
| `src/background/background.js` | 背景程式的進入點，只負責照順序載入 `src/background/` 的其他檔。 |
| `src/background/messages.js` | 收各畫面送來的訊息，檢查是誰送的、鎖住時能不能做，再交給對應的處理函式。誰能叫什麼都寫在這一個檔。 |
| `src/background/handlers/` | 每種訊息怎麼處理，照功能分檔：帳號 `accounts.js`、回收桶 `trash.js`、登入時暫存和詢問 `login.js`、各網站的設定 `sites.js`、自動點選 `click-rules.js`、工具鎖定 `lock.js`、產生密碼和外洩檢查 `passwords.js`、備份 `backup.js`、語言和檢查新版 `app.js`。 |
| `src/background/queue.js` | 排隊一次做一個，密碼庫、設定、自動備份的寫入都靠它，才不會互相蓋掉。 |
| `src/background/vault.js` | 讀寫加密的密碼庫，所有寫入都排進同一個佇列。 |
| `src/background/` 的其他檔 | 背景程式照功能分的檔，例如工具鎖定 `lock.js`、自動備份 `auto-backup.js`、檢查新版 `update.js`。每個檔開頭第一句寫它負責什麼。 |
| `src/background/entry-form.js` | 帳號記住的登入框：檢查網頁和備份檔給的內容，決定要不要再問一次。 |
| `src/background/crypto.js` | 加解密的工具函式。 |
| `src/content/content.js` | 注入到每個網頁的腳本的核心：找出登入框、自動填入、記住使用者打的帳密、登入後問要不要儲存，和收背景程式的通知。 |
| `src/content/frame.js` | 目前這個網頁或 iframe 能不能用小管家、是不是別人框進來的，和叫背景程式的函式。 |
| `src/content/texts.js` | 網頁上顯示的文字，和管理頁選的介面語言、色系。 |
| `src/content/user-meant.js` | 擋點擊劫持：先確認是真人按的、畫面也看得見，才照做。 |
| `src/content/save-banner.js` | 「要儲存嗎？」的提示。 |
| `src/content/dropdown.js` | 點帳號、密碼欄時跳出的帳號清單和鎖定提示，和帳號欄右邊的小鎖頭。 |
| `src/content/auto-click.js` | 自動點選：等使用者選過的按鈕出現就點，按了登出就暫停。 |
| `src/content/picker.js` | 讓使用者在網頁上選自動點選要按哪一顆。 |
| `src/content/ui.js` | 網頁上的畫面都畫在一個 closed shadow DOM 裡，這個檔負責建它和建元素的小工具。 |
| `src/content/fields.js` | 找網頁上的登入欄位和填值，也負責分出遮起來的一次性密碼欄。 |
| `src/content/click-target.js` | 自動點選時，找到使用者選的那顆按鈕並按下去。 |
| `src/content/page-click.js` | 跑在網頁自己環境的小腳本，替自動點選按最後那一下，`javascript:` 連結才點得動。 |
| `src/content/login-press.js` | 判斷使用者按的是登入、離開，還是跟登入無關。 |
| `src/content/typed-login.js` | 記住使用者按登入那一刻打的帳號、密碼和選單的答案，最多 30 秒，網頁接著把密碼換成加密字串、把欄位鎖起來也不會存錯。 |
| `src/content/password-limits.js` | 看網站對新密碼的長度和字元限制，從密碼欄的設定、旁邊的說明和錯誤訊息讀。網頁上的「產生強密碼」照它產生。 |
| `src/content/signup-form.js` | 只有一個密碼欄的表單，分辨是註冊還是登入。自動登入要按哪一顆按鈕也在這裡挑。 |
| `src/content/extra-field.js` | 登入時選了下拉選單才出現的欄位，例如安全提問的答案。看出是哪一欄，下次照樣選好、填好。 |
| `src/content/login-form.js` | 三欄以上的登入框，看哪一欄是帳號、密碼、其他欄位，下次打開對不對得上。 |
| `src/content/field-labels.js` | 「填錯了？」的畫面：欄位旁邊的標籤和選單。 |
| `src/popup/` | 工具列圖示點開的小視窗，含搜尋、產生密碼、備份提醒和解鎖。 |
| `src/unlock/` | 獨立的解鎖視窗。從小視窗按解鎖、或點網頁上的鎖定提示打開，由 `src/background/unlock-window.js` 負責，同時只開一個。 |
| `src/welcome/` | 第一次安裝時自動打開的引導頁，分兩步設自動備份和保護方式。什麼時候打開由 `src/background/welcome.js` 決定。 |
| `src/options/options.html` | 管理頁的畫面。 |
| `src/options/options.js` | 管理頁的進入點：讀資料、鎖住時只留驗證畫面、收背景程式的通知。 |
| `src/options/state.js` | 管理頁各個分頁共用的資料，例如全部的帳號、設定、勾選了哪幾筆。 |
| `src/options/parts.js`、`dialogs.js`、`tabs.js` | 管理頁共用的小元件、對話框、分頁切換。 |
| `src/options/` 的其他檔 | 照畫面分：密碼分頁是 `entry-list.js`、`entry-detail.js`、`entry-dialog.js`、`health.js`，備份分頁是 `backup.js`、`backup-log.js`、`import-export.js`、`csv.js`，設定分頁是 `settings.js`、`lock.js`、`sites.js`、`click-rules.js`，其他是 `trash.js`、`help.js`、`versions.js`、`about.js` 和左側欄下面的 `rail-menu.js`。 |
| `src/options/weak-passwords.js` | 健檢判斷密碼是不是太弱的規則。 |
| `src/options/common-passwords.js` | 健檢用的常見密碼清單，由 `tools/common-passwords.js` 產生，不要手改。 |
| `src/options/changelog.js` | 每一版改了什麼，三種語言都寫。管理頁「版本」分頁照它畫，`CHANGELOG.md` 也從它產生。 |
| `src/shared/platform.js` | 各瀏覽器、作業系統不一樣的地方都集中在這裡，所有畫面和背景程式最先載入它。 |
| `src/shared/i18n.js` | 所有畫面共用，照瀏覽器的介面語言拿文字。 |
| `src/shared/domain.js` | 網域和網址比對，背景程式和網頁裡的腳本共用。 |
| `src/shared/limits.js` | 好幾個地方要一致的數值，例如備份密碼最少幾碼、自動點選的間隔上限。 |
| `src/shared/bytes.js` | base64 轉換、算雜湊值。 |
| `src/shared/lock-rules.js` | 工具鎖定的規則：哪幾種保護方式有加密、換成哪一種要再驗一次。 |
| `src/shared/page.js` | 擴充功能自己的畫面共用的小工具：叫背景程式、跳提示、複製、建元素、檢查新密碼、按 Enter 送出、處理中停用按鈕。 |
| `src/shared/webauthn-client.js` | 管理頁、小視窗、解鎖視窗共用，負責叫 Windows Hello 這類系統驗證。 |
| `src/shared/hello-setup.js` | 管理頁和引導頁共用，設定系統驗證加密時跳兩次驗證、中間倒數的步驟。 |
| `src/shared/account-name.js` | 帳號顯示成什麼。網站把帳號遮起來的只露頭尾，所有顯示帳號的地方都用這個。 |
| `src/shared/tip.js` | 管理頁和小視窗共用，顯示欄位旁邊「?」的說明。 |
| `src/shared/ui.css` | 小視窗、管理頁、解鎖視窗、引導頁共用的樣式。 |
| `platforms/firefox/manifest.json` | Firefox 版的 manifest 跟共用的不一樣的地方，打包時蓋上去。 |
| `_locales/` | 介面文字，一種語言一個資料夾：繁體中文 `zh_TW`、台語 `nan_TW`、英文 `en`、日文 `ja`、韓文 `ko`、德文 `de`、俄文 `ru`、泰文 `th`。 |
| `icons/` | 工具列圖示。 |
| `docs/` | 英文版（`README.en.md`）、日文版（`README.ja.md`）的說明。README 的截圖在 `docs/images/`，一種語言一個資料夾，由 `test/e2e/readme-shots.js` 拍，不要手動換。 |
| `tools/files.js` | 正式版 zip 要放哪些檔案。`src/` 整個資料夾都會打包，`src/` 以外多了要打包的檔案才要加在這裡。 |
| `tools/check.js` | 檢查版本號、版本紀錄、打包清單和程式語法，CI 每次都會跑。 |
| `tools/build.js` | 打包 zip。GitHub 版放 `dist/`，商店版放 `dist/store/`，見「各瀏覽器的版本」。 |
| `tools/changelog.js` | 從 `src/options/changelog.js` 重新產生 `CHANGELOG.md`。 |
| `tools/release-notes.js` | 產生 GitHub Release 頁面上的說明。 |
| `tools/common-passwords.js` | 下載四份常見密碼清單，整理成 `src/options/common-passwords.js`，見「更新常見密碼清單」。 |
| `tools/make-icons.js` | 產生圖示，只有改圖示時才需要。 |
| `test/` | 開發時用的測試頁，正式版不會帶。 |
| `test/e2e/` | 把擴充功能裝進真的瀏覽器跑完整流程的測試。案例都在 `run.js`，`shards.js` 在這台電腦同時開好幾個瀏覽器跑，`deal.js` 決定誰跑哪幾個案例，`readme-shots.js` 拍 README 的截圖。 |
| `test/unit/` | 不開瀏覽器的單元測試，把背景程式載進 Node 測訊息規則、檔案怎麼組織和計算用的函式。 |
| `.github/workflows/` | GitHub Actions：推上去或開 PR 時檢查和打包、推 `v` 開頭的標籤時先檢查、再跑整套 Edge 的 e2e，都過了才建立 Release。也可以手動跑 e2e（Edge、Chrome、Firefox 三種都跑）。每個月檢查一次常見密碼清單的來源，有更新就開 issue。 |

`src/` 裡的頁面用相對路徑載入別的檔案，例如 `../shared/ui.css`、`../../icons/icon32.png`。背景程式的 `importScripts` 也是從 `background.js` 所在的資料夾算。只有 `chrome.runtime.getURL` 要寫從最外層算的完整路徑，例如 `src/options/options.html`。

## 程式怎麼組織

程式都是一般的腳本，不用 `import`／`export`，也不用打包工具，原始碼就是出貨的程式。每個檔照這個樣子寫：

```js
'use strict';
// 這個檔負責什麼，一句話
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;              // 先載入的共用檔，開頭解構

  function loadEntries() { ... }      // 只有這個檔看得到

  PK.vault = { loadEntries };         // 別的檔要用的才放進 PK
})();
```

- 每個檔包在自己的閉包裡，全域只留一個 `PK`。`tools/check.js` 會擋最外層的 `const`、`let`、`function`，也擋 `window.xxx =` 這種掛到全域的寫法，還有用到別的檔沒有放出來的名稱。
- 共用檔（`src/shared/` 的檔、`crypto.js`、管理頁的 `parts.js`）一定比用它的檔先載入，所以在檔案開頭解構。
- 背景程式、管理頁、網頁腳本的各檔之間會互相呼叫，載入順序沒辦法讓每個檔都排在用它的檔前面，所以呼叫的地方寫完整的 `PK.vault.loadEntries()`，等真的呼叫時才去拿。這樣也一眼看得出用到哪個檔。
- 會變的狀態不要直接放進 `PK`，放進去的是當下那個值，之後就不會跟著變。要給別的檔用，寫一個函式回傳目前的值，例如 `localeReady()`、`PK.contentUi.host()`。管理頁好幾個分頁共用的資料放在 `state.js` 的物件裡，用的時候一律寫 `state.entries`，不要先抄到別的變數。
- 管理頁一打開就要做的事寫在 `options.js` 最後面，不要寫在各自的檔裡。背景程式回得快時，後面的檔可能還沒載好。
- `src/content/` 裡會掛事件、畫東西的檔，開頭要寫 `if (!PK.contentFrame.active) return;`，私密視窗、sandbox 頁面這種不能用的地方才會整個停下來。
- 背景程式的載入順序寫在 `src/background/background.js`，網頁裡的腳本寫在 `manifest.json` 的 `content_scripts`，頁面寫在各自的 HTML。新增檔案時記得加進去，`platform.js` 永遠排第一個。
- 判斷是哪個瀏覽器、哪個作業系統，或寫到 `chrome-extension://` 這種網址開頭，一律寫在 `src/shared/platform.js`，`tools/check.js` 會擋其他檔。
- 畫在網頁上的帳號、別的網站的名稱，要用 `ui.js` 的 `unsearchable()` 包起來，要給報讀軟體讀的字放外層的 `aria-label`。網頁讀不到 closed shadow DOM，但用 `window.find()` 找得到裡面的字，一個字一個字試就猜得出來。
- 「是不是同一個網站」一律用 `domain.js` 的 `baseDomain()`。很多人共用的網域（例如 `github.io`）列在同一個檔的 `SHARED`、`SHARED_DEEP`，照 [publicsuffix.org](https://publicsuffix.org/) 挑常見的。
- e2e 在背景程式或頁面裡執行程式時，`test/e2e/lib.js` 會讓 `PK` 底下的名稱直接叫得到，測試照舊寫 `getSettings()`，不用寫 `PK.settings.getSettings()`。這些名稱不會變成全域，正式程式漏寫 `PK.` 的地方不會被測試蓋過去。

## 各瀏覽器的版本

目標是各瀏覽器的商店都上架。同一個版本會從好幾個地方發出去，從不同地方裝的擴充功能 ID 不同，存的資料也不互通，要換只能用加密備份匯出再匯入。

| 版本 | 怎麼裝 | 怎麼更新 |
| --- | --- | --- |
| GitHub 版 | 從 Releases 下載 zip，用「載入解壓縮」裝。 | 每天問 GitHub，有新版時使用者自己下載。 |
| Firefox 版（暫時載入） | 從 Releases 下載 Firefox 版的 zip，在 `about:debugging` 暫時載入。 | 按「立即檢查」才問 GitHub，有新版時使用者自己下載，再暫時載入一次。 |
| 商店版 | 從 Chrome、Edge、Firefox 的商店安裝。 | 商店自動更新。 |
| 開發版 | 直接載入專案資料夾。 | 用 git 更新。 |

程式用 `src/background/update.js` 的 `releaseChannel()` 分辨是哪一種：`chrome.management.getSelf()` 的 `installType` 是 `development` 代表載入解壓縮或 Firefox 暫時載入，再用擴充功能 ID 對 `CHANNELS` 表分出 GitHub 版、Firefox 版和開發版，其他都算商店版。`CHANNELS` 也寫了各版本到 Releases 找哪個 zip、會不會每天自動問。商店版完全不連 GitHub：Edge 商店規定擴充功能只能透過商店更新，不連網也讓隱私權政策可以寫成「不會自己連到外面」，只有使用者按「檢查有沒有外洩」時才連。

### 打包

各版本打包的檔案一樣，只有 `manifest.json` 不同，由 `tools/build.js` 的 `TARGETS` 產生：

| 打包目標 | 指令 | 給哪裡用 | manifest 跟專案的差別 |
| --- | --- | --- | --- |
| `github` | `node tools/build.js` | GitHub Releases，Edge、Chrome 載入解壓縮。 | 加固定公鑰 `key`，見「正式版的擴充功能 ID」。 |
| `chromium-store` | `node tools/build.js chromium-store` | Chrome Web Store、Edge Add-ons、Opera。 | 一樣。 |
| `firefox` | `node tools/build.js firefox` | Firefox 的商店 AMO，也附在 GitHub Releases 給人暫時載入。 | 蓋上 `platforms/firefox/manifest.json`，背景程式改列在 `background.scripts`。 |

`node tools/build.js all` 三種都打包。GitHub 版放在 `dist/`，另外兩種放在 `dist/store/`。發版時三種都附在 Releases。

- 商店版不放 `key`：商店會給自己的 ID，Chrome Web Store 新建項目時也不收 `key`。
- Firefox 不支援 service worker 寫法，背景程式改成 `background.scripts`，清單從 `src/background/background.js` 的 `importScripts` 讀出來，不用另外維護。
- `platforms/firefox/manifest.json` 蓋到共用的 manifest 上，值是 `null` 的欄位會刪掉。裡面有三個 AMO 規定的欄位：
  - `gecko.id`：Firefox 版的擴充功能 ID。上架之後就不能換，換了會變成另一個擴充功能，使用者的資料也接不過去。
  - `gecko.data_collection_permissions`：宣告蒐集哪些資料。`["none"]` 是不蒐集任何資料，改之前要先改 `PRIVACY.md`。
  - `gecko.strict_min_version`：Firefox 140 起才認得 `data_collection_permissions`，所以最低版本是 140。
- `tools/check.js` 會擋：各版本要的權限不一樣、商店版有 `key`、專案的 `manifest.json` 有 `key`、Firefox 版少了上面的欄位或多了 `update_url`。

### Firefox 跟 Edge、Chrome 不一樣的地方

各瀏覽器能做、不能做的事寫在 `src/shared/platform.js` 的 `CAPABILITIES` 表，一個瀏覽器核心一列。其他檔用 `PK.platform.can('能力名稱')` 問，不自己判斷是不是 Firefox。要加新的瀏覽器，就在表裡加一列，每個能力都要寫。

| 能力 | Edge、Chrome | Firefox | 用在哪裡 |
| --- | --- | --- | --- |
| `extensionWebAuthn` | 可以 | 不行 | 管理頁不顯示系統驗證加密的卡片，背景程式也擋。 |
| `screenLockEvents` | 可以 | 不行 | 管理頁閒置時間旁邊多一個「?」說明。 |
| `privateWindows` | 可以 | 不行 | 私密視窗整個停用，見下面。 |
| `openExtensionsPage` | 可以 | 不行 | 「版本」分頁不顯示「打開擴充功能管理頁」按鈕，步驟裡直接寫網址。 |

- **系統驗證加密不能用**：Firefox 150 起才讓擴充功能的頁面用 WebAuthn，而且 RP ID 只能填一般網站的網域，不能用擴充功能自己的。用網域的話，那個網站也叫得出同一把鑰匙，所以 Firefox 版只提供「關閉」和「自訂密碼加密」。
- **鎖螢幕不會馬上鎖**：Firefox 的閒置偵測只回報使用中和閒置，不回報鎖螢幕，要等閒置時間到才會鎖。
- **私密視窗不能用**：AMO 的政策寫 "Data from private browsing sessions must not be stored."，沒有例外。私密分頁要不要擋，一律問 `PK.platform.privateBlocked(incognito)`，各個入口只問這一句：
  - 網頁裡的腳本（`content.js`）一開始就停下來，不填入、不問要不要儲存。
  - 背景程式收到私密分頁裡的 `content.js` 送來的訊息一律拒絕（`callers.js` 的 `fromBlockedPrivateTab()`），是第二道。管理頁照常能用，管理頁管的是已經存好的帳號，不是私密瀏覽的資料。
  - 瀏覽器的帳密視窗、快捷鍵、工具列數字在私密分頁都不動作。
  - 小視窗只顯示「私密視窗不能用密碼小管家。」
- **網頁裡的腳本讀得到 `chrome.storage.local`**：Edge、Chrome 140 版起用 `setAccessLevel` 擋掉，Firefox 沒有這個功能。所以解開密碼的金鑰放在 IndexedDB（`key-store.js`），新增的秘密資料也不要放 `chrome.storage.local`。
- **永遠使用私密瀏覽時沒有 IndexedDB**：背景程式也算在私密視窗裡，一打開就失敗。這時 `key-store.js` 把金鑰放回 `chrome.storage.local`。
- **開不了擴充功能管理頁**：Firefox 不讓擴充功能用 `tabs.create` 開 `about:debugging`、`about:addons`，會回 `Illegal URL`。
- **自動備份用 blob 網址**：Firefox 的下載不收 `data:` 網址。`src/background/backup-files.js` 看有沒有 `URL.createObjectURL` 決定用哪一種，不判斷瀏覽器。手動匯出在每種瀏覽器都由管理頁做 blob 網址：瀏覽器會把下載網址寫進硬碟，沒加密的 CSV 不能放在 `data:` 網址裡。
- **背景程式是一般網頁**：Firefox 的背景程式有 `document`，網址是瀏覽器產生的 `/_generated_background_page.html`。`isExtensionPage()` 只認 `src/` 底下的畫面，背景程式才不會被當成畫面去套介面文字。

### 網站存取權

Firefox 可以逐站收回擴充功能的網站權限，Chrome 也能改成「點選時」。收回後網頁上不會跳儲存提示，也不會自動填入。小視窗打開時會檢查目前網站有沒有權限，沒有的話顯示提示列，使用者點了才要權限（`permissions.request` 一定要在使用者點擊時叫）。

### 上架

- 隱私權政策是 `PRIVACY.md`。Chrome Web Store 和 Edge Add-ons 規定處理帳密的擴充功能要有隱私權政策，就算資料只存在本機。
- 一開始手動上傳，檔案都從 Release 下載：Chrome、Edge 商店用 `-chromium-store.zip`，AMO 用 `-firefox.zip`。
- 不要把 GitHub 版的 zip 傳到商店。GitHub 版的 manifest 有 `key`，Edge Add-ons 會擋下來，訊息是「資訊清單不應該包含 key 欄位」。
- 三個商店都有上傳用的 API，但金鑰能直接把新版推給所有使用者，被偷就等於別人能推惡意版本，所以先不放進 CI。
- 各商店的帳號都要開兩步驟驗證。

## 背景程式的訊息

小視窗、管理頁、解鎖視窗和網頁裡的 `content.js` 都用 `chrome.runtime.sendMessage` 送 `{ type: 'entries.forHost', ... }` 這種訊息給背景程式。網頁的執行程序被攻破時，攻擊者可以冒充 `content.js` 送任何訊息，所以背景程式要檢查是誰送來的。

- 處理函式寫在 `src/background/handlers/`，每種訊息都要在 `src/background/messages.js` 的 `MESSAGE_RULES` 寫一行，沒寫的訊息一律拒絕。
- `from: 'any'` 是 `content.js` 也能叫，`from: 'extension'` 只收擴充功能自己的頁面。`content.js` 用不到的訊息一律寫 `'extension'`。
- 鎖住時也要能叫的訊息加 `whenLocked: true`，沒寫就要先解鎖。
- `content.js` 送來的網站一律用 `callerHost()` 從瀏覽器給的 `sender.url` 算，不信訊息裡帶的 `host`。存帳號、設成永遠不問只能是 `contentSaveSites()` 列的網站。
- 暫存的帳密只交給最上層的網頁（`pending.get`）。iframe 拿不到，不同來源的網頁拿不到密碼，按「儲存」時 `entries.save` 用背景程式記著的那組。iframe 只能交出剛打的帳密（`pending.set`）、丟掉從自己那一頁或同一個登入框送出的那組（`pending.clear` 帶 `page` 和 `forms`），和登入完請最上層來問（`pending.ready`）。
- 帳密不主動送進網頁。小視窗和快捷鍵的「填入」只送一次性代號，網頁用 `fill.claim` 來領，背景程式核對 `sender.url` 才給（`pages.js`）。
- iframe 要通知最上層的網頁，請背景程式轉，不要用 `postMessage`：網頁自己也發得出一樣的訊息，收的那邊分不出來。
- `test/unit/` 會比對 `MESSAGE_RULES` 和實際的訊息是不是一對一，也會比對 `from: 'any'` 的訊息和 `src/content/` 送得出去的訊息是不是同一批。
- 要改密碼庫的處理函式用 `PK.vault.modifyVault()`。每次寫入都要把整包重新加密，看過之後沒有要改的，叫第二個參數 `unchanged()` 就不寫。

## 連到外面

擴充功能自己的畫面和背景程式只能連 `api.github.com` 和 `api.pwnedpasswords.com`，寫在 `manifest.json` 的 `content_security_policy`，其他的瀏覽器會擋掉。要多連一個地方時，先改 `PRIVACY.md` 和 `SECURITY.md`，再改這裡。`tools/check.js` 會比對程式裡的網址，e2e 測試會多放行本機的假伺服器。

## 介面文字和多國語系

介面有繁體中文、台語、英文、日文、韓文、德文、俄文、泰文八份。預設跟著瀏覽器的語言，瀏覽器是其他語言時用英文（`manifest.json` 的 `default_locale`）。

台語（`nan_TW`）比較特別：瀏覽器沒有台語介面，Chrome 也不認得 `nan_TW` 這個資料夾，只會略過，不會自己挑它。所以台語只能從管理頁的語言選單選，選了之後由 `i18n.js` 自己讀 `_locales/nan_TW/messages.json`。瀏覽器也沒有台語的日期格式，日期用台灣華語的寫法（`i18n.js` 的 `formatLang()`）。

管理頁左側欄最下面可以指定語言，存在 `chrome.storage.local` 的 `uiLanguage`：

- 瀏覽器內建的 `chrome.i18n` 只會照瀏覽器的語言，指定了別的語言時，`i18n.js` 改成自己讀那一份 `messages.json` 查表。
- 小視窗、管理頁、解鎖視窗打開時要馬上知道用哪種語言，所以管理頁換語言時另外在 `localStorage` 存一份 `pk.uiLanguage`。兩份對不上時以 `uiLanguage` 為準，頁面會更新那一份再重新整理。
- 背景程式啟動時讀 `uiLanguage`，改了會收到 storage 的變更通知自己換。背景程式讀好語言之前收到的訊息會先等。
- 網頁裡的 `content.js` 讀不到 `chrome.storage.local`，語言和色系都用 `display.current` 訊息問背景程式。改了之後背景程式送 `displayChanged`，`content.js` 再問一次（`pages.js`）。
- 擴充功能管理頁上的名稱和說明、快捷鍵的說明、工具列圖示的提示文字是瀏覽器用 `__MSG_…__` 顯示的，一定跟著瀏覽器的語言。

- 文字放在 `_locales/<語言>/messages.json`，每種語言的 key 要一樣。
- 程式裡先在檔案開頭寫 `const { t, tn } = PK.i18n;`，再用 `t('key')` 拿文字，有替換值的寫 `t('key', 值)`，訊息裡用 `$1`、`$2` 對應。顯示數量的用 `tn('key', 數量)`，翻譯檔要有 `key_one` 和 `key_other`。`tn` 用 `Intl.PluralRules` 照各語言的文法挑：俄文另外要 `key_few`（2～4）和 `key_many`（0、5～20），中文、日文、韓文、泰文、台語不分單複數，`_one`、`_other` 寫一樣。
- HTML 寫 `<span data-i18n="key">繁體中文原文</span>`，屬性用 `data-i18n-placeholder`、`data-i18n-title`、`data-i18n-aria-label`、`data-i18n-tip`。HTML 裡的中文要跟繁體中文翻譯檔一字不差。
- key 要寫死在程式裡，不能用字串拼出來，`tools/check.js` 才找得到。
- 用來比對網頁上文字的中文（例如認登入按鈕的關鍵字）不是介面文字，在同一行註解寫 `i18n-ignore`。
- `node tools/check.js` 會擋：各語言的 key 不一樣（俄文少了 `_few`、`_many` 也算）、替換值對不上、用到的 key 不存在、留著沒用的 key、程式或 HTML 裡還有沒翻到的中文。
- `node test/e2e/run.js` 的多國語系案例會用繁中以外的每一種介面打開各畫面，找漏翻的字，截圖放在測試輸出的資料夾。

要加新語言：

1. 複製 `_locales/en` 成新的語言代碼資料夾（例如法文 `fr`），把裡面的文字翻掉，`locale_code` 和 `lang_tag` 改成新的語言代碼。
2. 語言代碼加進 `tools/lib/i18n-check.js` 的 `LOCALES` 和 `src/shared/i18n.js` 的 `i18nLocales()`。`tools/check.js` 會比對這兩份清單和語言選單。
3. 版本紀錄（`src/options/changelog.js`）和 GitHub Release 說明只寫繁中、英文、日文三種，新語言的介面會顯示英文的版本紀錄，不用加。
4. 管理頁左側欄的語言選單（`src/options/options.html` 的 `langMenu`）加一個 `data-lang` 的選項，`src/options/rail-menu.js` 的 `renderLanguagePicker` 加上那個語言的名稱。每一份翻譯檔都加 `lang_name_<語言代碼>`，內容一律寫那個語言自己的寫法，例如 `Français`。
5. 字型跟繁中不合的語言（例如日文、韓文、泰文），`src/shared/ui.css` 和 `src/content/ui.js` 的 `FONTS` 加上那個語言的字型。
6. `test/e2e/run.js` 的多國語系案例（`I18N_CASES`）加上那個語言。
7. `src/content/login-press.js` 加上那個語言的「登入」「忘記密碼」「取消」「顯示密碼」這些字，不然那個語言的網站，分不出使用者按的是登入還是離開。`src/content/password-limits.js` 也要加上那個語言說明密碼限制的字，例如「最多」「字元」「特殊符號」。`src/content/signup-form.js` 要加上「註冊」「建立帳號」「登入」「新密碼」。

## 檢查和測試

改完送出之前，至少跑前三項：

```bash
node tools/check.js
```

```bash
node --test test/unit/*.test.js
```

```bash
node test/e2e/shards.js
```

- `node tools/check.js`：檢查版本號、版本紀錄、打包清單和程式語法。要打包的程式裡出現 `innerHTML`、`eval`、`new Function`、`document.write` 這類會把字串當成 HTML 或程式執行的寫法也會擋下來，畫面一律用 `textContent`、`createElement` 建。另外也擋：檔案第一句不是 `'use strict';`、最外層定義了全域的名稱、在 `platform.js` 以外判斷瀏覽器，見「程式怎麼組織」。
- `node --test test/unit/*.test.js`：不開瀏覽器，幾秒鐘跑完。把 `background.js` 載進 Node，配一份放在記憶體的假 chrome API，測訊息規則和計算用的函式。CI 每次都會跑。
  - 不要寫死等幾毫秒，電腦慢的時候會誤報，或該抓的抓不到。等背景程式做完用 `bg.settle()`，要排先後就先停住再放行，要換時間用 `bg.setNow()`。
  - 用到亂數的要固定，每次測的都一樣，例如 `weak-passwords.test.js` 的 `fixRandom()`。
  - 補測試之後，把正式程式那一行改壞跑一次，確認真的會變紅。
- `node test/e2e/shards.js`：把擴充功能裝進真的 Edge 跑完整流程，同時開 6 個瀏覽器，誰先跑完誰領下一個案例，大約 6 到 7 分鐘（2026-12-28 在開發用的電腦上量的）。看不到視窗，也不會動到平常用的瀏覽器設定。後面可以加瀏覽器、同時開幾個、關鍵字，例如 `node test/e2e/shards.js chrome 4`、`node test/e2e/shards.js edge 6 儲存提示`。一個瀏覽器大約要 1 GB 記憶體，不夠時開少一點。沒過的案例最後會單獨重跑一次，過了就算過，但是會列在最後面，同一個案例常常這樣的話要查。
- `node test/e2e/run.js`：同一套測試只開一個瀏覽器，一個案例接一個跑，整套將近半小時，適合只跑幾個案例。後面加 `chrome` 改測 Chrome，再加一個關鍵字只跑名稱含那個字的案例，例如 `node test/e2e/run.js edge 解鎖視窗`。開瀏覽器時加了 `--disable-renderer-backgrounding`，不然電腦忙的時候背景程式搶不到 CPU，案例會誤報。
- 模擬慢的電腦：下面這行讓測試只用第 5、6 顆邏輯核心，電腦慢時才會出現的偶發失敗比較容易重現。`0x30` 就是第 5、6 顆，其他電腦要自己挑比較慢的兩顆。

  ```powershell
  pwsh -NoProfile -Command "[System.Diagnostics.Process]::GetCurrentProcess().ProcessorAffinity = [IntPtr]0x30; node test/e2e/run.js edge"
  ```

- `node test/e2e/package.js`：打包之後解壓縮載入，確認擴充功能 ID 固定，解壓縮到別的資料夾裝新版時資料還在。
- `node test/e2e/firefox.js`：把 Firefox 版裝進真的 Firefox，跑 Firefox 跟 Edge、Chrome 不一樣、或最容易壞的流程，大約 2 分鐘。一般視窗的最後一個案例會打包 Firefox 版的 zip，用 zip 本身再暫時載入一次，確認放上 Release 的檔案能用、存的資料留著。私密視窗的案例會另外開一個整個都是私密瀏覽的 Firefox（`browser.privatebrowsing.autostart`），並先在設定檔的 `extension-preferences.json` 記好允許擴充功能在私密視窗執行，跟使用者在附加元件管理員打開一樣。Firefox 已經拿掉 CDP，所以改用 WebDriver BiDi 控制，連線的程式在 `test/e2e/bidi.js`。BiDi 預設不准開 `moz-extension://` 的頁面，測試啟動 Firefox 時會設 `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1`。

`test/*.html` 是配假 chrome API 的測試頁，測不到 content script 隔離環境才有的問題，例如 CSP。要確認行為，以 `test/e2e/` 的結果為準。

## README 的截圖

改了 README 上看得到的畫面時，重拍一次再一起 commit：

```bash
node test/e2e/readme-shots.js
```

- 三種語言各 17 張，存到 `docs/images/`，大約 1 到 2 分鐘（2026-12-30 在開發用的電腦上量的）。同時最多開 6 個 Edge，看不到視窗，也不會動到平常用的瀏覽器設定。
- 只拍一部分：後面加語言和名稱，例如 `node test/e2e/readme-shots.js en popup,themes`。名稱寫在 `readme-shots.js` 的 `GROUPS`。
- 網站、帳號、密碼都是編的，寫在 `readme-shots.js` 裡。不要用真的帳號拍，repo 是公開的。
- 圖上有日期和隨機產生的密碼，畫面沒改也會跟上次不一樣，沒改到的圖不用 commit。
- 三份 README 的段落和圖要一樣，改一份時另外兩份一起改。

## 版本號

照[語意化版本](https://semver.org/lang/zh-TW/)：

- 只修問題：加第三碼，例如 1.12.0 → 1.12.1。
- 加功能或改畫面：加第二碼，例如 1.12.0 → 1.13.0。
- 舊資料或舊設定不能直接沿用：加第一碼，例如 1.12.0 → 2.0.0。

## 發布新版

1. 改 `manifest.json` 的 `version`。
2. 在 `src/options/changelog.js` 最上面加這一版的說明。
3. 執行 `node tools/changelog.js` 更新 `CHANGELOG.md`。
4. 執行 `node tools/check.js` 和 e2e 測試。
5. commit，推上 GitHub。到 Actions 頁面按 E2E 的「Run workflow」，分支選這一版的分支，Edge、Chrome、Firefox 三種都過了再往下。Edge、Chrome 各切成 9 份同時跑，在 Actions 頁面會看到 `edge 1/9` 到 `edge 9/9`，大約 5 分鐘（2026-12-28 量的）。
6. 合併到 `main` 之後，在 `main` 打標籤，推上 GitHub。標籤一定要 `v` 開頭，像 `1.13.0` 這種沒有 `v` 的標籤不會觸發發布：

   ```bash
   git tag v1.14.0
   ```

   ```bash
   git push origin main --tags
   ```

7. 推標籤之後，GitHub Actions 分四段跑，前一段過了才跑下一段：
   1. 檢查：確認標籤跟 `manifest.json` 的版本一樣，再跑單元測試。
   2. 整套 Edge 的 e2e，切成 9 份同時跑，9 份都過才往下。
   3. 打包並建立標題是 `v1.14.0` 的 Release，附上 `password-keeper-1.14.0.zip`、`password-keeper-1.14.0-chromium-store.zip`、`password-keeper-1.14.0-firefox.zip` 和各自的 `.sha256`。Release 頁面上 GitHub 自己加的「Source code (zip)」是原始碼，不能直接載入，要下載的是 `password-keeper-版本號.zip`。
   4. 替三個 zip 加上建置來源證明，驗證的指令在 `README.md` 的「下載安裝」。這一段失敗時 Release 已經有了，到 Actions 頁面按「Re-run failed jobs」只會重做證明。

   整個大約要等 6 分鐘，幾乎都是 e2e 的時間（2026-12-28 量到 e2e 4.2 分鐘，其他步驟加起來大約 1.5 分鐘）。

   測試沒過時，先到那一次的摘要頁看哪個案例沒過，偶發的按「Re-run failed jobs」，只會重跑沒過的那一份。真的要改程式時，刪掉標籤、修好、再推一次。刪標籤的指令（以 `v1.22.3` 為例）：

   ```bash
   git push origin :refs/tags/v1.22.3
   ```

   ```bash
   git tag -d v1.22.3
   ```

8. 從 Release 下載 `-chromium-store.zip` 和 `-firefox.zip`，到各商店的後台上傳，見「各瀏覽器的版本」的「上架」。

想在本機先看打包結果，執行 `node tools/build.js`，檔案會在 `dist/`。同一版每次打包出來的 zip 都一模一樣。

推上分支或開 PR 時，CI 也會打包一份，放在那次執行頁面最下面的「Artifacts」，名稱就是 zip 的檔名，下載下來就是可以解壓縮載入的檔案。這份只給測試用，90 天後會被 GitHub 刪掉，正式版一律從 Releases 下載。

## 更新常見密碼清單

健檢用的常見密碼清單在 `src/options/common-passwords.js`，來源是四份公開的清單。GitHub Actions 每個月 1 日跟來源比對，有差別就開一個標題是「常見密碼清單的來源有更新」的 issue，不會自己改程式。

1. 重新下載並改寫清單。只會印筆數，不會印出密碼：

   ```bash
   node tools/common-passwords.js
   ```

2. 看 `git diff` 有沒有怪東西，例如少了一大批常見的單字，或多了一整批看不懂的字。來源是別人維護的，被亂改過就不要用。
3. 執行單元測試，過了再開 PR。

- 改了 `src/options/weak-passwords.js` 的規則也要重跑一次，清單只放規則抓不到的密碼。
- 公開的專案 60 天沒有動靜，[GitHub 會停掉排程](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)，要到 Actions 頁面的「常見密碼清單」重新啟用。
- 來源的網址失效時，這個 workflow 會失敗，GitHub 會寄信通知。

## 檢查新版

正式版每天到 GitHub 問一次 `releases/latest`，有比自己新的版本就在小視窗和管理頁提醒。要能運作有幾個條件：

- repo 要是公開的。私人 repo 沒登入問不到，擴充功能會當作「還沒有發布正式版」。
- Release 要附上 `password-keeper-版本號.zip` 和 `password-keeper-版本號-firefox.zip`，檔名對不上就不會出現下載按鈕。照上面的流程發布就會有。檔名寫在 `tools/lib/project.js` 和 `src/background/update.js` 的 `CHANNELS`，兩邊要一起改。
- repo 改名或搬家時，改 `src/background/update.js` 的 `UPDATE_REPO`。

只有 GitHub 版（載入解壓縮、擴充功能 ID 是 `fgmjnolhbeohanamhnomcpmolhdapdkg`）才會自動檢查。開發版和 Firefox 版只能在「版本」分頁手動按「立即檢查」，Firefox 版有新版時下載的是 Firefox 版的 zip。商店版完全不檢查，「版本」分頁只寫由商店更新。e2e 測試用 `useUpdateApi()` 換成本機的假 GitHub，不會真的連出去。Firefox 的 e2e 從管理頁用 `chrome.runtime.getBackgroundPage()` 拿到背景程式再叫 `useUpdateApi()`。

## 正式版的擴充功能 ID

`tools/build.js` 打包時會在 zip 裡的 `manifest.json` 加上一把固定的公鑰（`key` 欄位），正式版的擴充功能 ID 一律是 `fgmjnolhbeohanamhnomcpmolhdapdkg`。使用者把新版解壓縮到別的資料夾，也還是同一個擴充功能，存的密碼和設定都在。

- 不要改 `tools/build.js` 裡的公鑰。改了之後，已經裝過正式版的人裝新版會變成另一個擴充功能，看不到原本的資料。
- 專案資料夾裡的 `manifest.json` 不放這把公鑰，開發版的 ID 才不會變。
- 這把公鑰只用來固定 ID，對應的私鑰沒有保存。Edge 和 Chrome 不讓商店以外的 `.crx` 安裝，用不到私鑰。
