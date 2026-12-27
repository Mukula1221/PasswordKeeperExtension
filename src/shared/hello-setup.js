'use strict';
// 設定系統驗證加密的步驟：跳兩次系統驗證，中間倒數，畫面用兩個圓圈顯示現在在第幾次。管理頁和第一次安裝的引導頁共用。
// 只負責跳驗證和畫面，保護方式由呼叫的頁面叫背景程式改。頁面要有 lockStep、lockStepText、lockStepHint、lockStepActions、lockStepCancel、lockStepGo。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const pkWebAuthn = PK.webauthnClient;
  const { $ } = PK.page;

  // stepper 的兩個圓圈在各階段的狀態。
  // 會跳兩次系統驗證，最後存設定也要等一下，畫面要看得出在第幾次、是不是在處理，使用者才不會以為卡住或第一次沒成功
  const HELLO_STEPS = {
    create: ['active', 'todo'],
    between: ['done', 'busy'],
    verify: ['done', 'active'],
    saving: ['done', 'done'],
  };

  // Windows 剛建好鑰匙後，等這麼久再自動跳第 2 次，選單才會直接列出新鑰匙（見 webauthn-client.js 的 setupHello）。
  // 實測 30 秒不夠、40 秒和 58 秒可以，多抓一點。e2e 會改短
  let waitSeconds = 45;

  // opts.seconds：等待中還剩幾秒。opts.hint：第 2 次要不要加「選擇其他金鑰」的提示
  function showStep(phase, opts = {}) {
    const name = pkWebAuthn.label();
    const states = HELLO_STEPS[phase];
    $('lockStep').querySelectorAll('.step').forEach((li, i) => {
      li.dataset.state = states[i];
      if (states[i] === 'active') li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
    $('lockStepText').textContent =
      phase === 'between'
        ? t('opt_hello_step_wait', opts.seconds, name)
        : phase === 'saving'
          ? t('opt_hello_step_saving')
          : t('unl_wait_title', name);
    $('lockStepHint').textContent = opts.hint ? t('opt_hello_step_hint', pkWebAuthn.keyUserName) : '';
    $('lockStepHint').hidden = !opts.hint;
    $('lockStep').hidden = false;
  }

  // 第 1 次系統驗證完成後倒數，時間到自動跳第 2 次，使用者也可以按「直接開始」提早跳。
  // 回傳 'auto'（等完）、'early'（提早按）或 null（按取消）。
  function waitForVerify() {
    const go = $('lockStepGo');
    const cancel = $('lockStepCancel');
    let left = waitSeconds;
    let timer = null;
    showStep('between', { seconds: left });
    go.textContent = t('opt_hello_step_go', pkWebAuthn.label());
    $('lockStepActions').hidden = false;
    go.focus();
    return new Promise((resolve) => {
      const finish = (value) => {
        clearInterval(timer);
        go.onclick = null;
        cancel.onclick = null;
        $('lockStepActions').hidden = true;
        resolve(value);
      };
      timer = setInterval(() => {
        left -= 1;
        if (left > 0) showStep('between', { seconds: left });
        else finish('auto');
      }, 1000);
      go.onclick = () => finish('early');
      cancel.onclick = () => finish(null);
    });
  }

  // 回傳 lock.setMode 要的 setup：{ credential, assertion, prfSalt }，使用者取消就是 null。
  // 成功時畫面停在「處理中」，呼叫的頁面存好之後再叫 hide()
  async function run() {
    let early = false;
    const setup = await pkWebAuthn.setupHello({
      // 沒等完就開始第 2 次時，選單可能還沒有新鑰匙，要告訴使用者怎麼找
      onStep: (phase) => showStep(phase, { hint: phase === 'verify' && early }),
      // 只有 Windows 的金鑰清單會慢，其他系統照舊馬上跳第 2 次
      confirmVerify:
        PK.platform.osName() === 'windows'
          ? async () => {
              const how = await waitForVerify();
              early = how === 'early';
              return how !== null;
            }
          : undefined,
    });
    if (setup) showStep('saving');
    return setup;
  }

  function hide() {
    $('lockStep').hidden = true;
  }

  PK.helloSetup = {
    hide,
    run,
    get waitSeconds() {
      return waitSeconds;
    },
    set waitSeconds(v) {
      waitSeconds = v;
    },
  };
})();
