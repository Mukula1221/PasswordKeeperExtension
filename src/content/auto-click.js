'use strict';
// 自動點選：開頁面時等使用者選過的按鈕出現就點，按了登出就暫停。
(() => {
  const PK = (globalThis.PK ??= {});
  if (!PK.contentFrame.active) return;
  const { HOST, TAG, TRUSTED, send } = PK.contentFrame;
  const { rulePathMatches } = PK.domain;
  const { toast } = PK.contentUi;
  const { isUsable } = PK.contentFields;
  const { clickableOf, elementText, findClickTarget, fireClick } = PK.clickTarget;
  const { isFillingExtra } = PK.extraField;
  const { TEXT, formatText } = PK.contentTexts;

  const CLICK_WAIT_MS = 15000;
  const CLICK_TICK_MS = 300;

  let clickRulesPromise = null;
  // 這一頁等著點的規則，鍵是「規則 id:階段」。兩段式登入兩頁可能共用同一顆按鈕，所以階段要算進去。
  const armedClicks = new Map();
  let clickTimer = null;
  let clickBusy = false;
  let anyAutoClick = false;
  // 選「停止」的規則放棄之後，排在它後面的這一頁都不再點。換頁才重算。
  let clickStopOrder = Infinity;

  function getClickRules() {
    if (!clickRulesPromise) {
      clickRulesPromise = send({ type: 'clickRules.forHost', host: HOST }).then((res) => {
        // order 是使用者排的順序，等著點的規則照這個一條一條來
        if (res.ok) return res.data.rules.map((rule, order) => ({ ...rule, order }));
        console.warn(TAG, res.error);
        return [];
      });
    }
    return clickRulesPromise;
  }

  function forgetClickRules() {
    clickRulesPromise = null;
  }

  // 網頁換了網址，前一頁點過、放棄過的都不算
  function startNewRoute() {
    forgetClickRules();
    anyAutoClick = false;
    clickStopOrder = Infinity;
  }

  async function armPageClicks() {
    if (!TRUSTED) return;
    for (const rule of await getClickRules()) {
      if (rule.when === 'onLoad' && rulePathMatches(rule.path, location.href)) armClick(rule, 'load', null);
    }
  }

  function armClick(rule, stage, group) {
    if (rule.order > clickStopOrder) return;
    const key = rule.id + ':' + stage;
    const armed = armedClicks.get(key);
    const filled = PK.content.filledBeforeAnswer(group);
    // 網站重畫表單時會再填一次，換成新的欄位就好，等待時間不重算
    if (armed) {
      Object.assign(armed, { group, filled });
      return;
    }
    armedClicks.set(key, { key, rule, group, filled, armedAt: Date.now(), deadline: 0 });
    if (!clickTimer) clickTimer = setInterval(() => clickTick().catch((err) => console.warn(TAG, err)), CLICK_TICK_MS);
  }

  // 問背景程式這次可不可以點。背景程式的紀錄放在 storage.session，頁面重新載入也還在。
  // ruleId 讓背景程式用那條規則自己的間隔，沒帶就用共用的預設值。
  async function claimClick(key, ruleId) {
    const res = await send({ type: 'clickRules.claim', key, host: HOST, ruleId });
    if (!res.ok) {
      console.warn(TAG, res.error);
      return false;
    }
    if (res.data.allowed) return true;
    if (res.data.reason === 'cooldown') toast(TEXT.clickCooldown);
    else if (res.data.reason === 'logout') toast(TEXT.clickAfterLogout);
    return false;
  }

  // 剛點過的規則，按鈕多半已經不在了（點了頁面就換了），不用等滿 15 秒擋著後面的。
  // 只問一次，不跳提示：按鈕本來就不在畫面上，使用者不需要知道這條沒點。
  async function clickedJustNow(item) {
    if (item.askedGuard) return false;
    item.askedGuard = true;
    const res = await send({ type: 'clickRules.claim', key: item.key, host: HOST, ruleId: item.rule.id, peek: true });
    if (!res.ok) {
      console.warn(TAG, res.error);
      return false;
    }
    return !res.data.allowed;
  }

  // 這條等不到按鈕或不能點，放棄。選「停止」的話，排在後面的也一起收掉。
  function giveUpClick(item) {
    armedClicks.delete(item.key);
    if (item.rule.onMissing !== 'stop') return;
    clickStopOrder = Math.min(clickStopOrder, item.rule.order);
    const behind = [...armedClicks.values()].filter((other) => other.rule.order > item.rule.order);
    for (const other of behind) armedClicks.delete(other.key);
    if (behind.length) toast(formatText(TEXT.clickMissedStop, (item.rule.text || TEXT.clickButtonFallback).slice(0, 20)));
  }

  // 按鈕剛出現時，網頁的程式可能還沒綁好，太早點等於白點，防連點又會擋掉下一次，所以等頁面載完。
  // 有些頁面的圖片或廣告一直載不完，最多等 3 秒。
  function clickSettled(item, now) {
    const waited = now - item.armedAt;
    if (item.group) return waited >= 400;
    return waited >= 500 && (document.readyState === 'complete' || waited >= 3000);
  }

  function groupStillFilled(g) {
    const field = g.pass || g.user;
    return !!field && isUsable(field) && !!field.value;
  }

  function clickRuleTarget(rule, target) {
    anyAutoClick = true;
    // 「我同意」這種勾選框已經勾了就不要再點，再點會變成取消勾選
    const box = target instanceof HTMLLabelElement ? target.control : target;
    if (box instanceof HTMLInputElement && /^(checkbox|radio)$/.test(box.type) && box.checked) return;
    PK.content.rememberPressed();
    fireClick(target);
    toast(formatText(TEXT.clickDone, (rule.text || TEXT.clickButtonFallback).slice(0, 20)));
  }

  // 照使用者排的順序，只處理排最前面的那條。它點完或放棄了才輪到下一條，還在等就整排一起等。
  // 點了就結束這一輪，下一條等下一輪，中間留時間給網頁反應。
  async function runNextClick(now) {
    const queue = [...armedClicks.values()].sort((a, b) => a.rule.order - b.rule.order);
    for (const item of queue) {
      // 被前面那條的「停止」收掉了
      if (!armedClicks.has(item.key)) continue;
      if (!rulePathMatches(item.rule.path, location.href)) {
        armedClicks.delete(item.key);
        continue;
      }
      // 輪到這條才開始算，不然前面那條等滿 15 秒，這條也跟著過期
      if (!item.deadline) item.deadline = now + CLICK_WAIT_MS;
      if (now > item.deadline) {
        // 帳密填好了卻等不到按鈕，多半是網站改版，要讓使用者知道。「頁面一打開就點」不提示，已經登入的話按鈕本來就不在。
        if (item.group && !anyAutoClick) toast(TEXT.clickNotFound);
        giveUpClick(item);
        continue;
      }
      if (!clickSettled(item, now)) return;
      if (item.group) {
        if (!groupStillFilled(item.group) || isFillingExtra(item.group.container)) return;
        if (PK.content.editedSince(item.filled, item.group)) {
          giveUpClick(item);
          continue;
        }
        if (PK.content.hasEmptyField(item.group)) {
          toast(TEXT.clickEmptyField);
          giveUpClick(item);
          continue;
        }
      }
      const target = findClickTarget(item.rule, item.group);
      if (!target) {
        if (!(await clickedJustNow(item))) return;
        armedClicks.delete(item.key);
        continue;
      }
      armedClicks.delete(item.key);
      if (await claimClick(item.key, item.rule.id)) clickRuleTarget(item.rule, target);
      return;
    }
  }

  async function clickTick() {
    // 正在選按鈕或確認卡片還開著時先不要點，不然頁面會突然跳走
    if (clickBusy || PK.picker.isPicking()) return;
    const now = Date.now();
    // 瀏覽器預先載入的頁面使用者還沒看到，等真的打開才開始算
    if (document.prerendering) {
      for (const item of armedClicks.values()) {
        item.armedAt = now;
        item.deadline = 0;
      }
      return;
    }
    clickBusy = true;
    try {
      await runNextClick(now);
    } finally {
      clickBusy = false;
    }
    if (!armedClicks.size) {
      clearInterval(clickTimer);
      clickTimer = null;
    }
  }

  // 按了登出就暫停自動點選，不然剛登出回到登入頁，又會馬上被自動點回去。只看真人的點擊，網頁自己發的不算。

  const LOGOUT_HINT = /登出|註銷|注销|退出|log[\s_-]?(out|off)|sign[\s_-]?(out|off)|ログアウト|サインアウト/i;

  function looksLikeLogout(target) {
    const node = clickableOf(target);
    const text = elementText(node);
    if (text.length <= 30 && LOGOUT_HINT.test(text)) return true;
    return [target, node].some((x) =>
      ['aria-label', 'title', 'id', 'class', 'href', 'name'].some((attr) => LOGOUT_HINT.test(x.getAttribute(attr) || ''))
    );
  }

  document.addEventListener(
    'click',
    (e) => {
      if (e.isTrusted && e.target instanceof Element && looksLikeLogout(e.target)) send({ type: 'clickRules.pause', host: HOST });
    },
    true
  );

  PK.autoClick = { armClick, armPageClicks, claimClick, forgetClickRules, getClickRules, startNewRoute };
})();
