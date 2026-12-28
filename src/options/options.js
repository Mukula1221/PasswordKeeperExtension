'use strict';
// 管理頁的進入點：讀資料、鎖住時只留驗證畫面、收背景程式的通知。每個分頁各有自己的檔。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { $, fromBackground } = PK.page;
  const { send } = PK.parts;
  const { closeDialogsForLock } = PK.dialogs;
  const state = PK.optionsState;

  async function load() {
    // 鎖住時整頁只剩驗證畫面。沒鎖就直接進去，在小視窗解鎖過不用再驗一次。
    const lock = await send({ type: 'lock.status' });
    const needVerify = lock.ok && lock.data.enabled && lock.data.locked;
    $('lockScreen').hidden = !needVerify;
    $('pageMain').hidden = needVerify;
    document.body.classList.toggle('locked', needVerify);
    if (needVerify) {
      closeDialogsForLock();
      PK.lockTab.renderLockScreen(lock.data);
      return;
    }
    const [a, s] = await Promise.all([send({ type: 'entries.all' }), send({ type: 'settings.get' })]);
    if (!a.ok) {
      $('status').textContent = t('opt_load_failed', a.error);
      return;
    }
    $('status').textContent = '';
    state.entries = a.data;
    if (s.ok) state.settings = s.data;
    // 被刪掉或復原的帳號，勾選狀態要跟著清掉
    const ids = new Set(state.entries.map((e) => e.id));
    state.selected = new Set([...state.selected].filter((id) => ids.has(id)));
    PK.health.renderHealth();
    PK.entryList.renderList();
    PK.about.renderAbout();
    PK.settingsTab.renderSettings();
    PK.backupTab.renderBackup();
    PK.trashTab.renderTrash();
  }

  // 管理頁開著的時候鎖定被觸發（閒置、小視窗按鎖定），背景程式會廣播，這裡立刻回到驗證畫面。
  // 加密的保護方式要整頁重新載入：只換畫面的話，解密過的帳號還留在 entries 和藏起來的畫面裡，開發人員工具讀得到。
  // 停在驗證畫面時在小視窗解鎖了，也直接進去。
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || !fromBackground(sender)) return;
    if (msg.type === 'lockChanged') {
      if (msg.locked && msg.encrypted) location.reload();
      else if (msg.locked || !$('lockScreen').hidden) load();
    }
    // 在別的分頁選了新的按鈕，那個網站要展開才看得到新規則
    if (msg.type === 'clickRulesChanged') {
      if (msg.host) PK.ruleEditor.ruleSiteOpen.set(msg.host, true);
      send({ type: 'settings.get' }).then((res) => {
        if (!res.ok) return;
        state.settings = res.data;
        PK.ruleEditor.renderClickRules();
      });
    }
  });

  PK.options = { load };

  // 每個檔都載好才開始。寫在各自的檔裡的話，背景程式回得快時，後面的檔還沒載好
  PK.tabs.showTab(location.hash.slice(1));
  PK.help.renderHelp();
  PK.versions.renderVersions();
  PK.versions.loadUpdate();
  PK.about.renderAboutPerms();
  PK.railMenu.renderLanguagePicker();
  load();
  PK.importExport.showLastImport();
})();
