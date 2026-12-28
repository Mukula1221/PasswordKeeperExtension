'use strict';
// 收各畫面送來的訊息：檢查是誰送的、鎖住時能不能做，再交給 handlers/ 裡對應的處理函式。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;

  // 每種訊息誰可以叫、鎖住時能不能叫。沒列在這裡的訊息一律拒絕，新增訊息時要加一行，test/unit 會檢查。
  // from：'any' 是網頁裡的 content.js 也能叫，'extension' 只收小視窗、管理頁、解鎖視窗。
  // 網頁的執行程序被攻破時，攻擊者可以冒充 content.js 送任何訊息，所以 content.js 用不到的一律設 'extension'。
  // whenLocked：true 是鎖住時也能叫，沒寫就要先解鎖。
  const MESSAGE_RULES = {
    'display.current': { from: 'any', whenLocked: true },
    // 使用者按「填入」或快捷鍵時，同一個分頁、同一個網站的網頁才領得到，見 pages.js
    'fill.claim': { from: 'any' },
    // 這幾個鎖住時回傳空的結果和 locked，content.js 看到才知道要提示已鎖定
    'entries.forHost': { from: 'any', whenLocked: true },
    'clickRules.forHost': { from: 'any', whenLocked: true },
    'clickRules.claim': { from: 'any', whenLocked: true },
    'clickRules.pause': { from: 'any', whenLocked: true },
    'clickRules.pickDone': { from: 'any', whenLocked: true },
    'password.generate': { from: 'any', whenLocked: true },
    // 只記雜湊值、排清除的時間，拿不到任何資料。網頁上的「產生強密碼」複製後也要叫
    'clipboard.copied': { from: 'any', whenLocked: true },
    // 只鎖畫面時 pending.get 不回暫存的帳密，解鎖後下一頁再問。加密的保護方式上鎖時暫存會清掉，鎖著也不存。
    'pending.set': { from: 'any', whenLocked: true },
    'pending.get': { from: 'any', whenLocked: true },
    'pending.clear': { from: 'any', whenLocked: true },
    'pending.ready': { from: 'any', whenLocked: true },
    // 網頁上的鎖定提示和小視窗的解鎖按鈕。只開解鎖視窗，不給任何資料
    'lock.openWindow': { from: 'any', whenLocked: true },
    // 登入頁有動作時叫醒背景程式，不給任何資料
    ping: { from: 'any', whenLocked: true },
    'entries.save': { from: 'any' },
    'entries.touch': { from: 'any' },
    'entries.saveForm': { from: 'any' },
    'neverSave.add': { from: 'any' },
    'clickRules.save': { from: 'any' },

    'lock.status': { from: 'extension', whenLocked: true },
    // webauthn.unlock 自己會核對系統驗證結果，lock.unlockPassword 會核對自訂密碼，鎖住時也要能叫
    'lock.unlockPassword': { from: 'extension', whenLocked: true },
    'webauthn.status': { from: 'extension', whenLocked: true },
    'webauthn.challenge': { from: 'extension', whenLocked: true },
    'webauthn.unlock': { from: 'extension', whenLocked: true },
    // 解不開時清掉重來，鎖住時也要能叫
    'lock.reset': { from: 'extension', whenLocked: true },
    'lock.now': { from: 'extension', whenLocked: true },
    'backup.status': { from: 'extension', whenLocked: true },
    'autoBackup.get': { from: 'extension', whenLocked: true },
    'settings.get': { from: 'extension', whenLocked: true },
    'language.get': { from: 'extension', whenLocked: true },
    'language.set': { from: 'extension', whenLocked: true },
    'theme.set': { from: 'extension', whenLocked: true },
    'update.status': { from: 'extension', whenLocked: true },
    'update.check': { from: 'extension', whenLocked: true },
    'update.download': { from: 'extension', whenLocked: true },
    'lock.settings': { from: 'extension' },
    'lock.setMode': { from: 'extension' },
    'entries.all': { from: 'extension' },
    'entries.delete': { from: 'extension' },
    'entries.deleteAll': { from: 'extension' },
    'entries.deleteMany': { from: 'extension' },
    'entries.removeExtra': { from: 'extension' },
    'entries.removeField': { from: 'extension' },
    'entries.import': { from: 'extension' },
    'trash.list': { from: 'extension' },
    'trash.restore': { from: 'extension' },
    'trash.purge': { from: 'extension' },
    'trash.purgeAll': { from: 'extension' },
    'trash.restoreMany': { from: 'extension' },
    'trash.purgeMany': { from: 'extension' },
    'trash.setDays': { from: 'extension' },
    'backup.export': { from: 'extension' },
    'backup.import': { from: 'extension' },
    'backup.download': { from: 'extension' },
    'backupLog.fileStatus': { from: 'extension' },
    'backupLog.delete': { from: 'extension' },
    'autoBackup.set': { from: 'extension' },
    'autoBackup.runNow': { from: 'extension' },
    'settings.set': { from: 'extension' },
    'fill.page': { from: 'extension' },
    'neverSave.remove': { from: 'extension' },
    'autoSubmit.set': { from: 'extension' },
    'autoFill.setSite': { from: 'extension' },
    'autoFill.setSites': { from: 'extension' },
    'clickRules.add': { from: 'extension' },
    'clickRules.update': { from: 'extension' },
    'clickRules.delete': { from: 'extension' },
    'clickRules.reorder': { from: 'extension' },
    'clickRules.timing': { from: 'extension' },
    'update.setAuto': { from: 'extension' },
    // 產生紀錄只有小視窗和管理頁讀得到。網頁上的「產生強密碼」由 password.generate 自己記，不經過這裡
    'generated.note': { from: 'extension' },
    'generated.list': { from: 'extension' },
    'generated.delete': { from: 'extension' },
    // 外洩密碼檢查會連到外部網站，只收管理頁的要求
    'breach.check': { from: 'extension' },
  };

  // 每種訊息怎麼處理，照功能寫在 handlers/ 底下
  const handlers = {
    ...PK.accountHandlers,
    ...PK.trashHandlers,
    ...PK.loginHandlers,
    ...PK.siteHandlers,
    ...PK.clickRuleHandlers,
    ...PK.lockHandlers,
    ...PK.passwordHandlers,
    ...PK.backupHandlers,
    ...PK.appHandlers,
  };

  async function dispatch(msg, sender) {
    await PK.locale.localeReady();
    const rule = MESSAGE_RULES[msg.type];
    if (rule.from !== 'any' && !PK.callers.fromExtensionPage(sender)) throw new Error(t('bg_extension_page_only'));
    if (PK.callers.fromBlockedPrivateTab(sender)) throw new Error(t('bg_private_window_blocked'));
    if (PK.callers.fromOtherOrigin(sender)) throw PK.callers.siteNotAllowed();
    if (!rule.whenLocked && (await PK.lock.isLocked())) throw PK.lock.lockedError();
    return handlers[msg.type](msg, sender);
  }

  // 用 hasOwn：type 是 'toString'、'constructor' 這類名字時，handlers[type] 會拿到 Object 內建的函式
  function knownMessage(msg) {
    return !!msg && typeof msg.type === 'string' && Object.hasOwn(handlers, msg.type) && Object.hasOwn(MESSAGE_RULES, msg.type);
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!knownMessage(msg)) {
      sendResponse({ ok: false, error: t('bg_unknown_message', msg && msg.type) });
      return false;
    }
    dispatch(msg, sender).then(
      (data) => sendResponse({ ok: true, data }),
      (err) => {
        // 已鎖定、欄位填錯這類拒絕是寫給使用者看的訊息（一般 Error），會回給畫面顯示，不算程式出錯。
        // 印成 console.error 會讓 chrome://extensions 冒出紅色「錯誤」按鈕，所以只印 TypeError 這類真的意外。
        if (!(err && (err.locked || err.constructor === Error))) {
          console.error('[密碼小管家] 處理訊息失敗', msg.type, err); // i18n-ignore：給開發者看的
        }
        sendResponse({ ok: false, error: err && err.message ? err.message : String(err), locked: !!(err && err.locked) });
      }
    );
    // 回傳 true 告訴瀏覽器 sendResponse 會晚一點才叫，不然通道會先被關掉。
    return true;
  });

  PK.messages = { MESSAGE_RULES, dispatch, handlers };
})();
