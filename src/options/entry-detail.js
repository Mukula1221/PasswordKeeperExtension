'use strict';
// 「密碼」分頁右邊的詳細資料：複製、顯示密碼、改備註、這個網站要不要自動填入。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t, tn } = PK.i18n;
  const { $, MASK, el, initialOf } = PK.page;
  const { ICON, copyPassword, copyText, fmtDate, linkButton, nameOf, send, sendOrToast, siteUrl, svgIcon, toast } = PK.parts;
  const state = PK.optionsState;

  // 詳細資料的一列：名稱、值、右邊的按鈕
  function fieldRow(label, value, className) {
    const row = el('div', 'field');
    row.appendChild(el('span', 'label', label));
    const v = el('span', className ? 'value ' + className : 'value', value);
    row.appendChild(v);
    const ops = el('span', 'ops');
    row.appendChild(ops);
    return { row, value: v, ops };
  }

  // 密碼先遮起來，按「顯示」才看得到。masked 是遮起來的樣子
  function maskToggle(valueEl, secret, masked = MASK) {
    let shown = false;
    const btn = linkButton(t('opt_show'), () => {
      shown = !shown;
      valueEl.textContent = shown ? secret : masked;
      btn.textContent = shown ? t('opt_hide') : t('opt_show');
    });
    return btn;
  }

  function switchRow(text, checked, disabled, onChange) {
    const label = el('label', 'switch-row');
    label.appendChild(el('span', null, text));
    const box = el('input', 'switch');
    box.type = 'checkbox';
    box.setAttribute('role', 'switch');
    box.checked = checked;
    box.disabled = disabled;
    box.addEventListener('change', () => onChange(box.checked));
    label.appendChild(box);
    return label;
  }

  // 這個網站的自動填入、自動按登入，切了馬上存。設定分頁「各網站」那張表改的是同一個設定
  async function setSiteSwitch(type, host, enabled) {
    const res = await send({ type, host, enabled });
    if (!res.ok) toast(t('opt_setting_failed', res.error));
    else state.settings = res.data;
    PK.siteTable.renderSites();
    renderDetail();
  }

  function renderDetail() {
    const pane = $('detailPane');
    pane.textContent = '';
    $('tab-passwords').classList.toggle('show-detail', state.showDetail && !!state.currentId);
    const e = state.entries.find((x) => x.id === state.currentId);
    if (!e) {
      if (state.entries.length) pane.appendChild(el('div', 'detail-empty', t('opt_detail_empty')));
      return;
    }
    const box = el('div', 'detail');

    const back = el('button', 'small back', t('opt_back_to_list'));
    back.addEventListener('click', () => {
      state.showDetail = false;
      renderDetail();
      const row = $('rows').querySelector('.entry-row.current .entry-open');
      if (row) row.focus();
    });
    box.appendChild(back);

    const head = el('div', 'detail-head');
    head.appendChild(initialOf(e.host, true));
    const title = el('div', 'grow');
    title.appendChild(el('h2', null, e.host));
    // 從檔案匯入的帳號沒有上次使用的時間
    title.appendChild(el('div', 'muted', e.lastUsedAt ? t('opt_detail_dates', fmtDate(e.lastUsedAt), fmtDate(e.createdAt)) : t('opt_detail_dates_unused', fmtDate(e.createdAt))));
    head.appendChild(title);
    const actions = el('span', 'head-actions');
    const site = el('a', 'icon-btn');
    site.appendChild(svgIcon(ICON.external));
    site.title = t('opt_open_site');
    site.setAttribute('aria-label', t('opt_open_site'));
    site.href = siteUrl(e);
    site.target = '_blank';
    site.rel = 'noopener';
    actions.appendChild(site);
    const del = el('button', 'icon-btn danger');
    del.appendChild(svgIcon(ICON.trash));
    del.title = t('opt_move_to_trash');
    del.setAttribute('aria-label', t('opt_move_to_trash'));
    del.addEventListener('click', async () => {
      if (!confirm(t('opt_confirm_delete', e.host, nameOf(e)))) return;
      const res = await sendOrToast({ type: 'entries.delete', id: e.id }, (reason) => t('opt_delete_failed', reason));
      if (!res.ok) return;
      toast(tn('opt_moved_to_trash', PK.trashTab.currentTrashDays()));
      await PK.options.load();
    });
    actions.appendChild(del);
    const edit = el('button', 'primary', t('opt_edit'));
    edit.addEventListener('click', () => PK.entryDialog.openDialog(e));
    actions.appendChild(edit);
    head.appendChild(actions);
    box.appendChild(head);

    for (const issue of state.issuesById.get(e.id) || []) {
      const div = el('div', 'issue');
      div.appendChild(el('span', 'grow', issue.text));
      if (issue.action) div.appendChild(issue.action);
      box.appendChild(div);
    }

    const fields = el('div', 'card fields');
    const user = fieldRow(t('opt_col_username'), nameOf(e));
    if (PK.accountName.isHidden(e)) user.ops.appendChild(maskToggle(user.value, e.username, nameOf(e)));
    if (e.username) user.ops.appendChild(linkButton(t('opt_copy'), () => copyText(e.username)));
    fields.appendChild(user.row);
    const pw = fieldRow(t('opt_col_password'), MASK, 'mono');
    pw.ops.appendChild(maskToggle(pw.value, e.password));
    pw.ops.appendChild(linkButton(t('opt_copy'), () => copyPassword(e.password)));
    fields.appendChild(pw.row);
    // 登入框的其他欄位，例如公司代碼、身分證字號
    if (e.form) {
      e.form.fields.forEach((f, i) => {
        if (f.fill !== 'value') return;
        const label = f.label || t('cs_other_field');
        const row = fieldRow(label, MASK, 'mono');
        row.ops.appendChild(maskToggle(row.value, f.value));
        row.ops.appendChild(linkButton(t('opt_copy'), () => copyPassword(f.value)));
        row.ops.appendChild(linkButton(t('opt_remove'), () => removeField(e, i, label)));
        fields.appendChild(row.row);
      });
    }
    if (e.extra) {
      const menu = fieldRow(t('opt_field_menu'), e.extra.label || e.extra.value);
      menu.ops.appendChild(linkButton(t('opt_remove'), () => removeExtra(e)));
      fields.appendChild(menu.row);
      const answer = fieldRow(t('opt_field_menu_answer'), MASK, 'mono');
      answer.ops.appendChild(maskToggle(answer.value, e.extra.answer));
      answer.ops.appendChild(linkButton(t('opt_copy'), () => copyPassword(e.extra.answer)));
      fields.appendChild(answer.row);
    }
    const url = fieldRow(t('opt_field_url'), siteUrl(e));
    url.ops.appendChild(linkButton(t('opt_copy'), () => copyText(siteUrl(e))));
    fields.appendChild(url.row);
    const note = fieldRow(t('opt_field_note'), e.note || t('opt_note_empty'), e.note ? 'note' : 'note empty');
    note.ops.appendChild(linkButton(e.note ? t('opt_edit') : t('opt_note_write'), () => editNote(e, note.row)));
    fields.appendChild(note.row);
    // 改過密碼的帳號可以展開看之前的
    if (e.history && e.history.length) {
      const more = el('div', 'more');
      const list = el('div');
      list.hidden = true;
      for (const h of e.history) {
        const line = el('div', 'old');
        line.appendChild(el('span', 'muted', t('opt_history_replaced_at', fmtDate(h.changedAt))));
        const mask = el('span', null, MASK);
        line.appendChild(mask);
        line.appendChild(maskToggle(mask, h.password));
        line.appendChild(linkButton(t('opt_copy'), () => copyPassword(h.password)));
        list.appendChild(line);
      }
      const toggle = linkButton(t('opt_history_toggle', e.history.length), () => {
        list.hidden = !list.hidden;
        toggle.setAttribute('aria-expanded', String(!list.hidden));
      });
      toggle.setAttribute('aria-expanded', 'false');
      more.appendChild(toggle);
      more.appendChild(list);
      fields.appendChild(more);
    }
    box.appendChild(fields);

    const master = !!state.settings.autoFill;
    const fillOn = !(state.settings.noAutoFillHosts || []).includes(e.host);
    const submitOn = (state.settings.autoSubmitHosts || []).includes(e.host);
    const switches = el('div', 'card switches');
    switches.appendChild(switchRow(t('opt_site_col_fill'), fillOn, !master, (on) => setSiteSwitch('autoFill.setSite', e.host, on)));
    switches.appendChild(switchRow(t('opt_site_col_submit'), submitOn, !master || !fillOn, (on) => setSiteSwitch('autoSubmit.set', e.host, on)));
    if (!master) switches.appendChild(el('div', 'help', t('opt_site_master_off')));
    box.appendChild(switches);
    pane.appendChild(box);
  }

  async function removeField(e, index, label) {
    if (!confirm(t('opt_confirm_remove_field', label))) return;
    const res = await sendOrToast({ type: 'entries.removeField', id: e.id, index }, (reason) => t('opt_delete_failed', reason));
    if (!res.ok) return;
    await PK.options.load();
  }

  async function removeExtra(e) {
    if (!confirm(t('opt_confirm_remove_menu'))) return;
    const res = await sendOrToast({ type: 'entries.removeExtra', id: e.id }, (reason) => t('opt_delete_failed', reason));
    if (!res.ok) return;
    await PK.options.load();
  }

  // 備註原地改：那一列換成輸入框。Ctrl+Enter 存，Esc 放棄
  function editNote(e, row) {
    row.classList.add('editing');
    row.textContent = '';
    row.appendChild(el('span', 'label', t('opt_field_note')));
    const box = el('div', 'note-edit');
    const area = el('textarea');
    area.rows = 3;
    area.value = e.note || '';
    area.setAttribute('aria-label', t('opt_field_note'));
    const actions = el('div', 'row end');
    const cancel = el('button', 'small', t('opt_cancel'));
    const save = el('button', 'primary small', t('opt_save'));
    actions.appendChild(cancel);
    actions.appendChild(save);
    box.appendChild(area);
    box.appendChild(actions);
    row.appendChild(box);
    area.focus();
    cancel.addEventListener('click', renderDetail);
    save.addEventListener('click', () => saveNote(e, area.value));
    area.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        renderDetail();
      } else if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        saveNote(e, area.value);
      }
    });
  }

  // 網址、帳號、密碼照舊送回去，只換備註。密碼沒變，背景程式不會多記一筆舊密碼
  async function saveNote(e, value) {
    const res = await sendOrToast({ type: 'entries.save', id: e.id, entry: { url: siteUrl(e), username: e.username, password: e.password, note: value.trim() } }, (reason) => t('opt_note_failed', reason));
    if (!res.ok) return;
    toast(t('opt_note_saved'));
    await PK.options.load();
  }

  PK.entryDetail = { renderDetail };
})();
