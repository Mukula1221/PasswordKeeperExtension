'use strict';
// 管理頁的對話框：問密碼、選一個做法。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { $, el, newPasswordError, onEnter } = PK.page;
  const { BACKUP_PASSWORD_MIN } = PK.limits;
  const { copyText } = PK.parts;

  // 對話框不在 pageMain 裡面，鎖定時不關的話會蓋在驗證畫面上，按「顯示」還看得到密碼。
  // 問密碼和選擇的對話框有人在等結果，送 cancel 走跟按 Esc 一樣的取消，等的地方才會收到 null。
  function closeDialogsForLock() {
    for (const dlg of document.querySelectorAll('dialog[open]')) {
      dlg.dispatchEvent(new Event('cancel', { cancelable: true }));
      if (dlg.open) dlg.close();
    }
    for (const id of ['fPass', 'pw1', 'pw2']) $(id).value = '';
  }

  // 跳對話框要備份密碼。confirm=true 要輸入兩次（匯出用），false 只輸入一次（匯入用）。取消回傳 null。
  function askPassword({ title, hint, confirm, label, minLength }) {
    return new Promise((resolve) => {
      const dlg = $('pwDialog');
      const min = minLength == null ? BACKUP_PASSWORD_MIN : minLength;
      $('pwTitle').textContent = title;
      $('pwHint').textContent = hint || '';
      $('pw1Label').textContent = label || t('opt_backup_password');
      $('pw1').value = '';
      $('pw2').value = '';
      $('pwError').textContent = '';
      $('pw2').hidden = !confirm;
      $('pw2Label').hidden = !confirm;

      let finish = null;
      const onOk = () => {
        const a = $('pw1').value;
        const error = confirm ? newPasswordError(a, $('pw2').value, min) : a ? '' : t('opt_pw_required');
        if (error) {
          $('pwError').textContent = error;
          return;
        }
        finish(a);
      };
      const onCancel = () => finish(null);
      const onKey = onEnter(onOk);
      // 按 Esc 瀏覽器會自己關掉 dialog，要攔下來走同一條取消的路
      const onEsc = (e) => {
        e.preventDefault();
        onCancel();
      };
      finish = (value) => {
        $('pwOk').removeEventListener('click', onOk);
        $('pwCancel').removeEventListener('click', onCancel);
        dlg.removeEventListener('keydown', onKey);
        dlg.removeEventListener('cancel', onEsc);
        dlg.close();
        resolve(value);
      };
      $('pwOk').addEventListener('click', onOk);
      $('pwCancel').addEventListener('click', onCancel);
      dlg.addEventListener('keydown', onKey);
      dlg.addEventListener('cancel', onEsc);
      dlg.showModal();
      $('pw1').focus();
    });
  }

  // 刪紀錄和回收桶用的對話框：標題、說明、清單、幾顆按鈕。回傳按下那顆的 value，按 Esc 回傳 null。
  // copy 是 true 時多一顆「複製位置」，讓使用者貼到檔案總管自己去刪。
  let choiceCopyText = '';
  // confirmWord：要使用者照打這個字，buttons 裡標了 typed 的按鈕才按得下去。刪了救不回來的動作用。
  function askChoice({ title, text, items, copy, buttons, confirmWord }) {
    return new Promise((resolve) => {
      const dlg = $('choiceDialog');
      $('choiceTitle').textContent = title;
      $('choiceText').textContent = text || '';
      const list = $('choiceList');
      list.textContent = '';
      for (const it of items || []) {
        const li = el('li', null, it.text);
        if (it.note) li.appendChild(el('span', 'muted', it.note));
        list.appendChild(li);
      }
      list.hidden = !(items && items.length);
      choiceCopyText = (items || []).map((it) => it.text).join('\r\n');
      $('choiceCopyRow').hidden = !copy;
      const box = $('choiceButtons');
      box.textContent = '';
      let finish = null;
      // 按 Esc 瀏覽器會自己關掉 dialog，要攔下來走同一條取消的路
      const onEsc = (e) => {
        e.preventDefault();
        finish(null);
      };
      finish = (value) => {
        dlg.removeEventListener('cancel', onEsc);
        dlg.close();
        resolve(value);
      };
      const typed = [];
      for (const b of buttons) {
        const btn = el('button', b.className || null, b.label);
        btn.addEventListener('click', () => finish(b.value));
        if (confirmWord && b.typed) typed.push(btn);
        box.appendChild(btn);
      }
      const input = $('choiceType');
      $('choiceTypeRow').hidden = !confirmWord;
      $('choiceTypeLabel').textContent = confirmWord ? t('opt_type_to_confirm', confirmWord) : '';
      input.value = '';
      const sync = () => {
        const ok = input.value.trim().toLowerCase() === String(confirmWord || '').toLowerCase();
        for (const btn of typed) btn.disabled = !ok;
      };
      input.oninput = sync;
      sync();
      dlg.addEventListener('cancel', onEsc);
      dlg.showModal();
      // 預設停在第一顆（取消或知道了），不小心按 Enter 不會刪東西。要打字確認的就停在輸入框。
      if (confirmWord) input.focus();
      else box.firstChild.focus();
    });
  }
  $('choiceCopy').addEventListener('click', () => copyText(choiceCopyText));

  PK.dialogs = { askChoice, askPassword, closeDialogsForLock };
})();
