'use strict';
// 管理頁各個分頁共用的小元件：圖示、日期寫法、帳號的稱呼、連結樣子的按鈕、叫背景程式。
(() => {
  const PK = (globalThis.PK ??= {});
  const { formatLang, t } = PK.i18n;
  const { el } = PK.page;
  const { copy, send, sendOrToast, toast } = PK.page.pageHelpers({ noResponse: () => t('opt_no_response'), toastMs: 2500, copyFailed: (reason) => t('opt_copy_failed', reason) });

  const nameOf = (entry) => PK.accountName.of(entry) || t('opt_no_username');

  const copyText = (text) => copy(text, t('opt_copied'));
  const copyPassword = (password) => copy(password, t('opt_password_copied'), { secret: true });

  // 用 createElementNS 建圖示，不用 HTML 字串。d 是一條 path，stroke 用文字顏色
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgIcon(d, className) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of [['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
    if (className) svg.setAttribute('class', className);
    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('d', d);
    svg.appendChild(line);
    return svg;
  }

  function iconBox(d, className) {
    const box = el('span', className || 'tile-icon');
    box.appendChild(svgIcon(d));
    return box;
  }

  const ICON = {
    save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 14h8',
    fill: 'M4 7h16M4 12h10M4 17h7M17 14l3 3-3 3',
    keyboard: 'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8',
    lock: 'M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4',
    key: 'M12 15a4 4 0 1 1-8 0a4 4 0 1 1 8 0zM10.8 12.2L20 3m-3 3l3 3m-6 0l2 2',
    click: 'M9 4v2M4 9h2M5.5 5.5L7 7M12 9l8 3-3.5 1.5L15 17z',
    history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
    shield: 'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z',
    shieldOk: 'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6zM8.5 12l2.5 2.5 4.5-5',
    backup: 'M4 4h16a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4',
    computer: 'M4 5h16v11H4zM8 20h8M12 16v4',
    globe: 'M21 12a9 9 0 1 1-18 0a9 9 0 1 1 18 0zM3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18',
    code: 'M8 6l-6 6 6 6M16 6l6 6-6 6',
    chat: 'M4 5h16v11H8l-4 4zM8 9h8M8 12h5',
    download: 'M12 4v11M7 10l5 5 5-5M4 20h16',
    warning: 'M12 4l9 16H3zM12 10v4M12 17h.01',
    doc: 'M5 4h10l4 4v12H5zM9 12h6M9 16h6',
    external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  };

  // 卡片上、清單上比較短的日期時間，例如 11/25 12:00
  function fmtShort(ts) {
    return new Date(ts).toLocaleString(formatLang(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function fmtDate(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    return d.toLocaleDateString(formatLang()) + ' ' + d.toLocaleTimeString(formatLang(), { hour: '2-digit', minute: '2-digit' });
  }

  function siteUrl(e) {
    return e.origin || 'https://' + e.host;
  }

  function linkButton(text, onClick) {
    const btn = el('button', 'link small', text);
    btn.addEventListener('click', onClick);
    return btn;
  }

  function accountLabel(item) {
    return t('opt_account_label', item.host, nameOf(item));
  }

  PK.parts = { ICON, accountLabel, copy, copyPassword, copyText, fmtDate, fmtShort, iconBox, linkButton, nameOf, send, sendOrToast, siteUrl, svgIcon, toast };
})();
