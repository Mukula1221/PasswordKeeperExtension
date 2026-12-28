'use strict';
// 完整備份裡帳號以外的東西：設定、回收桶、最近產生的密碼、介面語言和色系。匯出時收集，匯入時檢查過再放回去。
// 工具鎖定、自動備份、備份紀錄跟這台電腦綁在一起，不帶。
(() => {
  const PK = (globalThis.PK ??= {});
  const { hostFromUrl } = PK.domain;

  // 1.23 以前的備份檔就有這三項，放在最外層。位置不能改，舊版才讀得到
  const TOP_LEVEL = ['neverSave', 'generator', 'clickRules'];

  // 兩邊合起來的網站清單，其他只有一個值的換成檔案裡的
  const HOST_LISTS = ['autoSubmitHosts', 'noAutoFillHosts', 'neverSave'];
  const SINGLE = ['autoFill', 'updateCheck', 'backupReminderDays', 'trashDays', 'clickIntervalSec', 'logoutPauseSec', 'clipboardClearSeconds'];

  // vault 是解密後的，settings 是 getSettings() 拿到的
  async function collectExtras(vault, settings) {
    const pick = (keys) => Object.fromEntries(keys.map((k) => [k, settings[k]]));
    return {
      ...pick(TOP_LEVEL),
      settings: { ...pick(PK.settings.BACKUP_SETTING_KEYS.filter((k) => !TOP_LEVEL.includes(k))), ...(await PK.display.displayChoice()) },
      trash: vault.trash,
      generated: vault.meta.generated || [],
    };
  }

  // 給自動備份看設定有沒有變。都是預設值時是空的，更新到新版時才不會每個人都多存一份
  function changedSettings({ neverSave, generator, settings }) {
    const defaults = { ...PK.settings.DEFAULT_SETTINGS, language: 'auto', theme: 'system' };
    const changed = Object.entries({ neverSave, generator, ...settings }).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(defaults[k]));
    return changed.length ? JSON.stringify(changed) : '';
  }

  const listOf = (value) => (Array.isArray(value) ? value : []);
  const union = (mine, theirs) => [...new Set([...mine, ...theirs])];
  const isHost = (value) => typeof value === 'string' && value !== '' && hostFromUrl('https://' + value) === value;

  // 格式對的才拿，檔案可能是別人給的
  function singleValues(theirs) {
    return Object.fromEntries(SINGLE.filter((k) => PK.settings.SETTING_CHECKS[k](theirs[k])).map((k) => [k, theirs[k]]));
  }

  function generatorFrom(raw) {
    const keys = Object.keys(PK.settings.DEFAULT_SETTINGS.generator);
    return raw && typeof raw === 'object' ? Object.fromEntries(keys.filter((k) => k in raw).map((k) => [k, raw[k]])) : {};
  }

  // 從完整備份還原全部的東西。只會新增和修改，不會刪掉這台原有的。
  async function restoreAll(body) {
    const theirs = body.settings;
    const values = singleValues(theirs);
    // 天數改短會清掉這台回收桶裡的帳號。在管理頁改的話會先列出來讓人確認，匯入不能跳過那一步
    const cutoff = Date.now() - values.trashDays * PK.limits.DAY_MS;
    if ((await PK.vault.loadVault()).trash.some((x) => (x.deletedAt || 0) <= cutoff)) delete values.trashDays;
    // 剪貼簿的權限要使用者自己在管理頁選的時候才要得到，沒有權限就算打開了也不會清
    const clipboardOff = !!values.clipboardClearSeconds && !(await PK.clipboard.permitted());
    if (clipboardOff) delete values.clipboardClearSeconds;

    // 設定要比回收桶先放：保留天數先換好，檔案裡放得比較久的才不會一放進來就過期
    let clickRules = 0;
    await PK.settings.updateSettings((settings) => {
      const merged = PK.clickRules.mergeClickRules(settings.clickRules, listOf(body.clickRules));
      clickRules = merged.added;
      const lists = { ...theirs, neverSave: body.neverSave };
      return {
        ...values,
        ...Object.fromEntries(HOST_LISTS.map((k) => [k, union(settings[k], listOf(lists[k]).filter(isHost))])),
        generator: generatorFrom(body.generator),
        clickRules: merged.rules,
      };
    });

    // 檔案裡的帳號編號對到這台哪一筆
    const ids = new Map();
    const stats = await PK.vault.modifyVault((vault) => {
      PK.entries.mergeTrash(vault.trash, listOf(body.trash));
      vault.meta.generated = PK.generator.mergeGenerated(vault.meta.generated, listOf(body.generated));
      return PK.entries.mergeRows(vault.entries, listOf(body.entries), { restoring: true, ids });
    });
    const ignored = listOf(theirs.healthIgnoreHttp).map((id) => ids.get(id)).filter(Boolean);
    if (ignored.length) await PK.settings.updateSettings((settings) => ({ healthIgnoreHttp: union(settings.healthIgnoreHttp, ignored) }));

    if (PK.display.isTheme(theirs.theme)) await PK.display.setTheme(theirs.theme);
    if (PK.display.isLanguage(theirs.language)) await PK.display.setLanguage(theirs.language);
    return { ...stats, clickRules, settings: true, clipboardOff };
  }

  PK.backupExtras = { changedSettings, collectExtras, restoreAll };
})();
