'use strict';
// 「密碼」分頁上方的健檢：重複使用、太弱、太久沒換、還在用 HTTP、外洩。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t, tn } = PK.i18n;
  const { $, el } = PK.page;
  const { DAY_MS } = PK.limits;
  const { accountLabel, fmtDate, linkButton, send, sendOrToast, toast } = PK.parts;
  const state = PK.optionsState;

  // reason 是 weak-passwords.js 的 weakReason() 回傳的
  function weakText(e, reason) {
    return {
      short: () => tn('opt_health_weak_short', e.password.length),
      classes: () => t('opt_health_weak_classes'),
      common: () => t('opt_health_weak_common'),
      personal: () => t('opt_health_weak_personal'),
      pattern: () => t('opt_health_weak_pattern'),
      word: () => t('opt_health_weak_word'),
    }[reason]();
  }

  // 外洩檢查的結果：帳號 id → 在外洩名單出現過幾次。只放在這一頁，不存，關掉管理頁就沒了
  let breachCounts = null;

  // 重複的項目：網站只差開頭的 www.，帳號和密碼都一樣。jira.example.com 和 gitlab.example.com 是不同系統，不算重複
  const sameSite = (host) => String(host || '').toLowerCase().replace(/^www\./, '');

  // 清單上方是健檢的標籤，只列有問題的項目。點一個標籤，清單只列有那個問題的帳號，再點一次取消。
  // 每個帳號的問題寫在右邊詳細資料的最上面。
  function renderHealth() {
    state.issuesById = new Map();
    const chips = $('healthChips');
    const summary = $('healthSummary');
    chips.textContent = '';
    summary.textContent = '';
    summary.className = '';
    $('breachWrap').hidden = !state.entries.length;
    if (!state.entries.length) {
      state.healthFilter = null;
      return;
    }
    const byPassword = new Map();
    for (const e of state.entries) {
      if (!byPassword.has(e.password)) byPassword.set(e.password, []);
      byPassword.get(e.password).push(e);
    }
    const reused = [...byPassword.values()].filter((g) => g.length >= 2);
    const weak = state.entries.map((e) => [e, PK.weakPasswords.weakReason(e)]).filter(([, reason]) => reason);
    const yearAgo = Date.now() - 365 * DAY_MS;
    const old = state.entries.filter((e) => (e.passwordChangedAt || e.createdAt || 0) < yearAgo);
    // 還在用 http 的網址。公司內部設備很多只有 http，按過「忽略」的不列
    const ignored = new Set(state.settings.healthIgnoreHttp || []);
    const httpAll = state.entries.filter((e) => /^http:/i.test(e.origin || ''));
    const http = httpAll.filter((e) => !ignored.has(e.id));
    const ignoredCount = httpAll.length - http.length;
    const bySite = new Map();
    for (const e of state.entries) {
      const key = sameSite(e.host) + '\n' + e.username + '\n' + e.password;
      if (!bySite.has(key)) bySite.set(key, []);
      bySite.get(key).push(e);
    }
    const dups = [...bySite.values()].filter((g) => g.length >= 2);
    const breached = breachCounts ? state.entries.filter((e) => breachCounts.has(e.id)) : [];

    const add = (e, kind, text, action) => {
      if (!state.issuesById.has(e.id)) state.issuesById.set(e.id, []);
      state.issuesById.get(e.id).push({ kind, text, action });
    };
    // 同一組裡其他的帳號，例如「gitlab.example.com、mail.example.com」
    const others = (group, e) =>
      [...new Set(group.filter((x) => x !== e).map((x) => accountLabel(x)))].join(t('opt_health_part_sep'));
    for (const e of breached) add(e, 'breached', tn('opt_health_breached', breachCounts.get(e.id)));
    for (const g of reused) for (const e of g) add(e, 'reused', t('opt_health_reused_with', others(g, e)));
    for (const [e, reason] of weak) add(e, 'weak', weakText(e, reason));
    for (const e of old) add(e, 'old', t('opt_health_old', fmtDate(e.passwordChangedAt || e.createdAt)));
    for (const e of http) add(e, 'http', t('opt_health_http'), linkButton(t('opt_health_http_ignore'), () => setHttpIgnored([...ignored, e.id])));
    for (const g of dups) for (const e of g) add(e, 'dup', t('opt_health_dup_with', others(g, e)));

    const parts = [
      ['breached', breached.length && tn('opt_health_part_breached', breached.length)],
      ['reused', reused.length && tn('opt_health_part_reused', reused.length)],
      ['weak', weak.length && tn('opt_health_part_weak', weak.length)],
      ['old', old.length && tn('opt_health_part_old', old.length)],
      ['http', http.length && tn('opt_health_part_http', http.length)],
      ['dup', dups.length && tn('opt_health_part_dup', dups.length)],
    ].filter(([, text]) => text);
    if (state.healthFilter && !parts.some(([kind]) => kind === state.healthFilter)) state.healthFilter = null;
    if (!parts.length) {
      summary.textContent = t('opt_health_ok');
      summary.className = 'health-ok';
    }
    for (const [kind, text] of parts) {
      const chip = el('button', 'chip-btn', text);
      chip.setAttribute('aria-pressed', String(state.healthFilter === kind));
      chip.title = t('opt_health_filter_title');
      chip.addEventListener('click', () => {
        state.healthFilter = state.healthFilter === kind ? null : kind;
        renderHealth();
        PK.entryList.renderList();
      });
      chips.appendChild(chip);
    }
    if (ignoredCount) {
      chips.appendChild(el('span', 'muted', tn('opt_health_http_ignored', ignoredCount)));
      chips.appendChild(linkButton(t('opt_health_http_restore'), () => setHttpIgnored([])));
    }
  }

  async function setHttpIgnored(ids) {
    const res = await sendOrToast({ type: 'settings.set', patch: { healthIgnoreHttp: [...new Set(ids)] } }, (reason) => t('opt_setting_failed', reason));
    if (!res.ok) return;
    state.settings = res.data;
    renderHealth();
    PK.entryList.renderList();
  }

  // 外洩密碼檢查。Firefox 要先跳同意視窗，permissions.request 要在使用者按的當下叫，前面不能先 await 別的東西
  $('breachCheck').addEventListener('click', () => {
    const consent = PK.platform.can('dataCollectionConsent') ? chrome.permissions.request({ data_collection: ['authenticationInfo'] }) : Promise.resolve(true);
    consent.then(
      async (granted) => {
        if (!granted) {
          toast(t('opt_breach_need_consent'));
          return;
        }
        const btn = $('breachCheck');
        btn.disabled = true;
        btn.textContent = t('opt_breach_checking');
        const res = await send({ type: 'breach.check' });
        btn.disabled = false;
        btn.textContent = t('opt_breach_check');
        if (!res.ok) {
          toast(res.error);
          return;
        }
        breachCounts = new Map(res.data.found.map((f) => [f.id, f.count]));
        // 有外洩的話，清單直接只列外洩的帳號
        state.healthFilter = res.data.found.length ? 'breached' : state.healthFilter;
        renderHealth();
        PK.entryList.renderList();
        if (res.data.found.length) toast(tn('opt_breach_found', res.data.found.length));
        else toast(tn('opt_breach_none', res.data.checked));
      },
      (err) => toast(t('bg_breach_failed', err.message))
    );
  });

  PK.health = { renderHealth };
})();
