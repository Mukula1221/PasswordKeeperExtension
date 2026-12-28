'use strict';
// 「設定」分頁的工具鎖定：換保護方式、改自訂密碼，和鎖住時的驗證畫面。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { $ } = PK.page;
  const { isEncryptedMode, needsProof } = PK.lockRules;
  const pkWebAuthn = PK.webauthnClient;
  const { fmtDate, send, toast } = PK.parts;
  const { askChoice, askPassword } = PK.dialogs;
  const state = PK.optionsState;

  // off 關閉、password 自訂密碼加密、hello 系統驗證加密（Windows Hello、Touch ID、安全金鑰）。
  // screen 只鎖畫面是 1.15.0 以前的設定：舊使用者照常用，但畫面上沒有這個選項，改選別的就回不去。
  // 換方式的規則在背景程式的 setLockMode，這裡負責跳該跳的驗證和對話框。

  function lockModeName(mode, name) {
    if (mode === 'screen') return t('opt_lock_mode_screen_with', name);
    if (mode === 'password') return t('opt_lock_mode_password');
    if (mode === 'hello') return t('opt_lock_mode_hello_with', name);
    return t('opt_lock_mode_off');
  }

  async function renderLock() {
    const res = await send({ type: 'lock.status' });
    if (!res.ok) {
      $('lockInfo').textContent = res.error;
      return;
    }
    const st = (state.lock = res.data);
    const name = pkWebAuthn.label();
    // 區塊預設收合，標題旁邊要看得出用哪種
    $('lockState').textContent = st.mode === 'off' ? t('opt_lock_state_off') : lockModeName(st.mode, name);
    const title = $('lockBlock').querySelector('.sec-title');
    if (st.mode === 'off') title.dataset.tag = t('opt_lock_recommended');
    else delete title.dataset.tag;
    // 加密的是綠色，舊版的只鎖畫面是黃色，請使用者改選
    $('lockState').className = 'sec-state' + (isEncryptedMode(st.mode) ? ' ok' : st.mode === 'screen' ? ' warn' : '');
    $('lockModeHello').textContent = lockModeName('hello', name);
    $('lockHowHello').textContent = t('opt_lock_how_hello', name);
    // 舊的只鎖畫面沒有卡片，三張都不會選到，上面多一行請使用者改選
    $('lockLegacy').hidden = st.mode !== 'screen';
    for (const radio of document.querySelectorAll('input[name="lockMode"]')) radio.checked = radio.value === st.mode;
    // 不支援系統驗證的瀏覽器（例如 Firefox，見 platform.js）不顯示系統驗證加密，只能選關閉和自訂密碼加密
    $('lockCardHello').hidden = !pkWebAuthn.supported();
    $('lockChangePw').hidden = st.mode !== 'password';
    const encrypted = isEncryptedMode(st.mode);
    $('lockMinutes').value = st.idleMinutes;
    // 加密的保護方式，瀏覽器重開後金鑰就不在記憶體，一定要重新解鎖，不給取消
    $('lockOnStartup').checked = encrypted || !!st.onStartup;
    $('lockMinutes').disabled = !st.enabled;
    $('lockIdleTip').hidden = PK.platform.can('screenLockEvents');
    $('lockOnStartup').disabled = !st.enabled || encrypted;
    $('lockInfo').textContent = pkWebAuthn.supported() ? '' : t('opt_lock_info_no_hello');
    // 沒有 Windows Hello、Touch ID 的電腦，系統驗證加密要靠安全金鑰或手機，就不推薦
    $('lockRecommend').hidden = !(await pkWebAuthn.hasPlatformAuthenticator());
    // 還沒設自動備份密碼的話，加密的兩張卡片直接寫出來，不用點了才知道
    const ab = isEncryptedMode(st.mode) ? null : await send({ type: 'autoBackup.get' });
    const needsBackup = !!(ab && ab.ok && !ab.data.hasPassword);
    for (const note of document.querySelectorAll('.lock-card-note')) note.hidden = !needsBackup;
    PK.about.renderAbout();
  }

  // 原本是自訂密碼加密就打自訂密碼，其他跳系統驗證。取消回傳 null。
  async function askLockProof(mode) {
    if (mode === 'password') {
      const password = await askPassword({ title: t('opt_master_pw_verify_title'), label: t('opt_master_password'), confirm: false });
      return password == null ? null : { password };
    }
    return { assertion: await pkWebAuthn.assertion() };
  }

  function askMasterPassword(title) {
    return askPassword({
      title,
      hint: t('opt_master_pw_hint', state.lock.masterPasswordMin),
      label: t('opt_master_password'),
      confirm: true,
      minLength: state.lock.masterPasswordMin,
    });
  }

  // 加密後忘了密碼只能靠備份檔還原，所以選加密前要有自動備份，而且電腦上先存好一份。
  // 沒設密碼就問密碼，沒啟用就問要不要啟用，補好後馬上存一份。回傳 ok 或 cancelled，失敗丟錯誤。
  async function ensureBackupBeforeEncrypt() {
    const ab = await send({ type: 'autoBackup.get' });
    if (!ab.ok) throw new Error(ab.error);
    if (ab.data.hasPassword && ab.data.enabled) return 'ok';
    let patch;
    if (!ab.data.hasPassword) {
      const password = await askPassword({ title: t('opt_backup_first_title'), hint: t('opt_backup_first_hint'), confirm: true });
      if (password == null) return 'cancelled';
      patch = { password, enabled: true };
    } else {
      const ok = await askChoice({
        title: t('opt_enable_backup_first_title'),
        text: t('opt_enable_backup_first_text'),
        buttons: [
          { label: t('opt_cancel'), value: false },
          { label: t('opt_enable_backup_first_ok'), value: true, className: 'primary' },
        ],
      });
      if (!ok) return 'cancelled';
      patch = { enabled: true };
    }
    const set = await send({ type: 'autoBackup.set', ...patch });
    if (!set.ok) throw new Error(set.error);
    PK.backupTab.renderAutoBackup(set.data);
    const run = await send({ type: 'autoBackup.runNow' });
    if (!run.ok) throw new Error(run.error);
    if (run.data.ran) toast(t('opt_backed_up_to', run.data.path));
    return 'ok';
  }

  // 換保護方式。回傳 cancelled（使用者取消）或 done。
  async function changeLockMode(target) {
    const st = state.lock;
    if (isEncryptedMode(target) && (await ensureBackupBeforeEncrypt()) === 'cancelled') return 'cancelled';
    if (isEncryptedMode(st.mode) && !isEncryptedMode(target)) {
      const ok = await askChoice({
        title: t('opt_lock_downgrade_title'),
        text: t('opt_lock_downgrade_text'),
        buttons: [
          { label: t('opt_cancel'), value: false },
          { label: t('opt_lock_downgrade_confirm'), value: true, className: 'danger' },
        ],
      });
      if (!ok) return 'cancelled';
    }
    const msg = { type: 'lock.setMode', mode: target, idleMinutes: $('lockMinutes').value, onStartup: $('lockOnStartup').checked, setup: {} };
    if (needsProof(st.mode, target)) {
      msg.proof = await askLockProof(st.mode);
      if (!msg.proof) return 'cancelled';
    }
    if (target === 'password') {
      const password = await askMasterPassword(t('opt_master_pw_title'));
      if (password == null) return 'cancelled';
      msg.setup.password = password;
    }
    try {
      if (target === 'hello') {
        const setup = await PK.helloSetup.run();
        if (!setup) return 'cancelled';
        Object.assign(msg.setup, setup);
      }
      const res = await send(msg);
      if (!res.ok) throw new Error(res.error);
      return 'done';
    } finally {
      PK.helloSetup.hide();
    }
  }

  for (const radio of document.querySelectorAll('input[name="lockMode"]')) {
    radio.addEventListener('change', async () => {
      if (!radio.checked) return;
      const name = pkWebAuthn.label();
      for (const r of document.querySelectorAll('input[name="lockMode"]')) r.disabled = true;
      try {
        if ((await changeLockMode(radio.value)) === 'done') toast(t('opt_lock_mode_changed', lockModeName(radio.value, name)));
      } catch (err) {
        toast(t('opt_lock_mode_failed', err.message));
      }
      // 失敗或取消時，選項要回到實際的保護方式
      await renderLock();
      for (const r of document.querySelectorAll('input[name="lockMode"]')) r.disabled = false;
    });
  }

  $('lockChangePw').addEventListener('click', async () => {
    try {
      const proof = await askLockProof('password');
      if (!proof) return;
      const password = await askMasterPassword(t('opt_master_pw_new_title'));
      if (password == null) return;
      const res = await send({ type: 'lock.setMode', mode: 'password', proof, setup: { password } });
      if (!res.ok) throw new Error(res.error);
      toast(t('opt_master_pw_changed'));
    } catch (err) {
      toast(t('opt_lock_mode_failed', err.message));
    }
    await renderLock();
  });

  // 驗證畫面：自訂密碼加密只給輸入框，其他給系統驗證的按鈕。
  function renderLockScreen(st) {
    const passwordOnly = st.mode === 'password';
    $('helloRow').hidden = passwordOnly || !st.webauthn;
    $('helloUnlock').textContent = t('opt_verify_with', pkWebAuthn.label());
    $('lockPwForm').hidden = !passwordOnly;
    $('lockForgotRow').hidden = !isEncryptedMode(st.mode);
    $('lockError').textContent = (st.mode === 'screen' || st.mode === 'hello') && !st.webauthn ? t('opt_lock_broken') : '';
    if (passwordOnly) $('lockPw').focus();
  }

  $('lockPwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('lockError').textContent = '';
    $('lockPwSubmit').disabled = true;
    try {
      const res = await send({ type: 'lock.unlockPassword', password: $('lockPw').value });
      if (!res.ok) throw new Error(res.error);
      $('lockPw').value = '';
      await PK.options.load();
    } catch (err) {
      $('lockError').textContent = err.message;
    } finally {
      $('lockPwSubmit').disabled = false;
    }
  });

  // 忘了自訂密碼、系統驗證壞了：只能清掉這台的密碼，再用備份檔匯入
  $('lockForgot').addEventListener('click', async () => {
    const ok = await askChoice({
      title: t('opt_lock_reset_title'),
      text: t('opt_lock_reset_text'),
      buttons: [
        { label: t('opt_cancel'), value: false },
        { label: t('opt_lock_reset_next'), value: true, className: 'danger' },
      ],
    });
    if (!ok) return;
    // 清掉就沒辦法復原，所以再問一次：先讓使用者看到有沒有備份可以還原，還要照打一個字才按得下去
    const st = await send({ type: 'lock.status' });
    const last = st.ok ? st.data.lastBackupAt : 0;
    const sure = await askChoice({
      title: t('opt_lock_reset_again_title'),
      text: last ? t('opt_lock_reset_last_backup', fmtDate(last)) : t('opt_lock_reset_no_backup'),
      confirmWord: t('opt_lock_reset_word'),
      buttons: [
        { label: t('opt_cancel'), value: false },
        { label: t('opt_lock_reset_confirm'), value: true, className: 'danger', typed: true },
      ],
    });
    if (!sure) return;
    const res = await send({ type: 'lock.reset' });
    if (!res.ok) {
      $('lockError').textContent = res.error;
      return;
    }
    await PK.options.load();
    PK.tabs.showTab('backup');
    toast(t('opt_lock_reset_done'));
  });

  async function onLockSettingChange() {
    const res = await send({ type: 'lock.settings', idleMinutes: $('lockMinutes').value, onStartup: $('lockOnStartup').checked });
    if (!res.ok) toast(res.error);
    await renderLock();
  }
  $('lockMinutes').addEventListener('change', onLockSettingChange);
  $('lockOnStartup').addEventListener('change', onLockSettingChange);

  $('helloUnlock').addEventListener('click', async () => {
    $('lockError').textContent = '';
    $('helloUnlock').disabled = true;
    try {
      await pkWebAuthn.unlock();
      await PK.options.load();
    } catch (err) {
      $('lockError').textContent = err.message;
    } finally {
      $('helloUnlock').disabled = false;
    }
  });

  PK.lockTab = { changeLockMode, lockModeName, renderLock, renderLockScreen };
})();
