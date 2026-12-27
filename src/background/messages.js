'use strict';
// 收各畫面送來的訊息：檢查是誰送的、鎖住時能不能做，再交給對應的處理函式。
(() => {
  const PK = (globalThis.PK ??= {});
  const { browserLocale, chosenLocale, t } = PK.i18n;
  const { baseDomain, hostFromUrl, insecureFill, originFromUrl, rulePathMatches } = PK.domain;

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


  const handlers = {
    async ping() {
      return 'pong';
    },

    async 'entries.forHost'({ host, url }, sender) {
      const settings = await PK.settings.getSettings();
      host = PK.callers.callerHost(host, sender);
      // 網頁的網址：content.js 用瀏覽器填的 sender.url，網頁改不了。小視窗用它帶來的分頁網址。
      const pageUrl = PK.callers.fromExtensionPage(sender) ? String(url || '') : String((sender && sender.url) || '');
      // autoFill 是這個網站實際要不要自動填，content.js 看這個。小視窗另外要知道總開關和這個網站自己的開關。
      const siteAutoFill = !settings.noAutoFillHosts.includes(host);
      const flags = {
        autoFill: settings.autoFill && siteAutoFill,
        autoFillMaster: settings.autoFill,
        siteAutoFill,
        autoSubmit: settings.autoSubmitHosts.includes(host),
      };
      // 網頁要知道這個分頁是不是剛登入過，才分得出密碼欄要打的是登入密碼還是一次性密碼
      if (!PK.callers.fromExtensionPage(sender)) flags.lastForm = await PK.pending.lastForm(sender.tab && sender.tab.id, host);
      if (await PK.lock.isLocked()) return { entries: [], autoFillEntry: null, ...flags, locked: true };
      const pending = sender.tab ? await PK.pending.getPending(sender.tab.id) : null;
      // insecure：網頁沒加密、帳號卻是在 https 存的。這種帳號不自動填，從清單或小視窗填要先問。
      const entries = PK.entries.rankEntries(await PK.vault.loadEntries(), host).map((e) => (insecureFill(pageUrl, e.origin) ? { ...e, insecure: true } : e));
      // 兩段式登入的第二頁只有密碼欄。第一頁打的帳號有存過就填那一組，沒存過就不能拿別組帳號的密碼來填。
      // 兩頁可能在不同的子網域。在別的網站打的帳號不算，不然打完帳號就到別的網站，那個網站會不自動填
      let autoFillEntry = entries[0] || null;
      if (pending && pending.username && !pending.password && baseDomain(pending.host) === baseDomain(host)) {
        autoFillEntry = entries.find((e) => e.username === pending.username) || null;
      }
      if (autoFillEntry && autoFillEntry.insecure) autoFillEntry = null;
      // 網頁只拿填入要用的欄位。小視窗要顯示備註，照舊拿整筆。
      if (!PK.callers.fromExtensionPage(sender)) {
        return { entries: entries.map(PK.pageEntry.toPageEntry), autoFillEntry: autoFillEntry && PK.pageEntry.toPageEntry(autoFillEntry), ...flags, locked: false };
      }
      return { entries, autoFillEntry, ...flags, locked: false };
    },

    // 小視窗的「填入」和「填入頁面」。小視窗只給帳號的 id，帳密由背景程式讀。
    async 'fill.page'({ tabId, id, generatedPassword }) {
      const tab = await chrome.tabs.get(tabId);
      let what = { generatedPassword };
      if (id) {
        // 照分頁現在的網址找，小視窗開著時分頁換到別的網站就找不到
        const entry = PK.entries.rankEntries(await PK.vault.loadEntries(), hostFromUrl(tab.url || '')).find((e) => e.id === id);
        if (!entry) throw PK.callers.siteNotAllowed();
        what = { entry: PK.pageEntry.toPageEntry(entry) };
      }
      // 讀帳號的中間可能鎖上了，見 shortcut.js
      if (await PK.lock.isLocked()) throw PK.lock.lockedError();
      let result;
      try {
        result = await PK.pages.fillPage(tab, what);
      } catch (err) {
        // 擴充功能裝好之前就開著的分頁沒有 content.js，會走到這裡
        console.warn('[密碼小管家] 填入時網頁沒有回應', err); // i18n-ignore：給開發者看的
        throw new Error(t('pop_page_not_ready'));
      }
      if (!result.ok) throw new Error(result.error);
      return true;
    },

    async 'fill.claim'({ token }, sender) {
      return PK.pages.claimFill(token, sender);
    },

    // 只開關這一個網站的自動填入。關掉時一起取消這個網站的自動按登入，不然之後打開自動填入，自動按登入會跟著悄悄恢復。
    async 'autoFill.setSite'({ host, enabled }) {
      host = String(host || '').toLowerCase();
      if (!host) throw new Error(t('bg_site_required'));
      return PK.settings.updateSettings((settings) => {
        const off = settings.noAutoFillHosts.filter((h) => h !== host);
        if (!enabled) off.push(host);
        const patch = { noAutoFillHosts: off };
        if (!enabled) patch.autoSubmitHosts = settings.autoSubmitHosts.filter((h) => h !== host);
        return patch;
      });
    },

    // 管理頁「各網站」表按套用時，一次存好幾個網站。sites：[{ host, autoFill, autoSubmit }]。
    // 跟單一網站的規則一樣：自動填入關掉的網站，自動按登入一律取消。
    async 'autoFill.setSites'({ sites }) {
      return PK.settings.updateSettings((settings) => {
        const off = new Set(settings.noAutoFillHosts);
        const submit = new Set(settings.autoSubmitHosts);
        for (const s of sites || []) {
          const host = String(s.host || '').toLowerCase();
          if (!host) continue;
          if (s.autoFill) off.delete(host);
          else off.add(host);
          if (s.autoFill && s.autoSubmit) submit.add(host);
          else submit.delete(host);
        }
        return { noAutoFillHosts: [...off], autoSubmitHosts: [...submit] };
      });
    },

    async 'autoSubmit.set'({ host, enabled }) {
      host = String(host || '').toLowerCase();
      return PK.settings.updateSettings((settings) => {
        // 自動按登入接在自動填入後面，這個網站的自動填入關著就沒有東西可以按
        if (enabled && settings.noAutoFillHosts.includes(host)) throw new Error(t('bg_autofill_off_for_site'));
        const hosts = settings.autoSubmitHosts.filter((h) => h !== host);
        if (host && enabled) hosts.push(host);
        return { autoSubmitHosts: hosts };
      });
    },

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
      if (!PK.clickRules.CLICK_RULE_HOST.test(data.host)) throw new Error(t('bg_site_invalid'));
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

    async 'lock.status'() {
      return PK.lock.lockStatus();
    },

    // 改閒置分鐘數或「重開就鎖」不用再驗，反正已經是解鎖狀態才改得到
    async 'lock.settings'({ idleMinutes, onStartup }) {
      await PK.settings.updateSettings((settings) => {
        const next = { ...settings.lock };
        if (idleMinutes != null) next.idleMinutes = Math.min(Math.max(parseInt(idleMinutes, 10) || 10, 1), 720);
        if (onStartup != null) next.onStartup = !!onStartup;
        return { lock: next };
      });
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
      if (!PK.lock.isEncryptedMode((await PK.settings.getSettings()).lock.mode)) throw new Error(t('bg_lock_reset_not_needed'));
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

    async 'entries.all'() {
      const entries = await PK.vault.loadEntries();
      entries.sort((a, b) => a.host.localeCompare(b.host) || a.username.localeCompare(b.username));
      return entries;
    },

    // 網頁上的「要儲存嗎？」只能存 contentSaveSites 列的網站，origin 也用那裡記的，不收網頁給的。
    // ask 是管理頁的「新增」：已經存過就先不改，回報 exists 讓管理頁問使用者
    async 'entries.save'({ entry, id, ask }, sender) {
      let raw = entry || {};
      const fromPage = !PK.callers.fromExtensionPage(sender);
      const sites = fromPage ? await PK.callers.contentSaveSites(sender) : null;
      const host = sites ? PK.entries.normalizeInput(raw).host : null;
      if (sites) {
        const site = sites.find((s) => s.host === host);
        if (!site) throw PK.callers.siteNotAllowed();
        // 網頁只能送網站、帳號、密碼。不同來源的網頁送來的密碼不理，用背景程式記著的。
        raw = { host, username: raw.username, password: site.password || raw.password, origin: site.origin, extra: site.extra, form: site.form };
        // 暫存不見了（過期、被換掉）時，不能存成空密碼，也不能把存著的密碼換成空的
        if (!raw.password) throw PK.callers.siteNotAllowed();
      }
      if (ask && !fromPage && !id) {
        const { host: newHost, username } = PK.entries.normalizeInput(raw);
        const existing = PK.entries.findExisting(await PK.vault.loadEntries(), newHost, username);
        if (existing) return { action: 'exists', entry: existing };
      }
      const result = await PK.vault.modifyEntries((entries) => {
        // 用 id 更新時，那一筆原本也要是同一個網站的，不然網頁可以拿 id 改掉別的網站的帳號
        if (sites && id && entries.some((e) => e.id === id && e.host !== host)) throw PK.callers.siteNotAllowed();
        return PK.entries.upsert(entries, raw, id);
      });
      PK.badge.refreshActiveBadges();
      // 網頁只拿得到新增還是更新，加上網站和帳號。密碼、歷史密碼、備註不回給網頁
      if (!sites) return result;
      const { host: savedHost, origin, username } = result.entry;
      return { action: result.action, entry: { host: savedHost, origin, username } };
    },

    // 只拿掉登入時選的下拉選單和答案，帳號密碼不動
    async 'entries.removeExtra'({ id }) {
      return PK.vault.modifyEntries((entries) => {
        const entry = entries.find((e) => e.id === id);
        if (!entry || !entry.extra) return false;
        delete entry.extra;
        entry.updatedAt = Date.now();
        return true;
      });
    },

    // 在網頁上按「填錯了？」調整的結果。只能改這個網頁拿得到的帳號，只收每一欄填什麼，帳號密碼不收
    async 'entries.saveForm'({ id, form }, sender) {
      const data = PK.entryForm.normalizeForm(form);
      const host = PK.callers.callerHost(null, sender);
      await PK.vault.modifyEntries((entries) => {
        const entry = PK.entries.rankEntries(entries, host).find((e) => e.id === id);
        if (!data || !entry || insecureFill(sender.url, entry.origin)) throw PK.callers.siteNotAllowed();
        entry.form = PK.entryForm.keepUnsure(entry.form, data);
        entry.updatedAt = Date.now();
        return true;
      });
      return true;
    },

    // 不再記其中一欄，那一欄以後自己打
    async 'entries.removeField'({ id, index }) {
      return PK.vault.modifyEntries((entries) => {
        const entry = entries.find((e) => e.id === id);
        if (!entry || !entry.form) return false;
        entry.form = PK.entryForm.withoutValue(entry.form, [index]);
        entry.updatedAt = Date.now();
        return true;
      });
    },

    // 刪掉的先進回收桶，放滿保留天數（預設 30 天）之前都可以復原
    async 'entries.delete'({ id }) {
      const removed = await PK.vault.modifyVault((vault) => {
        const i = vault.entries.findIndex((e) => e.id === id);
        if (i < 0) return false;
        const [entry] = vault.entries.splice(i, 1);
        vault.trash.unshift({ ...entry, deletedAt: Date.now() });
        return true;
      });
      PK.badge.refreshActiveBadges();
      return removed;
    },

    // 管理頁勾選的幾筆一起移到回收桶，回傳移了幾筆。找不到的 id 跳過：連按兩下時第二次送的都已經不在了
    async 'entries.deleteMany'({ ids }) {
      const moved = await PK.vault.modifyVault((vault) => {
        const now = Date.now();
        let n = 0;
        for (const id of ids || []) {
          const i = vault.entries.findIndex((e) => e.id === id);
          if (i < 0) continue;
          const [entry] = vault.entries.splice(i, 1);
          vault.trash.unshift({ ...entry, deletedAt: now });
          n++;
        }
        return n;
      });
      PK.badge.refreshActiveBadges();
      return moved;
    },

    async 'entries.deleteAll'() {
      await PK.vault.modifyVault((vault) => {
        const now = Date.now();
        vault.trash.unshift(...vault.entries.map((e) => ({ ...e, deletedAt: now })));
        vault.entries.length = 0;
      });
      PK.badge.refreshActiveBadges();
      return true;
    },

    async 'trash.list'() {
      // 走 modifyVault 是為了順便把過期的清掉
      return PK.vault.modifyVault((vault) => vault.trash.slice().sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0)));
    },

    async 'trash.restore'({ id }) {
      const entry = await PK.vault.modifyVault((vault) => {
        const i = vault.trash.findIndex((x) => x.id === id);
        if (i < 0) throw new Error(t('bg_trash_not_found'));
        const item = vault.trash[i];
        if (vault.entries.some((e) => e.host === item.host && e.username === item.username)) {
          throw new Error(t('bg_restore_duplicate'));
        }
        vault.trash.splice(i, 1);
        const { deletedAt, ...restored } = item;
        vault.entries.push(restored);
        return restored;
      });
      PK.badge.refreshActiveBadges();
      return entry;
    },

    async 'trash.purge'({ id }) {
      return PK.vault.modifyVault((vault) => {
        const i = vault.trash.findIndex((t) => t.id === id);
        if (i < 0) return false;
        vault.trash.splice(i, 1);
        return true;
      });
    },

    async 'trash.purgeAll'() {
      await PK.vault.modifyVault((vault) => {
        vault.trash.length = 0;
      });
      return true;
    },

    // 批次復原：同網站已經有同一個帳號的那幾筆跳過，其他照常復原，回傳跳過哪幾筆。
    // 一筆一筆檢查，所以勾到兩筆同網站同帳號的（刪掉、新增、又刪掉）時，只會復原第一筆。
    async 'trash.restoreMany'({ ids }) {
      const result = await PK.vault.modifyVault((vault) => {
        const out = { restored: 0, skipped: [] };
        for (const id of ids || []) {
          const i = vault.trash.findIndex((t) => t.id === id);
          if (i < 0) continue;
          const t = vault.trash[i];
          if (vault.entries.some((e) => e.host === t.host && e.username === t.username)) {
            out.skipped.push({ host: t.host, username: t.username, form: t.form });
            continue;
          }
          vault.trash.splice(i, 1);
          const { deletedAt, ...restored } = t;
          vault.entries.push(restored);
          out.restored++;
        }
        return out;
      });
      PK.badge.refreshActiveBadges();
      return result;
    },

    async 'trash.purgeMany'({ ids }) {
      const wanted = new Set(ids || []);
      return PK.vault.modifyVault((vault) => {
        const before = vault.trash.length;
        vault.trash = vault.trash.filter((t) => !wanted.has(t.id));
        return before - vault.trash.length;
      });
    },

    // 改保留天數。改短的話，已經放超過新天數的會在這次寫入時一起清掉，回傳清掉幾筆。
    // 管理頁會先列出會被清掉的讓使用者確認，這裡不再問。
    async 'trash.setDays'({ days }) {
      const n = parseInt(days, 10);
      if (!(n >= 1 && n <= 365)) throw new Error(t('bg_trash_days_range'));
      const cutoff = Date.now() - n * PK.vault.DAY_MS;
      const expired = (await PK.vault.loadVault()).trash.filter((x) => (x.deletedAt || 0) <= cutoff).length;
      await PK.settings.setSettings({ trashDays: n });
      await PK.vault.modifyVault(() => {});
      return { days: n, purged: expired };
    },

    async 'entries.touch'({ id }) {
      await PK.vault.touchEntry(id);
      return true;
    },

    // rows: [{ url, username, password, note }]，管理頁從 CSV 讀出來的。
    // Firefox 匯出的檔案有時間，會多帶 createdAt、lastUsedAt、passwordChangedAt（毫秒）。
    async 'entries.import'({ rows }) {
      const stats = await PK.entries.importEntries(rows);
      PK.badge.refreshActiveBadges();
      return stats;
    },

    // options 有給就用給的（popup 會順便存起來），沒給就用設定裡存的。
    // content.js 只能用存好的設定，不然網頁可以把設定偷改成很短的密碼。
    // limits 是 content.js 讀到的網站限制，只影響這一次，也不會存起來。
    async 'password.generate'({ options, save, limits }, sender) {
      const own = PK.callers.fromExtensionPage(sender);
      const result = PK.generator.generatePassword((own && options) || (await PK.settings.getSettings()).generator, own ? undefined : limits);
      if (own && save && options) await PK.settings.setSettings({ generator: result.options });
      // 網頁上的「產生強密碼」一叫就會填進欄位，算用到了，記進產生紀錄。網站用 content.js 所在的網址算。
      // 鎖著時讀寫不了紀錄，這次就不記
      if (!own && !(await PK.lock.isLocked())) await PK.generator.noteGenerated(result.password, PK.callers.callerHost('', sender));
      return result;
    },

    // 小視窗按了「複製」或「填入頁面」，把那組記進產生紀錄
    async 'generated.note'({ password, host }) {
      await PK.generator.noteGenerated(String(password || ''), String(host || ''));
      return true;
    },

    async 'breach.check'() {
      return PK.breach.checkBreaches();
    },

    async 'generated.list'() {
      return PK.generator.listGenerated();
    },

    // id 沒給就全部清掉
    async 'generated.delete'({ id }) {
      return PK.generator.deleteGenerated(id ? String(id) : '');
    },

    async 'backup.export'({ password, ids }) {
      return PK.backup.exportBackup(password, ids);
    },

    async 'backup.import'({ password, content }) {
      return PK.backup.importBackup(password, content);
    },

    async 'backup.status'() {
      return PK.backup.backupStatus();
    },

    // url 是管理頁組好內容後做的 blob 網址，kind 是 manual / csv / selected
    async 'backup.download'({ url, filename, kind, count }) {
      return PK.backupFiles.downloadBackup({ url, filename, kind, count });
    },

    // 單筆刪紀錄前，管理頁先問這個，看要問「要不要一起刪檔案」還是提醒使用者自己去刪
    async 'backupLog.fileStatus'({ id }) {
      const item = (await PK.backupFiles.getBackupLog()).find((x) => x.id === id);
      if (!item) throw new Error(t('bg_log_not_found'));
      const status = await PK.backupFiles.backupFileStatus(item);
      return { status, reason: PK.backupFiles.fileReason(status) };
    },

    async 'backupLog.delete'({ ids, deleteFiles }) {
      return PK.backupFiles.deleteBackupLog(ids, !!deleteFiles);
    },

    async 'autoBackup.get'() {
      return PK.autoBackup.autoBackupInfo();
    },

    async 'autoBackup.set'(data) {
      return PK.autoBackup.setAutoBackup(data);
    },

    async 'autoBackup.runNow'() {
      return PK.autoBackup.runAutoBackup(true);
    },

    async 'settings.get'() {
      return PK.settings.getSettings();
    },

    // 管理頁右上角的語言選單。auto 是跟著瀏覽器，browserLocale 是瀏覽器挑的那一種。
    async 'language.get'() {
      return { language: (await chosenLocale()) || 'auto', browserLocale: browserLocale() };
    },

    // 鎖住時也能換：語言只是怎麼顯示，看不懂驗證畫面的人也要能換回看得懂的語言
    async 'language.set'({ language }) {
      await PK.display.setLanguage(language);
      return { language };
    },

    // 管理頁左側欄的色系選單。system 是跟著系統，存的時候拿掉 uiTheme。
    // 鎖住時也能換，理由跟語言一樣。
    async 'theme.set'({ theme }) {
      await PK.display.setTheme(theme);
      return { theme };
    },

    // 網頁裡的 content.js 拿管理頁選的語言和色系。沒指定語言時 messages 是 null，照瀏覽器的語言。
    // 直接讀 storage，不用背景程式自己記的：剛換語言時，背景程式可能還在載入翻譯
    async 'display.current'() {
      const locale = await chosenLocale();
      const { uiTheme } = await chrome.storage.local.get('uiTheme');
      return { locale, messages: locale && locale !== browserLocale() ? await PK.locale.localeMessages(locale) : null, theme: uiTheme };
    },

    async 'clipboard.copied'({ text }) {
      return PK.clipboard.noteCopied(text);
    },

    async 'settings.set'({ patch }) {
      return PK.settings.setSettings(allowedSettingsPatch(patch));
    },

    // 小視窗和管理頁問有沒有新版。版本號不是秘密，鎖住時也能問。
    async 'update.status'() {
      return PK.update.updateStatus();
    },

    // 管理頁的「立即檢查」。開發版也能按，只是不會自動檢查。
    async 'update.check'() {
      await PK.update.checkUpdate();
      return PK.update.updateStatus();
    },

    // 打開自動檢查時馬上看一次，不用等到明天
    async 'update.setAuto'({ enabled }) {
      await PK.settings.setSettings({ updateCheck: !!enabled });
      if (enabled) await PK.update.updateTick();
      return PK.update.updateStatus();
    },

    // 下載的網址用背景程式自己存的，畫面傳來的網址不收
    async 'update.download'() {
      const { latest } = await PK.update.updateStatus();
      if (!latest || !latest.zipUrl) throw new Error(t('bg_update_no_download'));
      return chrome.downloads.download({ url: latest.zipUrl });
    },

    // 設定裡有別的網站和備份檔的路徑，網頁只拿得到 true
    async 'neverSave.add'({ host }, sender) {
      host = String(host || '').toLowerCase();
      const fromPage = !PK.callers.fromExtensionPage(sender);
      if (fromPage && !(await PK.callers.contentSaveSites(sender)).some((s) => s.host === host)) throw PK.callers.siteNotAllowed();
      const settings = await PK.settings.updateSettings(({ neverSave }) => ({ neverSave: host && !neverSave.includes(host) ? [...neverSave, host] : neverSave }));
      return fromPage ? true : settings;
    },

    async 'neverSave.remove'({ host }) {
      return PK.settings.updateSettings((settings) => ({ neverSave: settings.neverSave.filter((h) => h !== host) }));
    },

    // 之後存檔只認這裡記下的網站，所以 host、origin 用 content.js 所在的網址算
    async 'pending.set'(data, sender) {
      if (!sender.tab) return null;
      const merged = await PK.pending.setPending(sender.tab.id, {
        host: PK.callers.callerHost(data.host, sender),
        origin: PK.callers.fromExtensionPage(sender) ? data.origin : originFromUrl(sender.url),
        username: data.username,
        password: data.password,
        submitUrl: data.submitUrl,
        signup: data.signup === true,
        form: data.form,
        boxes: Number.isInteger(data.boxes) ? data.boxes : null,
        afterLogin: data.afterLogin === true,
        extra: PK.entries.normalizeExtra(data.extra),
        fields: PK.entryForm.normalizeForm(data.fields),
      });
      // 合併後的帳密不回給呼叫的網頁，同來源的 iframe 也不行
      return !!merged;
    },

    async 'pending.get'(_, sender) {
      if (!sender.tab) return { pending: null, mode: null };
      if (!PK.callers.fromTopFrame(sender)) return { pending: null, mode: null };
      return PK.pending.pendingDecision(sender.tab.id, originFromUrl(sender.url));
    },

    // 在 iframe 裡登入完，叫最外層的網頁來問要不要儲存。只有剛登入的那個 iframe 叫得動。
    // iframe 不能直接用 postMessage 叫最外層：網頁自己也發得出一樣的訊息，最外層分不出來
    async 'pending.ready'(_, sender) {
      if (!sender.tab) return false;
      const pending = await PK.pending.getPending(sender.tab.id);
      if (!pending || pending.origin !== originFromUrl(sender.url)) return false;
      chrome.tabs.sendMessage(sender.tab.id, { type: 'askToSave' }, { frameId: 0 }).catch(() => {
        // 分頁可能已經跳頁或關掉，不用理
      });
      return true;
    },

    // 登入框可能在 iframe 裡，在 iframe 裡點「忘記密碼」也要丟得掉，所以給了 page 時 iframe 也收。
    // 但不管是不是最上層，都要跟暫存同一個來源，不然別的網站可以一個一個猜登入頁的路徑。
    // 註冊、改密碼送出的不丟。註冊成功的網頁上常常另外有登入框，看起來跟登入失敗被退回來一樣。
    // 兩段式登入的第二步沒有帳號欄，content.js 會帶 keepUsername。帳號也丟掉的話，使用者回來打對密碼，存到的就沒有帳號。
    // forms 是那一頁看得到的登入框。登入失敗頁的網址常常跟登入頁不一樣，要靠登入框認。
    async 'pending.clear'({ page, forms, boxes, keepUsername }, sender) {
      if (!sender.tab) return true;
      if (page == null) return PK.callers.fromTopFrame(sender) ? PK.pending.finishPendingIf(sender.tab.id, () => true) : false;
      const askerOrigin = originFromUrl(sender.url);
      const sameForm = (p) => !!p.form && Array.isArray(forms) && forms.includes(p.form);
      // 回到同一頁但登入框變少了，是登入成功，見 content.js 的 boxCount()
      const stillThere = (p) => p.submitUrl === page && !(boxes < p.boxes);
      const fromHere = (p) => !p.signup && (stillThere(p) || sameForm(p)) && !!askerOrigin && askerOrigin === p.origin;
      return PK.pending.clearPendingIf(sender.tab.id, fromHere, keepUsername === true);
    },

  };

  // 「改設定」只收管理頁會改的四個欄位。整包照收的話，網頁以外的程式送 { lock: ... } 就能關掉工具鎖定。
  // 有一個欄位不合格就整個丟錯，不存任何東西。
  function allowedSettingsPatch(patch) {
    const reject = (key) => new Error(t('bg_setting_not_allowed', key));
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw reject('patch');
    const allowed = ['autoFill', 'backupReminderDays', 'clipboardClearSeconds', 'healthIgnoreHttp'];
    const clean = {};
    for (const [key, value] of Object.entries(patch)) {
      if (!allowed.includes(key) || !PK.settings.SETTING_CHECKS[key](value)) throw reject(key);
      clean[key] = key === 'healthIgnoreHttp' ? [...new Set(value)] : value;
    }
    return clean;
  }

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
