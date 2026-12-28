'use strict';
// 「備份」分頁的備份紀錄：篩選、刪紀錄、連檔案一起刪。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t, tn } = PK.i18n;
  const { $, el } = PK.page;
  const { copy, fmtDate, sendOrToast, toast } = PK.parts;
  const { askChoice } = PK.dialogs;

  // 備份紀錄：全部的紀錄、目前的篩選、勾選的紀錄 id
  let logItems = [];
  let logFilter = 'all';
  let logSelected = new Set();

  const KIND_LABEL = {
    auto: t('opt_kind_auto'),
    now: t('opt_kind_now'),
    manual: t('opt_kind_manual'),
    csv: t('opt_kind_csv'),
    selected: t('opt_kind_selected'),
    location: t('opt_kind_location'),
  };
  // 篩選用的大類。「立即備份」是使用者自己按的，算手動。
  const KIND_CATEGORY = { auto: 'auto', now: 'manual', manual: 'manual', csv: 'manual', selected: 'manual', location: 'location' };
  const CATEGORY_LABEL = { all: t('opt_log_cat_all'), auto: t('opt_log_cat_auto'), manual: t('opt_log_cat_manual'), location: t('opt_log_cat_location') };

  const LOG_TAG = { auto: 'tag', manual: 'tag plain', location: 'tag warn' };

  function logCategory(item) {
    return KIND_CATEGORY[item.kind] || 'manual';
  }

  function logVisible() {
    return logItems.filter((item) => logFilter === 'all' || logCategory(item) === logFilter);
  }

  function renderLog(log) {
    logItems = log;
    // 已經刪掉的紀錄，勾選狀態要跟著清掉
    logSelected = new Set([...logSelected].filter((id) => log.some((item) => item.id === id)));
    $('logCount').textContent = log.length ? tn('opt_log_count', log.length) : '';
    const counts = { all: log.length, auto: 0, manual: 0, location: 0 };
    for (const item of log) counts[logCategory(item)]++;
    for (const b of document.querySelectorAll('#logFilter button')) {
      b.textContent = CATEGORY_LABEL[b.dataset.cat] + ' ' + counts[b.dataset.cat];
      b.classList.toggle('active', b.dataset.cat === logFilter);
    }
    const visible = logVisible();
    const tbody = $('logRows');
    tbody.textContent = '';
    $('logEmpty').textContent = log.length ? t('opt_log_empty_filtered') : t('opt_log_empty');
    $('logEmpty').hidden = visible.length > 0;
    $('logTableWrap').hidden = visible.length === 0;
    for (const item of visible) {
      const tr = el('tr');
      const chk = el('td', 'chk');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = logSelected.has(item.id);
      box.addEventListener('change', () => {
        if (box.checked) logSelected.add(item.id);
        else logSelected.delete(item.id);
        updateLogSelection();
      });
      chk.appendChild(box);
      tr.appendChild(chk);
      tr.appendChild(el('td', 'nowrap', fmtDate(item.at)));
      const kind = el('td', 'nowrap');
      kind.appendChild(el('span', LOG_TAG[logCategory(item)], KIND_LABEL[item.kind] || item.kind));
      tr.appendChild(kind);
      tr.appendChild(el('td', null, item.note || item.path || ''));
      tr.appendChild(el('td', 'nowrap', item.kind === 'location' ? '' : String(item.count == null ? '' : item.count)));
      const ops = el('td', 'ops');
      const del = el('button', 'small danger', t('opt_delete'));
      del.addEventListener('click', () => deleteOneLog(item));
      ops.appendChild(del);
      tr.appendChild(ops);
      tbody.appendChild(tr);
    }
    updateLogSelection();
  }

  function updateLogSelection() {
    const visible = logVisible();
    $('logCheckAll').checked = visible.length > 0 && visible.every((item) => logSelected.has(item.id));
    const n = logSelected.size;
    $('logDelete').disabled = n === 0;
    $('logDelete').textContent = n ? tn('opt_log_delete_selected_n', n) : t('opt_log_delete_selected');
  }

  for (const b of document.querySelectorAll('#logFilter button')) {
    b.addEventListener('click', () => {
      logFilter = b.dataset.cat;
      // 換篩選就清掉勾選，免得刪到畫面上看不到的紀錄
      logSelected.clear();
      renderLog(logItems);
    });
  }

  $('logCheckAll').addEventListener('change', (e) => {
    for (const item of logVisible()) {
      if (e.target.checked) logSelected.add(item.id);
      else logSelected.delete(item.id);
    }
    renderLog(logItems);
  });

  async function deleteLogs(ids, withFiles) {
    const res = await sendOrToast({ type: 'backupLog.delete', ids, deleteFiles: withFiles }, (reason) => t('opt_delete_failed', reason));
    if (!res.ok) return null;
    await PK.backupTab.renderBackup();
    return res.data;
  }

  // 檔案刪不掉的提示，單筆和批次共用：列出位置，請使用者自己去刪
  function showFileFailures(r) {
    return askChoice({
      title: tn('opt_files_not_deleted', r.failed.length),
      text: t('opt_delete_yourself'),
      items: r.failed.map((f) => ({ text: f.path, note: f.reason })),
      copy: true,
      buttons: [{ label: t('opt_got_it'), value: true, className: 'primary' }],
    });
  }

  const DELETE_CHOICES = [
    { label: t('opt_cancel'), value: null },
    { label: t('opt_delete_record_only'), value: 'record' },
    { label: t('opt_delete_both'), value: 'both', className: 'danger' },
  ];

  // 單筆：先問背景程式這個檔案是不是擴充功能自己存、刪不刪得到。刪得到才問要不要一起刪，刪不到就提醒位置。
  async function deleteOneLog(item) {
    let withFiles = false;
    if (item.kind === 'location') {
      if (!confirm(t('opt_confirm_delete_location_log'))) return;
    } else {
      const st = await sendOrToast({ type: 'backupLog.fileStatus', id: item.id });
      if (!st.ok) return;
      if (st.data.status === 'deletable') {
        const choice = await askChoice({
          title: t('opt_delete_log'),
          text: t('opt_delete_files_too'),
          items: [{ text: item.path }],
          buttons: DELETE_CHOICES,
        });
        if (!choice) return;
        withFiles = choice === 'both';
      } else {
        const ok = await askChoice({
          title: t('opt_delete_log'),
          text: t('opt_file_may_remain'),
          items: [{ text: item.path, note: st.data.reason }],
          copy: true,
          buttons: [
            { label: t('opt_cancel'), value: false },
            { label: t('opt_delete_log'), value: true, className: 'danger' },
          ],
        });
        if (!ok) return;
      }
    }
    const r = await deleteLogs([item.id], withFiles);
    if (!r) return;
    if (r.failed.length) await showFileFailures(r);
    else toast(r.removed.length ? t('opt_deleted_log_and_file') : t('opt_deleted_log'));
  }

  // 批次：先問要不要一起刪檔案。一起刪的話刪不掉的最後列出來；只刪紀錄的話列出檔案位置，提醒使用者自己去刪。
  $('logDelete').addEventListener('click', async () => {
    const ids = [...logSelected];
    if (!ids.length) return;
    const hasFiles = logItems.some((item) => logSelected.has(item.id) && item.kind !== 'location');
    let withFiles = false;
    if (hasFiles) {
      const choice = await askChoice({
        title: tn('opt_delete_logs_title', ids.length),
        text: t('opt_delete_files_too'),
        buttons: DELETE_CHOICES,
      });
      if (!choice) return;
      withFiles = choice === 'both';
    } else if (!confirm(tn('opt_confirm_delete_location_logs', ids.length))) {
      return;
    }
    const r = await deleteLogs(ids, withFiles);
    if (!r) return;
    if (r.failed.length) {
      await showFileFailures(r);
    } else if (r.kept.length) {
      await askChoice({
        title: tn('opt_deleted_logs', r.deleted),
        text: t('opt_files_kept'),
        items: r.kept.map((path) => ({ text: path })),
        copy: true,
        buttons: [{ label: t('opt_got_it'), value: true, className: 'primary' }],
      });
    } else {
      toast(r.removed.length ? tn('opt_deleted_logs_files', r.deleted, r.removed.length) : tn('opt_deleted_logs', r.deleted));
    }
  });

  PK.backupLogTable = { renderLog };
})();
