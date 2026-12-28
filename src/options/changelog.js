'use strict';
// 版本功能歷程。管理頁的「版本」分頁照這個陣列畫出來，新版本加在最前面。
// 每一版：version（要和 manifest.json 一致）、date、items（加了什麼）、notes（要注意的事，沒有就整個省略）。
// items、notes 照語言分開寫：{ zh_TW: [...], en: [...], ja: [...] }，三種語言的條數要一樣、順序要對應。
// 只寫這三種，介面是其他語言時顯示英文的（i18n.js 的 pickLocale）。
// 翻譯直接寫在這裡、不用 t()：tools/ 產生 CHANGELOG.md 和 GitHub Release 說明時也會讀這個檔，那裡沒有 chrome.i18n。
// tools/ 用 Node 的 vm 跑這個檔，再從 PK.changelog 拿出來。
(() => {
  const PK = (globalThis.PK ??= {});
  PK.changelog = [
    {
      version: '1.30.0',
      date: '2026-12-28',
      items: {
        zh_TW: [
          '鎖定時，點網頁上帳號、密碼欄下面的「已鎖定」就能解鎖，不用再到工具列點圖示。解鎖後會自動填入，關掉自動填入的話會直接打開帳號清單。',
          '解鎖視窗已經開著時再按解鎖，會把那個視窗拉到最前面，不會多開一個。',
        ],
        en: [
          'While locked, you can now unlock by clicking "Locked" under a username or password field on a web page, without going to the toolbar icon. After you unlock, the page is filled in automatically, or the account list opens if autofill is off.',
          'If the unlock window is already open, unlocking again brings it to the front instead of opening another one.',
        ],
        ja: [
          'ロック中に、ウェブページのユーザー名欄やパスワード欄の下に出る「ロック中です」をクリックしてロックを解除できるようになりました。ツールバーのアイコンをクリックする必要はありません。解除すると自動入力され、自動入力がオフのときはアカウント一覧がそのまま開きます。',
          'ロック解除のウィンドウがすでに開いているときは、もう 1 つ開かずに、そのウィンドウを手前に表示します。',
        ],
      },
    },
    {
      version: '1.29.2',
      date: '2026-12-28',
      items: {
        zh_TW: [
          '存了很多帳號時，在管理頁選帳號、搜尋不會再卡，網頁自動填入時也比較快。',
          '小管家自己的畫面和背景程式只能連到 GitHub（檢查新版）和 Have I Been Pwned（檢查外洩），其他連線瀏覽器會擋掉。',
        ],
        en: [
          'With many saved accounts, selecting an account and searching on the manager page no longer stutter, and autofill on web pages is faster.',
          'The extension\'s own pages and background script can now connect only to GitHub (update check) and Have I Been Pwned (breach check). The browser blocks any other connection.',
        ],
        ja: [
          '保存したアカウントが多いとき、管理ページでのアカウントの選択と検索で引っかからなくなり、ウェブページでの自動入力も速くなりました。',
          '拡張機能自身のページとバックグラウンドの処理が接続できるのは、GitHub（新しいバージョンの確認）と Have I Been Pwned（漏えいの確認）だけになりました。ほかの接続はブラウザーが止めます。',
        ],
      },
      notes: {
        zh_TW: ['管理頁的「最後使用」時間，5 分鐘內重複用同一個帳號時不會更新。'],
        en: ['On the manager page, the "Last used" time isn\'t updated when you use the same account again within 5 minutes.'],
        ja: ['管理ページの「最終使用」の時刻は、同じアカウントを 5 分以内にもう一度使っても更新されません。'],
      },
    },
    {
      version: '1.29.1',
      date: '2026-12-28',
      items: {
        zh_TW: [
          '自己開始打字時，帳號清單和「產生強密碼」會收起來，不再擋住下面的密碼欄和登入按鈕。以前點下去會點到清單，換掉剛打好的帳號或密碼。',
          '在小視窗新增已經存過的帳號，會先問要不要更新。',
          '輸入欄很多的網頁，例如後台的使用者列表，不會再一直卡頓。',
          '新增密碼時，在輸入框按 Enter 就能儲存。',
          '新增密碼時，「abc def」這種不是網站的字不能存。',
          '公司代碼這類欄位換過一次之後，按「填錯了？」再按「記住」，沒有改的欄位不會再變成「不要填」。',
          '用深色的色系時，帳號清單的捲軸不再是白色的。視窗比較矮時，管理頁的密碼清單會用到視窗最下面。',
          '外洩檢查連不上時，會請你檢查網路，不再顯示英文的錯誤。',
        ],
        en: [
          'The account list and "Generate a strong password" now close when you start typing, so they no longer cover the password field and sign-in button below. Before, a click there could land on the list and replace the username or password you had just typed.',
          'Adding an account that\'s already saved from the popup now asks before updating it.',
          'Pages with many input fields, such as an admin list of users, no longer keep stuttering.',
          'You can now press Enter in a text field to save when adding a password.',
          'Text that isn\'t a site, such as "abc def", can no longer be saved as one when adding a password.',
          'After a field such as a company code has changed once, clicking "Wrong fields?" and then "Remember" no longer turns the fields you didn\'t change into "Don\'t fill".',
          'In dark themes, the scroll bar of the account list is no longer white. In a short window, the password list on the manager page now reaches the bottom of the window.',
          'When the breach check can\'t connect, it now asks you to check your network instead of showing a raw error.',
        ],
        ja: [
          '自分で入力を始めると、アカウント一覧と「強力なパスワードを生成」が閉じるようになりました。下のパスワード欄やログインボタンを隠しません。以前は、クリックすると一覧に当たり、入力したばかりのユーザー名やパスワードが置き換わることがありました。',
          'ポップアップで保存済みのアカウントを追加しようとすると、更新するかどうかを先に確認するようになりました。',
          '管理画面のユーザー一覧など、入力欄が多いページで動きが何度も止まる問題を直しました。',
          'パスワードを追加するとき、入力欄で Enter を押すと保存できるようになりました。',
          'パスワードを追加するとき、「abc def」のようなサイトではない文字は保存できないようにしました。',
          '会社コードなどの欄が一度変わったあと、「入力先が違う？」から「記憶する」をクリックしても、変更していない欄が「入力しない」にならないようにしました。',
          '暗い配色で、アカウント一覧のスクロールバーが白くならないようにしました。ウィンドウが低いとき、管理ページのパスワード一覧がウィンドウの下端まで表示されるようになりました。',
          '漏えいの確認で接続できないとき、英語のエラーではなく、ネットワークの確認をお願いする文を表示します。',
        ],
      },
    },
    {
      version: '1.29.0',
      date: '2026-12-27',
      items: {
        zh_TW: [
          '登入要打三欄以上的網站，例如人資系統的公司代碼、網路銀行的身分證字號，每一欄都會跟帳號一起存，下次一起填好。',
          '三欄的網站填錯時，點帳號欄，按「填錯了？」。每一欄旁邊會標出填了什麼，點標籤就能換，按「記住」之後都照這樣填。',
          '網路銀行的登入頁不會再被當成註冊頁，密碼也不會再存錯。以前存錯的，登入一次按「更新」就會改對。',
          '網站把帳號遮起來的，清單、小視窗和管理頁只露頭尾，例如「de••••er」。',
          '有些網站在你按登入的前一刻，就把密碼換成加密後的字串。現在存的是你打的密碼。',
          '同一頁有兩個登入框的網站，登入成功後也會問要不要儲存。',
          '自動點選的網址寫了好幾個「*」時，網頁不會再卡住。',
          '離開帳號欄又馬上點回來，帳號清單不會再自己收起來。',
          '同一個網站存了超過 8 個帳號時，帳號清單全部都會列出來。小視窗搜尋的結果太多時，會寫共有幾筆。',
          '在管理頁新增已經存過的帳號，會先問要不要更新，備註也不會再不見。',
          '關掉自動填入的網站，瀏覽器自己跳的帳密視窗也不會再自動回答。',
        ],
        en: [
          'On sites where signing in takes three or more fields, such as a company code or a national ID number for online banking, every field is now saved with the account and filled in next time.',
          'If those fields are filled in wrong, click the username field, then "Wrong fields?". A label next to each field shows what went in. Click a label to change it, then click "Remember" to use your choices from then on.',
          'Online banking sign-in pages with several hidden fields are no longer mistaken for sign-up pages, and the right field is saved as the password. For an account that was saved wrong, sign in once and click "Update" to fix it.',
          'When a site hides the username as you type, the account list, popup, and manager page now show only its first and last characters, such as "de••••er".',
          'Some sites replace your password with an encrypted string just before you click "Sign in". The password you typed is now the one that\'s saved.',
          'On pages with two sign-in forms, you\'re now asked to save the password after signing in with one of them.',
          'A page no longer freezes when an auto-click address contains several "*".',
          'The account list no longer closes by itself when you leave a field and click right back into it.',
          'When a site has more than 8 saved accounts, the account list now shows all of them. When a popup search finds too many matches to list, it now says how many there are.',
          'Adding an account that\'s already saved on the manager page now asks before updating it, and no longer clears its note.',
          'With autofill turned off for a site, the browser\'s own sign-in prompt is no longer answered automatically either.',
        ],
        ja: [
          '会社コードやネットバンキングの ID 番号など、ログインに 3 つ以上の入力欄があるサイトで、すべての欄をアカウントと一緒に保存し、次回まとめて入力するようになりました。',
          '間違って入力されたときは、ユーザー名の欄をクリックし、「入力先が違う？」をクリックします。各欄の横に入力した内容の種類が表示されます。ラベルをクリックして変更し、「記憶する」をクリックすると、次からそのとおりに入力します。',
          '伏せ字の欄が複数あるネットバンキングのログインページを、登録ページと間違えなくなりました。パスワードも正しい欄を保存します。以前に間違えて保存したものは、一度ログインして「更新」をクリックすると直ります。',
          'サイトがユーザー名を伏せ字にしている場合、一覧、ポップアップ、管理ページでは「de••••er」のように最初と最後だけを表示します。',
          'ログインをクリックする直前に、パスワードを暗号化した文字列に置き換えるサイトでも、入力したパスワードを保存するようになりました。',
          'ログイン欄が 2 つあるページでも、ログイン後にパスワードを保存するか確認するようになりました。',
          '自動クリックのアドレスに「*」がいくつもあるとき、ページが固まることがなくなりました。',
          '入力欄から離れてすぐにクリックし直しても、アカウントの一覧が閉じなくなりました。',
          '1 つのサイトに 8 個を超えるアカウントがあるとき、一覧にすべて表示するようになりました。ポップアップの検索結果が多いときは、全部で何件あるかを表示します。',
          '管理ページで保存済みのアカウントを追加しようとすると、更新するか確認するようになりました。メモも消えなくなりました。',
          '自動入力をオフにしたサイトでは、ブラウザーが表示するログイン画面にも自動で応答しなくなりました。',
        ],
      },
      notes: {
        zh_TW: [
          '圖形驗證碼每次都不一樣，要自己打。有些網站看不出哪一欄是驗證碼，第一次會問要不要記，登入幾次之後就不再記。開了「自動填完按登入」的網站，驗證碼還空著時不會按。',
          '第一次打開網路銀行、還沒存過時，點密碼欄還是會有「產生強密碼」，存過一次之後就不會。',
          '其他欄位會放進加密備份，匯出的 CSV 裡沒有。',
        ],
        en: [
          'Image codes change every time, so you still type them yourself. On some sites a code field can\'t be recognized at first, so you may be asked to save it once. It\'s dropped after a few sign-ins. On sites with "Sign in after autofill" turned on, nothing is clicked while the code is empty.',
          'The first time you open an online banking page, before anything is saved, clicking the password field still offers "Generate a strong password". It stops once the account is saved.',
          'The other fields are included in encrypted backups, but not in exported CSV files.',
        ],
        ja: [
          '画像認証は毎回変わるため、自分で入力します。画像認証の欄だと分からないサイトでは、最初に保存するか確認することがありますが、何度かログインすると保存しなくなります。「自動入力後にログイン」をオンにしたサイトでも、画像認証が空のうちはクリックしません。',
          'ネットバンキングを初めて開いて、まだ保存していないときは、パスワード欄をクリックすると「強力なパスワードを生成」が表示されます。一度保存すると表示されなくなります。',
          '他の入力欄は暗号化バックアップに含まれますが、エクスポートした CSV には含まれません。',
        ],
      },
    },
    {
      version: '1.28.0',
      date: '2026-12-27',
      items: {
        zh_TW: [
          '第一次安裝會自動打開一頁引導，分兩步：先設定自動備份，再選保護方式。每一步都可以跳過，之後在管理頁也能設。',
          '引導的最後一頁可以直接去匯入密碼，把瀏覽器或舊電腦的密碼搬過來。',
        ],
        en: [
          'The first time you install the extension, a setup page opens with two steps: turn on auto backup, then choose a protection method. You can skip either step and set it later on the manager page.',
          'The last page of the setup takes you straight to importing, so you can bring over passwords from your browser or an old computer.',
        ],
        ja: [
          '初めてインストールすると、設定ページが自動で開くようになりました。先に自動バックアップを設定し、次に保護方法を選びます。どちらもスキップでき、あとから管理ページで設定できます。',
          '設定の最後のページから、そのままパスワードのインポートに進めます。ブラウザーや古いパソコンのパスワードを移せます。',
        ],
      },
      notes: {
        zh_TW: ['已經在用的人更新到這一版，不會看到引導頁。'],
        en: ['If you already use the extension, updating to this version doesn\'t open the setup page.'],
        ja: ['すでに使っている場合は、このバージョンに更新しても設定ページは開きません。'],
      },
    },
    {
      version: '1.27.1',
      date: '2026-12-27',
      items: {
        zh_TW: [
          '有國碼選單、按了下一步才出現密碼欄的登入頁，1.27.0 會把密碼當成選單的答案存起來，之後改了密碼還是填到舊的。現在不會存錯，填的一定是現在的密碼。選了登入方式才出現帳號欄的網站也一樣。',
          '有些網站一按登入就把欄位鎖起來，1.27.0 記不住選單的答案，現在記得住了。',
          '自動登入等答案欄出現的時候，你改了帳號或密碼，就不會替你按登入。',
          '密碼換了、又有新的選單答案時，提示會說兩個都要更新。',
        ],
        en: [
          'On sign-in pages with a country code menu, where the password field appears only after you click "Next", 1.27.0 saved the password as a menu answer. After you changed your password, the old one was still filled in. This no longer happens, and your current password is always used. The same goes for sites that show the username field only after you pick how to sign in.',
          'Some sites lock the fields as soon as you click "Sign in". 1.27.0 couldn\'t remember the menu answer there, and now it can.',
          'If you change the username or password while automatic sign-in is waiting for the answer field to appear, "Sign in" is no longer clicked for you.',
          'When both the password and the menu answer are new, the prompt now says that both will be updated.',
        ],
        ja: [
          '国番号のメニューがあり、「次へ」をクリックするとパスワード欄が表示されるログインページで、1.27.0 はパスワードをメニューの回答として保存していました。そのため、パスワードを変更しても古いものが入力されていました。今後は間違えて保存せず、常に現在のパスワードを入力します。ログイン方法を選ぶとユーザー名の欄が表示されるサイトも同じです。',
          'ログインをクリックするとすぐに入力欄をロックするサイトで、1.27.0 はメニューの回答を記憶できませんでした。記憶できるようになりました。',
          '自動ログインが回答欄の表示を待っている間にユーザー名やパスワードを変更すると、ログインを自動でクリックしなくなりました。',
          'パスワードとメニューの回答の両方が新しいときは、両方を更新することを確認画面に表示するようになりました。',
        ],
      },
      notes: {
        zh_TW: ['1.27.0 存錯的答案不會再拿來填，但是在管理頁的帳號詳細資料還看得到。按「移除」就能拿掉，不影響帳號和密碼。'],
        en: ['Answers that 1.27.0 saved by mistake are no longer filled in, but they still show in the account details on the manager page. Click "Remove" to get rid of them. Your username and password aren\'t affected.'],
        ja: ['1.27.0 が間違えて保存した回答は、入力には使われませんが、管理ページのアカウントの詳細には残っています。「削除」をクリックすると取り除けます。ユーザー名とパスワードには影響しません。'],
      },
    },
    {
      version: '1.27.0',
      date: '2026-12-27',
      items: {
        zh_TW: [
          '登入時要選下拉選單、選了才出現答案欄的網站，例如論壇的安全提問，選的項目和答案會跟帳號一起存，下次一起填好。',
          '已經存過的帳號，下次自己選好、填好答案登入，會問你要不要記住。記住的答案在管理頁的帳號詳細資料，可以看、複製或移除。',
          '開了「自動填完按登入」的網站，先打帳號、下一頁才打密碼的，現在會自動按「下一步」。1.26.0 只會填好帳號，不會按。',
          '「自動填完按登入」改成先按寫「登入」的那顆。「註冊」「忘記密碼」「取消」「使用 Google 登入」排在前面時，不會再按錯。',
        ],
        en: [
          'Some sites make you pick from a menu when you sign in, and only then show a field for the answer, such as a forum\'s security question. Your choice and answer are now saved with the account and filled in next time.',
          'For an account you already saved, pick the option and type the answer yourself the next time you sign in, and you\'re asked whether to remember it. You can view, copy, or remove it in the account details on the manager page.',
          'On sites with "Sign in after autofill" turned on that ask for the username first and the password on the next page, "Next" is clicked for you again. In 1.26.0, the username was filled in but nothing was clicked.',
          '"Sign in after autofill" now looks for the button that says "Sign in" first. It no longer clicks "Sign up", "Forgot password", "Cancel", or "Sign in with Google" by mistake when one of them comes before it.',
        ],
        ja: [
          '掲示板の秘密の質問のように、ログイン時にメニューを選ぶと回答欄が表示されるサイトで、選んだ項目と回答をアカウントと一緒に保存し、次回まとめて入力するようになりました。',
          '保存済みのアカウントは、次に自分で項目を選び回答を入力してログインすると、記憶するか確認します。記憶した回答は、管理ページのアカウントの詳細で表示、コピー、削除ができます。',
          '「自動入力後にログイン」をオンにしたサイトで、先にユーザー名、次のページでパスワードを入力する場合も、「次へ」を自動でクリックするようになりました。1.26.0 ではユーザー名を入力するだけで、クリックしませんでした。',
          '「自動入力後にログイン」は、「ログイン」と書かれたボタンを先に探すようになりました。「登録」「パスワードを忘れた場合」「キャンセル」「Google でログイン」が前に並んでいても、間違えてクリックしません。',
        ],
      },
      notes: {
        zh_TW: [
          '選單要是瀏覽器內建的那種，選了之後剛好多出一欄才會存。網站自己畫的選單還不支援。',
          '下拉選單的答案會放進加密備份，匯出的 CSV 裡沒有。',
          '自動按登入看的是按鈕上的字，還是可能按錯。按錯的網站，用小視窗的「選要自動點的按鈕」自己選一次，之後就照你選的按。',
        ],
        en: [
          'This works with the browser\'s built-in menus, when picking an option shows exactly one new field. Menus drawn by the site itself aren\'t supported yet.',
          'Menu answers are included in encrypted backups, but not in exported CSV files.',
          'Automatic sign-in goes by the text on the buttons, so it can still click the wrong one. If it does, use "Pick a button to auto-click" in the popup once, and your choice is used from then on.',
        ],
        ja: [
          'ブラウザー標準のメニューで、項目を選ぶと入力欄がちょうど 1 つ増える場合に保存します。サイトが独自に作ったメニューにはまだ対応していません。',
          'メニューの回答は暗号化バックアップに含まれますが、エクスポートした CSV には含まれません。',
          '自動ログインはボタンの文字で判断するため、間違ったボタンをクリックすることがあります。その場合は、ポップアップの「自動クリックするボタンを選ぶ」で一度選ぶと、次からそのボタンをクリックします。',
        ],
      },
    },
    {
      version: '1.26.0',
      date: '2026-12-27',
      items: {
        zh_TW: [
          '只有一個密碼欄的註冊頁，點密碼欄也會有「產生強密碼」，例如露天、Docker。清單下面會一起列出存過的帳號。',
          '在這種頁面註冊完、網站跳到登入頁時，現在也會問你要不要儲存，不會再以為是登入失敗。用小視窗的「填入頁面」填進去的密碼也一樣。',
          '有些網站的登入頁原本會被當成註冊頁。現在點密碼欄看得到存過的帳號，密碼打錯時也不會問要不要儲存。',
          '開了「自動填完按登入」的網站，不會再自己按「註冊」。',
        ],
        en: [
          'Sign-up pages with a single password field, such as Docker\'s, now offer "Generate a strong password" when you click the field. Your saved accounts are listed below it.',
          'When you sign up on one of these pages and the site takes you to its sign-in page, you\'re now asked whether to save the password. It\'s no longer mistaken for a failed sign-in. The same goes for a password you filled in with "Fill on page" in the popup.',
          'Some sites\' sign-in pages used to be mistaken for sign-up pages. Clicking the password field there now lists your saved accounts, and mistyping your password no longer brings up the save prompt.',
          'On sites with "Sign in after autofill" turned on, the extension no longer clicks "Sign up" for you.',
        ],
        ja: [
          'Docker のようにパスワード欄が 1 つだけの登録ページでも、欄をクリックすると「強力なパスワードを生成」が表示されるようになりました。その下に保存済みのアカウントも並びます。',
          'このようなページで登録したあと、サイトがログインページに移動したときも、パスワードを保存するか確認するようになりました。ログインの失敗と間違えることはありません。ポップアップの「ページに入力」で入力したパスワードも同じです。',
          '一部のサイトのログインページが、登録ページと間違えられていました。パスワード欄をクリックすると保存済みのアカウントが表示され、パスワードを間違えたときに保存を確認することもなくなりました。',
          '「自動入力後にログイン」をオンにしたサイトで、「登録」ボタンを自動でクリックすることがなくなりました。',
        ],
      },
      notes: {
        zh_TW: ['按鈕只有圖示、網址和標題也沒寫的註冊頁，還是認不出來。可以在小視窗產生密碼，再按「填入頁面」。'],
        en: ['Some sign-up pages still can\'t be recognized, such as ones whose button is only an icon. Generate the password in the popup, then click "Fill on page".'],
        ja: ['ボタンがアイコンだけのページなど、登録ページと判断できないものもあります。その場合は、ポップアップで生成してから「ページに入力」をクリックしてください。'],
      },
    },
    {
      version: '1.25.0',
      date: '2026-12-27',
      items: {
        zh_TW: [
          '網頁上的「產生強密碼」會照網站的限制產生。密碼欄的上限、旁邊寫的「6～12 碼英數字」、網站跳出來的錯誤訊息都看得懂，選單上也會寫最多幾碼。',
          '選單多了「產生短一點的」，會產生 12 碼英數字。網站不收強密碼、又沒說原因時用。',
          '小視窗的「填入頁面」，密碼比網站的上限長時不會填，會告訴你最多幾碼。',
          '密碼健檢認得更多太弱的密碼：很多人用的密碼、常見的單字只加了數字（例如 Taiwan2024）、幾乎都是連續或重複的字（例如 Qwer1234），還有帳號或網站名稱只多加幾個字的。每一筆都會寫原因，比對時不會連網。',
        ],
        en: [
          '"Generate a strong password" on web pages now follows the site\'s limits. It reads the maximum length set on the field, nearby text such as "6–12 letters and numbers", and the site\'s error messages, and the list shows the longest length allowed.',
          'The list has a new option, "Generate a shorter one", which gives you 12 letters and digits. Use it when a site rejects the strong password without saying why.',
          '"Fill on page" in the popup no longer fills in a password that\'s longer than the site allows. It tells you the limit instead.',
          'The password health check recognizes more weak passwords: ones many people use, common words with only digits added (such as Taiwan2024), ones that are mostly sequences or repeats (such as Qwer1234), and usernames or site names with a few characters added. Each one shows the reason, and nothing goes over the network.',
        ],
        ja: [
          'Web ページの「強力なパスワードを生成」が、サイトの制限に合わせて生成するようになりました。パスワード欄の最大文字数、近くにある「6～12 文字の英数字」のような説明、サイトのエラーメッセージを読み取り、一覧に最大の文字数も表示します。',
          '一覧に「短めのパスワードを生成」を追加しました。英数字 12 文字で生成します。サイトが理由を示さずに強力なパスワードを受け付けないときに使います。',
          'ポップアップの「ページに入力」は、パスワードがサイトの上限より長いときは入力せず、最大の文字数を知らせるようになりました。',
          'パスワード診断で、弱いパスワードをより多く見つけられるようになりました。多くの人が使っているもの、よくある単語に数字を足しただけのもの（Taiwan2024 など）、ほとんどが連続や繰り返しの文字のもの（Qwer1234 など）、ユーザー名やサイト名に数文字足しただけのものです。それぞれ理由を表示し、確認のために通信することはありません。',
        ],
      },
      notes: {
        zh_TW: [
          '更新後，健檢的「太弱」可能會變多。密碼沒有變，是認得的變多了。',
          '送出後才說限制的網站，點密碼欄再產生一次，就會照錯誤訊息產生。用瀏覽器的提示視窗說明，或不說就自己把密碼截短的網站，看不出限制。',
        ],
        en: [
          'You may see more weak passwords after updating. Your passwords haven\'t changed. The check just recognizes more of them.',
          'If a site only tells you its limits after you submit, click the password field and generate again, and the new password follows the error message. Limits shown in a browser dialog can\'t be read, and neither can limits on sites that silently cut passwords short.',
        ],
        ja: [
          '更新後は「弱い」と表示されるパスワードが増えることがあります。パスワードが変わったのではなく、見つけられる種類が増えたためです。',
          '送信後に初めて制限を知らせるサイトでは、パスワード欄をクリックしてもう一度生成すると、エラーメッセージに合わせて生成します。ブラウザーのダイアログで知らせるサイトや、何も知らせずにパスワードを短く切るサイトの制限は読み取れません。',
        ],
      },
    },
    {
      version: '1.24.0',
      date: '2026-12-26',
      items: {
        zh_TW: [
          '匯入加密備份時，設定也一起還原。換電腦或換瀏覽器後匯入一次，自動填入、各網站的設定、自動點選、產生密碼的選項、色系和語言都跟原本一樣。',
          '加密備份多帶回收桶裡的帳號，和小視窗「最近產生的」密碼。',
          '兩邊都有同一個帳號時，匯入後會留下比較新的備註，舊密碼也會合在一起。',
          '只改了設定、沒改密碼，自動備份也會存一份。',
          '說明分頁的「工具鎖定」補上自訂密碼加密。沒用過的帳號會寫「還沒用過」。',
        ],
        en: [
          'Importing an encrypted backup now restores your settings too. After you move to a new computer or browser, one import brings back autofill, per-site settings, auto-click, password generator options, the color theme, and the language.',
          'Encrypted backups now include the accounts in the trash and the "Recently generated" passwords from the popup.',
          'When the same account is on both sides, importing keeps the newer note and combines the previous passwords.',
          'Auto backup now saves a copy when only your settings have changed, not just your passwords.',
          'The "App lock" card on the "Help" tab now covers encrypting with a custom password. Accounts you haven\'t used yet show "Never used".',
        ],
        ja: [
          '暗号化バックアップをインポートすると、設定も復元されるようになりました。パソコンやブラウザーを変えても、1 回インポートするだけで、自動入力、サイトごとの設定、自動クリック、パスワード生成のオプション、配色、言語が元どおりになります。',
          '暗号化バックアップに、ごみ箱のアカウントと、ポップアップの「最近生成したもの」のパスワードも含まれるようになりました。',
          '両方に同じアカウントがあるときは、インポートすると新しいほうのメモが残り、以前のパスワードは 1 つにまとめられます。',
          'パスワードを変えずに設定だけを変えたときも、自動バックアップが保存されるようになりました。',
          '「ヘルプ」タブの「アプリロック」に、カスタムパスワードでの暗号化の説明を追加しました。まだ使っていないアカウントには「未使用」と表示されます。',
        ],
      },
      notes: {
        zh_TW: [
          '匯入時設定會換成檔案裡的，拿舊備份匯入，設定也會退回當時的樣子。這台電腦多出來的帳號不會被刪掉。',
          '工具鎖定和自動備份的設定不會帶過去，要在新電腦重新設定。1.23.3 以前存的備份檔裡沒有設定，要用這一版再匯出一次。',
        ],
        en: [
          'Importing replaces your settings with the ones in the file, so importing an old backup takes your settings back to that point. Accounts that exist only on this computer aren\'t deleted.',
          'App lock and auto backup settings aren\'t carried over, so set them up again on the new computer. Backup files saved with 1.23.3 or earlier don\'t contain settings. Export a new one with this version.',
        ],
        ja: [
          'インポートすると設定はファイルの内容に置き換わります。古いバックアップをインポートすると、設定もその時点に戻ります。このパソコンにだけあるアカウントは削除されません。',
          'アプリロックと自動バックアップの設定は引き継がれないので、新しいパソコンで設定し直してください。1.23.3 以前に保存したバックアップファイルには設定が含まれていません。このバージョンでもう一度エクスポートしてください。',
        ],
      },
    },
    {
      version: '1.23.3',
      date: '2026-12-26',
      items: {
        zh_TW: [
          '登入後還要打一次性密碼的網站，例如公司的單一登入和 VPN，不會再把一次性密碼當成登入密碼：不會填進登入密碼，也不會問要不要更新成那串數字。',
          '帳號、密碼和一次性密碼都在同一頁的網站，現在會自動填帳號和密碼。一次性密碼還沒打時，「自動填完按登入」不會自己按。',
          '登入後要打信箱驗證碼的網站，存下來的帳號不會再變成驗證碼。',
          '密碼打錯時，就算網站換到另一個網址顯示錯誤，也不會再問要不要儲存打錯的密碼。接著點「忘記密碼」離開也不會問。',
        ],
        en: [
          'On sites that ask for a one-time password after you sign in, such as company single sign-on or a VPN, it\'s no longer treated as your sign-in password. Your sign-in password isn\'t filled in there, and you\'re no longer asked to replace it with the one-time password.',
          'When the username, password, and one-time password are all on the same page, the username and password are now filled in automatically. "Sign in after autofill" doesn\'t sign in while the one-time password is still empty.',
          'On sites that email you a code after you sign in, the code is no longer saved as your username.',
          'If you mistype your password and the site shows the error at a different URL, you\'re no longer asked to save the wrong password. Leaving through "Forgot password" after that doesn\'t ask either.',
        ],
        ja: [
          '会社のシングルサインオンや VPN など、ログインのあとにワンタイムパスワードを入力するサイトで、それをログイン用のパスワードとして扱わなくなりました。その欄にログイン用のパスワードを入力することも、保存済みのパスワードをワンタイムパスワードに更新するか確認することもありません。',
          'ユーザー名、パスワード、ワンタイムパスワードが同じページにあるサイトで、ユーザー名とパスワードが自動入力されるようになりました。ワンタイムパスワードが空のあいだは、「自動入力後にログイン」はログインしません。',
          'ログインのあとにメールで届いた認証コードを入力するサイトで、認証コードがユーザー名として保存されることがなくなりました。',
          'パスワードを間違えたとき、サイトが別の URL でエラーを表示しても、間違えたパスワードを保存するか確認しなくなりました。そのあと「パスワードを忘れた場合」などのリンクで離れたときも確認しません。',
        ],
      },
    },
    {
      version: '1.23.2',
      date: '2026-12-26',
      items: {
        zh_TW: [
          '在 Edge、Chrome 匯出 CSV 之後，瀏覽器的下載紀錄裡不會再留著密碼。以前匯出過的，更新後會自動清掉那幾筆下載紀錄，檔案不會動。',
          '小視窗和快捷鍵的「填入」，會先確認還是同一個網站才交出密碼。像 github.io 這種很多人共用的網域，別人的網站框在網頁裡也拿不到。',
          '網頁猜不出帳號清單和儲存提示上的帳號，廣告也換不掉你剛登入、準備儲存的那一組。',
          '剛登入、還沒儲存的帳號密碼，滿 2 分鐘就從記憶體清掉。工具鎖定補上幾個時間差，剛鎖上時不會又變成沒鎖。',
          '匯入備份檔和 CSV 時會先檢查內容，格式不對的網站、網址和時間不會存進來。',
        ],
        en: [
          'After you export a CSV file in Edge or Chrome, your passwords no longer stay in the browser\'s download history. If you exported one before, updating removes those download records automatically. The files themselves aren\'t touched.',
          '"Fill" in the popup and the keyboard shortcut now check that the page is still on the same site before handing over a password. On domains shared by many people, such as github.io, someone else\'s site framed inside the page can\'t get it either.',
          'Web pages can no longer guess the usernames in the account list and the save prompt, and ads can\'t replace the login you\'re about to save.',
          'A login you haven\'t saved yet is cleared from memory after 2 minutes. App lock closes a few timing gaps, so it can\'t end up unlocked right after it locks.',
          'Backup and CSV files are now checked when you import them. Sites, URLs, and dates in the wrong format aren\'t saved.',
        ],
        ja: [
          'Edge や Chrome で CSV をエクスポートしたあと、ブラウザーのダウンロード履歴にパスワードが残らなくなりました。以前エクスポートした分は、更新するとそのダウンロード履歴が自動で削除されます。ファイル自体はそのままです。',
          'ポップアップとショートカットの「入力」は、同じサイトのままかどうかを確認してからパスワードを渡すようになりました。github.io のように多くの人が共有するドメインで、他人のサイトがページ内に埋め込まれていても渡しません。',
          'アカウントの一覧や保存の確認に表示されるユーザー名を、ウェブページが推測できなくなりました。ログインしたばかりで保存する前の情報を、広告が置き換えることもできません。',
          'ログインしたあと保存していないユーザー名とパスワードは、2 分たつとメモリから消えます。アプリロックのわずかなタイミングのずれも直し、ロックした直後にロックが外れることはなくなりました。',
          'バックアップファイルと CSV は、インポートするときに内容を確認します。形式が正しくないサイト、URL、日時は保存しません。',
        ],
      },
      notes: {
        zh_TW: ['「備份紀錄」裡以前匯出的 CSV 會顯示「下載紀錄已清除」，不能再從小管家一起刪檔案，要自己到資料夾刪。'],
        en: ['CSV files you exported before now show as cleared from the download history in "Backup history", so Password Keeper can\'t delete them for you. Delete them from their folder yourself.'],
        ja: ['以前エクスポートした CSV は「バックアップ履歴」でダウンロード履歴が削除済みと表示され、ここからファイルを削除できなくなります。保存したフォルダーで削除してください。'],
      },
    },
    {
      version: '1.23.1',
      date: '2026-12-16',
      items: {
        zh_TW: [
          '設定系統驗證加密時，卡片下面會顯示兩個步驟，看得出現在是第幾次 Windows Hello、是不是還在處理。',
          'Windows 上第 1 次 Windows Hello 完成後，會倒數 45 秒再自動跳出第 2 次，選單就會直接列出 password-keeper，不用先點其他選項再按「選擇其他金鑰」。不想等可以按「直接開始第 2 次 Windows Hello」，畫面會提示怎麼在選單裡找到它。其他系統照舊馬上接第 2 次。',
        ],
        en: [
          'When you set up encryption with system verification, two steps now show under the cards, so you can see which Windows Hello prompt you\'re on and whether it\'s still working.',
          'On Windows, after the first Windows Hello prompt, a 45-second countdown runs before the second one opens on its own. The list then shows password-keeper right away, so you don\'t need to pick another option and then "Choose a different passkey". If you don\'t want to wait, select "Start step 2 with Windows Hello now", and a hint explains how to find it in the list. Other systems still go straight to the second prompt.',
        ],
        ja: [
          'システム認証で暗号化を設定するとき、カードの下に 2 つのステップが表示され、今が何回目の Windows Hello か、処理中かどうかが分かるようになりました。',
          'Windows では 1 回目の Windows Hello が終わると 45 秒のカウントダウン後に 2 回目が自動で始まり、一覧に password-keeper がすぐ表示されます。別の項目を選んでから「別のパスキーを選択」を押す必要はありません。待ちたくない場合は「今すぐ 2 回目の Windows Hello を始める」を押すと、一覧での見つけ方が表示されます。ほかのシステムでは今までどおりすぐ 2 回目に進みます。',
        ],
      },
    },
    {
      version: '1.23.0',
      date: '2026-12-15',
      items: {
        zh_TW: [
          '管理頁「密碼」分頁：詳細資料的「開啟網站」「移到回收桶」改成圖示，跟「修改」一起放在右上角，刪除不用再捲到最下面找。',
          '勾選幾筆之後可以一起移到回收桶。勾選列的匯出和刪除改成圖示，勾了幾筆顯示在「全選」旁邊。',
          '選加密的保護方式時，還沒設自動備份密碼的話，會直接跳出「請先設定備份密碼」。設好後自動啟用自動備份、馬上存一份，再接著設定加密，不用自己切到「備份」分頁。',
          '色系多了午夜藍、玫瑰、琥珀、紫羅蘭、藤紫五套。',
          '英文、德文、俄文、泰文另外取了 12 字以內的短名稱，Edge 商店驗證套件時不再警告名稱太長。',
        ],
        en: [
          'Manager page, "Passwords" tab: "Open site" and "Move to trash" in the details are now icons next to "Edit" at the top right, so you no longer scroll to the bottom to delete.',
          'You can move several selected accounts to the trash at once. Export and delete in the selection bar are now icons, and the number selected shows next to "Select all".',
          'When you choose an encrypted protection method without an auto backup password, "Set a backup password first" opens right away. Once it\'s set, auto backup turns on and saves a copy right away, then encryption setup continues. You no longer need to go to the "Backup" tab yourself.',
          'Five more themes: Midnight, Rose, Amber, Violet, and Wisteria.',
          'English, German, Russian, and Thai now have a short name of 12 characters or fewer, so the Edge Add-ons package check no longer warns that the name is too long.',
        ],
        ja: [
          '管理ページの「パスワード」タブ：詳細の「サイトを開く」「ごみ箱に移動」をアイコンにして、「編集」と一緒に右上に並べました。削除のために一番下までスクロールする必要はありません。',
          '選択した複数のアカウントを、まとめてごみ箱に移動できるようになりました。選択バーのエクスポートと削除はアイコンになり、選択した件数は「すべて選択」の横に表示されます。',
          '暗号化の保護方法を選んだとき、自動バックアップ用のパスワードが未設定なら、すぐに「先にバックアップ用パスワードを設定してください」が開きます。設定すると自動バックアップがオンになってすぐに 1 つ保存され、そのまま暗号化の設定に進みます。「バックアップ」タブに自分で移動する必要はありません。',
          '配色にミッドナイト、ローズ、アンバー、バイオレット、藤色の 5 つを追加しました。',
          '英語、ドイツ語、ロシア語、タイ語に 12 文字以内の短い名前を付けました。Edge アドオンのパッケージ検証で、名前が長すぎるという警告が出なくなります。',
        ],
      },
      notes: {
        zh_TW: ['選加密時自動備份沒啟用的話，會先問要不要啟用。按「啟用並繼續」會用目前的時間設定啟用，並馬上存一份到「下載」底下的備份資料夾。'],
        en: ['If auto backup is off when you choose encryption, you\'re asked whether to turn it on. "Turn on and continue" turns it on with your current schedule and saves a copy right away to the backup folder under Downloads.'],
        ja: ['暗号化を選んだときに自動バックアップがオフなら、オンにするかを確認します。「オンにして続ける」を押すと、今の時刻設定でオンになり、「ダウンロード」の下のバックアップフォルダーにすぐ 1 つ保存します。'],
      },
    },
    {
      version: '1.22.4',
      date: '2026-12-14',
      items: {
        zh_TW: [
          '加強安全：保護方式是「關閉」時，解開密碼用的金鑰改放到網頁碰不到的地方。以前網頁的執行程序如果被攻破，有機會讀到全部密碼。更新後會自動搬好，存著的密碼都在，不用做任何事。',
          '加強安全：網頁用透明或假的畫面蓋住帳號清單，騙你點下去時，擋得住更多手法。清單要一直看得見半秒，點了才會填。',
          '加強安全：用小視窗或快捷鍵填入時，帳號密碼只交給目前網站的網頁，框在裡面的別的網站（例如廣告）收不到。',
          '多用一個權限「保留資料」（unlimitedStorage）：硬碟快滿時，不讓瀏覽器自動清掉解開密碼用的金鑰。瀏覽器不會另外跳出權限警告。',
        ],
        en: [
          "Stronger security: when the protection method is \"Off\", the key that unlocks your passwords is now kept where web pages can't reach it. Before, a web page whose browser process was compromised could have read all your passwords. The update moves the key by itself. Your saved passwords stay, and you don't need to do anything.",
          'Stronger security: more tricks are blocked when a page covers the account list with something transparent or fake to get you to click it. The list has to stay visible for half a second before a click fills anything in.',
          'Stronger security: when you fill in from the popup or with the shortcut, your username and password only go to pages of the current site. Other sites shown inside the page, such as ads, no longer receive them.',
          'One more permission, "Keep data" (unlimitedStorage): it stops the browser from clearing the key that unlocks your passwords when the disk is almost full. The browser shows no extra permission warning.',
        ],
        ja: [
          'セキュリティ強化：保護方法が「オフ」のとき、パスワードを復号する鍵を、Web ページから届かない場所に置くようにしました。以前は、Web ページのプロセスが乗っ取られると、すべてのパスワードを読まれるおそれがありました。更新すると自動で移動します。保存したパスワードはそのまま残り、操作は必要ありません。',
          'セキュリティ強化：ページが透明な画面や偽の画面でアカウント一覧を覆い、クリックさせようとする手口を、より多く防げるようになりました。一覧が 0.5 秒間ずっと見えていないと、クリックしても入力しません。',
          'セキュリティ強化：ポップアップやショートカットで入力するとき、ユーザー名とパスワードは今のサイトのページにだけ渡します。ページに埋め込まれた別のサイト（広告など）には渡りません。',
          '権限「データの保持」（unlimitedStorage）を追加しました。ディスクの空きが少なくなっても、パスワードを復号する鍵をブラウザーに自動で消されないようにします。ブラウザーの権限の警告は表示されません。',
        ],
      },
      notes: {
        zh_TW: [
          '更新後不要換回舊版。舊版讀不到搬過的金鑰，會說密碼資料解不開。遇到時不要清掉資料，再更新到新版就恢復。',
          '網頁自己開著對話框或彈出視窗時，從帳號清單選帳號可能不會填，會提示改從工具列操作。用小視窗的「填入」或快捷鍵照樣填得進去。',
          '小視窗「產生密碼」的「填入頁面」，不再填進別的網站框進來的登入框。在那裡點密碼欄、選「產生強密碼」照樣能用。',
        ],
        en: [
          "Don't go back to an older version after updating. Older versions can't read the moved key and will say your password data can't be decrypted. If that happens, don't clear your data. Update again and everything is back.",
          'While a page has its own dialog or pop-up open, picking an account from the list may not fill anything in, and you\'ll be asked to use the toolbar button instead. "Fill" in the popup and the shortcut still work.',
          '"Fill on page" under "Generate password" in the popup no longer fills sign-in forms that belong to another site shown inside the page. Clicking the password field there and choosing "Generate a strong password" still works.',
        ],
        ja: [
          '更新後は古いバージョンに戻さないでください。古いバージョンは移動した鍵を読めず、パスワードのデータを復号できないと表示します。その場合もデータは消去せず、もう一度新しいバージョンに更新すれば元に戻ります。',
          'ページが自分のダイアログやポップアップを開いている間は、アカウント一覧から選んでも入力されず、ツールバーから操作するよう表示されることがあります。拡張機能のポップアップの「入力」とショートカットは使えます。',
          'ポップアップの「パスワードを生成」にある「ページに入力」は、ページに埋め込まれた別のサイトのログイン欄には入力しなくなりました。そこでパスワード欄をクリックして「強力なパスワードを生成」を選ぶ方法は使えます。',
        ],
      },
    },
    {
      version: '1.22.3',
      date: '2026-12-04',
      items: {
        zh_TW: [
          '登入後跳頁的網站，常常漏掉「要儲存這組密碼嗎？」的問題修好了。電腦慢，或打完密碼停了很久才按登入，也會問。',
          '登入按鈕不是標準按鈕的網站，用滑鼠按登入也會問要不要儲存。',
          '登入時會把密碼加密的網站，存的是你打的密碼，不再是加密後的字串。小管家自動按登入的網站也一樣，不會再每次都問要不要更新密碼。按過網站的「顯示密碼」再登入，也不會漏問或只存到一半。',
          '沒登入成功就離開，例如點「忘記密碼」「找回密碼」，不再問要不要儲存。',
          '登入後跳到別的網址時，提示上看不到密碼，存的是你剛才打的那組。要改就存完再到管理頁改。',
          '加強安全：剛登入、還沒決定要不要存的密碼，只交給跟登入時同一個來源的網頁，框在網頁裡的 iframe 拿不到。',
          '工具鎖定：剛鎖上就解鎖，不會再要你解鎖第二次。正在解鎖時又鎖上，會維持鎖著。自動填入、用快捷鍵填入、或儲存提示正要跳出來的時候鎖上，密碼不會再出現在網頁上。鎖上之後按瀏覽器的「上一頁」，網頁上小管家填的密碼也會清掉。',
        ],
        en: [
          'Fixed "Save this password?" often going missing on sites that move to another page after you sign in. It also appears on slow computers, or when you pause for a long time before signing in.',
          "Sites whose sign-in button isn't a standard button now ask too when you click it.",
          'On sites that encrypt the password when you sign in, the password you typed is saved instead of the encrypted text. Sites where the extension signs in for you no longer ask you to update the password every time. Using a site\'s "Show password" before signing in no longer skips the prompt or saves only part of the password.',
          'Leaving without signing in, for example by clicking "Forgot password", no longer asks you to save.',
          "When a site takes you to a different address after you sign in, the prompt doesn't show the password. It saves the one you just typed. To change it, save first, then edit it on the manager page.",
          "Stronger security: a password you just signed in with and haven't decided to save is only given to pages from the same origin as the sign-in page. Iframes can't get it.",
          "App lock: unlocking right after it locks no longer asks you to unlock a second time. If it locks again while you're unlocking, it stays locked. If it locks while autofill or the shortcut is filling in a password, or while the save prompt is about to appear, the password no longer shows up on the page. After it locks, going back in the browser also clears the passwords the extension filled in.",
        ],
        ja: [
          'ログイン後に別のページへ移動するサイトで、「このパスワードを保存しますか？」がよく表示されなかった問題を修正しました。動作の遅いパソコンや、入力してからしばらくしてログインしたときも表示されます。',
          'ログインボタンが標準のボタンではないサイトでも、クリックしてログインすると保存するか確認します。',
          'ログイン時にパスワードを暗号化するサイトで、暗号化後の文字列ではなく、入力したパスワードを保存します。拡張機能が自動でログインするサイトで、毎回パスワードを更新するか聞かれることもなくなりました。サイトの「パスワードを表示」を使ってからログインしても、確認が出なかったり、途中までしか保存されなかったりすることがなくなりました。',
          '「パスワードを忘れた場合」をクリックするなど、ログインせずに離れたときは、保存するか確認しなくなりました。',
          'ログイン後に別のアドレスへ移動したときは、確認にパスワードを表示しません。保存されるのは、今入力したパスワードです。変更するときは、保存してから管理ページで編集してください。',
          'セキュリティ強化：ログインした直後で、保存するかまだ決めていないパスワードは、ログインページと同じオリジンのページにだけ渡します。iframe には渡しません。',
          'アプリロック：ロック直後に解除したとき、もう一度解除を求められることがなくなりました。解除の途中でもう一度ロックされたときは、ロックされたままになります。自動入力やショートカットでの入力の途中、または保存の確認が表示される直前にロックしたとき、パスワードがページに表示されることがなくなりました。ロックしたあとにブラウザーの「戻る」を押したときも、拡張機能が入力したパスワードは消去されます。',
        ],
      },
      notes: {
        zh_TW: [
          '以前存到加密字串或一半密碼的帳號，用正確的密碼登入一次，提示出現時按「更新」就會改好。',
        ],
        en: [
          'If an account was saved with encrypted text or only part of the password, sign in once with the correct password and click "Update" when asked.',
        ],
        ja: [
          '暗号化後の文字列や途中までのパスワードが保存されているアカウントは、正しいパスワードで一度ログインし、確認が表示されたら「更新」を押すと直ります。',
        ],
      },
    },
    {
      version: '1.22.2',
      date: '2026-12-03',
      items: {
        zh_TW: [
          '選了加密的保護方式時，鎖上會清掉記憶體裡的金鑰和暫存的帳密，管理頁和小視窗會重新載入，網頁上小管家填好的密碼也會清空。要再驗證才看得到密碼。',
          '瀏覽器的「需要驗證」小視窗：別的網站框進來、在背景發、或用表單 POST 送過來的請求，不再自動回答。',
          '兩段式登入在共用網域（例如 github.io）上，不會再把一個網站的密碼配到另一個網站。',
          '同時改兩個設定時，不會再有一個自己變回去。',
          '其他資安強化：交給網頁的帳號資料減到最少，下載新版前再檢查網址，「改設定」只收管理頁會改的欄位，發布流程釘住 GitHub Actions 的版本。',
        ],
        en: [
          'With encryption on, locking now clears the key and temporarily stored credentials from memory, reloads the manager page and the popup, and clears the passwords the extension filled in on web pages. You have to verify again to see your passwords.',
          "The browser's own sign-in prompt is no longer answered automatically when the request comes from another website: one that loads the site in a frame, calls it in the background, or sends it a form with POST.",
          'Two-step logins on shared domains (for example github.io) no longer match the password of one site to another site.',
          'Changing two settings at the same time no longer makes one of them revert by itself.',
          'Other security hardening: the account data handed to web pages is reduced to the minimum, the address is checked again before downloading a new version, "change settings" accepts only the fields the manager page changes, and the release workflow pins the GitHub Actions versions.',
        ],
        ja: [
          '暗号化をオンにしている場合、ロックするとメモリ上のキーと一時的に保存したアカウント情報を消去し、管理ページとポップアップを再読み込みし、Web ページで拡張機能が入力したパスワードも消去します。パスワードを見るには、もう一度認証が必要です。',
          'ブラウザーが表示するログイン画面：別のサイトがフレームに埋め込んだり、バックグラウンドで送ったり、フォームの POST で送ったりしたリクエストには、自動で応答しなくなりました。',
          '共有ドメイン（例：github.io）での 2 段階ログインで、あるサイトのパスワードが別のサイトに割り当てられることがなくなりました。',
          '2 つの設定を同時に変更しても、片方が勝手に元に戻ることがなくなりました。',
          'その他のセキュリティ強化：Web ページに渡すアカウント情報を最小限にし、新しいバージョンをダウンロードする前にもう一度 URL を確認し、「設定の変更」は管理ページが変更する項目だけを受け付け、公開の手順では GitHub Actions のバージョンを固定しました。',
        ],
      },
    },
    {
      version: '1.22.1',
      date: '2026-12-01',
      items: {
        zh_TW: [
          '工具列圖示的鎖頭改到上下置中，原本有點偏下。',
          '管理頁在寬螢幕上改成置中並加寬，右邊不會再空一大塊。「密碼」分頁的詳細資料也加寬，放在右半邊的中間，「先驗證身分」的畫面也放在中間。',
        ],
        en: [
          'The lock in the toolbar icon is now vertically centered. It used to sit a little low.',
          'On wide screens, the manager page is now centered and wider, so there\'s no large empty area on the right. The details on the "Passwords" tab are wider and centered in the right half, and the "Verify it\'s you" screen is centered too.',
        ],
        ja: [
          'ツールバーのアイコンの鍵を上下の中央に配置しました。以前は少し下にずれていました。',
          '広い画面では管理ページを中央に寄せて幅を広げたので、右側に大きな空白ができなくなりました。「パスワード」タブの詳細も幅を広げて右半分の中央に表示し、「本人確認」の画面も中央に表示します。',
        ],
      },
    },
    {
      version: '1.22.0',
      date: '2026-11-24',
      items: {
        zh_TW: [
          '介面改版：小視窗底部有「這個網站」「產生密碼」「管理所有密碼」三個分頁。管理頁的分頁改到左側欄，「密碼」分頁左邊是帳號清單、右邊是點到的那個帳號的詳細資料。',
          '可以換色系：管理頁左側欄最下面的「色系」可以選跟著系統、白色、深色、青綠。預設跟著系統，淺色模式用青綠、深色模式用深色。小視窗、管理頁、解鎖視窗、網頁上的提示一起換。',
          '網頁上的「要儲存這組密碼嗎？」改成畫面上方的細長橫條，要先改帳號密碼按「修改內容」。帳號欄位右邊多了小鎖頭，表示這個網站有存帳號。',
          '密碼健檢改成清單上方的標籤，點一個標籤，清單只列有那個問題的帳號。每個帳號的問題寫在右邊詳細資料的最上面。',
          '詳細資料一直有備註欄位，沒寫過的也能直接在那裡寫，不用打開「修改」。',
          '備份、設定、回收桶、說明、版本重新設計：每頁開頭先講現在的狀態，例如上次備份多久前、回收桶裡哪幾筆快清掉了。說明改成九張卡片和常見問題，版本歷程改成時間軸。',
          '管理頁多了「關於」分頁：版本、資料存在哪、會連到哪裡、GitHub 的連結，和擴充功能要的每一項權限。',
          '管理頁的語言選單搬到左側欄最下面。要匯出其中幾筆給同事，先按清單上方的「勾選」。',
          '網址、帳號這類太長被截成「…」的文字，滑鼠移上去會顯示全文。',
        ],
        en: [
          'New look: the popup has three tabs at the bottom, "This site", "Generate password", and "Manage all passwords". The manager page\'s tabs moved to a sidebar, and the "Passwords" tab shows the account list on the left and the selected account\'s details on the right.',
          'Choose a theme: "Theme" at the bottom of the manager page\'s sidebar offers Match system, White, Dark, and Teal. The default matches your system, using Teal in light mode and Dark in dark mode. The popup, manager page, unlock window, and prompts on web pages switch together.',
          '"Save this password?" on web pages is now a slim bar at the top of the page. To change the username or password first, click "Edit". A small lock at the right of the username field shows that this site has saved accounts.',
          'The password health check now shows tags above the list. Click a tag to list only the accounts with that issue. Each account\'s issues are shown at the top of its details on the right.',
          'The details always have a note field, so you can add a note right there without opening "Edit".',
          'Backup, Settings, Trash, Help, and Versions are redesigned: each page starts with where things stand, such as how long ago you last backed up or which items in the Trash are about to be removed. Help is now nine cards plus FAQs, and the version history is a timeline.',
          'The manager page has a new "About" tab: version, where your data is stored, where the extension connects, GitHub links, and every permission it uses.',
          'The manager page\'s language menu moved to the bottom of the sidebar. To export a few accounts for a colleague, click "Select" above the list first.',
          'Long text cut off with "…", such as addresses and usernames, is shown in full when you hover over it.',
        ],
        ja: [
          '画面を一新しました。ポップアップの下に「このサイト」「パスワードを生成」「すべてのパスワードを管理」の 3 つのタブがあります。管理ページのタブはサイドバーに移り、「パスワード」タブは左にアカウント一覧、右に選んだアカウントの詳細を表示します。',
          '配色を選べるようになりました。管理ページのサイドバーの下にある「配色」で、システムに合わせる、ホワイト、ダーク、青緑から選べます。既定ではシステムに合わせ、ライトモードでは青緑、ダークモードではダークになります。ポップアップ、管理ページ、ロック解除ウィンドウ、Web ページ上の表示がまとめて切り替わります。',
          'Web ページの「このパスワードを保存しますか？」は、画面上部の細いバーになりました。先にユーザー名やパスワードを直すときは「内容を編集」をクリックします。ユーザー名の欄の右にある小さな鍵は、このサイトにアカウントが保存されていることを示します。',
          'パスワード診断は一覧の上のタグで表示するようになりました。タグをクリックすると、その問題があるアカウントだけが一覧に表示されます。各アカウントの問題は右側の詳細の一番上に表示されます。',
          '詳細には常にメモ欄があり、まだ書いていないアカウントでも「編集」を開かずにその場で書けます。',
          'バックアップ、設定、ごみ箱、ヘルプ、バージョンを作り直しました。各ページの先頭で、前回のバックアップがいつか、ごみ箱のどれがもうすぐ消えるかなど、今の状態がわかります。ヘルプは 9 枚のカードとよくある質問に、バージョン履歴はタイムラインになりました。',
          '管理ページに「情報」タブを追加しました。バージョン、データの保存場所、接続先、GitHub のリンク、拡張機能が使うすべての権限を確認できます。',
          '管理ページの言語メニューはサイドバーの下に移りました。同僚に一部のアカウントだけをエクスポートするときは、一覧の上の「選択」を先にクリックします。',
          'アドレスやユーザー名など、長くて「…」で省略された文字は、マウスを重ねると全文が表示されます。',
        ],
      },
      notes: {
        zh_TW: [
          '舊密碼按「複製」時，也會照「複製密碼後自動清除剪貼簿」的設定清掉。',
          '好記的密碼不再用帶連字號的 4 個英文單字（例如 t-shirt），用「-」分隔時，一個字不會看起來像兩個字。',
        ],
        en: [
          'Copying a previous password now also follows the "clear the clipboard after copying" setting.',
          'Easy-to-remember passwords no longer use the four words that contain a hyphen, such as t-shirt, so no word looks like two when "-" is the separator.',
        ],
        ja: [
          '以前のパスワードをコピーしたときも、「コピー後にクリップボードを消去」の設定どおりに消去されます。',
          '覚えやすいパスワードに、ハイフンを含む 4 つの英単語（t-shirt など）を使わないようにしました。区切りが「-」のとき、1 つの単語が 2 つに見えることがなくなります。',
        ],
      },
    },
    {
      version: '1.21.0',
      date: '2026-11-24',
      items: {
        zh_TW: [
          '產生密碼多了「好記的密碼」：用幾個英文單字串成密碼，可以選單字數、分隔符號、字首大寫、加一個數字。網頁上的「產生強密碼」也照小視窗選的模式產生。',
          '小視窗「產生密碼」底下多了「最近產生的」：網頁上產生的、和小視窗按「複製」「填入頁面」的密碼會留在這裡，最多 20 組，網站沒存成功時拿得回來。紀錄跟密碼一起受工具鎖定保護，不放進備份檔。',
          '密碼健檢多兩項：還在用 HTTP 的網址，和網站只差 www、帳號密碼都一樣的重複項目。HTTP 那項可以按「忽略」。健檢摘要只列有問題的項目。',
          '密碼健檢旁邊多了「檢查有沒有外洩」：查密碼有沒有出現在 Have I Been Pwned 的外洩名單。每組密碼只送雜湊值的前 5 碼，按了才連，結果不存。',
        ],
        en: [
          'Generate password now has "Easy to remember": a password made of a few English words. You can choose the number of words, the separator, capitalization, and adding a number. "Generate a strong password" on web pages uses the mode chosen in the popup.',
          'The popup\'s "Generate password" now has "Recently generated": passwords generated on web pages, and ones you copy or fill on the page from the popup, are kept there, up to 20, so you can get them back if a site didn\'t save them. The history is protected by the app lock along with your passwords and isn\'t included in backups.',
          'The password health check now also lists addresses still on HTTP, and duplicates whose sites differ only by www and have the same username and password. You can ignore the HTTP ones. The summary lists only the problems found.',
          '"Check for breaches" next to the health check looks up your passwords in Have I Been Pwned\'s breach lists. Only the first 5 characters of each password\'s hash are sent, it connects only when you click, and results aren\'t saved.',
        ],
        ja: [
          'パスワードの生成に「覚えやすい」を追加しました。英単語をいくつかつないだパスワードで、単語の数、区切り、先頭の大文字、数字の追加を選べます。Web ページの「強力なパスワードを生成」も、ポップアップで選んだ方式で生成します。',
          'ポップアップの「パスワードを生成」に「最近生成したもの」を追加しました。Web ページで生成したものと、ポップアップで「コピー」「ページに入力」したパスワードが最大 20 件残り、サイトに保存されなかったときも取り出せます。履歴はパスワードと一緒にアプリロックで保護され、バックアップには含まれません。',
          'パスワード診断に、HTTP のままのアドレスと、www の有無だけが違いユーザー名とパスワードが同じ重複した項目を追加しました。HTTP の項目は「無視」できます。概要には問題があった項目だけを表示します。',
          'パスワード診断の横に「漏えいを確認」を追加しました。パスワードが Have I Been Pwned の漏えいリストに載っていないか調べます。送るのは各パスワードのハッシュ値の先頭 5 文字だけで、押したときだけ接続し、結果は保存しません。',
        ],
      },
      notes: {
        zh_TW: [
          '外洩檢查會連到 api.pwnedpasswords.com，這是 GitHub 以外唯一會連的地方，而且要按了才連。',
          'Firefox 版第一次按「檢查有沒有外洩」時，Firefox 會先問你同不同意送出這類資料。',
          '好記的密碼用的單字表是 EFF 的 Large Wordlist（CC BY 4.0）。',
        ],
        en: [
          'The breach check connects to api.pwnedpasswords.com. That\'s the only place besides GitHub the extension connects to, and only when you click.',
          'In the Firefox version, the first time you click "Check for breaches", Firefox asks whether you agree to send this kind of data.',
          'The wordlist for easy-to-remember passwords is the EFF Large Wordlist (CC BY 4.0).',
        ],
        ja: [
          '漏えいの確認では api.pwnedpasswords.com に接続します。GitHub 以外に接続するのはここだけで、押したときだけです。',
          'Firefox 版では、初めて「漏えいを確認」を押したときに、このようなデータの送信に同意するか Firefox が確認します。',
          '覚えやすいパスワードの単語リストは EFF の Large Wordlist（CC BY 4.0）です。',
        ],
      },
    },
    {
      version: '1.20.0',
      date: '2026-11-24',
      items: {
        zh_TW: [
          '加強安全：網頁把帳號清單設成透明、或蓋了東西在上面騙你點時，點了不會填，會提示改從工具列操作。清單剛出現的半秒內點到的也不算。',
          '加強安全：帳號清單只聽真人按的上下鍵和 Enter，網頁自己送的按鍵選不到帳號。',
          '加強安全：看不見的登入框不自動填，例如透明的、或被移到頁面外面的。淡入的登入框淡入後照常填。',
          '加強安全：網址是 http 開頭、帳號卻是在 https 網址存的，不自動填，快捷鍵和瀏覽器的帳密視窗也不填。從清單選帳號會先問一次，小視窗的「填入」要按兩次。',
          '加強安全：sandbox 頁面不填。別的網站框進來的登入框，從清單選帳號會先問一次，小視窗的「填入」和快捷鍵不會填進去。',
          '管理頁「設定」分頁的「填入」區塊可以選複製密碼後 30 秒、1 分鐘或 2 分鐘清掉剪貼簿，工具鎖上時也會清。只在剪貼簿裡還是那組密碼時才清。',
        ],
        en: [
          'Security: if a page makes the account list transparent or covers it to trick you into clicking, nothing is filled in, and you\'re asked to use the toolbar button instead. Clicks in the first half second after the list appears don\'t count either.',
          'Security: the account list only responds to arrow keys and Enter pressed by you. Keys sent by the page can\'t pick an account.',
          'Security: hidden sign-in forms, such as transparent ones or ones moved off the page, aren\'t filled in automatically. Forms that fade in are filled in once they\'re visible.',
          'Security: if the address starts with http but the account was saved on an https address, it isn\'t filled in automatically, and the shortcut and the browser\'s sign-in prompt don\'t fill it either. Choosing the account from the list asks once first, and the popup\'s "Fill" button needs two clicks.',
          'Security: sandboxed pages are never filled in. For sign-in boxes embedded by another site, choosing an account from the list asks once first, and the popup\'s "Fill" button and the shortcut don\'t fill them.',
          'In the "Autofill" section of the Settings tab on the manager page, you can have the clipboard cleared 30 seconds, 1 minute, or 2 minutes after you copy a password. It\'s also cleared when the extension locks. It\'s cleared only if the clipboard still holds that password.',
        ],
        ja: [
          'セキュリティ強化：ページがアカウント一覧を透明にしたり上に何かを重ねたりしてクリックさせようとしても、入力せず、ツールバーから操作するよう表示します。一覧が表示されてから 0.5 秒以内のクリックも数えません。',
          'セキュリティ強化：アカウント一覧は人が押した矢印キーと Enter だけに反応します。ページが送ったキー操作ではアカウントを選べません。',
          'セキュリティ強化：透明なログイン欄やページの外に移されたログイン欄など、見えないログイン欄には自動入力しません。フェードインするログイン欄は表示されてから入力します。',
          'セキュリティ強化：アドレスが http で始まり、アカウントは https のアドレスで保存したものの場合、自動入力しません。ショートカットとブラウザーの認証ダイアログでも入力しません。一覧から選ぶと一度確認し、ポップアップの「入力」は 2 回押す必要があります。',
          'セキュリティ強化：サンドボックスのページには入力しません。別のサイトに埋め込まれたログイン欄では、一覧からアカウントを選ぶと一度確認し、ポップアップの「入力」とショートカットでは入力しません。',
          '管理ページの「設定」タブの「自動入力」で、パスワードをコピーしてから 30 秒、1 分、2 分後にクリップボードを消去するよう選べます。ロックしたときにも消去します。クリップボードにまだそのパスワードが入っているときだけ消去します。',
        ],
      },
      notes: {
        zh_TW: [
          '剪貼簿自動清除預設關閉。第一次打開時瀏覽器會問要不要給剪貼簿的權限，沒打開的人不會被問。',
          'Windows 剪貼簿歷程（Win+V）裡的紀錄清不掉。',
          '公司內部只有 http 的網站，帳號是在 http 網址存的，照常自動填。',
        ],
        en: [
          'Clipboard clearing is off by default. The first time you turn it on, the browser asks for clipboard permission. You won\'t be asked unless you turn it on.',
          'Entries in Windows clipboard history (Win+V) can\'t be cleared.',
          'Internal sites that only use http are filled in as usual if their accounts were saved on an http address.',
        ],
        ja: [
          'クリップボードの消去は最初はオフです。初めてオンにするとブラウザーがクリップボードの権限を求めます。オンにしない限り求めません。',
          'Windows のクリップボード履歴（Win+V）の記録は消せません。',
          'http だけの社内サイトは、アカウントを http のアドレスで保存していれば通常どおり自動入力します。',
        ],
      },
    },
    {
      version: '1.19.2',
      date: '2026-11-24',
      items: {
        zh_TW: [
          '管理頁「備份」分頁最上面的區塊改版：加密備份和 CSV 分成兩張卡片，各有自己的「匯出」「匯入」按鈕。',
          '上次備份的日期移到「備份」標題旁邊，區塊收起來也看得到。還沒備份過、或備份後又改過密碼時，用黃底標出來。',
          'CSV 卡片的「怎麼搬？」會打開下面「和瀏覽器互搬密碼」的步驟。',
          '管理頁「版本」分頁的「檢查新版」區塊改版：狀態和「立即檢查」放在同一張卡片，有新版時分成「下載」「載入」兩步。標題旁邊寫目前是哪一種版本，有新版時換成綠色標籤。',
          '「每天自動檢查一次」只在正式版顯示。開發版和 Firefox 版的說明改成一句話，細節放進「?」。',
        ],
        en: [
          'Redesigned the top section of the Backup tab on the manager page: encrypted backups and CSV files now have separate cards, each with its own "Export" and "Import" buttons.',
          'The last backup date now appears next to the "Backup" heading, so you can see it even when the section is collapsed. It\'s highlighted in yellow if you\'ve never backed up or have changed passwords since the last backup.',
          '"How to move?" on the CSV card opens the steps for moving passwords to and from the browser.',
          'Redesigned the "Updates" section of the Versions tab: the status and "Check now" share one card, and a new version is split into two steps, download and load. The heading shows which kind of install you have, and turns into a green tag when a new version is out.',
          '"Check automatically once a day" only appears in the release version. The notes for the development and Firefox versions are now one sentence each, with details in the "?".',
        ],
        ja: [
          '管理ページの「バックアップ」タブの一番上を作り直しました。暗号化バックアップと CSV を 2 枚のカードに分け、それぞれに「エクスポート」と「インポート」のボタンを置きました。',
          '前回のバックアップ日を「バックアップ」の見出しの横に移したので、セクションを閉じていても見えます。まだバックアップしていないときや、バックアップ後にパスワードを変更したときは黄色で表示します。',
          'CSV カードの「移行方法」を押すと、下の「ブラウザーとのパスワードの移行」の手順が開きます。',
          '管理ページの「バージョン」タブの「アップデート」を作り直しました。状態と「今すぐ確認」を 1 枚のカードにまとめ、新しいバージョンがあるときは「ダウンロード」「読み込み」の 2 段階に分けました。見出しの横にインストールの種類を表示し、新しいバージョンがあるときは緑のラベルに変わります。',
          '「1 日 1 回自動で確認する」はリリース版だけに表示します。開発版と Firefox 版の説明は 1 文にまとめ、詳しくは「?」に入れました。',
        ],
      },
      notes: {
        zh_TW: ['按鈕上的字改成「匯出」「匯入」，按下去做的事跟以前一樣。'],
        en: ['The buttons now just say "Export" and "Import". They do the same things as before.'],
        ja: ['ボタンの表示を「エクスポート」「インポート」に短くしました。動作はこれまでと同じです。'],
      },
    },
    {
      version: '1.19.1',
      date: '2026-11-23',
      items: {
        zh_TW: [
          'GitHub Releases 也附上 Firefox 版和商店版的 zip。Firefox 版可以直接下載，在 Firefox 暫時載入。',
          'Firefox 版的管理頁「版本」分頁會寫明是暫時載入的 Firefox 版。有新版時下載的是 Firefox 版的 zip，也會寫怎麼在 Firefox 載入。',
        ],
        en: [
          'GitHub Releases now include the Firefox and store zips. You can download the Firefox zip and load it temporarily in Firefox.',
          'In the Firefox version, the Versions tab on the manager page says it\'s the temporarily loaded Firefox version. When there\'s a new version, it downloads the Firefox zip and explains how to load it in Firefox.',
        ],
        ja: [
          'GitHub の Releases に Firefox 版とストア版の zip も載せました。Firefox 版はダウンロードして、Firefox に一時的に読み込めます。',
          'Firefox 版では、管理ページの「バージョン」タブに、一時的に読み込んだ Firefox 版であることを表示します。新しいバージョンがあるときは Firefox 版の zip をダウンロードし、Firefox での読み込み方も表示します。',
        ],
      },
      notes: {
        zh_TW: ['Edge、Chrome 版用起來跟 1.19.0 一樣。'],
        en: ['The Edge and Chrome versions work the same as 1.19.0.'],
        ja: ['Edge 版と Chrome 版は 1.19.0 と同じように使えます。'],
      },
    },
    {
      version: '1.19.0',
      date: '2026-11-23',
      items: {
        zh_TW: [
          '為上架各瀏覽器的商店做準備：同一份程式可以打包成 GitHub 版、Chrome 和 Edge 的商店版、Firefox 版。',
          '瀏覽器收回了某個網站的權限時，小視窗會提醒「點這裡允許」。收回權限的網站不會跳儲存提示，也不會自動填入。',
          '從商店安裝的版本由商店自動更新，不會到 GitHub 檢查新版。',
          'Firefox 版的工具鎖定不顯示系統驗證加密。私密視窗不能用，因為 Firefox 的附加元件規定不能儲存私密瀏覽的資料。鎖螢幕後要等閒置時間到才會鎖。',
        ],
        en: [
          'Preparing for browser stores: the same code can now be packaged as the GitHub version, a Chrome and Edge store version, and a Firefox version.',
          'If the browser has taken away access to a site, the popup now shows "Click here to allow it." Sites without access don\'t get the save prompt or autofill.',
          'Versions installed from a store are updated by the store and don\'t check GitHub for new versions.',
          'In the Firefox version, App lock doesn\'t show system verification encryption. It can\'t be used in private windows, because Firefox\'s add-on policies don\'t allow storing data from private browsing. Locking the screen locks the extension only when the idle time is up.',
        ],
        ja: [
          'ブラウザーのストアでの公開に向けた準備をしました。同じコードから GitHub 版、Chrome と Edge のストア版、Firefox 版を作れるようになりました。',
          'ブラウザーがサイトへのアクセスを取り消している場合、ポップアップに「ここをクリックして許可してください」と表示されます。アクセスのないサイトでは、保存の確認も自動入力も行われません。',
          'ストアからインストールしたバージョンはストアが自動で更新し、GitHub に新しいバージョンを確認しません。',
          'Firefox 版のアプリロックには、システム認証での暗号化は表示されません。また、Firefox のアドオンのポリシーでプライベートブラウジングのデータは保存できないため、プライベートウィンドウでは使えません。画面をロックしても、アイドル時間が過ぎるまでロックされません。',
        ],
      },
      notes: {
        zh_TW: ['這一版還沒上架任何商店。從 GitHub 下載的版本，除了網站權限的提醒，用起來跟 1.18.0 一樣。'],
        en: ['This version isn\'t in any store yet. Apart from the site access reminder, the GitHub version works the same as 1.18.0.'],
        ja: ['このバージョンはまだどのストアにも公開していません。GitHub 版はサイトアクセスのお知らせ以外、1.18.0 と同じように使えます。'],
      },
    },
    {
      version: '1.18.0',
      date: '2026-11-23',
      items: {
        zh_TW: [
          '整理程式：背景程式和網頁上的程式拆成好幾個檔，每個檔各自獨立，不再共用全域的名稱。功能和存的資料都沒有改變。',
          '各瀏覽器不一樣的地方集中到同一個檔，為之後支援 Firefox 做準備。',
        ],
        en: [
          'Code cleanup: the background script and the scripts that run on web pages are split into smaller files that no longer share global names. Features and saved data are unchanged.',
          'Browser-specific code now lives in one file, to prepare for Firefox support later.',
        ],
        ja: [
          'コードを整理しました。バックグラウンドの処理と Web ページ上で動くスクリプトを小さなファイルに分け、グローバルな名前を共有しないようにしました。機能と保存データは変わりません。',
          'ブラウザーごとに異なる部分を 1 つのファイルにまとめ、今後の Firefox 対応に備えました。',
        ],
      },
      notes: {
        zh_TW: ['這一版沒有新功能，用起來跟 1.17.1 一樣。'],
        en: ['No new features in this version. It works the same as 1.17.1.'],
        ja: ['このバージョンに新機能はありません。1.17.1 と同じように使えます。'],
      },
    },
    {
      version: '1.17.1',
      date: '2026-11-23',
      items: {
        zh_TW: [
          '加強安全：網頁上的自動填入和「要儲存這組密碼嗎？」只能讀寫目前網站的帳號。就算瀏覽器分頁被惡意程式攻破，也拿不到其他網站存著的密碼。',
          '讀全部密碼、匯出備份、改設定、換保護方式，只接受工具列小視窗和管理頁的要求。',
        ],
        en: [
          'Security hardening: autofill and the "Save this password?" prompt on web pages can only read and save accounts for the current site. Even if malicious code takes over a browser tab, it can\'t get the passwords saved for other sites.',
          'Reading all passwords, exporting backups, changing settings, and changing the protection method are only accepted from the toolbar popup and the manager page.',
        ],
        ja: [
          'セキュリティを強化しました。Web ページ上の自動入力と「このパスワードを保存しますか？」は、現在のサイトのアカウントだけを読み書きできます。ブラウザーのタブが悪意のあるコードに乗っ取られても、ほかのサイトに保存されたパスワードは取得できません。',
          'すべてのパスワードの読み取り、バックアップのエクスポート、設定の変更、保護方式の変更は、ツールバーのポップアップと管理ページからの要求だけを受け付けます。',
        ],
      },
      notes: {
        zh_TW: ['平常的用法沒有改變。'],
        en: ['Nothing changes in everyday use.'],
        ja: ['普段の使い方は変わりません。'],
      },
    },
    {
      version: '1.17.0',
      date: '2026-11-22',
      items: {
        zh_TW: [
          '介面多了台語、韓文、德文、俄文、泰文。瀏覽器是韓文、德文、俄文、泰文的，打開就是那個語言。台語要到管理頁右上角的語言選單選。',
          '新加的這幾種語言，「版本」分頁的版本紀錄顯示英文。',
        ],
        en: [
          'The interface now also comes in Taiwanese Hokkien, Korean, German, Russian, and Thai. If your browser uses Korean, German, Russian, or Thai, it opens in that language. To use Taiwanese Hokkien, choose it from the language menu at the top right of the manager page.',
          'In these new languages, the version history in the Versions tab is shown in English.',
        ],
        ja: [
          '表示言語に台湾語、韓国語、ドイツ語、ロシア語、タイ語を追加しました。ブラウザーが韓国語、ドイツ語、ロシア語、タイ語の場合は、その言語で表示されます。台湾語は管理ページ右上の言語メニューで選んでください。',
          '追加した言語では、「バージョン」タブの更新履歴は英語で表示されます。',
        ],
      },
      notes: {
        zh_TW: ['新語言的翻譯還沒給母語人士看過，看到奇怪的說法歡迎回報。'],
        en: ["The new translations haven't been reviewed by native speakers yet. If something reads oddly, please let us know."],
        ja: ['追加した言語の翻訳は、まだネイティブスピーカーの確認を受けていません。不自然な表現があればお知らせください。'],
      },
    },
    {
      version: '1.16.0',
      date: '2026-11-19',
      items: {
        zh_TW: [
          '工具鎖定可以選保護方式：關閉、自訂密碼加密、系統驗證加密（Windows Hello、Touch ID）。選了加密，拿走瀏覽器資料夾的人也讀不到密碼。',
          '自訂密碼加密：瀏覽器重開、閒置或手動鎖定後，都打自訂密碼解開，不用設定 Windows Hello 或 Touch ID。自訂密碼至少 12 個字。',
          '系統驗證加密：用 Windows Hello 或 Touch ID 解開，不用記密碼。設定時會檢查這台電腦拿不拿得到加密用的秘密值，拿不到就不能選。',
          '解鎖畫面多了「忘了自訂密碼或系統驗證不能用？」，可以清掉資料、再用備份檔還原。',
          '加密時就算鎖著，自動備份也照樣存。',
          '工具沒鎖的時候，打開管理頁不用再驗證一次。',
        ],
        en: [
          "App lock now lets you choose a protection method: Off, Encrypt with custom password, or Encrypt with system verification (Windows Hello, Touch ID). With encryption, someone who takes your browser folder still can't read your passwords.",
          'Custom password encryption: after the browser restarts, or after an idle or manual lock, unlock with the custom password. No Windows Hello or Touch ID setup is needed. The custom password must be at least 12 characters.',
          "System verification encryption: unlock with Windows Hello or Touch ID, with no password to remember. Setup checks whether this computer can provide the secret used for encryption, and you can't choose it if not.",
          'The unlock screen now has "Forgot the custom password, or system verification isn\'t working?" to clear your data and restore from a backup file.',
          'With encryption, auto backup still saves while locked.',
          "When the app isn't locked, opening the manager page no longer asks you to verify again.",
        ],
        ja: [
          'アプリロックで保護方法を選べるようになりました：オフ、カスタムパスワードで暗号化、システム認証で暗号化（Windows Hello、Touch ID）。暗号化すると、ブラウザーのフォルダーを持ち出されてもパスワードは読めません。',
          'カスタムパスワードで暗号化：ブラウザーの再起動後も、アイドル・手動でロックされた後も、カスタムパスワードで解除します。Windows Hello や Touch ID の設定は不要です。カスタムパスワードは 12 文字以上です。',
          'システム認証で暗号化：Windows Hello や Touch ID で解除するので、パスワードを覚える必要はありません。設定時に、このパソコンで暗号化用のシークレットを取得できるか確認し、取得できない場合は選べません。',
          'ロック解除画面に「カスタムパスワードを忘れた、またはシステム認証が使えない場合」を追加しました。データを消去してバックアップファイルから復元できます。',
          '暗号化している場合も、ロック中に自動バックアップが保存されます。',
          'ロックされていないときは、管理ページを開いても認証を求められなくなりました。',
        ],
      },
      notes: {
        zh_TW: [
          '選加密之前要先在「備份」分頁設好自動備份密碼。忘了自訂密碼或系統驗證不能用時，只能靠備份檔還原。',
          '選了加密之後，擴充功能更新或重新載入也要重新解鎖一次。',
          '選了加密之後再裝回 1.15.0 以前的版本，會讀不到密碼。要退回舊版，先把保護方式改成不加密。',
          '系統驗證加密在 Mac 上還沒實際測過。Windows 要 2026 年 2 月以後的更新和 Edge 147 版以上。',
          '1.15.0 以前開了工具鎖定的人，升級後還是「只鎖畫面」，照常用 Windows Hello 解鎖，但硬碟上的密碼沒有加密。到「設定」分頁的工具鎖定改選一種加密，改了就回不去只鎖畫面。',
        ],
        en: [
          'Before choosing encryption, set an auto backup password in the Backup tab. If you forget the custom password or system verification stops working, a backup file is the only way to restore.',
          'With encryption, you also need to unlock again after the extension is updated or reloaded.',
          "If you install version 1.15.0 or earlier after turning on encryption, it can't read your passwords. To go back to an older version, switch the protection method to one without encryption first.",
          "System verification encryption hasn't been tested on a Mac yet. On Windows, it needs the February 2026 update or later and Edge 147 or later.",
          'If you turned on app lock in 1.15.0 or earlier, it stays as "Lock screen only" after the update and still unlocks with Windows Hello, but passwords on your disk aren\'t encrypted. Choose an encryption option under App lock in the Settings tab. Once you switch, you can\'t go back to Lock screen only.',
        ],
        ja: [
          '暗号化を選ぶ前に、「バックアップ」タブで自動バックアップ用のパスワードを設定してください。カスタムパスワードを忘れたり、システム認証が使えなくなったりしたときは、バックアップファイルからしか復元できません。',
          '暗号化している場合、拡張機能の更新や再読み込みの後にももう一度ロック解除が必要です。',
          '暗号化をオンにした後に 1.15.0 以前のバージョンを入れると、パスワードを読めません。古いバージョンに戻すときは、先に保護方法を暗号化なしに変えてください。',
          'システム認証での暗号化は Mac ではまだ実際に試していません。Windows では 2026 年 2 月以降の更新と Edge 147 以降が必要です。',
          '1.15.0 以前にアプリロックをオンにしていた場合、更新後も「画面のロックのみ」のままで、Windows Hello で解除できますが、ディスク上のパスワードは暗号化されていません。「設定」タブのアプリロックで暗号化する方法を選んでください。切り替えると「画面のロックのみ」には戻せません。',
        ],
      },
    },
    {
      version: '1.15.0',
      date: '2026-11-18',
      items: {
        zh_TW: [
          '自動備份不再把備份密碼存在擴充功能裡。拿到這台電腦的人，沒有備份密碼也打不開自動備份檔。',
          '匯入新版做的備份檔時，會提醒先更新擴充功能。',
        ],
        en: [
          "Auto backup no longer stores the backup password in the extension. Even someone with access to this computer can't open auto backup files without the backup password.",
          "If you import a backup file made by a newer version, you're asked to update the extension first.",
        ],
        ja: [
          '自動バックアップ用のパスワードを拡張機能内に保存しなくなりました。このパソコンを使える人でも、バックアップ用パスワードがなければ自動バックアップ ファイルを開けません。',
          '新しいバージョンで作成されたバックアップ ファイルをインポートすると、先に拡張機能を更新するよう案内します。',
        ],
      },
      notes: {
        zh_TW: [
          '已經設過自動備份密碼的不用重設，更新後會自動轉換。',
          '新的自動備份檔，1.14.0 以前的版本打不開，會顯示「這不是密碼小管家的備份檔」。手動匯出的備份檔不受影響。',
          '自動備份密碼忘了就打不開自動備份檔，擴充功能沒辦法幫你找回來。',
          '想更保險的話，更新後到管理頁「備份」分頁改一次自動備份密碼。舊密碼可能還會在瀏覽器的資料檔裡留一陣子。',
        ],
        en: [
          "If you've already set an auto backup password, you don't need to set it again. It's converted automatically after the update.",
          "Version 1.14.0 and earlier can't open the new auto backup files and show \"This isn't a Password Keeper backup file\". Manually exported backup files aren't affected.",
          "If you forget the auto backup password, you can't open the auto backup files. The extension can't recover it.",
          "For extra safety, change the auto backup password once in the Backup tab on the manager page after updating. The old password may stay in the browser's data files for a while.",
        ],
        ja: [
          'すでに自動バックアップ用のパスワードを設定している場合は、設定し直す必要はありません。更新後に自動で切り替わります。',
          '1.14.0 以前のバージョンでは新しい自動バックアップ ファイルを開けず、「パスワードキーパーのバックアップ ファイルではありません」と表示されます。手動でエクスポートしたバックアップ ファイルには影響しません。',
          '自動バックアップ用のパスワードを忘れると、自動バックアップ ファイルを開けません。拡張機能で復元することもできません。',
          'より安全にするには、更新後に管理ページの「バックアップ」タブで自動バックアップ用のパスワードを一度変更してください。古いパスワードがしばらくブラウザーのデータ ファイルに残る場合があります。',
        ],
      },
    },
    {
      version: '1.14.0',
      date: '2026-11-07',
      items: {
        zh_TW: [
          '會到 GitHub 檢查有沒有新版。有新版時小視窗和管理頁會提醒，管理頁「版本」分頁可以直接下載新版的 zip，也有更新步驟。',
          '從 Releases 下載的正式版預設每天自動檢查一次，可以在「版本」分頁關掉，也可以按「立即檢查」。只會問 GitHub 最新的版本號，不會送出任何密碼、帳號或設定。',
          '自動備份預設的子資料夾改成「下載」底下的 password-keeper。',
        ],
        en: [
          'The extension now checks GitHub for new versions. When one is available, the popup and the manager page let you know, and the Versions tab on the manager page lets you download the new zip and shows how to update.',
          'Release versions downloaded from Releases check automatically once a day. You can turn this off or click "Check now" in the Versions tab. It only asks GitHub for the latest version number and never sends passwords, accounts, or settings.',
          'The default auto backup subfolder is now password-keeper under Downloads.',
        ],
        ja: [
          'GitHub で新しいバージョンを確認するようになりました。新しいバージョンがあると、ポップアップと管理ページでお知らせします。管理ページの「バージョン」タブから新しい zip をダウンロードでき、更新手順も表示されます。',
          'Releases からダウンロードしたリリース版は、既定で 1 日 1 回自動で確認します。「バージョン」タブでオフにしたり、「今すぐ確認」を押したりできます。GitHub に最新のバージョン番号を問い合わせるだけで、パスワード、アカウント、設定は送信しません。',
          '自動バックアップの既定のサブフォルダーを、「ダウンロード」の下の password-keeper に変更しました。',
        ],
      },
      notes: {
        zh_TW: ['已經存過設定的人，自動備份照舊存到原本的資料夾，不會被搬走。要換的話到管理頁「備份」分頁改資料夾名稱。'],
        en: ["If you've already saved settings, auto backups keep going to your current folder and aren't moved. To change it, edit the folder name in the Backup tab on the manager page."],
        ja: ['すでに設定を保存している場合、自動バックアップはこれまでのフォルダーに保存され続け、移動されません。変更するときは、管理ページの「バックアップ」タブでフォルダー名を変えてください。'],
      },
    },
    {
      version: '1.13.0',
      date: '2026-11-06',
      items: {
        zh_TW: [
          '介面支援繁體中文、英文、日文。預設跟著瀏覽器的語言，瀏覽器是其他語言時顯示英文。',
          '管理頁右上角可以選介面語言：跟著瀏覽器、繁體中文、English、日本語。小視窗、解鎖視窗、網頁上的提示和背景程式的訊息都會跟著換。',
          '日文網站上也認得帳號欄、登入按鈕和登出按鈕。',
          '開始在 GitHub 發布。每一版都有可以直接載入的打包檔，從 Releases 下載的正式版換資料夾更新，存的密碼和設定都會留著。',
        ],
        en: [
          'The interface is now available in Traditional Chinese, English, and Japanese. It follows the browser language by default and shows English for other languages.',
          'You can choose the display language at the top right of the manager page: browser default, Traditional Chinese, English, or Japanese. The popup, the unlock window, prompts on web pages, and messages from the extension all follow it.',
          'Username fields and sign-in and sign-out buttons are now also recognized on Japanese sites.',
          'Releases are now published on GitHub. Every version comes with a package you can load directly, and release versions keep your saved passwords and settings when you update from a different folder.',
        ],
        ja: [
          '画面の表示が繁体字中国語・英語・日本語に対応しました。既定ではブラウザーの言語に合わせて表示され、それ以外の言語では英語で表示されます。',
          '管理ページの右上で表示言語を選べます（ブラウザーに合わせる、繁体字中国語、英語、日本語）。ポップアップ、ロック解除ウィンドウ、Web ページ上の表示、拡張機能からのメッセージも切り替わります。',
          '日本語のサイトでも、ユーザー名の欄とログイン・ログアウトのボタンを認識するようになりました。',
          'GitHub でリリースを公開するようになりました。各バージョンにそのまま読み込めるパッケージがあり、Releases からダウンロードしたリリース版は別のフォルダーから更新しても、保存したパスワードと設定が残ります。',
        ],
      },
      notes: {
        zh_TW: [
          '從 Releases 下載的正式版，跟直接載入原始碼資料夾的開發版是兩個不同的擴充功能，資料不互通。要換成正式版，先匯出加密備份，裝好後再匯入。',
          '擴充功能管理頁上的名稱和說明、快捷鍵的說明、工具列圖示的提示文字，還是跟著瀏覽器的語言，擴充功能改不了。',
        ],
        en: [
          'A release version downloaded from Releases and a copy loaded from the source folder are two different extensions and don\'t share data. To switch to the release version, export an encrypted backup, then import it after installing.',
          "The extension's name and description on the extensions page, the shortcut description, and the toolbar icon tooltip still follow the browser language. Extensions can't change these.",
        ],
        ja: [
          'Releases からダウンロードしたリリース版と、ソースのフォルダーを直接読み込んだ開発版は別の拡張機能で、データは共有されません。リリース版に切り替えるときは、暗号化バックアップをエクスポートし、インストール後にインポートしてください。',
          '拡張機能ページの名前と説明、ショートカットの説明、ツールバーのアイコンのツールチップは、ブラウザーの言語のままです。拡張機能からは変更できません。',
        ],
      },
    },
    {
      version: '1.12.0',
      date: '2026-11-06',
      items: {
        zh_TW: [
          '解鎖視窗等 Windows Hello 時只顯示「沒有自動跳出來？點這裡重新開啟」，不再同時出現解鎖按鈕。Windows Hello 按了取消或逾時，才出現「再試一次」。',
          '修正：Windows Hello 跳在別的視窗後面時，按解鎖視窗的按鈕沒有反應。現在按「點這裡重新開啟」會重新叫一次。',
          '小視窗拿掉搜尋框下面的空白。「自動填入」「自動填完就按登入」「選要自動點的按鈕」集中到「這個網站」底下。',
          '小視窗的「鎖定」移到右上角，改成有鎖頭圖示的按鈕。',
        ],
        en: [
          'While waiting for Windows Hello, the unlock window shows only "Didn\'t pop up? Click here to open it again", without an unlock button. "Try again" appears only after you cancel Windows Hello or it times out.',
          'Fixed: When Windows Hello opened behind another window, the button in the unlock window did nothing. "Click here to open it again" now brings it up again.',
          'The popup no longer has a blank space below the search box. "Autofill", "Sign in after autofill", and "Pick a button to auto-click" are now grouped under "This site".',
          'The popup\'s "Lock" is now a button with a lock icon in the top-right corner.',
        ],
        ja: [
          'Windows Hello を待っている間、ロック解除ウィンドウには「自動で表示されませんか？ここをクリックしてもう一度開く」だけを表示し、ロック解除ボタンは同時に表示されなくなりました。Windows Hello でキャンセルしたかタイムアウトしたときだけ「再試行」が表示されます。',
          '修正：Windows Hello がほかのウィンドウの後ろに表示されたとき、ロック解除ウィンドウのボタンを押しても反応しませんでした。「ここをクリックしてもう一度開く」を押すと、もう一度呼び出すようになりました。',
          'ポップアップの検索ボックスの下の余白をなくしました。「自動入力」「自動入力後にログイン」「自動クリックするボタンを選ぶ」は「このサイト」の下にまとめました。',
          'ポップアップの「ロック」を右上に移し、鍵のアイコン付きのボタンにしました。',
        ],
      },
    },
    {
      version: '1.11.0',
      date: '2026-11-05',
      items: {
        zh_TW: [
          '管理頁的自動點選可以按「＋ 新增」手動新增規則。貼整個網址會自動拆成網站和網址。',
          '各畫面的說明改短，細節放進旁邊的「?」，滑鼠移上去或按 Tab 移過去就會顯示。',
          '備份和設定分頁的每個區塊都可以點標題收合。工具鎖定、危險區、和瀏覽器互搬密碼、備份紀錄預設收合。',
          '「立即備份一次」改名「立即備份」，按鈕移到「自動備份」標題旁邊，區塊收起來也按得到。',
          '修正：管理頁開著對話框時工具鎖定被觸發，對話框還蓋在驗證畫面上，按「顯示」看得到密碼。現在鎖定時會關掉對話框，打到一半的密碼也會清掉。',
        ],
        en: [
          'You can now add auto-click rules manually with "+ Add" on the manager page. Pasting a full URL splits it into the site and the path automatically.',
          'Help text on each screen is shorter, with details in the "?" next to it. Hover over the "?" or move to it with Tab to see them.',
          'Every section on the Backup and Settings tabs can be collapsed by clicking its title. App lock, Danger zone, moving passwords to and from browsers, and backup history are collapsed by default.',
          '"Back up once now" is renamed "Back up now". Its button is now next to the "Auto backup" title, so you can click it even when the section is collapsed.',
          'Fixed: When App lock triggered while a dialog was open on the manager page, the dialog stayed on top of the verification screen, and clicking "Show" revealed the password. Locking now closes the dialog and also clears a half-typed password.',
        ],
        ja: [
          '管理ページの自動クリックで「＋ 追加」を押すと、ルールを手動で追加できます。URL 全体を貼り付けると、サイトとパスに自動で分けます。',
          '各画面の説明を短くし、詳しい内容は横の「?」に入れました。マウスを合わせるか Tab キーで移動すると表示されます。',
          'バックアップと設定のタブでは、各セクションの見出しをクリックすると折りたためます。アプリロック、危険な操作、ブラウザーとのパスワードの移行、バックアップ履歴は最初から折りたたまれています。',
          '「今すぐ 1 回バックアップ」を「今すぐバックアップ」に名前を変えました。ボタンは「自動バックアップ」の見出しの横に移したので、セクションを折りたたんでいても押せます。',
          '修正：管理ページでダイアログを開いたままアプリロックがかかると、ダイアログが認証画面の上に残り、「表示」を押すとパスワードが見えていました。ロック時にダイアログを閉じ、入力途中のパスワードも消すようになりました。',
        ],
      },
    },
    {
      version: '1.10.0',
      date: '2026-11-05',
      items: {
        zh_TW: [
          '管理頁的自動點選改成按網站分開，每個網站可以收合。',
          '同一個網站的規則可以用 ▲▼ 調整順序。同一頁有好幾條時，前一條點完才輪下一條。',
          '每條規則可以選等不到按鈕時要怎麼辦：跳過、換下一條，或停止、後面都不點。',
          '每條規則顯示選擇器和按鈕文字，都可以改。',
          '間隔可以用秒設定。每條規則可以自己填，沒填的規則和「自動填完按登入」用共用的間隔預設值。',
          '按登出後暫停多久可以另外設定，填 0 不暫停。',
        ],
        en: [
          'Auto-click rules on the manager page are now grouped by site, and each site can be collapsed.',
          'You can reorder a site\'s rules with ▲▼. When a page has several rules, the next rule waits until the previous one has clicked.',
          'Each rule can set what to do when its button never appears: skip and move on to the next rule, or stop and click nothing after it.',
          'Each rule shows its selector and button text, and you can edit both.',
          'Intervals can be set in seconds. Each rule can have its own. Rules without one, and "Sign in after autofill", use the shared default interval.',
          'The pause after sign-out can be set separately. Enter 0 for no pause.',
        ],
        ja: [
          '管理ページの自動クリックをサイトごとに分け、サイトごとに折りたためるようにしました。',
          '同じサイトのルールは ▲▼ で順番を変えられます。同じページに複数のルールがあるときは、前のルールのクリックが終わってから次のルールに進みます。',
          'ルールごとに、ボタンが現れないときの動作を選べます：スキップして次のルールに進む、または停止して以降はクリックしない。',
          '各ルールにセレクターとボタンのテキストを表示し、どちらも編集できます。',
          '間隔を秒単位で設定できます。ルールごとに個別に入力でき、入力していないルールと「自動入力後にログイン」は共通の既定の間隔を使います。',
          'ログアウト後の一時停止の長さを個別に設定できます。0 を入力すると一時停止しません。',
        ],
      },
      notes: {
        zh_TW: ['同一頁有好幾條時，前一條的按鈕還沒出現，後面的會等它，最多 15 秒。以前是誰先出現就先點誰。'],
        en: ['When a page has several rules and the previous rule\'s button hasn\'t appeared yet, later rules wait for it, up to 15 seconds. Previously, whichever button appeared first was clicked first.'],
        ja: ['同じページに複数のルールがあり、前のルールのボタンがまだ表示されていない場合、後のルールは最大 15 秒待ちます。以前は先に表示されたボタンから順にクリックしていました。'],
      },
    },
    {
      version: '1.9.0',
      date: '2026-11-03',
      items: {
        zh_TW: [
          '自動點選：在網頁上選一顆按鈕，之後開到那一頁就自動點。可以選「自動填完才點」或「頁面一打開就點」，後者不用存帳號。',
          '小視窗加「選要自動點的按鈕」。管理頁「設定」分頁加「自動點選」表，可以開關、改網址、刪除。',
          '同一個分頁 5 分鐘內，同一條規則只點一次。按了登出的網站，這個分頁 5 分鐘內不自動點。',
          '修正：「自動填完按登入」遇到密碼錯、頁面重新載入時會一直重試。現在同一個分頁 5 分鐘內只按一次。',
          '完整的加密備份會帶上自動點選的規則。',
          '管理頁的密碼、備份紀錄、各網站、自動點選表和回收桶，列太多時自己捲動，表格的標題固定在上面。',
        ],
        en: [
          'Auto-click: Pick a button on a web page, and it\'s clicked automatically whenever you open that page. You can choose "After autofill" or "As soon as the page opens". The latter doesn\'t need a saved account.',
          'The popup has a new "Pick a button to auto-click" button. The manager page\'s "Settings" tab has a new "Auto-click" table where you can turn rules on or off, change URLs, and delete them.',
          'In the same tab, each rule clicks only once within 5 minutes. After you click sign out on a site, that tab doesn\'t auto-click for 5 minutes.',
          'Fixed: "Sign in after autofill" kept retrying when the password was wrong and the page reloaded. It now clicks only once per tab within 5 minutes.',
          'Full encrypted backups include auto-click rules.',
          'On the manager page, the passwords, backup history, per-site settings, auto-click, and Trash tables scroll on their own when they have many rows, with the table headers fixed at the top.',
        ],
        ja: [
          '自動クリック：ウェブページ上のボタンを選ぶと、次からそのページを開いたときに自動でクリックします。「自動入力が終わったら」か「ページを開いたらすぐ」を選べます。後者はアカウントを保存していなくても使えます。',
          'ポップアップに「自動クリックするボタンを選ぶ」を追加しました。管理ページの「設定」タブに「自動クリック」の表を追加し、オン／オフの切り替え、URL の変更、削除ができます。',
          '同じタブでは、同じルールは 5 分以内に 1 回だけクリックします。ログアウトを押したサイトでは、そのタブで 5 分間は自動クリックしません。',
          '修正：「自動入力後にログイン」は、パスワードが間違っていてページが再読み込みされると、何度も再試行していました。同じタブでは 5 分以内に 1 回だけ押すようになりました。',
          '完全な暗号化バックアップに自動クリックのルールも含めます。',
          '管理ページのパスワード、バックアップ履歴、サイト別設定、自動クリック、ごみ箱の表は、行が多いと表の中でスクロールし、見出しは上に固定されます。',
        ],
      },
      notes: {
        zh_TW: ['最低瀏覽器版本從 108 改成 111。'],
        en: ['The minimum browser version is now 111, up from 108.'],
        ja: ['対応するブラウザーの最低バージョンを 108 から 111 に変更しました。'],
      },
    },
    {
      version: '1.8.0',
      date: '2026-10-30',
      items: {
        zh_TW: [
          '管理頁「設定」分頁加「各網站」表，每個網站可以分開設定自動填入和自動填完按登入，不用先開到那個網站。',
          '「各網站」表每一欄都有全選、清除所有，改完按「套用」才生效。',
          '小視窗的「自動填入」改成「這個網站自動填入」，只管目前這個網站。',
        ],
        en: [
          'The manager page\'s "Settings" tab has a new "Per-site settings" table. Each site\'s autofill and "Sign in after autofill" can be set separately, without opening the site first.',
          'Every column in the "Per-site settings" table can be selected or cleared all at once. Changes take effect only after you click "Apply".',
          'The popup\'s "Autofill" is now "Autofill on this site" and applies only to the current site.',
        ],
        ja: [
          '管理ページの「設定」タブに「サイト別設定」の表を追加しました。サイトを開かなくても、サイトごとに自動入力と自動入力後のログインを設定できます。',
          '「サイト別設定」の表は、列ごとにすべて選択とすべてクリアができます。変更は「適用」を押すと反映されます。',
          'ポップアップの「自動入力」を「このサイトで自動入力」に変え、今開いているサイトだけに適用されるようにしました。',
        ],
      },
      notes: {
        zh_TW: ['「打開登入頁時自動填入帳號密碼」還是總開關，關掉時所有網站都不自動填。'],
        en: ['"Autofill usernames and passwords when a sign-in page opens" is still the master switch. When it\'s off, no site is autofilled.'],
        ja: ['「ログインページを開いたときにユーザー名とパスワードを自動入力」は引き続きマスタースイッチです。オフにすると、どのサイトでも自動入力しません。'],
      },
    },
    {
      version: '1.7.0',
      date: '2026-10-30',
      items: {
        zh_TW: [
          '修正：瀏覽器開著不關時，自動備份幾乎不會跑。',
          '自動備份可以指定每天或每週的幾點，錯過時間會在下次開瀏覽器時補做。',
          '自動備份區塊顯示下次備份時間和上次檢查結果。',
          '刪除、復原、匯入帳號也算有改過，自動備份不會跳過。',
          '「立即備份一次」的紀錄和檔名改成「立即備份」，算手動。',
          '備份紀錄可以按自動、手動篩選。',
          '備份紀錄可以刪除，也可以連備份檔一起刪。',
          '回收桶可以勾選多筆一起還原或永久刪除。',
          '回收桶的保留天數可以改。',
        ],
        en: [
          'Fixed: Auto backup almost never ran while the browser stayed open.',
          'Auto backup can run at a set time every day or every week. If that time is missed, it runs the next time you open the browser.',
          'The auto backup section shows the next backup time and the result of the last check.',
          'Deleting, restoring, and importing accounts also count as changes, so auto backup doesn\'t skip them.',
          '"Back up once now" backups are now labeled "Back up now" in the history and file name, and count as manual.',
          'Backup history can be filtered by auto or manual.',
          'Backup history entries can be deleted, with or without their backup files.',
          'In Trash, you can select several items to restore or delete permanently at once.',
          'You can change how many days Trash keeps items.',
        ],
        ja: [
          '修正：ブラウザーを開いたままにしていると、自動バックアップがほとんど実行されませんでした。',
          '自動バックアップは毎日または毎週の時刻を指定できます。その時刻を過ぎていた場合は、次にブラウザーを開いたときに実行します。',
          '自動バックアップのセクションに、次回のバックアップ時刻と前回の確認結果を表示します。',
          'アカウントの削除、復元、インポートも変更として扱うので、自動バックアップがスキップされません。',
          '「今すぐ 1 回バックアップ」の履歴とファイル名を「今すぐバックアップ」に変え、手動として扱います。',
          'バックアップ履歴を自動と手動で絞り込めます。',
          'バックアップ履歴を削除できます。バックアップファイルもまとめて削除できます。',
          'ごみ箱で複数の項目を選んで、まとめて復元または完全に削除できます。',
          'ごみ箱の保存日数を変更できます。',
        ],
      },
      notes: {
        zh_TW: [
          '之前「立即備份一次」的紀錄已經記成自動備份，分不回來。',
          '已經開著自動備份的，更新後時間是 12:00，選每週的是星期一。',
        ],
        en: [
          'Earlier "Back up once now" records were already saved as auto backups and can\'t be told apart.',
          'If auto backup was already on, it runs at 12:00 after the update, and weekly backups run on Monday.',
        ],
        ja: [
          '以前の「今すぐ 1 回バックアップ」の履歴はすでに自動バックアップとして記録されているため、区別できません。',
          'すでに自動バックアップをオンにしていた場合、更新後の時刻は 12:00、毎週の場合は月曜日になります。',
        ],
      },
    },
    {
      version: '1.6.0',
      date: '2026-10-28',
      items: {
        zh_TW: [
          '匯入 CSV 看得懂 Chrome、Edge、Firefox、Safari 匯出的密碼檔；用 Excel 存過變成 Big5 的檔案也讀得出來。Firefox 檔案裡的建立、使用、改密碼時間會沿用。',
          '和瀏覽器來回搬不會把新密碼蓋回舊的：檔案裡的密碼如果是這邊已經換掉的舊密碼，保留這邊的。檔案裡沒有備註也不會清掉這邊的備註。',
          '手機 App 的密碼（android:// 開頭）和其他不是網站的項目不再被匯入成怪網站。',
          '匯出 CSV 超過 3000 筆會分成幾個檔，配合 Chrome、Edge 一次最多匯入 3000 筆；欄位太長、瀏覽器會略過的筆數會提醒。',
          '匯入完在備份分頁留一行結果，略過的原因分開算：密碼一樣、檔案的比較舊、不是網站或沒有密碼。',
          '備份分頁多「和瀏覽器互搬密碼」說明，寫各瀏覽器密碼頁在哪、怎麼匯出匯入。',
          '修正：管理頁表格密碼欄的「顯示」「複製」「舊密碼」按鈕疊在一起。',
        ],
        en: [
          'CSV import understands password files exported from Chrome, Edge, Firefox, and Safari. It can also read files that turned into Big5 after being saved in Excel. Created, last used, and password changed times in Firefox files are kept.',
          'Moving passwords back and forth with a browser doesn\'t overwrite new passwords with old ones: if a password in the file is an old one you already changed here, the one here is kept. A file without notes doesn\'t clear the notes here.',
          'Mobile app passwords (starting with android://) and other non-website items are no longer imported as odd sites.',
          'CSV exports with more than 3,000 entries are split into several files, because Chrome and Edge import at most 3,000 at a time. It also warns how many entries the browser would skip because a field is too long.',
          'After an import, the Backup tab shows a one-line result, with skipped entries counted by reason: same password, older copy in the file, or not a site or no password.',
          'The Backup tab has a new "Move passwords to and from browsers" guide that shows where each browser\'s password page is and how to export and import.',
          'Fixed: The "Show", "Copy", and "Previous passwords" buttons in the password column of the manager page\'s table overlapped.',
        ],
        ja: [
          'CSV のインポートで、Chrome、Edge、Firefox、Safari からエクスポートしたパスワードファイルを読み込めます。Excel で保存して Big5 になったファイルも読み込めます。Firefox のファイルにある作成日時、使用日時、パスワード変更日時は引き継ぎます。',
          'ブラウザーとの間でパスワードをやり取りしても、新しいパスワードが古いもので上書きされません。ファイル内のパスワードがこちらで変更済みの古いパスワードなら、こちらのものを残します。ファイルにメモがなくても、こちらのメモは消えません。',
          'スマートフォンアプリのパスワード（android:// で始まるもの）やサイト以外の項目が、おかしなサイトとしてインポートされなくなりました。',
          'CSV のエクスポートで 3000 件を超えると、複数のファイルに分けます。Chrome と Edge は一度に 3000 件までしかインポートできないためです。項目が長すぎてブラウザーにスキップされる件数もお知らせします。',
          'インポート後、バックアップタブに 1 行の結果を残します。スキップした件数は理由ごとに数えます：パスワードが同じ、ファイルの方が古い、サイトではないかパスワードがない。',
          'バックアップタブに「ブラウザーとのパスワードの移行」の説明を追加しました。各ブラウザーのパスワードページの場所と、エクスポートとインポートの方法を説明しています。',
          '修正：管理ページの表のパスワード列で、「表示」「コピー」「以前のパスワード」ボタンが重なっていました。',
        ],
      },
      notes: {
        zh_TW: ['匯入加密備份也一樣：備份檔裡是這邊已經換掉的舊密碼、或改密碼時間比這邊早的，保留這邊的。'],
        en: ['The same applies to importing encrypted backups: if the backup has an old password you already changed here, or its password changed time is earlier than here, the one here is kept.'],
        ja: ['暗号化バックアップのインポートも同様です。バックアップファイルのパスワードがこちらで変更済みの古いものか、パスワードの変更日時がこちらより前の場合は、こちらのものを残します。'],
      },
    },
    {
      version: '1.5.0',
      date: '2026-10-27',
      items: {
        zh_TW: [
          '「閒置鎖定」改名「工具鎖定」，搬到設定分頁最上面：一把鎖管整個工具，閒置和瀏覽器重開只是底下的「什麼時候自動鎖上」。',
          '工具鎖定拿掉 PIN，只用系統驗證：啟用、解鎖、停用都走 Windows Hello（Mac 是 Touch ID，其他系統用安全金鑰或手機）。',
          '只要有啟用鎖定，每次打開管理頁都要先驗證；管理頁開著時鎖定被觸發，會立刻回到驗證畫面。',
          '自動備份區塊重排：先設密碼，再選多久一次和存到哪，最後才是開關。密碼沒設之前開關不能按。',
          '管理頁多「版本」分頁，列出每一版加了什麼。右上角的版本號點了直接跳過去。',
        ],
        en: [
          '"Idle lock" is renamed "App lock" and is now at the top of the Settings tab. One lock covers the whole extension. Idle and browser restart are just options under "When to lock automatically".',
          'App lock no longer uses a PIN, only system verification. Turning it on, unlocking, and turning it off all use Windows Hello (Touch ID on Mac, a security key or phone on other systems).',
          'When the lock is on, you need to verify every time you open the manager page. If the lock triggers while the manager page is open, it goes straight back to the verification screen.',
          'The auto backup section is reordered: set the password first, then choose how often and where to save, and turn it on last. The switch can\'t be clicked until the password is set.',
          'The manager page has a new "Versions" tab that lists what each version adds. Click the version number in the top-right corner to go straight there.',
        ],
        ja: [
          '「アイドルロック」を「アプリロック」に名前を変え、設定タブの一番上に移しました。1 つのロックで拡張機能全体を守ります。アイドルとブラウザーの再起動は、その下の「自動でロックするタイミング」の選択肢になりました。',
          'アプリロックから PIN をなくし、システム認証だけを使います。有効化、ロック解除、無効化はすべて Windows Hello で行います（Mac では Touch ID、ほかのシステムではセキュリティキーまたはスマートフォン）。',
          'ロックを有効にしていると、管理ページを開くたびに認証が必要です。管理ページを開いている間にロックがかかると、すぐに認証画面に戻ります。',
          '自動バックアップのセクションを並べ替えました。まずパスワードを設定し、次に頻度と保存先を選び、最後にオンにします。パスワードを設定するまでスイッチは押せません。',
          '管理ページに「バージョン」タブを追加し、各バージョンで追加された内容を一覧にしました。右上のバージョン番号をクリックすると直接移動します。',
        ],
      },
      notes: {
        zh_TW: ['1.4 以前只設 PIN 的鎖定，升級後會被關掉，要到設定分頁的「工具鎖定」重新啟用。'],
        en: ['Locks set up with only a PIN in 1.4 or earlier are turned off after the upgrade. Turn it on again under "App lock" on the Settings tab.'],
        ja: ['1.4 以前に PIN だけで設定したロックは、アップグレード後にオフになります。設定タブの「アプリロック」でもう一度有効にしてください。'],
      },
    },
    {
      version: '1.4.0',
      date: '2026-10-27',
      items: {
        zh_TW: [
          '閒置鎖定可以用系統驗證解鎖：Windows 用 Windows Hello，Mac 用 Touch ID，其他系統用安全金鑰或手機。PIN 留著當備援。',
          '小視窗按「用系統驗證解鎖」會先開一個小獨立視窗再驗證，驗過視窗自己關掉。',
          '管理頁改成五個分頁：密碼、備份、設定、回收桶、說明。健檢縮成一行摘要，備份紀錄收成可展開的區塊。',
          '修正：設了 display 的區塊加 hidden 之後還是看得到，造成分頁疊在一起、小視窗多出不該出現的勾選。',
        ],
        en: [
          'Idle lock can be unlocked with system verification: Windows Hello on Windows, Touch ID on Mac, and a security key or phone on other systems. The PIN stays as a backup.',
          'Clicking "Unlock with system verification" in the popup first opens a small separate window for verification, which closes itself after you verify.',
          'The manager page now has five tabs: Passwords, Backup, Settings, Trash, and Help. The health check is now a one-line summary, and backup history is a section you can expand.',
          'Fixed: Sections with a CSS display value stayed visible after getting the hidden attribute, so tabs overlapped and the popup showed checkboxes it shouldn\'t have.',
        ],
        ja: [
          'アイドルロックをシステム認証で解除できます。Windows では Windows Hello、Mac では Touch ID、ほかのシステムではセキュリティキーまたはスマートフォンを使います。PIN は予備として残ります。',
          'ポップアップで「システム認証でロック解除」を押すと、まず小さな別ウィンドウを開いて認証します。認証が終わるとウィンドウは自動で閉じます。',
          '管理ページを 5 つのタブに分けました：パスワード、バックアップ、設定、ごみ箱、ヘルプ。診断は 1 行の概要にし、バックアップ履歴は展開できるセクションにまとめました。',
          '修正：display を指定した領域に hidden を付けても表示されたままで、タブが重なったり、ポップアップに出てはいけないチェックボックスが表示されたりしていました。',
        ],
      },
      notes: {
        zh_TW: ['系統驗證的鑰匙綁在擴充功能的資料夾位置上，資料夾搬家要重新設定。'],
        en: ['The system verification key is tied to the extension\'s folder location. If you move the folder, set it up again.'],
        ja: ['システム認証のキーは拡張機能のフォルダーの場所に結び付いています。フォルダーを移動した場合は、もう一度設定してください。'],
      },
    },
    {
      version: '1.3.0',
      date: '2026-10-27',
      items: {
        zh_TW: [
          '小視窗最上面加搜尋框，搜所有網站的帳號，Enter 直接開那個網站並自動填。',
          '逐站自動登入：小視窗勾「這個網站自動填完就按登入」，自動填好就幫你按登入。',
          '瀏覽器自己跳的「需要驗證」小視窗，有存帳號就自動回答。',
          '閒置鎖定：沒碰電腦 N 分鐘或瀏覽器重開就鎖，要輸 PIN 才能用。連續輸錯 5 次等 30 秒。',
        ],
        en: [
          'The popup has a search box at the top that searches accounts on all sites. Press Enter to open that site and autofill.',
          'Per-site auto sign-in: Check "Sign in after autofill on this site" in the popup, and it signs in for you once autofill is done.',
          'The browser\'s own "Authentication required" pop-up is answered automatically when you have a saved account.',
          'Idle lock: Locks after N minutes without using the computer or when the browser restarts, and you need your PIN to use it again. After 5 wrong tries in a row, wait 30 seconds.',
        ],
        ja: [
          'ポップアップの一番上に検索ボックスを追加しました。すべてのサイトのアカウントを検索でき、Enter でそのサイトを開いて自動入力します。',
          'サイトごとの自動ログイン：ポップアップで「このサイトで自動入力後にログイン」をオンにすると、自動入力のあとにログインボタンを押します。',
          'ブラウザー自身が表示する「認証が必要です」のダイアログに、保存したアカウントがあれば自動で応答します。',
          'アイドルロック：パソコンを N 分間操作しないか、ブラウザーを再起動するとロックし、PIN を入力しないと使えません。5 回続けて間違えると 30 秒待つ必要があります。',
        ],
      },
      notes: {
        zh_TW: ['多了「閒置偵測」和「網路請求驗證」兩個權限。'],
        en: ['Requires two new permissions: "Idle detection" and "Web request authentication".'],
        ja: ['「アイドル検出」と「ネットワーク リクエストの認証」の 2 つの権限が増えました。'],
      },
    },
    {
      version: '1.2.0',
      date: '2026-10-27',
      items: {
        zh_TW: [
          '密碼歷史：每筆帳號保留最近 5 個舊密碼，管理頁可以展開看。',
          '回收桶：刪掉的帳號放 30 天可以復原，刪除全部也先進回收桶。',
          '自動加密備份：到時間自動存到「下載」資料夾底下的子資料夾。',
          '備份紀錄：每次備份的時間、方式、完整路徑、筆數都記下來，換過位置也記一筆。',
          '手動匯出改成每次跳「另存新檔」讓你選位置。',
          '密碼健檢：列出重複使用、太弱、超過一年沒改的帳號。',
          '挑幾筆匯出：勾選帳號匯成加密檔給同事。',
        ],
        en: [
          'Password history: Each account keeps its last 5 previous passwords, which you can expand to see on the manager page.',
          'Trash: Deleted accounts stay for 30 days and can be restored. Deleting everything also moves them to Trash first.',
          'Automatic encrypted backup: When it\'s time, it saves to a subfolder in your Downloads folder.',
          'Backup history: Records the time, method, full path, and number of entries of every backup, and also logs location changes.',
          'Manual export now opens "Save as" every time so you can choose where to save.',
          'Password health check: Lists accounts with reused passwords, weak passwords, or passwords not changed for over a year.',
          'Export selected: Check accounts and export them as an encrypted file for a coworker.',
        ],
        ja: [
          'パスワード履歴：アカウントごとに直近 5 つの以前のパスワードを残し、管理ページで展開して確認できます。',
          'ごみ箱：削除したアカウントは 30 日間残り、復元できます。すべて削除した場合も、まずごみ箱に入ります。',
          '自動暗号化バックアップ：時間になると「ダウンロード」フォルダーの中のサブフォルダーに自動で保存します。',
          'バックアップ履歴：バックアップごとに日時、方法、フルパス、件数を記録し、保存先を変えたときも記録します。',
          '手動エクスポートでは、毎回「名前を付けて保存」を表示して保存先を選べるようにしました。',
          'パスワード診断：パスワードの使い回し、弱いパスワード、1 年以上変更していないアカウントを一覧にします。',
          '選択してエクスポート：アカウントを選んで暗号化ファイルにエクスポートし、同僚に渡せます。',
        ],
      },
      notes: {
        zh_TW: ['多了「下載」和「排程」兩個權限。'],
        en: ['Requires two new permissions: "Downloads" and "Scheduling".'],
        ja: ['「ダウンロード」と「スケジュール」の 2 つの権限が増えました。'],
      },
    },
    {
      version: '1.1.0',
      date: '2026-10-25',
      items: {
        zh_TW: [
          '有密碼保護的加密備份檔（.pkbak），匯出匯入都要備份密碼。',
          '備份提醒：超過 30 天沒備份、期間有改過密碼，小視窗出現提示。',
          '產生強密碼：字數範圍、大小寫、數字、特殊符號都可以設，註冊或改密碼時清單裡可以直接填。',
          '快捷鍵 Ctrl+Shift+L 直接填入，清單可以用上下鍵選、Enter 填。',
          '登入失敗退回同一頁時不再問「要儲存嗎」。',
        ],
        en: [
          'Password-protected encrypted backup files (.pkbak). Exporting and importing both need the backup password.',
          'Backup reminder: If you haven\'t backed up for over 30 days and have changed passwords since, the popup shows a reminder.',
          'Generate a strong password: You can set the length range, uppercase and lowercase letters, numbers, and symbols. Fill it straight from the list when signing up or changing a password.',
          'Press Ctrl+Shift+L to fill directly. In the list, use the up and down arrow keys to choose and Enter to fill.',
          'You\'re no longer asked "Save this password?" when a failed sign-in returns to the same page.',
        ],
        ja: [
          'パスワードで保護された暗号化バックアップファイル（.pkbak）。エクスポートにもインポートにもバックアップ用パスワードが必要です。',
          'バックアップの通知：30 日以上バックアップしておらず、その間にパスワードを変更していると、ポップアップにお知らせを表示します。',
          '強力なパスワードを生成：文字数の範囲、大文字・小文字、数字、記号を設定できます。登録時やパスワード変更時に、一覧から直接入力できます。',
          'ショートカットキー Ctrl+Shift+L ですぐに入力できます。一覧では上下キーで選び、Enter で入力します。',
          'ログインに失敗して同じページに戻ったときは、「このパスワードを保存しますか？」と聞かなくなりました。',
        ],
      },
    },
    {
      version: '1.0.0',
      date: '2026-10-22',
      items: {
        zh_TW: [
          '登入後問要不要儲存密碼，支援更新密碼、這個網站永遠不問。',
          '開登入頁自動填入，多組帳號時點欄位跳清單選。',
          '兩段式登入（先打帳號、下一頁才打密碼）有處理。',
          '工具列小視窗：看目前網站的帳號、填入、複製密碼、新增。',
          '管理頁：搜尋、修改、刪除、CSV 匯入匯出，格式和 Edge、Chrome 相同。',
          '網站用完整網域區分，jira.example.com 和 gitlab.example.com 是兩個網站。',
        ],
        en: [
          'Asks whether to save the password after you sign in, with options to update the password or never ask on this site.',
          'Autofills when you open a sign-in page. With several accounts, click the field to pick from a list.',
          'Handles two-step sign-in (username first, password on the next page).',
          'Toolbar popup: View accounts for the current site, fill them in, copy passwords, and add new ones.',
          'Manager page: Search, edit, delete, and import or export CSV in the same format as Edge and Chrome.',
          'Sites are told apart by their full domain, so jira.example.com and gitlab.example.com are two different sites.',
        ],
        ja: [
          'ログイン後にパスワードを保存するか確認します。パスワードの更新や、このサイトでは今後確認しない設定にも対応しています。',
          'ログインページを開くと自動入力します。アカウントが複数あるときは、欄をクリックすると一覧から選べます。',
          '2 段階のログイン（先にユーザー名、次のページでパスワードを入力）にも対応しています。',
          'ツールバーのポップアップ：今のサイトのアカウントの確認、入力、パスワードのコピー、追加ができます。',
          '管理ページ：検索、編集、削除、CSV のインポートとエクスポートができます。形式は Edge、Chrome と同じです。',
          'サイトは完全なドメイン名で区別します。jira.example.com と gitlab.example.com は別のサイトです。',
        ],
      },
    },
  ];
})();
