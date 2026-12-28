'use strict';
// 「設定」分頁的自動點選：列出規則、改規則、排順序、手動新增。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t, tn } = PK.i18n;
  const { $, el } = PK.page;
  const { CLICK_SEC_MAX } = PK.limits;
  const { tipIcon } = PK.tip;
  const { send, sendOrToast, toast } = PK.parts;
  const state = PK.optionsState;

  const CLICK_WHEN = [
    ['afterFill', t('opt_when_after_fill')],
    ['onLoad', t('opt_when_on_load')],
  ];
  const CLICK_MISSING = [
    ['skip', t('opt_missing_skip')],
    ['stop', t('opt_missing_stop')],
  ];
  const RULE_TIPS = {
    host: t('opt_rule_tip_host'),
    path: t('opt_rule_tip_path'),
    selector: t('opt_rule_tip_selector'),
    text: t('opt_rule_tip_text'),
    when: t('opt_rule_tip_when'),
    interval: t('opt_rule_tip_interval'),
    missing: t('opt_rule_tip_missing'),
  };
  // 使用者開合過的網站。重畫時要留著，不然改一條規則整塊就收起來。
  const ruleSiteOpen = new Map();
  // 寫法有問題、還沒存的選擇器。重畫時要留著，不然打的內容會不見。鍵是規則 id，值是 { value, error }。
  const ruleSelectorDrafts = new Map();

  // 「自動填完才點」要有帳號、自動填入要開著才會動。不標出來的話，使用者會以為規則壞了。
  function clickRuleNote(rule) {
    if (rule.when !== 'afterFill') return '';
    if (!state.entries.some((e) => e.host === rule.host)) return t('opt_rule_note_no_account');
    if (!state.settings.autoFill || (state.settings.noAutoFillHosts || []).includes(rule.host)) return t('opt_rule_note_fill_off');
    return '';
  }

  // 回傳改好的那條規則，失敗回傳 null
  async function updateClickRule(id, patch) {
    const res = await sendOrToast({ type: 'clickRules.update', id, patch }, (reason) => t('opt_setting_failed', reason));
    if (!res.ok) return null;
    state.settings = res.data;
    return state.settings.clickRules.find((r) => r.id === id) || null;
  }

  function selectorProblem(value) {
    if (!value) return t('opt_selector_empty');
    try {
      document.createDocumentFragment().querySelector(value);
      return '';
    } catch {
      return t('opt_selector_invalid');
    }
  }

  function ruleCardOf(id) {
    return [...document.querySelectorAll('.rule-card')].find((c) => c.dataset.ruleId === id);
  }

  async function moveClickRule(rule, siteRules, step) {
    const ids = siteRules.map((r) => r.id);
    const from = ids.indexOf(rule.id);
    ids.splice(from, 1);
    ids.splice(from + step, 0, rule.id);
    const res = await sendOrToast({ type: 'clickRules.reorder', host: rule.host, ids }, (reason) => t('opt_reorder_failed', reason));
    if (!res.ok) return;
    state.settings = res.data;
    renderClickRules();
    const card = ruleCardOf(rule.id);
    card.classList.add('moved');
    // 重畫後按鈕換了一顆，焦點要放回去，用鍵盤才能連續移動。移到頭了就換另一顆。
    const order = step < 0 ? ['.rule-up', '.rule-down'] : ['.rule-down', '.rule-up'];
    const next = order.map((s) => card.querySelector(s)).find((b) => !b.disabled);
    if (next) next.focus();
  }

  // 一個欄位：標籤在上面、欄位在下面。整個包在 label 裡，點標籤文字也會跳到欄位。
  function ruleField(className, name, tip, control) {
    const field = el('label', 'rule-field ' + className);
    const title = el('span', 'rule-field-name', name);
    title.appendChild(tipIcon(tip));
    field.appendChild(title);
    field.appendChild(control);
    return field;
  }

  function ruleSelectorBox(value) {
    const box = el('textarea', 'rule-selector');
    box.rows = 1;
    box.spellcheck = false;
    box.value = value;
    // 選擇器不會換行，Enter 當作改完
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      box.blur();
    });
    return box;
  }

  function ruleIntervalBox(value) {
    const box = el('input', 'rule-interval');
    box.type = 'number';
    box.min = 1;
    box.max = CLICK_SEC_MAX;
    box.step = 1;
    box.value = value;
    return box;
  }

  function ruleSelect(className, options, value) {
    const select = el('select', className);
    for (const [optionValue, label] of options) {
      const option = el('option', null, label);
      option.value = optionValue;
      select.appendChild(option);
    }
    select.value = value;
    return select;
  }

  function ruleCard(rule, index, siteRules, showCount) {
    const card = el('div', 'rule-card');
    card.dataset.ruleId = rule.id;
    card.classList.toggle('off', !rule.enabled);
    const isLast = index === siteRules.length - 1;

    const head = el('div', 'rule-head');
    head.appendChild(el('span', 'rule-no', t('opt_rule_no', index + 1)));
    const up = el('button', 'small rule-up', '▲');
    up.title = t('opt_move_up');
    up.disabled = index === 0;
    up.addEventListener('click', () => moveClickRule(rule, siteRules, -1));
    head.appendChild(up);
    const down = el('button', 'small rule-down', '▼');
    down.title = t('opt_move_down');
    down.disabled = isLast;
    down.addEventListener('click', () => moveClickRule(rule, siteRules, 1));
    head.appendChild(down);

    const enabledLabel = el('label', 'inline push');
    const enabled = el('input', 'rule-enabled');
    enabled.type = 'checkbox';
    enabled.checked = !!rule.enabled;
    enabled.addEventListener('change', async () => {
      const saved = await updateClickRule(rule.id, { enabled: enabled.checked });
      if (saved) rule.enabled = saved.enabled;
      enabled.checked = !!rule.enabled;
      card.classList.toggle('off', !rule.enabled);
      showCount();
    });
    enabledLabel.appendChild(enabled);
    enabledLabel.appendChild(el('span', null, t('opt_rule_enabled')));
    head.appendChild(enabledLabel);

    const del = el('button', 'small danger rule-delete', t('opt_delete'));
    del.addEventListener('click', async () => {
      if (!confirm(t('opt_confirm_delete_rule', rule.host))) return;
      const res = await sendOrToast({ type: 'clickRules.delete', id: rule.id }, (reason) => t('opt_delete_failed', reason));
      if (!res.ok) return;
      state.settings = res.data;
      ruleSelectorDrafts.delete(rule.id);
      renderClickRules();
    });
    head.appendChild(del);
    card.appendChild(head);

    const fields = el('div', 'rule-fields');

    const text = el('input', 'rule-text');
    text.type = 'text';
    text.value = rule.text || '';
    text.addEventListener('change', async () => {
      const saved = await updateClickRule(rule.id, { text: text.value });
      if (saved) rule.text = saved.text;
      text.value = rule.text || '';
    });
    fields.appendChild(ruleField('half', t('opt_rule_field_text'), RULE_TIPS.text, text));

    const path = el('input', 'rule-path');
    path.type = 'text';
    path.value = rule.path;
    path.spellcheck = false;
    path.addEventListener('change', async () => {
      const saved = await updateClickRule(rule.id, { path: path.value });
      // 背景程式可能修過（貼整個網址時只留路徑），失敗就放回原本的
      if (saved) rule.path = saved.path;
      path.value = rule.path;
    });
    fields.appendChild(ruleField('half', t('opt_rule_field_path'), RULE_TIPS.path, path));

    const draft = ruleSelectorDrafts.get(rule.id);
    const selector = ruleSelectorBox(draft ? draft.value : rule.selector);
    const selectorError = el('div', 'error', draft ? draft.error : '');
    selector.addEventListener('change', async () => {
      const value = selector.value.trim();
      let error = selectorProblem(value);
      let saved = null;
      if (!error) {
        const res = await send({ type: 'clickRules.update', id: rule.id, patch: { selector: value } });
        if (res.ok) {
          state.settings = res.data;
          saved = state.settings.clickRules.find((r) => r.id === rule.id);
        } else {
          error = res.error;
        }
      }
      selectorError.textContent = error;
      if (error) {
        ruleSelectorDrafts.set(rule.id, { value: selector.value, error });
        return;
      }
      ruleSelectorDrafts.delete(rule.id);
      if (!saved) return;
      selector.value = saved.selector;
      rule.selector = saved.selector;
      if (saved.text !== (rule.text || '')) toast(t('opt_rule_text_cleared'));
      rule.text = saved.text;
      text.value = saved.text;
    });
    const selectorField = ruleField('full', t('opt_rule_field_selector'), t('opt_rule_tip_selector_edit', RULE_TIPS.selector), selector);
    selectorField.appendChild(selectorError);
    fields.appendChild(selectorField);

    const when = ruleSelect('rule-when', CLICK_WHEN, rule.when);
    const note = el('div', 'muted rule-note', clickRuleNote(rule));
    when.addEventListener('change', async () => {
      const saved = await updateClickRule(rule.id, { when: when.value });
      if (saved) rule.when = saved.when;
      when.value = rule.when;
      note.textContent = clickRuleNote(rule);
    });
    const whenField = ruleField('third', t('opt_rule_field_when'), RULE_TIPS.when, when);
    whenField.appendChild(note);
    fields.appendChild(whenField);

    const interval = ruleIntervalBox(rule.intervalSec || '');
    interval.placeholder = t('opt_interval_placeholder', state.settings.clickIntervalSec);
    interval.addEventListener('change', async () => {
      const raw = interval.value.trim();
      const saved = await updateClickRule(rule.id, { intervalSec: raw === '' ? null : Number(raw) });
      if (saved) rule.intervalSec = saved.intervalSec;
      interval.value = rule.intervalSec || '';
    });
    fields.appendChild(ruleField('third', t('opt_rule_field_interval'), RULE_TIPS.interval, interval));

    const missing = ruleSelect('rule-missing', CLICK_MISSING, rule.onMissing === 'stop' ? 'stop' : 'skip');
    // 最後一條後面沒有別條，選哪個都一樣
    missing.disabled = isLast;
    if (isLast) missing.title = t('opt_missing_last_title');
    missing.addEventListener('change', async () => {
      const saved = await updateClickRule(rule.id, { onMissing: missing.value });
      if (saved) rule.onMissing = saved.onMissing;
      missing.value = rule.onMissing === 'stop' ? 'stop' : 'skip';
    });
    fields.appendChild(ruleField('third', t('opt_rule_field_missing'), RULE_TIPS.missing, missing));

    card.appendChild(fields);
    return card;
  }

  function ruleSite(host, siteRules, onlySite) {
    const site = el('details', 'rule-site');
    // 沒開合過的網站：只有一個網站就展開，好幾個就收著，才看得到全部有哪些網站
    site.open = ruleSiteOpen.has(host) ? ruleSiteOpen.get(host) : onlySite;
    site.addEventListener('toggle', () => ruleSiteOpen.set(host, site.open));

    const summary = el('summary', null, host);
    const count = el('span', 'muted');
    const showCount = () => {
      const off = siteRules.filter((r) => !r.enabled).length;
      count.textContent = off ? tn('opt_rule_count_off', siteRules.length, off) : tn('opt_rule_count', siteRules.length);
    };
    showCount();
    summary.appendChild(count);
    site.appendChild(summary);

    const list = el('div', 'rule-list');
    siteRules.forEach((rule, i) => list.appendChild(ruleCard(rule, i, siteRules, showCount)));
    const add = el('button', 'small rule-add', t('opt_add_button'));
    add.addEventListener('click', () => openRuleDialog(host));
    list.appendChild(add);
    site.appendChild(list);
    return site;
  }

  function renderClickRules() {
    $('clickInterval').value = state.settings.clickIntervalSec;
    $('logoutPause').value = state.settings.logoutPauseSec;
    const rules = state.settings.clickRules || [];
    $('ruleEmpty').hidden = rules.length > 0;
    $('ruleSites').hidden = rules.length === 0;
    const hosts = [...new Set(rules.map((r) => r.host))].sort((a, b) => a.localeCompare(b));
    const box = $('ruleSites');
    box.textContent = '';
    // 同網站裡的先後就是點的順序，filter 不會打亂
    for (const host of hosts) box.appendChild(ruleSite(host, rules.filter((r) => r.host === host), hosts.length === 1));
  }

  // 失敗（空白、不是整數）就放回原本的
  async function saveClickTiming(field, input) {
    const raw = input.value.trim();
    const res = await send({ type: 'clickRules.timing', [field]: raw === '' ? null : Number(raw) });
    if (res.ok) state.settings = res.data;
    else toast(t('opt_setting_failed', res.error));
    // 規則的間隔欄要跟著顯示新的預設值
    renderClickRules();
  }
  $('clickInterval').addEventListener('change', (e) => saveClickTiming('clickIntervalSec', e.target));
  $('logoutPause').addEventListener('change', (e) => saveClickTiming('logoutPauseSec', e.target));

  function newRuleInput(id, placeholder) {
    const input = el('input');
    input.id = id;
    input.type = 'text';
    input.spellcheck = false;
    input.placeholder = placeholder;
    return input;
  }

  const ruleForm = {
    host: newRuleInput('newRuleHost', 'example.com.tw'),
    path: newRuleInput('newRulePath', t('opt_rule_path_placeholder')),
    selector: ruleSelectorBox(''),
    text: newRuleInput('newRuleText', ''),
    when: ruleSelect('', CLICK_WHEN, 'afterFill'),
    interval: ruleIntervalBox(''),
  };
  ruleForm.selector.id = 'newRuleSelector';
  ruleForm.selector.placeholder = '#login';
  ruleForm.when.id = 'newRuleWhen';
  ruleForm.interval.id = 'newRuleInterval';

  const ruleFormNote = el('div', 'muted rule-note');
  const ruleFormErrors = {};

  for (const [key, className, name, tip] of [
    ['host', 'half', t('opt_rule_field_host'), RULE_TIPS.host],
    ['path', 'half', t('opt_rule_field_path'), RULE_TIPS.path],
    ['selector', 'full', t('opt_rule_field_selector'), RULE_TIPS.selector],
    ['text', 'third', t('opt_rule_field_text'), RULE_TIPS.text],
    ['when', 'third', t('opt_rule_field_when'), RULE_TIPS.when],
    ['interval', 'third', t('opt_rule_field_interval'), RULE_TIPS.interval],
  ]) {
    const field = ruleField(className, name, tip, ruleForm[key]);
    if (key === 'when') field.appendChild(ruleFormNote);
    ruleFormErrors[key] = el('div', 'error');
    field.appendChild(ruleFormErrors[key]);
    $('ruleDialogFields').appendChild(field);
  }

  function showRuleFormErrors(errors) {
    for (const [key, box] of Object.entries(ruleFormErrors)) box.textContent = errors[key] || '';
    $('ruleDialogError').textContent = errors.form || '';
  }

  function showRuleFormNote() {
    const host = ruleForm.host.value.trim().toLowerCase();
    ruleFormNote.textContent = host ? clickRuleNote({ host, when: ruleForm.when.value }) : '';
  }

  // 貼整個網址時拆成網站和網址。跟在網頁上選按鈕時記的一樣：不留查詢字串，#/ 或 #! 開頭的 hash 才算路徑。
  // 只打網域、沒有路徑時 path 是空字串。看不懂就回傳 null。
  function splitRuleUrl(raw) {
    const text = raw.trim();
    const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text);
    if (text.startsWith('/') || (hasScheme && !/^https?:\/\//i.test(text))) return null;
    let url;
    try {
      url = new URL(hasScheme ? text : 'https://' + text);
    } catch {
      return null;
    }
    // new URL 不會擋空白和 *，會變成 %20、%2A
    if (!PK.domain.isHostName(url.hostname)) return null;
    const route = /^#[/!]/.test(url.hash) ? url.hash.split('?')[0] : '';
    const hasPath = /[/?#]/.test(text.replace(/^https?:\/\//i, ''));
    return { host: url.hostname, path: hasPath ? url.pathname + route : '' };
  }

  function openRuleDialog(host) {
    ruleForm.host.value = host || '';
    ruleForm.path.value = '';
    ruleForm.selector.value = '';
    ruleForm.text.value = '';
    ruleForm.when.value = 'afterFill';
    ruleForm.interval.value = '';
    ruleForm.interval.placeholder = t('opt_interval_placeholder', state.settings.clickIntervalSec);
    showRuleFormErrors({});
    showRuleFormNote();
    $('ruleDialog').showModal();
    (host ? ruleForm.path : ruleForm.host).focus();
  }

  $('ruleAdd').addEventListener('click', () => openRuleDialog(''));
  $('ruleDialogCancel').addEventListener('click', () => $('ruleDialog').close());
  ruleForm.when.addEventListener('change', showRuleFormNote);

  ruleForm.host.addEventListener('change', () => {
    const site = splitRuleUrl(ruleForm.host.value);
    if (site) {
      ruleForm.host.value = site.host;
      if (site.path) ruleForm.path.value = site.path;
    }
    showRuleFormNote();
  });

  // 整個網址貼到這一欄也要拆開，留著查詢字串的話，下次網址不一樣就不會點
  ruleForm.path.addEventListener('change', () => {
    if (!/^https?:\/\//i.test(ruleForm.path.value.trim())) return;
    const site = splitRuleUrl(ruleForm.path.value);
    if (!site) return;
    ruleForm.path.value = site.path || '/';
    if (!ruleForm.host.value.trim()) ruleForm.host.value = site.host;
    showRuleFormNote();
  });

  $('ruleDialogSave').addEventListener('click', async () => {
    const site = splitRuleUrl(ruleForm.host.value);
    const path = ruleForm.path.value.trim();
    const selector = ruleForm.selector.value.trim();
    const rawInterval = ruleForm.interval.value.trim();
    const intervalSec = Number(rawInterval);
    const errors = {
      host: ruleForm.host.value.trim() ? (site ? '' : t('opt_rule_host_invalid')) : t('opt_rule_host_empty'),
      path: path ? '' : t('opt_rule_path_empty'),
      selector: selectorProblem(selector),
      interval: !rawInterval || (Number.isInteger(intervalSec) && intervalSec >= 1 && intervalSec <= CLICK_SEC_MAX) ? '' : t('opt_rule_interval_invalid'),
    };
    showRuleFormErrors(errors);
    if (Object.values(errors).some(Boolean)) return;
    const rule = { host: site.host, path, selector, text: ruleForm.text.value, when: ruleForm.when.value };
    if (rawInterval) rule.intervalSec = intervalSec;
    const res = await send({ type: 'clickRules.add', rule });
    if (!res.ok) {
      showRuleFormErrors({ form: res.error });
      return;
    }
    state.settings = res.data;
    $('ruleDialog').close();
    ruleSiteOpen.set(site.host, true);
    renderClickRules();
    const siteRules = state.settings.clickRules.filter((r) => r.host === site.host);
    const card = ruleCardOf(siteRules[siteRules.length - 1].id);
    card.classList.add('moved');
    card.scrollIntoView({ block: 'nearest' });
    toast(t('opt_added'));
  });

  PK.ruleEditor = { openRuleDialog, renderClickRules, ruleSiteOpen };
})();
