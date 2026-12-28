'use strict';
// 新增、修改帳號的對話框。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { $, onEnter, setupEye, whileDisabled } = PK.page;
  const { nameOf, send, siteUrl, toast } = PK.parts;

  // 正在修改的帳號 id，新增時是 null
  let editingId = null;

  function openDialog(entry) {
    editingId = entry ? entry.id : null;
    $('dialogTitle').textContent = entry ? t('opt_dialog_edit_title') : t('opt_dialog_add_title');
    $('fUrl').value = entry ? siteUrl(entry) : '';
    $('fUser').value = entry ? entry.username : '';
    $('fPass').value = entry ? entry.password : '';
    $('fPass').type = 'password';
    $('fEye').textContent = t('opt_show');
    $('fNote').value = entry ? entry.note || '' : '';
    $('fError').textContent = '';
    $('dialog').showModal();
    ($('fUrl').value ? $('fUser') : $('fUrl')).focus();
  }

  $('add').addEventListener('click', () => openDialog(null));
  $('fCancel').addEventListener('click', () => $('dialog').close());
  setupEye($('fEye'), $('fPass'), { show: () => t('opt_show'), hide: () => t('opt_hide') });

  async function saveEntry() {
    const entry = {
      url: $('fUrl').value.trim(),
      username: $('fUser').value.trim(),
      password: $('fPass').value,
      note: $('fNote').value.trim(),
    };
    if (!entry.url) {
      $('fError').textContent = t('opt_url_empty');
      return;
    }
    if (!entry.password) {
      $('fError').textContent = t('opt_password_empty');
      return;
    }
    // 存到一半又按一次的話，會查到剛存好的那一筆，問使用者要不要更新
    await whileDisabled($('fSave'), async () => {
      const save = (ask) => send({ type: 'entries.save', entry, id: editingId || undefined, ask });
      let res = await save(true);
      if (res.ok && res.data.action === 'exists') {
        if (!confirm(t('opt_confirm_update_existing', res.data.entry.host, nameOf(res.data.entry)))) return;
        res = await save(false);
      }
      if (!res.ok) {
        $('fError').textContent = res.error;
        return;
      }
      $('dialog').close();
      toast(res.data.action === 'updated' ? t('opt_updated') : t('opt_added'));
      await PK.options.load();
    });
  }
  $('fSave').addEventListener('click', saveEntry);
  $('dialog').addEventListener('keydown', onEnter(saveEntry));

  PK.entryDialog = { openDialog };
})();
