'use strict';
// 每個網站各自的設定：自動填入、自動填完按登入、永遠不問要不要儲存。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;

  PK.siteHandlers = {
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
  };
})();
