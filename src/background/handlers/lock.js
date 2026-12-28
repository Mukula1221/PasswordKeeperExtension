'use strict';
// 工具鎖定的訊息：鎖上、解鎖、換保護方式、清掉資料重來、系統驗證。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;

  PK.lockHandlers = {
    async 'lock.status'() {
      return PK.lock.lockStatus();
    },

    // 回傳 false 是已經沒鎖了，網頁上的鎖定提示是舊的
    async 'lock.openWindow'() {
      if (!(await PK.lock.isLocked())) return false;
      await PK.unlockWindow.open();
      return true;
    },

    // 改閒置分鐘數或「重開就鎖」不用再驗，反正已經是解鎖狀態才改得到
    async 'lock.settings'({ idleMinutes, onStartup }) {
      await PK.settings.updateSettings((settings) => ({ lock: PK.lock.withTiming(settings.lock, { idleMinutes, onStartup }) }));
      PK.lock.applyIdleInterval();
      return PK.lock.lockStatus();
    },

    async 'lock.setMode'(data, sender) {
      PK.callers.requireExtensionPage(sender);
      return PK.lock.setLockMode(data);
    },

    // 自訂密碼加密時打自訂密碼解鎖，管理頁驗證身分也用這個。鎖住時也要能叫。
    async 'lock.unlockPassword'({ password }, sender) {
      PK.callers.requireExtensionPage(sender);
      await PK.lock.unlockWithPassword(password);
      return PK.lock.lockStatus();
    },

    // 忘了自訂密碼或系統驗證壞了，清掉資料重來。鎖住時也要能叫，沒加密的不用清。
    async 'lock.reset'(_, sender) {
      PK.callers.requireExtensionPage(sender);
      if (!PK.lockRules.isEncryptedMode((await PK.settings.getSettings()).lock.mode)) throw new Error(t('bg_lock_reset_not_needed'));
      await PK.vault.resetVault();
      PK.badge.refreshActiveBadges();
      return PK.lock.lockStatus();
    },

    async 'lock.now'() {
      const settings = await PK.settings.getSettings();
      if (!settings.lock.enabled) throw new Error(t('bg_lock_not_enabled'));
      await PK.lock.setLocked(true);
      return PK.lock.lockStatus();
    },

    async 'webauthn.status'() {
      return PK.webauthn.webAuthnStatus();
    },

    async 'webauthn.challenge'() {
      return { challenge: await PK.webauthn.issueWebAuthnChallenge(), rpId: chrome.runtime.id };
    },

    async 'webauthn.unlock'(assertion) {
      const startCount = PK.lock.currentLockCount();
      await PK.webauthn.verifyAssertion(assertion);
      await PK.lock.unlockWithHello(assertion.prf, startCount);
      return PK.lock.lockStatus();
    },
  };
})();
