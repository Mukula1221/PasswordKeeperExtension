'use strict';
// 「說明」分頁：功能卡片和常見問題。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { $, el } = PK.page;
  const { ICON, iconBox, linkButton } = PK.parts;

  // 說明分頁的一張卡片。extra 放在說明下面，例如快捷鍵的按鍵、到別的分頁的連結
  function helpTile(icon, title, body, ...extra) {
    const tile = el('div', 'tile');
    const head = el('div', 'tile-head');
    head.appendChild(iconBox(icon));
    head.appendChild(el('span', null, title));
    tile.appendChild(head);
    tile.appendChild(el('div', 'tile-body', body));
    for (const node of extra) tile.appendChild(node);
    return tile;
  }

  function tileLink(text, onClick) {
    const foot = el('div', 'tile-foot');
    foot.appendChild(linkButton(text + ' →', onClick));
    return foot;
  }

  // 快捷鍵照瀏覽器實際設定的顯示，使用者改過也對得上
  async function shortcutKeys() {
    const box = el('div', 'keys');
    let shortcut = '';
    try {
      const commands = await chrome.commands.getAll();
      const fill = commands.find((c) => c.name === 'fill-login');
      shortcut = (fill && fill.shortcut) || '';
    } catch (err) {
      console.warn('讀不到快捷鍵', err); // i18n-ignore：給開發者看的
    }
    if (!shortcut) box.appendChild(el('span', 'muted', t('opt_help_no_shortcut')));
    for (const key of shortcut.split('+').filter(Boolean)) box.appendChild(el('kbd', null, key));
    return box;
  }

  async function renderHelp() {
    const cards = $('helpCards');
    cards.textContent = '';
    const keys = await shortcutKeys();
    const changeKeys = PK.platform.can('openExtensionsPage')
      ? [tileLink(t('opt_help_link_shortcut'), () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }))]
      : [];
    cards.appendChild(helpTile(ICON.save, t('opt_help_card_1'), t('opt_help_1')));
    cards.appendChild(helpTile(ICON.fill, t('opt_help_card_2'), t('opt_help_2')));
    cards.appendChild(helpTile(ICON.keyboard, t('opt_help_card_3'), t('opt_help_3'), keys, ...changeKeys));
    cards.appendChild(helpTile(ICON.lock, t('opt_help_card_4'), t('opt_help_4')));
    cards.appendChild(helpTile(ICON.key, t('opt_help_card_5'), t('opt_help_5')));
    cards.appendChild(
      helpTile(ICON.click, t('opt_help_card_6'), t('opt_help_6'), tileLink(t('opt_help_link_rules'), () => {
        PK.tabs.showTab('settings');
        PK.tabs.openBlock('clickBlock');
      }))
    );
    cards.appendChild(helpTile(ICON.history, t('opt_help_card_7'), t('opt_help_7')));
    cards.appendChild(
      helpTile(ICON.shield, t('opt_help_card_8'), t('opt_help_8'), tileLink(t('opt_help_link_lock'), () => {
        PK.tabs.showTab('settings');
        PK.tabs.openBlock('lockBlock');
      }))
    );
    cards.appendChild(helpTile(ICON.backup, t('opt_help_card_9'), t('opt_help_9'), tileLink(t('opt_help_link_backup'), () => PK.tabs.showTab('backup'))));

    const faq = [
      [t('opt_faq_q1'), [t('opt_faq_a1_1'), t('opt_faq_a1_2'), t('opt_faq_a1_3'), t('opt_faq_a1_4')]],
      [t('opt_faq_q2'), [t('opt_faq_a2_1'), t('opt_faq_a2_2'), t('opt_faq_a2_3')]],
      [t('opt_faq_q3'), [t('opt_faq_a3_1'), t('opt_faq_a3_2'), t('opt_faq_a3_3')]],
      [t('opt_faq_q4'), [t('opt_faq_a4_1'), t('opt_faq_a4_2'), t('opt_faq_a4_3')]],
      [t('opt_faq_q5'), [t('opt_faq_a5_1'), t('opt_faq_a5_2'), t('opt_faq_a5_3')]],
    ];
    const list = $('faqList');
    list.textContent = '';
    for (const [question, answers] of faq) {
      const item = el('details', 'faq-item');
      item.appendChild(el('summary', null, question));
      const ul = el('ul');
      for (const a of answers) ul.appendChild(el('li', null, a));
      item.appendChild(ul);
      list.appendChild(item);
    }
  }

  PK.help = { renderHelp };
})();
