'use strict';
// 好幾個地方要一致的數值。只有一個檔用到的寫在那個檔，不放這裡。
// 設定頁的 HTML 也寫了 min、max，改這裡時要一起改，tools/check.js 會比對。
(() => {
  const PK = (globalThis.PK ??= {});
  if (PK.limits) return;

  PK.limits = {
    DAY_MS: 24 * 60 * 60 * 1000,
    // 備份密碼最少幾碼
    BACKUP_PASSWORD_MIN: 8,
    // 自動點選的間隔、登出後暫停，最長幾秒
    CLICK_SEC_MAX: 86400,
    // 閒置幾分鐘鎖上，最長幾分鐘
    IDLE_MINUTES_MAX: 720,
    // 回收桶保留、備份提醒，最長幾天
    DAYS_MAX: 365,
    // 登入送出後，帳密最多暫存這麼久，儲存提示也顯示這麼久
    PENDING_TTL_MS: 2 * 60 * 1000,
    // 三欄以上的登入框才逐欄記，比上限多的是註冊、填資料的表單
    FORM_FIELDS_MIN: 3,
    FORM_FIELDS_MAX: 8,
  };
})();
