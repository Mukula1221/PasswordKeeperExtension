'use strict';
// 工具鎖定的規則，背景程式和管理頁要一致：哪幾種保護方式有加密、換成哪一種要再驗一次。
(() => {
  const PK = (globalThis.PK ??= {});

  // password 是自訂密碼加密，hello 是系統驗證加密。off、screen 沒有加密
  const isEncryptedMode = (mode) => mode === 'password' || mode === 'hello';

  // 拿掉加密、關掉鎖定算「降低保護」，要再驗一次。改自訂密碼也要打舊的
  function needsProof(current, target) {
    if (current === target) return current === 'password';
    return target === 'off' && current !== 'off';
  }

  PK.lockRules = { isEncryptedMode, needsProof };
})();
