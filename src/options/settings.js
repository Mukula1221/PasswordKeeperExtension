'use strict';
// 「設定」分頁的一般設定：自動填入總開關、不問儲存的網站、清除剪貼簿、備份提醒、全部刪除。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t, tn } = PK.i18n;
  const { $, el } = PK.page;
  const { DAYS_MAX } = PK.limits;
  const { sendOrToast, toast } = PK.parts;
  const state = PK.optionsState;

  function renderSettings() {
    $('autoFill').checked = !!state.settings.autoFill;
    $('clipClear').value = String(state.settings.clipboardClearSeconds || 0);
    $('reminderDays').value = state.settings.backupReminderDays == null ? 30 : state.settings.backupReminderDays;
    const box = $('never');
    box.textContent = '';
    $('neverEmpty').hidden = state.settings.neverSave.length > 0;
    for (const host of state.settings.neverSave) {
      const chip = el('span', 'chip', host);
      const x = el('button', null, '✕');
      x.title = t('opt_remove');
      x.addEventListener('click', async () => {
        const res = await sendOrToast({ type: 'neverSave.remove', host }, (reason) => t('opt_remove_failed', reason));
        if (!res.ok) return;
        state.settings = res.data;
        renderSettings();
      });
      chip.appendChild(x);
      box.appendChild(chip);
    }
    PK.siteTable.renderSites();
    PK.ruleEditor.renderClickRules();
    PK.lockTab.renderLock();
  }

  $('reminderDays').addEventListener('change', async (e) => {
    const days = Math.max(0, Math.min(DAYS_MAX, parseInt(e.target.value, 10) || 0));
    e.target.value = days;
    const res = await sendOrToast({ type: 'settings.set', patch: { backupReminderDays: days } }, (reason) => t('opt_setting_failed', reason));
    if (!res.ok) return;
    state.settings = res.data;
    PK.backupTab.renderBackup();
  });

  $('autoFill').addEventListener('change', async (e) => {
    const res = await sendOrToast({ type: 'settings.set', patch: { autoFill: e.target.checked } }, (reason) => t('opt_setting_failed', reason));
    if (!res.ok) return;
    state.settings = res.data;
    PK.siteTable.renderSites();
    PK.ruleEditor.renderClickRules();
  });

  // 複製密碼後自動清除剪貼簿。剪貼簿的權限是選用的，選了秒數才跟瀏覽器要。
  // 要權限必須在使用者操作的當下叫，Firefox 中間先 await 別的東西就會被拒絕，所以 permissions.request 擺第一個。
  $('clipClear').addEventListener('change', (e) => {
    const seconds = Number(e.target.value);
    const save = async (value) => {
      const res = await sendOrToast({ type: 'settings.set', patch: { clipboardClearSeconds: value } }, (reason) => t('opt_setting_failed', reason));
      if (!res.ok) return;
      state.settings = res.data;
      $('clipClear').value = String(state.settings.clipboardClearSeconds || 0);
    };
    if (!seconds) {
      save(0);
      return;
    }
    chrome.permissions.request({ permissions: PK.platform.clipboardPermissions() }).then(
      (granted) => {
        if (granted) return save(seconds);
        toast(t('opt_clip_denied'));
        return save(0);
      },
      (err) => {
        $('clipClear').value = String(state.settings.clipboardClearSeconds || 0);
        toast(t('opt_setting_failed', err.message));
      }
    );
  });

  $('deleteAll').addEventListener('click', async () => {
    if (!state.entries.length) {
      toast(t('opt_no_passwords'));
      return;
    }
    if (!confirm(tn('opt_confirm_delete_all', state.entries.length, PK.trashTab.currentTrashDays()))) return;
    const res = await sendOrToast({ type: 'entries.deleteAll' }, (reason) => t('opt_delete_failed', reason));
    if (!res.ok) return;
    toast(t('opt_all_moved_to_trash'));
    await PK.options.load();
  });

  PK.settingsTab = { renderSettings };
})();
