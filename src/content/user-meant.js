'use strict';
// 擋點擊劫持（clickjacking）：使用者在小管家的畫面上按了東西，先確認是真人按的、而且看得見。
(() => {
  const PK = (globalThis.PK ??= {});
  if (!PK.contentFrame.active) return;
  const { hiddenFromUser, toast } = PK.contentUi;
  const { TEXT } = PK.contentTexts;

  // 清單、卡片剛出現的這段時間不收點擊。網頁可能趁使用者正要點別的東西時，把清單叫到滑鼠底下。
  const ARM_MS = 500;

  // 使用者在小管家的畫面上按了東西：真人按的、畫面出現夠久、而且當下看得見，才照做。
  // 看不見時收掉畫面、跳提示。box 是那塊畫面，onHidden 收掉它。
  // 會填帳密的清單還要給 seen（watchSeen 的結果）：點下去之前也要一直看得見，不能剛剛還被蓋住。
  function userMeant(e, box, shownAt, onHidden, seen = null) {
    if (!e.isTrusted) return false;
    if (Date.now() - shownAt < ARM_MS) return false;
    // 鍵盤按 Enter、空白鍵觸發的 click，detail 是 0，沒有滑鼠位置
    const point = e.type === 'click' && e.detail > 0 ? { x: e.clientX, y: e.clientY } : null;
    const verdict = seen ? seen.verdict() : 'seen';
    if (verdict === 'early') return false;
    if (verdict === 'seen' && !hiddenFromUser(box, point)) return true;
    onHidden();
    toast(TEXT.uiBlocked);
    return false;
  }

  PK.userMeant = { ARM_MS, userMeant };
})();
