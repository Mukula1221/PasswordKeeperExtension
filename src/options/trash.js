'use strict';
// 「回收桶」分頁：復原、永久刪除、保留幾天。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t, tn } = PK.i18n;
  const { $, el, initialOf } = PK.page;
  const { DAY_MS, DAYS_MAX } = PK.limits;
  const { ICON, accountLabel, nameOf, send, sendOrToast, svgIcon, toast } = PK.parts;
  const { askChoice } = PK.dialogs;
  const state = PK.optionsState;

  // 回收桶勾選的帳號 id
  let trashSelected = new Set();

  function currentTrashDays() {
    return state.settings.trashDays || 30;
  }

  // 放了幾天，滿 24 小時才算一天。背景程式清回收桶也是這樣算，兩邊的「超過幾天」才對得起來。
  function ageDays(ts) {
    return Math.floor((Date.now() - (ts || 0)) / DAY_MS);
  }

  function daysLeft(deletedAt) {
    return Math.max(0, currentTrashDays() - ageDays(deletedAt));
  }

  async function renderTrash() {
    // 使用者正在改天數的時候不要把欄位蓋掉
    if (document.activeElement !== $('trashDays')) $('trashDays').value = currentTrashDays();
    updateTrashDaysApply();
    $('deleteAllDays').textContent = currentTrashDays();
    const res = await send({ type: 'trash.list' });
    if (!res.ok) {
      $('trashList').textContent = '';
      $('trashList').appendChild(el('div', 'error', t('opt_trash_load_failed', res.error)));
      return;
    }
    state.trash = res.data;
    // 已經復原或清掉的，勾選狀態要跟著清掉
    trashSelected = new Set([...trashSelected].filter((id) => state.trash.some((item) => item.id === id)));
    drawTrash();
  }

  // 剩幾天：快清掉的寫「今天清掉」「明天清掉」，3 天以內用黃色
  function trashLeft(item) {
    const left = daysLeft(item.deletedAt);
    const text = left <= 0 ? t('opt_trash_left_today') : left === 1 ? t('opt_trash_left_tomorrow') : tn('opt_trash_left', left);
    return el('span', left <= 3 ? 'tag warn' : 'tag plain', text);
  }

  function drawTrash() {
    const box = $('trashList');
    box.textContent = '';
    $('trashCount').textContent = state.trash.length ? String(state.trash.length) : '';
    $('trashTotal').textContent = state.trash.length ? tn('opt_trash_count', state.trash.length) : '';
    $('trashCard').hidden = state.trash.length === 0;
    $('trashEmpty').hidden = state.trash.length > 0;
    $('trashEmptySub').textContent = tn('opt_trash_empty_sub', currentTrashDays());
    $('purgeAll').disabled = state.trash.length === 0;
    updateTrashSelection();
    for (const item of state.trash) {
      const row = el('div', 'entry trash-row');
      const chk = el('input');
      chk.type = 'checkbox';
      chk.checked = trashSelected.has(item.id);
      chk.setAttribute('aria-label', accountLabel(item));
      chk.addEventListener('change', () => {
        if (chk.checked) trashSelected.add(item.id);
        else trashSelected.delete(item.id);
        updateTrashSelection();
      });
      const texts = el('div', 'texts');
      texts.appendChild(el('div', 'host', item.host));
      const age = ageDays(item.deletedAt);
      const when = age ? tn('opt_trash_deleted_ago', age) : t('opt_trash_deleted_today');
      texts.appendChild(el('div', 'muted', t('opt_trash_row_info', nameOf(item), when)));
      const restore = el('button', 'small', t('opt_restore'));
      restore.addEventListener('click', async () => {
        const r = await sendOrToast({ type: 'trash.restore', id: item.id });
        if (!r.ok) return;
        toast(t('opt_restored'));
        await PK.options.load();
      });
      const purge = el('button', 'icon-btn danger');
      purge.appendChild(svgIcon(ICON.trash));
      purge.title = t('opt_purge');
      purge.setAttribute('aria-label', t('opt_purge'));
      purge.addEventListener('click', async () => {
        if (!confirm(t('opt_confirm_purge', item.host, nameOf(item)))) return;
        const r = await sendOrToast({ type: 'trash.purge', id: item.id });
        if (!r.ok) return;
        await renderTrash();
      });
      row.appendChild(chk);
      row.appendChild(initialOf(item.host));
      row.appendChild(texts);
      row.appendChild(trashLeft(item));
      row.appendChild(restore);
      row.appendChild(purge);
      box.appendChild(row);
    }
    PK.about.renderAbout();
  }

  function updateTrashSelection() {
    const n = trashSelected.size;
    $('trashCheckAll').checked = state.trash.length > 0 && n === state.trash.length;
    $('trashRestoreSel').disabled = n === 0;
    $('trashPurgeSel').disabled = n === 0;
    $('trashRestoreSel').textContent = n ? tn('opt_trash_restore_selected_n', n) : t('opt_trash_restore_selected');
    $('trashPurgeSel').textContent = n ? tn('opt_trash_purge_selected_n', n) : t('opt_trash_purge_selected');
  }

  $('trashCheckAll').addEventListener('change', (e) => {
    trashSelected = e.target.checked ? new Set(state.trash.map((item) => item.id)) : new Set();
    drawTrash();
  });

  $('trashRestoreSel').addEventListener('click', async () => {
    if (!trashSelected.size) return;
    const r = await sendOrToast({ type: 'trash.restoreMany', ids: [...trashSelected] }, (reason) => t('opt_restore_failed', reason));
    if (!r.ok) return;
    trashSelected.clear();
    await PK.options.load();
    const { restored, skipped } = r.data;
    if (!skipped.length) {
      toast(tn('opt_restored_n', restored));
      return;
    }
    await askChoice({
      title: t('opt_restored_skipped_title', restored, skipped.length),
      text: t('opt_restored_skipped_text'),
      items: skipped.map((item) => ({ text: accountLabel(item) })),
      buttons: [{ label: t('opt_got_it'), value: true, className: 'primary' }],
    });
  });

  $('trashPurgeSel').addEventListener('click', async () => {
    const n = trashSelected.size;
    if (!n) return;
    if (!confirm(tn('opt_confirm_purge_selected', n))) return;
    const r = await sendOrToast({ type: 'trash.purgeMany', ids: [...trashSelected] });
    if (!r.ok) return;
    trashSelected.clear();
    toast(tn('opt_purged_n', r.data));
    await renderTrash();
  });

  $('purgeAll').addEventListener('click', async () => {
    if (!state.trash.length) return;
    if (!confirm(tn('opt_confirm_purge_all', state.trash.length))) return;
    const r = await sendOrToast({ type: 'trash.purgeAll' });
    if (!r.ok) return;
    toast(t('opt_trash_emptied'));
    await renderTrash();
  });

  // 天數要按「套用」才存：數字框的上下箭頭每按一下都算一次修改，改了就存的話一路按下去會連續跳提示
  function updateTrashDaysApply() {
    const n = Number($('trashDays').value);
    $('trashDaysApply').disabled = !(Number.isInteger(n) && n >= 1 && n <= DAYS_MAX) || n === currentTrashDays();
  }
  $('trashDays').addEventListener('input', updateTrashDaysApply);

  $('trashDaysApply').addEventListener('click', async () => {
    const days = Number($('trashDays').value);
    if (!(Number.isInteger(days) && days >= 1 && days <= DAYS_MAX)) {
      toast(t('opt_trash_days_invalid'));
      return;
    }
    const keep = currentTrashDays();
    const expiring = state.trash.filter((item) => ageDays(item.deletedAt) >= days);
    if (expiring.length) {
      const ok = await askChoice({
        title: tn('opt_trash_days_title', days),
        text: tn('opt_trash_days_expiring', expiring.length),
        items: expiring.map((item) => ({ text: accountLabel(item), note: tn('opt_trash_age', ageDays(item.deletedAt)) })),
        buttons: [
          { label: t('opt_cancel'), value: false },
          { label: t('opt_confirm_delete_button'), value: true, className: 'danger' },
        ],
      });
      if (!ok) {
        $('trashDays').value = keep;
        updateTrashDaysApply();
        return;
      }
    }
    const res = await sendOrToast({ type: 'trash.setDays', days }, (reason) => t('opt_setting_failed', reason));
    if (!res.ok) return;
    state.settings.trashDays = res.data.days;
    toast(res.data.purged ? tn('opt_trash_days_set_purged', res.data.days, res.data.purged) : tn('opt_trash_days_set', res.data.days));
    await renderTrash();
  });

  PK.trashTab = { currentTrashDays, renderTrash };
})();
