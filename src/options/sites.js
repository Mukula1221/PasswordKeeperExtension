'use strict';
// 「設定」分頁的「各網站」表：每個網站要不要自動填入、自動按登入，按「套用」才存。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t, tn } = PK.i18n;
  const { $, el } = PK.page;
  const { sendOrToast, toast } = PK.parts;
  const state = PK.optionsState;

  // 還沒套用的改動：網站 → { fill, submit }。跟已存的設定一樣就不留。
  let siteDraft = new Map();
  // 目前表格列出的網站，「全選」「清除所有」只動這些
  let siteListed = [];

  function savedSite(host) {
    return { fill: !(state.settings.noAutoFillHosts || []).includes(host), submit: (state.settings.autoSubmitHosts || []).includes(host) };
  }

  function siteState(host) {
    return siteDraft.get(host) || savedSite(host);
  }

  // 自動填入取消時，自動按登入跟著取消，跟背景程式存檔的規則一樣
  function setSiteState(host, next) {
    if (!next.fill) next.submit = false;
    const saved = savedSite(host);
    if (next.fill === saved.fill && next.submit === saved.submit) siteDraft.delete(host);
    else siteDraft.set(host, next);
  }

  // 列出有存帳號的網站。總開關關著時整張表不能改，這個網站的自動填入關著時不能勾自動按登入。
  function renderSites() {
    const counts = new Map();
    for (const e of state.entries) counts.set(e.host, (counts.get(e.host) || 0) + 1);
    // 帳號刪光的網站，或在小視窗改成一樣的網站，就不算還沒套用
    for (const [host, s] of [...siteDraft]) {
      if (counts.has(host)) setSiteState(host, { ...s });
      else siteDraft.delete(host);
    }
    const q = $('siteSearch').value.trim().toLowerCase();
    siteListed = [...counts.keys()].sort().filter((h) => !q || h.includes(q));
    const master = !!state.settings.autoFill;
    $('siteMasterOff').hidden = master;
    $('siteEmpty').hidden = counts.size > 0;
    for (const id of ['siteTools', 'siteTableWrap', 'siteActions']) $(id).hidden = counts.size === 0;
    const tbody = $('siteRows');
    tbody.textContent = '';
    for (const host of siteListed) {
      const s = siteState(host);
      const tr = el('tr', siteDraft.has(host) ? 'dirty' : null);
      tr.appendChild(el('td', null, host));
      tr.appendChild(el('td', 'center', String(counts.get(host))));
      tr.appendChild(siteCheckbox(s.fill, !master, (on) => setSiteState(host, { ...s, fill: on }), host + ' ' + t('opt_site_col_fill')));
      tr.appendChild(siteCheckbox(s.submit, !master || !s.fill, (on) => setSiteState(host, { ...s, submit: on }), host + ' ' + t('opt_site_col_submit')));
      tbody.appendChild(tr);
    }
    if (q && !siteListed.length && counts.size) {
      const tr = el('tr');
      const td = el('td', 'empty', t('opt_site_search_no_match', q));
      td.colSpan = 4;
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
    for (const b of document.querySelectorAll('#siteTable .colbtns button')) b.disabled = !master || !siteListed.length;
    $('siteDirty').textContent = siteDraft.size ? tn('opt_site_dirty', siteDraft.size) : '';
    $('siteDirty').hidden = !siteDraft.size;
    $('siteApply').disabled = !siteDraft.size;
    $('siteCancel').disabled = !siteDraft.size;
  }

  function siteCheckbox(checked, disabled, onChange, label) {
    const td = el('td', 'center');
    const box = el('input', 'switch');
    box.type = 'checkbox';
    box.setAttribute('role', 'switch');
    box.setAttribute('aria-label', label);
    box.checked = checked;
    box.disabled = disabled;
    box.addEventListener('change', () => {
      onChange(box.checked);
      renderSites();
    });
    td.appendChild(box);
    return td;
  }

  // 自動填入關著的網站不能勾自動按登入，所以「自動填完按登入」的全選會跳過那些網站
  for (const b of document.querySelectorAll('#siteTable .colbtns button')) {
    b.addEventListener('click', () => {
      const on = b.dataset.val === '1';
      for (const host of siteListed) {
        const s = siteState(host);
        if (b.dataset.col === 'fill') setSiteState(host, { ...s, fill: on });
        else if (!on || s.fill) setSiteState(host, { ...s, submit: on });
      }
      renderSites();
    });
  }

  $('siteApply').addEventListener('click', async () => {
    const sites = [...siteDraft].map(([host, s]) => ({ host, autoFill: s.fill, autoSubmit: s.submit }));
    if (!sites.length) return;
    const res = await sendOrToast({ type: 'autoFill.setSites', sites }, (reason) => t('opt_apply_failed', reason));
    if (!res.ok) return;
    state.settings = res.data;
    siteDraft.clear();
    toast(tn('opt_site_applied', sites.length));
    renderSites();
    PK.ruleEditor.renderClickRules();
  });

  $('siteCancel').addEventListener('click', () => {
    siteDraft.clear();
    renderSites();
  });

  $('siteSearch').addEventListener('input', renderSites);

  PK.siteTable = { renderSites };
})();
