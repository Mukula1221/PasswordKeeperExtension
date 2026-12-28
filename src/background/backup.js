'use strict';
// 加密備份檔的格式、匯出和匯入。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { openSealed, openWrappedKey, sealToPublicKey, unwrapWithPassword, wrapWithPassword } = PK.crypto;
  const { BACKUP_PASSWORD_MIN } = PK.limits;

  // 兩種格式，都要有備份密碼才打得開，跟平常存在瀏覽器裡那份的保護等級不一樣。
  // version 1（手動匯出、挑幾筆匯出）：{ format, version, kdf: { salt, iterations }, iv, data }，金鑰從備份密碼推出來。
  // version 2（自動備份、立即備份）：{ format, version, wrappedKey, payload }，用公鑰加密，見 crypto.js 的 createBackupKeyPair。
  // version 2 的密文刻意不放最外層：1.14 以前的版本讀到會說「不是備份檔」，不會說「密碼錯誤」讓人以為忘了密碼。

  const BACKUP_FORMAT = 'pk-backup';

  const BACKUP_VERSION_MAX = 2;

  const BACKUP_ITERATIONS = 600000;

  // 檔案可能是別人給的，疊代次數寫得太大會一直算不完。這個上限大約算 10 秒
  const ITERATIONS_MAX = 10000000;

  // extras 是帳號以外的東西，見 backup-extras.js。挑幾筆給同事的不帶
  function backupBody(entries, extras) {
    return { entries, neverSave: [], ...extras, exportedAt: Date.now() };
  }

  // ids 有給就是「挑幾筆匯出給同事」：只放勾選的那幾筆，設定不帶
  async function exportBackup(password, ids) {
    if (String(password || '').length < BACKUP_PASSWORD_MIN) throw new Error(t('bg_backup_password_too_short'));
    const vault = await PK.vault.loadVault();
    let { entries } = vault;
    let extras = {};
    if (Array.isArray(ids)) {
      const wanted = new Set(ids);
      entries = entries.filter((e) => wanted.has(e.id));
      if (!entries.length) throw new Error(t('bg_none_selected'));
    } else {
      extras = await PK.backupExtras.collectExtras(vault, await PK.settings.getSettings());
    }
    const file = { format: BACKUP_FORMAT, version: 1, ...(await wrapWithPassword(password, JSON.stringify(backupBody(entries, extras)), BACKUP_ITERATIONS)) };
    return { content: JSON.stringify(file, null, 2), count: entries.length };
  }

  // 自動備份用公鑰加密，不需要備份密碼。私鑰用備份密碼加密過，每個檔案都放一份，換電腦也能還原。
  async function exportAutoBackup(backupKey, entries, extras) {
    const file = {
      format: BACKUP_FORMAT,
      version: 2,
      wrappedKey: backupKey.wrappedKey,
      payload: await sealToPublicKey(backupKey.publicKey, JSON.stringify(backupBody(entries, extras))),
    };
    return { content: JSON.stringify(file, null, 2), count: entries.length };
  }

  function iterationsOk(kdf) {
    return kdf.iterations == null || (kdf.iterations > 0 && kdf.iterations <= ITERATIONS_MAX);
  }

  function isBackupFile(file) {
    if (!file || file.format !== BACKUP_FORMAT) return false;
    if (file.version > BACKUP_VERSION_MAX) return true;
    if (file.version === 2) {
      const w = file.wrappedKey;
      const p = file.payload;
      return !!(w && w.kdf && w.kdf.salt && iterationsOk(w.kdf) && w.iv && w.data && p && p.ephemeralPublicKey && p.salt && p.iv && p.data);
    }
    return !!(file.kdf && file.kdf.salt && iterationsOk(file.kdf) && file.iv && file.data);
  }

  async function decryptBackup(password, file) {
    if (file.version === 2) return openSealed(await openWrappedKey(password, file.wrappedKey), file.payload);
    return unwrapWithPassword(password, { ...file, kdf: { ...file.kdf, iterations: file.kdf.iterations || BACKUP_ITERATIONS } });
  }

  async function importBackup(password, content) {
    let file;
    try {
      file = JSON.parse(String(content || ''));
    } catch {
      throw new Error(t('bg_not_backup_file'));
    }
    if (!isBackupFile(file)) throw new Error(t('bg_not_backup_file'));
    if (file.version > BACKUP_VERSION_MAX) throw new Error(t('bg_backup_too_new'));
    let body;
    try {
      body = JSON.parse(await decryptBackup(String(password || ''), file));
    } catch {
      // AES-GCM 密碼不對會直接解不開，分不出是密碼錯還是檔案壞
      throw new Error(t('bg_wrong_password_or_damaged'));
    }
    const stats = hasSettings(body) ? await PK.backupExtras.restoreAll(body) : await importWithoutSettings(body);
    PK.badge.refreshActiveBadges();
    return stats;
  }

  const hasSettings = ({ settings }) => !!settings && typeof settings === 'object' && !Array.isArray(settings);

  // 1.23 以前做的檔案，和挑幾筆給同事的檔案
  async function importWithoutSettings(body) {
    const stats = await PK.entries.importEntries(Array.isArray(body.entries) ? body.entries : []);
    const neverSave = Array.isArray(body.neverSave) ? body.neverSave.filter((host) => typeof host === 'string') : [];
    if (neverSave.length) {
      await PK.settings.updateSettings((settings) => ({ neverSave: Array.from(new Set([...settings.neverSave, ...neverSave])) }));
    }
    stats.clickRules = await PK.clickRules.importClickRules(Array.isArray(body.clickRules) ? body.clickRules : []);
    return stats;
  }

  // 還沒備份過的話，從第一筆密碼建立的時間開始算天數，這樣剛開始用的前幾十天不會一直被提醒。
  async function backupStatus() {
    const settings = await PK.settings.getSettings();
    const vault = await PK.vault.loadVault();
    const entries = vault.entries;
    const latestChange = entries.reduce((m, e) => Math.max(m, e.updatedAt || 0, e.createdAt || 0), 0);
    const firstCreated = entries.reduce((m, e) => Math.min(m, e.createdAt || Date.now()), Date.now());
    const baseline = settings.lastBackupAt || firstCreated;
    const days = Math.floor((Date.now() - baseline) / PK.limits.DAY_MS);
    const due =
      entries.length > 0 &&
      settings.backupReminderDays > 0 &&
      days >= settings.backupReminderDays &&
      (!settings.lastBackupAt || latestChange > settings.lastBackupAt);
    return {
      lastBackupAt: settings.lastBackupAt,
      days,
      due,
      reminderDays: settings.backupReminderDays,
      count: entries.length,
      autoBackup: PK.autoBackup.autoBackupView(settings.autoBackup, !!(await PK.autoBackup.getAutoBackupKey())),
      log: await PK.backupFiles.getBackupLog(),
    };
  }

  PK.backup = { BACKUP_ITERATIONS, backupStatus, decryptBackup, exportAutoBackup, exportBackup, importBackup };
})();
