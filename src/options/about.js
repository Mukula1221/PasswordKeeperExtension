'use strict';
// 「關於」分頁：資料在哪、連結、權限、授權。
(() => {
  const PK = (globalThis.PK ??= {});
  const { formatLang, t } = PK.i18n;
  const { $, el } = PK.page;
  const { isEncryptedMode } = PK.lockRules;
  const pkWebAuthn = PK.webauthnClient;
  const { ICON, iconBox, linkButton, svgIcon } = PK.parts;
  const state = PK.optionsState;

  // 要跟 background/update.js 的 UPDATE_REPO 一樣，tools/check.js 會比對
  const REPO_URL = 'https://github.com/Mukula1221/PasswordKeeperExtension';

  // 使用說明照介面語言挑：繁中、台語看 README，日文看日文版，其他看英文版
  function readmeUrl() {
    const locale = PK.i18n.uiLocale();
    if (locale === 'zh_TW' || locale === 'nan_TW') return REPO_URL + '#readme';
    return REPO_URL + '/blob/main/docs/README.' + (locale === 'ja' ? 'ja' : 'en') + '.md';
  }

  function outLink(a, url) {
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    return a;
  }

  $('aboutSource').href = REPO_URL;
  $('aboutIssues').href = REPO_URL + '/issues';

  // 「你的資料」的一張卡片。kind 是 ok 或 warn，action 是 { text, url } 或 { text, onClick }
  function factTile({ icon, kind, label, value, lines, action }) {
    const tile = el('div', kind === 'warn' ? 'tile fact warn' : 'tile fact');
    tile.appendChild(iconBox(icon, kind ? 'tile-icon ' + kind : 'tile-icon'));
    tile.appendChild(el('div', 'fact-label', label));
    tile.appendChild(el('div', 'fact-value', value));
    for (const line of lines) tile.appendChild(el('div', 'fact-desc', line));
    if (action) {
      const foot = el('div', 'tile-foot');
      if (action.url) foot.appendChild(outLink(el('a', null, action.text + ' →'), action.url));
      else foot.appendChild(linkButton(action.text + ' →', action.onClick));
      tile.appendChild(foot);
    }
    return tile;
  }

  function renderAboutFacts() {
    const box = $('aboutFacts');
    box.textContent = '';
    box.appendChild(
      factTile({
        icon: ICON.computer,
        label: t('opt_about_where_label'),
        value: t('opt_about_where_value'),
        lines: [t('opt_about_where_counts', state.entries.length, state.trash.length), t('opt_about_where_desc')],
      })
    );

    const mode = state.lock ? state.lock.mode : '';
    const name = pkWebAuthn.label();
    const lockLine = {
      hello: () => t('opt_about_lock_hello', name),
      password: () => t('opt_about_lock_password'),
      screen: () => t('opt_about_lock_screen'),
      off: () => t('opt_about_lock_off'),
    }[mode];
    box.appendChild(
      factTile({
        icon: isEncryptedMode(mode) ? ICON.shieldOk : ICON.shield,
        kind: isEncryptedMode(mode) ? 'ok' : mode ? 'warn' : '',
        label: t('opt_lock_mode_title'),
        value: mode ? PK.lockTab.lockModeName(mode, name) : '…',
        lines: lockLine ? [lockLine()] : [],
        action: {
          text: t('opt_about_lock_action'),
          onClick: () => {
            PK.tabs.showTab('settings');
            PK.tabs.openBlock('lockBlock');
          },
        },
      })
    );

    // GitHub 檢查新版：商店版不連，正式版看「每天自動檢查」有沒有開，其他版本按了才連
    const info = state.update;
    const store = !!info && info.channel === 'store';
    let github = t('opt_about_net_github_manual');
    if (store) github = t('opt_about_net_github_store');
    else if (info && info.release && info.auto) github = t('opt_about_net_github_auto');
    box.appendChild(
      factTile({
        icon: ICON.globe,
        label: t('opt_about_net_label'),
        value: store ? t('opt_about_net_hibp_only') : t('opt_about_net_both'),
        lines: [github, t('opt_about_net_hibp')],
        action: { text: t('opt_about_privacy'), url: REPO_URL + '/blob/main/PRIVACY.md' },
      })
    );
  }

  function renderAboutLinks() {
    const box = $('aboutLinks');
    if (box.childElementCount) return;
    const links = [
      [ICON.code, t('opt_about_link_source'), REPO_URL.replace('https://', ''), REPO_URL],
      [ICON.chat, t('opt_about_issue'), t('opt_about_link_issues_desc'), REPO_URL + '/issues'],
      [ICON.download, t('opt_about_link_releases'), t('opt_about_link_releases_desc'), REPO_URL + '/releases'],
      [ICON.shield, t('opt_about_link_privacy'), t('opt_about_link_privacy_desc'), REPO_URL + '/blob/main/PRIVACY.md'],
      [ICON.warning, t('opt_about_link_security'), t('opt_about_link_security_desc'), REPO_URL + '/blob/main/SECURITY.md'],
      [ICON.doc, t('opt_about_link_readme'), t('opt_about_link_readme_desc'), readmeUrl()],
    ];
    for (const [icon, title, desc, url] of links) {
      const a = outLink(el('a', 'link-card'), url);
      a.appendChild(iconBox(icon));
      const texts = el('span', 'texts');
      texts.appendChild(el('span', 'title', title));
      texts.appendChild(el('span', 'desc', desc));
      a.appendChild(texts);
      a.appendChild(svgIcon(ICON.external, 'ext'));
      box.appendChild(a);
    }
  }

  // 權限：manifest 裡有的才列，選用的權限問瀏覽器現在有沒有給
  const PERMISSIONS = [
    { codes: ['http://*/*', 'https://*/*'], host: true, name: () => t('opt_perm_hosts'), why: () => t('opt_perm_hosts_why') },
    { codes: ['storage'], name: () => t('opt_perm_storage'), why: () => t('opt_perm_storage_why') },
    { codes: ['unlimitedStorage'], name: () => t('opt_perm_unlimited'), why: () => t('opt_perm_unlimited_why') },
    { codes: ['activeTab'], name: () => t('opt_perm_active_tab'), why: () => t('opt_perm_active_tab_why') },
    { codes: ['downloads'], name: () => t('opt_perm_downloads'), why: () => t('opt_perm_downloads_why') },
    { codes: ['alarms'], name: () => t('opt_perm_alarms'), why: () => t('opt_perm_alarms_why') },
    { codes: ['idle'], name: () => t('opt_perm_idle'), why: () => t('opt_perm_idle_why') },
    { codes: ['webRequest', 'webRequestAuthProvider'], name: () => t('opt_perm_web_request'), why: () => t('opt_perm_web_request_why') },
    { codes: ['clipboardRead', 'clipboardWrite'], name: () => t('opt_perm_clipboard'), why: () => t('opt_perm_clipboard_why') },
    { codes: ['offscreen'], name: () => t('opt_perm_offscreen'), why: () => t('opt_perm_offscreen_why') },
  ];

  async function permissionState(perm, manifest) {
    const required = manifest.permissions || [];
    const optional = manifest.optional_permissions || [];
    if (perm.host) return (manifest.host_permissions || []).length ? 'always' : null;
    const codes = perm.codes.filter((c) => required.includes(c) || optional.includes(c));
    if (!codes.length) return null;
    if (codes.every((c) => required.includes(c))) return 'always';
    try {
      return (await chrome.permissions.contains({ permissions: codes })) ? 'granted' : 'unused';
    } catch {
      // 瀏覽器不認得這個權限（例如 Firefox 的 offscreen），就是沒用到
      return 'unused';
    }
  }

  async function renderAboutPerms() {
    const manifest = chrome.runtime.getManifest();
    const states = await Promise.all(PERMISSIONS.map((perm) => permissionState(perm, manifest)));
    const box = $('aboutPerms');
    box.textContent = '';
    const STATE = {
      always: ['tag', () => t('opt_perm_always')],
      granted: ['tag ok', () => t('opt_perm_granted')],
      unused: ['tag plain', () => t('opt_perm_unused')],
    };
    PERMISSIONS.forEach((perm, i) => {
      const granted = states[i];
      if (!granted) return;
      const row = el('div', 'perm-row');
      const name = el('span');
      name.appendChild(el('span', 'name', perm.name()));
      name.appendChild(el('code', null, perm.codes.join(', ')));
      row.appendChild(name);
      row.appendChild(el('span', 'why', perm.why()));
      row.appendChild(el('span', STATE[granted][0], STATE[granted][1]()));
      box.appendChild(row);
    });
  }

  function renderAboutCredits() {
    const box = $('aboutCredits');
    if (box.childElementCount) return;
    const { date, count, sources } = PK.commonPasswords;
    const credits = [
      [t('opt_about_mit'), REPO_URL + '/blob/main/LICENSE', 'Copyright (c) 2026 PasswordKeeperExtension contributors'],
      ['EFF Large Wordlist', 'https://www.eff.org/dice', t('opt_about_credit_eff')],
      ['Pwned Passwords', 'https://haveibeenpwned.com/Passwords', t('opt_about_credit_hibp')],
      [t('opt_about_credit_common'), '', t('opt_about_credit_common_desc', date, count.toLocaleString(formatLang()))],
      ...sources.map((s) => [s.name, s.url, s.license]),
    ];
    for (const [name, url, desc] of credits) {
      const line = el('div', 'credit');
      line.appendChild(url ? outLink(el('a', null, name), url) : el('b', null, name));
      line.appendChild(el('span', 'muted', desc));
      box.appendChild(line);
    }
  }

  function renderAbout() {
    const badges = $('aboutBadges');
    badges.textContent = '';
    const version = PK.versions.currentVersion();
    if (version) badges.appendChild(el('span', null, 'v' + version));
    if (state.update) badges.appendChild(el('span', null, PK.versions.channelName(state.update.channel)));
    if (state.update && state.update.channel !== 'store' && state.update.available) badges.appendChild(el('span', null, t('opt_update_summary_available', state.update.latest.version)));
    badges.appendChild(el('span', null, t('opt_about_mit')));
    renderAboutFacts();
    renderAboutLinks();
    renderAboutCredits();
  }

  // 在設定分頁打開剪貼簿清除，或在瀏覽器的擴充功能頁收回權限，不用重新整理就會更新
  chrome.permissions.onAdded.addListener(renderAboutPerms);
  chrome.permissions.onRemoved.addListener(renderAboutPerms);

  PK.about = { renderAbout, renderAboutPerms };
})();
