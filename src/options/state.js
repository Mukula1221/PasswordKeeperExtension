'use strict';
// 管理頁各個分頁共用的資料。用的時候一律寫 state.entries 這樣，不要先抄到別的變數：重新讀資料時會整個換掉，抄出來的還是舊的。
(() => {
  const PK = (globalThis.PK ??= {});

  PK.optionsState = {
    entries: [],
    settings: { autoFill: true, neverSave: [] },
    // 回收桶裡的帳號
    trash: [],
    // 工具鎖定的狀態，還沒讀到是 null
    lock: null,
    // 檢查新版的狀態，還沒讀到是 null
    update: null,

    // 「密碼」分頁：右邊顯示的帳號 id。視窗窄於 900px 時一次只顯示一邊，showDetail 是 true 就顯示右邊的詳細資料
    currentId: null,
    showDetail: false,
    // 勾選模式：清單每一列前面才出現方框，給「匯出勾選的」用。selected 是勾選的帳號 id
    selecting: false,
    selected: new Set(),
    // 健檢標籤的篩選：breached、reused、weak、old、http、dup，null 是不篩
    healthFilter: null,
    // 每個帳號的健檢問題：id → [{ kind, text, action }]，health.js 算好
    issuesById: new Map(),
  };
})();
