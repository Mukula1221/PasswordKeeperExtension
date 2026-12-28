'use strict';
// 自動點選的訊息：規則的新增、修改、排順序，和網頁要點之前先問能不能點。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { baseDomain, isHostName, rulePathMatches } = PK.domain;

  PK.clickRuleHandlers = {
    // content.js 拿這個網站啟用中的規則。小視窗多帶 url，要知道這一頁有幾條。
    async 'clickRules.forHost'({ host, url }, sender) {
      if (await PK.lock.isLocked()) return { rules: [], pageCount: 0, locked: true };
      host = PK.callers.callerHost(host, sender);
      const rules = (await PK.settings.getSettings()).clickRules.filter((r) => r.enabled && r.host === host);
      return { rules, pageCount: url ? rules.filter((r) => rulePathMatches(r.path, url)).length : 0, locked: false };
    },

    // 同一頁重選同一顆按鈕算改設定，不會多一條
    async 'clickRules.save'({ rule }, sender) {
      const raw = rule || {};
      const data = PK.clickRules.normalizeClickRule({ ...raw, host: PK.callers.callerHost(raw.host, sender) });
      await PK.clickRules.updateClickRules(({ clickRules }) => {
        const rules = clickRules.slice();
        const i = rules.findIndex((r) => PK.clickRules.sameClickRule(r, data));
        if (i >= 0) rules[i] = { ...rules[i], ...data, enabled: true };
        else rules.push({ id: crypto.randomUUID(), enabled: true, createdAt: Date.now(), ...data });
        return { clickRules: rules };
      });
      // 管理頁可能開在別的分頁，通知它重畫。host 讓它把新規則那個網站展開。
      chrome.runtime.sendMessage({ type: 'clickRulesChanged', host: data.host }).catch(() => {
        // 沒有頁面開著就會失敗，不用理
      });
      return true;
    },

    // 管理頁手動新增。跟在網頁上重選按鈕不一樣，相同的規則要報錯，手動填的內容不該悄悄蓋掉舊設定。
    async 'clickRules.add'({ rule }) {
      const raw = rule || {};
      const data = PK.clickRules.normalizeClickRule({ ...raw, text: PK.clickRules.cleanRuleText(raw.text) });
      if (!isHostName(data.host)) throw new Error(t('bg_site_invalid'));
      if (raw.intervalSec !== undefined) PK.clickRules.requireClickSeconds(raw.intervalSec, 1, t('bg_label_interval'));
      return PK.clickRules.updateClickRules(({ clickRules }) => {
        if (clickRules.some((r) => PK.clickRules.sameClickRule(r, data))) throw new Error(t('bg_duplicate_click_rule'));
        return { clickRules: [...clickRules, { id: crypto.randomUUID(), enabled: true, createdAt: Date.now(), ...data }] };
      });
    },

    async 'clickRules.update'({ id, patch }) {
      return PK.clickRules.updateClickRules(({ clickRules }) => ({
        clickRules: clickRules.map((r) => {
          if (r.id !== id) return r;
          const next = PK.clickRules.patchClickRule(r, patch);
          if (clickRules.some((other) => other.id !== id && PK.clickRules.sameClickRule(other, next))) throw new Error(t('bg_duplicate_click_rule'));
          return next;
        }),
      }));
    },

    async 'clickRules.delete'({ id }) {
      return PK.clickRules.updateClickRules(({ clickRules }) => ({ clickRules: clickRules.filter((r) => r.id !== id) }));
    },

    // ids 是這個網站所有規則排好的順序。別的網站的規則留在原位。
    async 'clickRules.reorder'({ host, ids }) {
      return PK.clickRules.updateClickRules(({ clickRules }) => {
        const own = clickRules.filter((r) => r.host === host);
        const queue = (ids || []).map((id) => own.find((r) => r.id === id));
        // 管理頁開著時，規則可能在別的分頁新增或刪掉了。對不上就不動，不然規則會不見。
        if (queue.length !== own.length || new Set(queue).size !== own.length || queue.includes(undefined)) {
          throw new Error(t('bg_rules_changed'));
        }
        return { clickRules: clickRules.map((r) => (r.host === host ? queue.shift() : r)) };
      });
    },

    // 間隔預設值和登出後暫停，沒帶到的不動
    async 'clickRules.timing'({ clickIntervalSec, logoutPauseSec }) {
      const patch = {};
      if (clickIntervalSec !== undefined) patch.clickIntervalSec = PK.clickRules.requireClickSeconds(clickIntervalSec, 1, t('bg_label_interval'));
      if (logoutPauseSec !== undefined) patch.logoutPauseSec = PK.clickRules.requireClickSeconds(logoutPauseSec, 0, t('bg_label_pause'));
      return PK.clickRules.updateClickRules(() => patch);
    },

    // content.js 每次要自動點之前先問這個。通過就記一筆，所以問一次就算點一次。
    // peek 只看現在能不能點，不記。ruleId 是哪條規則，用它自己的間隔；沒帶（自動填完按登入）或沒填就用共用的預設值。
    async 'clickRules.claim'({ key, host, ruleId, peek }, sender) {
      if (!sender.tab) return { allowed: false, reason: 'no-tab' };
      host = PK.callers.callerHost(host, sender);
      if (await PK.lock.isLocked()) return { allowed: false, reason: 'locked' };
      const settings = await PK.settings.getSettings();
      const rule = ruleId && settings.clickRules.find((r) => r.id === ruleId);
      const intervalMs = ((rule && rule.intervalSec) || settings.clickIntervalSec) * 1000;
      const pauseMs = settings.logoutPauseSec * 1000;
      const logoutKey = 'logout:' + baseDomain(host);
      return PK.clickRules.updateClickGuard((map) => {
        const guard = PK.clickRules.tabClickGuard(map, sender.tab.id);
        const now = Date.now();
        if (guard[logoutKey] && now - guard[logoutKey] < pauseMs) return { allowed: false, reason: 'logout' };
        if (guard[key] && now - guard[key] < intervalMs) return { allowed: false, reason: 'cooldown' };
        if (!peek) guard[key] = now;
        return { allowed: true };
      });
    },

    // 使用者按了登出。用主網域記，因為單一驗證的網址常常跟系統不同，但主網域相同。
    async 'clickRules.pause'({ host }, sender) {
      if (!sender.tab) return false;
      host = PK.callers.callerHost(host, sender);
      await PK.clickRules.updateClickGuard((map) => {
        PK.clickRules.tabClickGuard(map, sender.tab.id)['logout:' + baseDomain(host)] = Date.now();
      });
      return true;
    },

    // 選取模式是每個 frame 各跑各的，其中一個選好或按 Esc，其他 frame 也要收掉
    async 'clickRules.pickDone'(_, sender) {
      if (!sender.tab) return false;
      chrome.tabs.sendMessage(sender.tab.id, { type: 'pickStop' }).catch(() => {
        // 分頁可能已經跳頁或關掉，不用理
      });
      return true;
    },
  };
})();
