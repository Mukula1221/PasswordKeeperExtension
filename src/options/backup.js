'use strict';
// 「備份」分頁最上面的狀態和自動備份的設定。
(() => {
  const PK = (globalThis.PK ??= {});
  const { formatLang, t, tn } = PK.i18n;
  const { $ } = PK.page;
  const { fmtDate, fmtShort, send, toast } = PK.parts;
  const { askPassword } = PK.dialogs;

  async function renderBackup() {
    const res = await send({ type: 'backup.status' });
    if (!res.ok) {
      $('backupHero').className = 'hero warn';
      $('backupHeroTitle').textContent = t('opt_backup_status_failed', res.error);
      $('backupHeroSub').textContent = '';
      return;
    }
    const s = res.data;
    renderBackupHero(s);
    renderAutoBackup(s.autoBackup || {});
    PK.backupLogTable.renderLog(s.log || []);
  }

  // 最上面的狀態卡片：上次備份多久前、之後有沒有改過密碼、下次自動備份。
  // 黃色的判斷跟小視窗的備份提醒一樣：沒備份過，或超過提醒天數之後又改過密碼。
  function renderBackupHero(s) {
    const ab = s.autoBackup || {};
    let kind = '';
    let title = t('opt_backup_hero_empty');
    let sub = t('opt_backup_hero_empty_sub');
    if (s.count && !s.lastBackupAt) {
      kind = 'warn';
      title = t('opt_backup_status_never');
      sub = t('opt_backup_hero_never_sub');
    } else if (s.count) {
      kind = s.due ? 'warn' : 'ok';
      title = s.days ? tn('opt_backup_hero_days', s.days) : t('opt_backup_hero_today');
      const last = fmtDate(s.lastBackupAt);
      if (s.due) sub = t('opt_backup_hero_sub_due', last);
      else sub = ab.enabled ? t('opt_backup_hero_sub_auto', last) : t('opt_backup_hero_sub_manual', last);
    }
    $('backupHero').className = kind ? 'hero ' + kind : 'hero';
    $('backupHeroTitle').textContent = title;
    $('backupHeroSub').textContent = sub;
    $('backupStatCount').textContent = String(s.count || 0);
    $('backupStatNext').textContent = ab.enabled && ab.nextAt ? fmtShort(ab.nextAt) : t('opt_backup_stat_off');
  }

  const WEEKDAY_SHORT = [t('opt_wd_sun'), t('opt_wd_mon'), t('opt_wd_tue'), t('opt_wd_wed'), t('opt_wd_thu'), t('opt_wd_fri'), t('opt_wd_sat')];

  // 選每週的時候要對得起來是星期幾，所以下次備份時間多帶星期
  function fmtWithWeekday(ts) {
    const d = new Date(ts);
    const time = d.toLocaleTimeString(formatLang(), { hour: '2-digit', minute: '2-digit' });
    return t('opt_date_weekday_time', d.toLocaleDateString(formatLang()), WEEKDAY_SHORT[d.getDay()], time);
  }

  const RESULT_TEXT = {
    saved: t('opt_ab_result_saved'),
    unchanged: t('opt_ab_result_unchanged'),
    empty: t('opt_ab_result_empty'),
  };

  function renderAutoBackup(ab) {
    $('abPwStatus').textContent = ab.hasPassword ? t('opt_ab_pw_set') : t('opt_ab_pw_unset');
    $('abPassword').textContent = ab.hasPassword ? t('opt_ab_change_password') : t('opt_ab_set_password');
    $('abEvery').value = ab.every || 'day';
    $('abWeekday').value = String(ab.weekday == null ? 1 : ab.weekday);
    $('abWeekday').hidden = ab.every !== 'week';
    // 使用者正在打字的時候不要把欄位蓋掉
    if (document.activeElement !== $('abFolder')) $('abFolder').value = ab.folder || '';
    if (document.activeElement !== $('abTime')) $('abTime').value = ab.time || '12:00';
    $('abEnabled').checked = !!ab.enabled;
    // 密碼沒設之前，開關和立即備份都不給按
    $('abEnabled').disabled = !ab.hasPassword;
    $('abRunNow').disabled = !ab.hasPassword;
    $('abNext').textContent = ab.enabled && ab.nextAt ? t('opt_ab_next', fmtWithWeekday(ab.nextAt)) : '';
    $('abNext').hidden = !$('abNext').textContent;
    const info = $('abInfo');
    const result = RESULT_TEXT[ab.lastResult];
    info.classList.toggle('abErr', !!ab.lastError);
    if (ab.lastError) info.textContent = t('opt_ab_last_failed', fmtDate(ab.lastRunAt), ab.lastError);
    else if (!ab.hasPassword) info.textContent = t('opt_ab_need_password');
    else if (!ab.enabled) info.textContent = t('opt_ab_not_enabled');
    else if (ab.lastRunAt) info.textContent = result ? t('opt_ab_last_check_result', fmtDate(ab.lastRunAt), result) : t('opt_ab_last_check', fmtDate(ab.lastRunAt));
    else info.textContent = t('opt_ab_waiting_first');
  }

  async function applyAutoBackup(patch, onOk) {
    const res = await send({ type: 'autoBackup.set', ...patch });
    if (!res.ok) {
      toast(res.error);
      return null;
    }
    renderAutoBackup(res.data);
    if (onOk) onOk(res.data);
    return res.data;
  }

  $('abEnabled').addEventListener('change', async (e) => {
    const ok = await applyAutoBackup({ enabled: e.target.checked });
    if (!ok) e.target.checked = !e.target.checked;
  });
  $('abEvery').addEventListener('change', (e) => applyAutoBackup({ every: e.target.value }));
  $('abWeekday').addEventListener('change', (e) => applyAutoBackup({ weekday: e.target.value }));
  $('abTime').addEventListener('change', (e) => {
    // 時間欄位打到一半或清空時值是空的，等打完再存
    if (e.target.value) applyAutoBackup({ time: e.target.value });
  });
  $('abFolder').addEventListener('change', async (e) => {
    const ab = await applyAutoBackup({ folder: e.target.value });
    if (ab) {
      toast(t('opt_ab_folder_changed', ab.folder));
      await renderBackup();
    }
  });
  $('abPassword').addEventListener('click', async () => {
    const password = await askPassword({
      title: t('opt_ab_pw_title'),
      hint: t('opt_ab_pw_hint'),
      confirm: true,
    });
    if (password == null) return;
    await applyAutoBackup({ password }, () => {
      toast(t('opt_ab_pw_saved'));
      // 設定分頁的加密卡片上有「先設自動備份密碼」，設好要拿掉
      PK.lockTab.renderLock();
    });
  });
  $('abRunNow').addEventListener('click', async () => {
    const res = await send({ type: 'autoBackup.runNow' });
    if (!res.ok) toast(t('opt_backup_failed', res.error));
    else toast(res.data.ran ? t('opt_backed_up_to', res.data.path) : t('opt_nothing_to_back_up'));
    await renderBackup();
  });

  PK.backupTab = { renderAutoBackup, renderBackup };
})();
