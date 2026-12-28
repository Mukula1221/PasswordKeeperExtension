'use strict';
// 「備份」分頁的匯入和匯出：CSV、加密備份、挑幾筆給同事。
(() => {
  const PK = (globalThis.PK ??= {});
  const { chosenLocale, rememberLocale, t, tn } = PK.i18n;
  const { $ } = PK.page;
  const { send, sendOrToast, toast } = PK.parts;
  const { BROWSER_CSV_MAX_ROWS, csvFrom, readCsvText, rowsFromCsv, tooLongForBrowser } = PK.csv;
  const { askPassword } = PK.dialogs;
  const state = PK.optionsState;

  // 小提示幾秒就消失，細項留在備份分頁上
  function showImportResult(s, what) {
    toast(t('opt_import_done', s.added, s.updated, s.skipped));
    const why = [];
    if (s.same) why.push(t('opt_import_why_same', s.same));
    if (s.older) why.push(t('opt_import_why_older', s.older));
    if (s.invalid) why.push(t('opt_import_why_invalid', s.invalid));
    const reasons = why.length ? t('opt_import_reasons', why.join(t('opt_list_sep'))) : '';
    const rules = s.clickRules ? tn('opt_import_rules', s.clickRules) : '';
    const restored = s.settings ? t('opt_import_settings') : '';
    const clip = s.clipboardOff ? t('opt_import_clip_off', t('opt_clip_label')) : '';
    // 原因和自動點選接在「略過 N」後面。不能在翻譯裡寫成連著的 $4$5$6：Chrome 會把 $4$ 當成具名替換值，整個擴充功能載入失敗
    $('backupResult').textContent = t('opt_import_result', what, s.added, s.updated, s.skipped) + reasons + rules + restored + t('opt_import_result_end') + clip;
  }

  const LAST_IMPORT = 'pk.lastImport';

  // 設定和語言都換過了，整頁重新整理才會全部照新的畫。結果先記著，重新整理後才顯示
  async function reloadAfterImport(stats, fileName) {
    sessionStorage.setItem(LAST_IMPORT, JSON.stringify({ stats, fileName }));
    rememberLocale(await chosenLocale());
    location.reload();
  }

  function showLastImport() {
    const saved = sessionStorage.getItem(LAST_IMPORT);
    if (!saved) return;
    sessionStorage.removeItem(LAST_IMPORT);
    const { stats, fileName } = JSON.parse(saved);
    showImportResult(stats, t('opt_import_what_backup', fileName));
  }

  $('import').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const { problem, rows, source } = rowsFromCsv(await readCsvText(file));
    if (problem) {
      toast(problem === 'empty' ? t('opt_import_no_data') : t('opt_import_bad_header'));
      return;
    }
    const res = await sendOrToast({ type: 'entries.import', rows }, (reason) => t('opt_import_failed', reason));
    if (!res.ok) return;
    showImportResult(res.data, source ? tn('opt_import_what_csv_from', rows.length, source) : tn('opt_import_what_csv', rows.length));
    await PK.options.load();
  });

  function dateStamp() {
    const d = new Date();
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }

  // 所有匯出都交給背景程式存檔：會跳另存新檔讓你選位置，存完記進備份紀錄
  async function saveExport({ content, filename, mime, kind, count }) {
    // 背景程式是 service worker，做不出 blob 網址，所以在這裡做
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const res = await send({ type: 'backup.download', url, filename, kind, count });
    URL.revokeObjectURL(url);
    if (!res.ok) {
      toast(res.error === t('common_cancelled') ? t('common_cancelled') : t('opt_save_failed', res.error));
      return null;
    }
    toast(t('opt_saved_to', res.data.path));
    await PK.backupTab.renderBackup();
    return res.data.path;
  }

  $('export').addEventListener('click', async () => {
    if (!state.entries.length) {
      toast(t('opt_export_nothing'));
      return;
    }
    const parts = Math.ceil(state.entries.length / BROWSER_CSV_MAX_ROWS);
    for (let p = 0; p < parts; p++) {
      const chunk = state.entries.slice(p * BROWSER_CSV_MAX_ROWS, (p + 1) * BROWSER_CSV_MAX_ROWS);
      const path = await saveExport({
        content: csvFrom(chunk),
        filename: t('opt_csv_filename', dateStamp() + (parts > 1 ? '-' + (p + 1) : '')) + '.csv',
        mime: 'text/csv;charset=utf-8',
        kind: 'csv',
        count: chunk.length,
      });
      if (!path) return;
    }
    const notes = [];
    if (parts > 1) notes.push(t('opt_csv_split_note', parts));
    const long = state.entries.filter(tooLongForBrowser).length;
    if (long) notes.push(tn('opt_csv_long_note', long));
    $('backupResult').textContent = notes.length ? t('opt_csv_export_notes', notes.join(t('opt_note_sep'))) : '';
  });

  // 加密的備份檔：先問密碼再存。ids 沒給就是全部
  async function exportEncrypted({ title, hint, name, kind, ids }) {
    const password = await askPassword({ title, hint, confirm: true });
    if (password == null) return;
    const res = await sendOrToast({ type: 'backup.export', password, ids }, (reason) => t('opt_export_failed', reason));
    if (!res.ok) return;
    await saveExport({ content: res.data.content, filename: name + '.pkbak', mime: 'application/json', kind, count: res.data.count });
  }

  $('exportBak').addEventListener('click', async () => {
    if (!state.entries.length) {
      toast(t('opt_export_nothing'));
      return;
    }
    await exportEncrypted({ title: t('opt_pw_backup_title'), hint: t('opt_pw_backup_hint'), name: t('opt_backup_filename', dateStamp()), kind: 'manual' });
  });

  $('exportSelected').addEventListener('click', async () => {
    if (!state.selected.size) return;
    await exportEncrypted({ title: t('opt_pw_share_title'), hint: tn('opt_pw_share_hint', state.selected.size), name: t('opt_share_filename', dateStamp()), kind: 'selected', ids: [...state.selected] });
  });

  $('importBak').addEventListener('click', () => $('bakFile').click());
  $('bakFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const content = await file.text();
    const password = await askPassword({ title: t('opt_pw_import_title'), hint: t('opt_pw_import_hint'), confirm: false });
    if (password == null) return;
    const res = await sendOrToast({ type: 'backup.import', password, content }, (reason) => t('opt_import_failed', reason));
    if (!res.ok) return;
    if (res.data.settings) {
      await reloadAfterImport(res.data, file.name);
      return;
    }
    showImportResult(res.data, t('opt_import_what_backup', file.name));
    await PK.options.load();
  });

  $('moveHow').addEventListener('click', () => $('browserMove').showModal());
  $('moveClose').addEventListener('click', () => $('browserMove').close());

  // 「給同事幾筆」直接跳到密碼分頁，打開勾選
  $('shareGo').addEventListener('click', () => {
    PK.tabs.showTab('passwords');
    state.selecting = true;
    PK.entryList.renderList();
    $('checkAll').focus();
  });

  PK.importExport = { showLastImport };
})();
