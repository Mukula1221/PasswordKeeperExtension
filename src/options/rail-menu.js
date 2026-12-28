'use strict';
// 左側欄最下面的語言、色系選單。
(() => {
  const PK = (globalThis.PK ??= {});
  const { rememberLocale, t } = PK.i18n;
  const { $ } = PK.page;
  const { send, sendOrToast, toast } = PK.parts;

  // 每個選單的關閉函式，打開一個選單前先關掉別的
  const menuClosers = [];

  function closeMenus() {
    for (const close of menuClosers) close(false);
  }

  // 按鈕按了打開選單。上下鍵、Home、End 移動，Enter 或空白鍵選，Esc 關掉並回到按鈕，點選單外面也會關。
  // refresh 在打開前叫，選單上打勾的項目才會是最新的。
  function setupMenu(button, menu, refresh, onPick) {
    const items = () => [...menu.querySelectorAll('[role="menuitemradio"]')];
    // 選單是 position: fixed，放在按鈕右邊；左側欄變成最上面一排時，放在按鈕下面
    function place() {
      const r = button.getBoundingClientRect();
      const gap = 8;
      if (matchMedia('(max-width: 640px)').matches) {
        menu.style.left = Math.max(gap, Math.min(r.left, innerWidth - menu.offsetWidth - gap)) + 'px';
        menu.style.top = r.bottom + 6 + 'px';
      } else {
        menu.style.left = r.right + gap + 'px';
        menu.style.top = Math.max(gap, Math.min(r.top, innerHeight - menu.offsetHeight - gap)) + 'px';
      }
    }
    function close(focusButton) {
      if (menu.hidden) return;
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      if (focusButton) button.focus();
    }
    function open() {
      closeMenus();
      refresh();
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      place();
      (items().find((x) => x.getAttribute('aria-checked') === 'true') || items()[0]).focus();
    }
    button.addEventListener('click', () => (menu.hidden ? open() : close(true)));
    menu.addEventListener('keydown', (e) => {
      const list = items();
      const i = list.indexOf(document.activeElement);
      const go = (n) => {
        e.preventDefault();
        list[(n + list.length) % list.length].focus();
      };
      if (e.key === 'ArrowDown') go(i + 1);
      else if (e.key === 'ArrowUp') go(i - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(list.length - 1);
      else if (e.key === 'Escape') {
        e.preventDefault();
        close(true);
      } else if (e.key === 'Tab') close(false);
    });
    for (const item of items()) {
      item.addEventListener('click', () => {
        close(true);
        onPick(item);
      });
    }
    menuClosers.push(close);
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.rail-menu')) closeMenus();
  });
  window.addEventListener('resize', closeMenus);

  function markChecked(menu, attr, value) {
    for (const item of menu.querySelectorAll('[role="menuitemradio"]')) item.setAttribute('aria-checked', String(item.getAttribute(attr) === value));
  }

  // 介面語言。auto 是跟著瀏覽器，旁邊寫出瀏覽器挑的是哪一種
  let languageNow = 'auto';

  async function renderLanguagePicker() {
    const res = await sendOrToast({ type: 'language.get' }, (reason) => t('opt_lang_failed', reason));
    if (!res.ok) return;
    const names = {
      zh_TW: t('lang_name_zh_TW'),
      nan_TW: t('lang_name_nan_TW'),
      en: t('lang_name_en'),
      ja: t('lang_name_ja'),
      ko: t('lang_name_ko'),
      de: t('lang_name_de'),
      ru: t('lang_name_ru'),
      th: t('lang_name_th'),
    };
    $('langAuto').textContent = t('opt_lang_auto', names[res.data.browserLocale] || names.en);
    languageNow = res.data.language;
    markChecked($('langMenu'), 'data-lang', languageNow);
  }

  // 選了就存起來，這一頁重新整理成新的語言。小視窗、解鎖視窗下次打開就是新語言，開著的網頁會收到變更自己換
  setupMenu(
    $('langButton'),
    $('langMenu'),
    () => markChecked($('langMenu'), 'data-lang', languageNow),
    async (item) => {
      const language = item.dataset.lang;
      if (language === languageNow) return;
      const res = await send({ type: 'language.set', language });
      if (!res.ok) {
        toast(t('opt_lang_failed', res.error));
        await renderLanguagePicker();
        return;
      }
      rememberLocale(language === 'auto' ? null : language);
      location.reload();
    }
  );

  // 色系。選了先換這一頁，再請背景程式存起來；開著的小視窗、網頁上的提示收到 storage 的變更自己換
  const renderThemePicker = () => markChecked($('themeMenu'), 'data-theme-choice', PK.theme.currentChoice());

  setupMenu($('themeButton'), $('themeMenu'), renderThemePicker, async (item) => {
    const choice = item.dataset.themeChoice;
    const before = PK.theme.currentChoice();
    if (choice === before) return;
    PK.theme.useTheme(choice);
    renderThemePicker();
    const res = await send({ type: 'theme.set', theme: choice });
    if (!res.ok) {
      PK.theme.useTheme(before);
      renderThemePicker();
      toast(t('opt_theme_failed', res.error));
    }
  });

  renderThemePicker();

  PK.railMenu = { renderLanguagePicker };
})();
