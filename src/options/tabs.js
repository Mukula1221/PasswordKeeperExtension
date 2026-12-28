'use strict';
// 管理頁左側欄的分頁切換。網址後面的 #backup 之類會直接開到那一頁，小視窗的備份提醒就是這樣連過來的。
(() => {
  const PK = (globalThis.PK ??= {});
  const { $ } = PK.page;

  function openBlock(id) {
    const block = $(id);
    block.open = true;
    block.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  for (const b of document.querySelectorAll('.jump button')) b.addEventListener('click', () => openBlock(b.dataset.jump));

  const TABS = ['passwords', 'backup', 'settings', 'trash', 'help', 'versions', 'about'];

  function showTab(name) {
    if (!TABS.includes(name)) name = 'passwords';
    for (const tab of TABS) $('tab-' + tab).hidden = tab !== name;
    for (const b of document.querySelectorAll('.tab[data-tab]')) {
      b.classList.toggle('active', b.dataset.tab === name);
      if (b.dataset.tab === name) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
  }

  for (const b of document.querySelectorAll('.tab[data-tab]')) b.addEventListener('click', () => showTab(b.dataset.tab));
  window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));

  // 捲軸從表格標題下面才開始，要知道標題多高。各網站表的標題有兩行，視窗窄時字會折行，所以用量的。
  const tableHeadObserver = new ResizeObserver((items) => {
    for (const { target } of items) {
      target.closest('.table-frame').style.setProperty('--head-height', target.getBoundingClientRect().height + 'px');
    }
  });
  for (const head of document.querySelectorAll('.table-frame thead')) tableHeadObserver.observe(head);

  PK.tabs = { openBlock, showTab };
})();
