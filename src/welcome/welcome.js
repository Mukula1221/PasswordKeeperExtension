'use strict';
// 第一次安裝的引導頁：第 1 步設自動備份，第 2 步選保護方式，都可以跳過。什麼時候打開見 background/welcome.js。
// 中途關掉就當作跳過，已經設好的留著，之後都在管理頁改。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const pkWebAuthn = PK.webauthnClient;
  const { $, newPasswordError } = PK.page;
  const { send } = PK.page.pageHelpers({ noResponse: () => t('opt_no_response') });

  // 跟背景程式 setAutoBackup() 檢查的一樣
  const BACKUP_PASSWORD_MIN = 8;
  const STEPS = ['stepBackup', 'stepLock', 'stepDone'];

  // autoBackup.get 和 lock.status 的結果
  let backup = null;
  let lock = null;

  async function ask(msg) {
    const res = await send(msg);
    if (!res.ok) throw new Error(res.error);
    return res.data;
  }

  function show(id) {
    for (const step of STEPS) $(step).hidden = step !== id;
    $('main').classList.toggle('wide', id === 'stepLock');
    $('steps').hidden = id === 'stepDone';
    const states = id === 'stepBackup' ? ['active', 'todo'] : [backup.hasPassword ? 'done' : 'todo', 'active'];
    $('steps').querySelectorAll('.step').forEach((li, i) => {
      li.dataset.state = states[i];
      if (states[i] === 'active') li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
    // 換了一步，讀螢幕軟體要從新的標題念起
    $(id).querySelector('h1').focus();
  }

  // 送出一步。處理中整組停用，連按兩下才不會送兩次。失敗就寫出原因，留在同一步。
  // work 回傳 false 是使用者自己取消，也留在同一步
  async function submit(form, next, work) {
    const sets = form.querySelectorAll('fieldset');
    if (sets[0].disabled) return;
    const error = form.querySelector('.error');
    const button = form.querySelector('[type=submit]');
    const label = button.textContent;
    error.textContent = '';
    button.textContent = t('opt_hello_step_saving');
    for (const set of sets) set.disabled = true;
    let ok = false;
    try {
      ok = (await work()) !== false;
    } catch (err) {
      error.textContent = err.message;
    }
    for (const set of sets) set.disabled = false;
    button.textContent = label;
    if (ok) next();
  }

  // ---- 第 1 步：自動備份 ----

  function renderBackup() {
    $('backupReady').hidden = !backup.hasPassword;
    $('backupHint').textContent = t('wel_backup_hint', BACKUP_PASSWORD_MIN);
    $('summary').textContent = t('wel_backup_summary', backup.time, backup.folder);
    $('every').value = backup.every;
    $('weekday').value = String(backup.weekday);
    $('weekday').hidden = backup.every !== 'week';
    $('time').value = backup.time;
    $('folder').value = backup.folder;
    clearBackupFields();
  }

  function clearBackupFields() {
    for (const id of ['backup1', 'backup2']) $(id).value = '';
  }

  function openSchedule() {
    $('summaryRow').hidden = true;
    $('schedule').hidden = false;
  }

  async function saveBackup() {
    const patch = {};
    const first = $('backup1').value;
    const second = $('backup2').value;
    // 已經設好、又沒有重新輸入，就用原本的
    if (!backup.hasPassword || first || second) {
      const error = newPasswordError(first, second, BACKUP_PASSWORD_MIN);
      if (error) throw new Error(error);
      Object.assign(patch, { password: first, enabled: true });
    }
    if (!$('schedule').hidden) Object.assign(patch, { every: $('every').value, weekday: $('weekday').value, time: $('time').value, folder: $('folder').value });
    if (Object.keys(patch).length) backup = await ask({ type: 'autoBackup.set', ...patch });
    clearBackupFields();
  }

  $('change').addEventListener('click', () => {
    openSchedule();
    $('every').focus();
  });
  $('every').addEventListener('change', () => {
    $('weekday').hidden = $('every').value !== 'week';
  });
  $('stepBackup').addEventListener('submit', (e) => {
    e.preventDefault();
    submit($('stepBackup'), goLock, saveBackup);
  });
  $('skip').addEventListener('click', goLock);

  function goBackup() {
    renderBackup();
    show('stepBackup');
  }

  // ---- 第 2 步：保護方式 ----

  const modeRadios = () => Array.from(document.querySelectorAll('input[name="lockMode"]'));
  const chosenMode = () => modeRadios().find((r) => r.checked).value;

  function renderMode() {
    $('masterFields').hidden = chosenMode() !== 'password';
    $('stepLock').querySelector('.error').textContent = '';
  }

  // 沒設備份密碼不能選加密，背景程式也會擋：忘了怎麼解鎖時，只能用備份檔還原
  function goLock() {
    for (const radio of modeRadios()) {
      radio.disabled = radio.value !== 'off' && !backup.hasPassword;
      if (radio.disabled) radio.checked = false;
    }
    if (!modeRadios().some((r) => r.checked)) modeRadios()[0].checked = true;
    $('needsBackup').hidden = backup.hasPassword;
    renderMode();
    show('stepLock');
  }

  async function saveLock() {
    const mode = chosenMode();
    if (mode === 'off') return true;
    const setup = {};
    if (mode === 'password') {
      const error = newPasswordError($('master1').value, $('master2').value, lock.masterPasswordMin);
      if (error) throw new Error(error);
      setup.password = $('master1').value;
    }
    // 跟管理頁一樣，加密前先存一份備份。還沒有帳號時背景程式不會存
    await ask({ type: 'autoBackup.runNow' });
    try {
      if (mode === 'hello') {
        const hello = await PK.helloSetup.run();
        if (!hello) return false;
        Object.assign(setup, hello);
      }
      lock = await ask({ type: 'lock.setMode', mode, setup });
    } finally {
      PK.helloSetup.hide();
    }
    for (const id of ['master1', 'master2']) $(id).value = '';
    return true;
  }

  for (const radio of modeRadios()) radio.addEventListener('change', renderMode);
  $('back').addEventListener('click', goBackup);
  $('goBackup').addEventListener('click', goBackup);
  $('stepLock').addEventListener('submit', (e) => {
    e.preventDefault();
    submit($('stepLock'), () => show('stepDone'), saveLock);
  });

  // ---- 最後一頁 ----

  const openManager = (hash) => {
    location.href = chrome.runtime.getURL('src/options/options.html' + hash);
  };
  $('managerGo').addEventListener('click', () => openManager(''));
  $('importGo').addEventListener('click', () => openManager('#backup'));

  (async function start() {
    [lock, backup] = await Promise.all([ask({ type: 'lock.status' }), ask({ type: 'autoBackup.get' })]);
    const name = pkWebAuthn.label();
    $('helloName').textContent = t('opt_lock_mode_hello_with', name);
    $('helloHow').textContent = t('opt_lock_how_hello', name);
    $('helloCard').hidden = !pkWebAuthn.supported();
    $('masterHint').textContent = t('opt_master_pw_hint', lock.masterPasswordMin);
    if (backup.every !== 'day') openSchedule();
    // 已經加密了，例如設好之後重新整理。要改到管理頁，那裡會先驗證
    if (lock.mode === 'off') goBackup();
    else show('stepDone');
    $('helloRecommend').hidden = !(await pkWebAuthn.hasPlatformAuthenticator());
  })().catch((err) => {
    $('loadError').textContent = err.message;
  });
})();
