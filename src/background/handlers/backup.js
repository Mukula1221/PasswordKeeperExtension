'use strict';
// 備份的訊息：匯出、匯入、備份紀錄、自動備份。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;

  PK.backupHandlers = {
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
  };
})();
