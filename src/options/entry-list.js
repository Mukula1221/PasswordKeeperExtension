'use strict';
// 「密碼」分頁左邊的帳號清單：搜尋、選一筆、勾選好幾筆。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t, tn } = PK.i18n;
  const { $, el, initialOf, matchesSearch } = PK.page;
  const { ICON, accountLabel, nameOf, sendOrToast, svgIcon, toast } = PK.parts;
  const state = PK.optionsState;

  let lastVisible = [];

  // 清單上的每一列：帳號 id → 那一列
  const rowById = new Map();

  const narrow = matchMedia('(max-width: 900px)');

  function visibleEntries() {
    const q = $('search').value.trim().toLowerCase();
    return state.entries.filter(
      (e) =>
        (!q || matchesSearch(e, q)) &&
        (!state.healthFilter || (state.issuesById.get(e.id) || []).some((i) => i.kind === state.healthFilter))
    );
  }

  // 清單上的小標籤，一列最多兩個
  function healthTag(kind) {
    const text = {
      breached: () => t('opt_health_tag_breached'),
      reused: () => t('opt_health_tag_reused'),
      weak: () => t('opt_health_tag_weak'),
      old: () => t('opt_health_tag_old'),
      http: () => t('opt_health_tag_http'),
      dup: () => t('opt_health_tag_dup'),
    }[kind];
    return el('span', 'tag warn', text());
  }

  function renderList() {
    const q = $('search').value.trim();
    const visible = visibleEntries();
    const box = $('rows');
    box.textContent = '';
    rowById.clear();
    $('empty').hidden = state.entries.length > 0;
    $('entryCount').textContent = state.entries.length ? tn('opt_entry_count', state.entries.length) : '';
    lastVisible = visible.map((e) => e.id);
    $('selectMode').hidden = state.selecting || !state.entries.length;
    $('selectBar').hidden = !state.selecting;
    $('checkAll').checked = visible.length > 0 && visible.every((e) => state.selected.has(e.id));
    updateSelectionTools();
    // 右邊那筆被刪掉、或被搜尋和篩選擋掉時，寬的視窗改顯示清單第一筆。窄的視窗回到清單。
    if (!visible.some((e) => e.id === state.currentId)) {
      state.currentId = narrow.matches || !visible.length ? null : visible[0].id;
      state.showDetail = false;
    }

    for (const e of visible) {
      const row = el('div', 'entry-row');
      row.setAttribute('role', 'listitem');
      rowById.set(e.id, row);
      if (state.selecting) {
        const check = el('input');
        check.type = 'checkbox';
        check.checked = state.selected.has(e.id);
        check.setAttribute('aria-label', accountLabel(e));
        check.addEventListener('change', () => {
          if (check.checked) state.selected.add(e.id);
          else state.selected.delete(e.id);
          $('checkAll').checked = lastVisible.every((id) => state.selected.has(id));
          updateSelectionTools();
        });
        row.appendChild(check);
      }
      const open = el('button', 'entry-open');
      open.appendChild(initialOf(e.host));
      const texts = el('span', 'texts');
      texts.appendChild(el('span', 'host', e.host));
      texts.appendChild(el('span', 'user', nameOf(e)));
      open.appendChild(texts);
      const kinds = [...new Set((state.issuesById.get(e.id) || []).map((i) => i.kind))];
      if (kinds.length) {
        const tags = el('span', 'tags');
        for (const kind of kinds.slice(0, 2)) tags.appendChild(healthTag(kind));
        open.appendChild(tags);
      }
      open.addEventListener('click', () => {
        selectEntry(e.id);
        // 窄的視窗整頁換成詳細資料，焦點移到「回到清單」，讀螢幕軟體才知道畫面換了
        if (narrow.matches) {
          const back = $('detailPane').querySelector('.back');
          if (back) back.focus();
        }
      });
      row.appendChild(open);
      box.appendChild(row);
    }
    if (q && !visible.length && state.entries.length) box.appendChild(el('div', 'empty', t('opt_search_no_match', q)));
    markCurrent(true);
    PK.entryDetail.renderDetail();
  }

  // 清單上標出右邊正在看的那一筆
  function markCurrent(on) {
    const row = rowById.get(state.currentId);
    if (!row) return;
    row.classList.toggle('current', on);
    const open = row.querySelector('.entry-open');
    if (on) open.setAttribute('aria-current', 'true');
    else open.removeAttribute('aria-current');
  }

  // 右邊換成這一筆。只換清單上的標記，帳號幾千筆時重畫整張清單會卡
  function selectEntry(id) {
    markCurrent(false);
    state.currentId = id;
    state.showDetail = true;
    markCurrent(true);
    PK.entryDetail.renderDetail();
  }

  narrow.addEventListener('change', renderList);

  function setIconLabel(btn, text) {
    btn.title = text;
    btn.setAttribute('aria-label', text);
  }

  $('exportSelected').appendChild(svgIcon(ICON.download));
  $('deleteSelected').appendChild(svgIcon(ICON.trash));

  function updateSelectionTools() {
    const n = state.selected.size;
    $('selectedCount').textContent = n ? tn('opt_selected_n', n) : '';
    $('exportSelected').disabled = n === 0;
    $('deleteSelected').disabled = n === 0;
    setIconLabel($('exportSelected'), n ? tn('opt_export_selected_n', n) : t('opt_export_selected'));
    setIconLabel($('deleteSelected'), n ? tn('opt_trash_selected_n', n) : t('opt_trash_selected'));
  }

  $('deleteSelected').addEventListener('click', async () => {
    const n = state.selected.size;
    if (!n) return;
    if (!confirm(tn('opt_confirm_trash_selected', n, PK.trashTab.currentTrashDays()))) return;
    const res = await sendOrToast({ type: 'entries.deleteMany', ids: [...state.selected] }, (reason) => t('opt_delete_failed', reason));
    if (!res.ok) return;
    state.selected.clear();
    toast(tn('opt_moved_to_trash', PK.trashTab.currentTrashDays()));
    await PK.options.load();
  });

  $('checkAll').addEventListener('change', (e) => {
    for (const id of lastVisible) {
      if (e.target.checked) state.selected.add(id);
      else state.selected.delete(id);
    }
    renderList();
  });

  $('selectMode').addEventListener('click', () => {
    state.selecting = true;
    renderList();
    $('checkAll').focus();
  });

  $('selectCancel').addEventListener('click', () => {
    state.selecting = false;
    state.selected.clear();
    renderList();
    $('selectMode').focus();
  });

  $('search').addEventListener('input', renderList);

  PK.entryList = { renderList };
})();
