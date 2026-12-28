'use strict';
// 擴充功能自己的畫面共用的小工具：拿元素、建元素、叫背景程式、跳提示、複製、檢查新密碼、按 Enter 送出、處理中停用按鈕。
(() => {
  const PK = (globalThis.PK ??= {});
  if (PK.page) return;

  const $ = (id) => document.getElementById(id);

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // 密碼遮起來的樣子，看不出有多長
  const MASK = '••••••••';

  // 帳號前面的字首方塊。用 Array.from 拆字，emoji 這種兩個字元的字才不會被切一半
  function initialOf(text, big = false) {
    const box = el('span', big ? 'initial big' : 'initial', Array.from(String(text || '?').trim() || '?')[0]);
    box.setAttribute('aria-hidden', 'true');
    return box;
  }

  // 搜尋帳號：看網站、帳號、備註。q 要先轉成小寫
  const matchesSearch = (entry, q) => entry.host.includes(q) || entry.username.toLowerCase().includes(q) || (entry.note || '').toLowerCase().includes(q);

  // 輸入框旁邊的「顯示」「隱藏」
  function setupEye(button, input, { show, hide }) {
    button.addEventListener('click', () => {
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      button.textContent = reveal ? hide() : show();
    });
  }

  // 新密碼要打兩次的地方用，回傳要顯示的錯誤，沒問題是空字串
  function newPasswordError(first, second, min) {
    const { t, tn } = PK.i18n;
    if (!first) return t('opt_pw_required');
    if (first.length < min) return tn('opt_pw_too_short', min);
    return first === second ? '' : t('opt_pw_mismatch');
  }

  // 在輸入框按 Enter 就做 action，掛在對話框或表單的 keydown。
  // 按鈕和備註的 Enter 照瀏覽器原本的。選字時按的 Enter、按著不放重複送的都不算
  function onEnter(action) {
    return (e) => {
      if (e.key !== 'Enter' || e.isComposing || e.repeat || !(e.target instanceof HTMLInputElement)) return;
      e.preventDefault();
      action();
    };
  }

  // 處理中先停用按鈕，按兩次才不會做兩次。停用會讓按鈕失去焦點，做完要放回去
  async function whileDisabled(button, work) {
    if (button.disabled) return;
    const focused = document.activeElement === button;
    button.disabled = true;
    try {
      await work();
    } finally {
      button.disabled = false;
      if (focused) button.focus();
    }
  }

  // content script 送的訊息，擴充功能自己的頁面也收得到。網頁的執行程序被攻破時，可以冒充 content script 送假的通知。
  // 瀏覽器的文件沒有保證 content script 送的一定帶 sender.tab，所以有分頁、或網址不是擴充功能自己的，都不理。
  function fromBackground(sender) {
    return !!sender && sender.id === chrome.runtime.id && !sender.tab && String(sender.url || '').startsWith(chrome.runtime.getURL(''));
  }

  // 叫背景程式做事，一定會回 { ok: true, data } 或 { ok: false, error }。noResponse 是沒回應時要顯示的文字
  function callBackground(msg, noResponse) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
        resolve(res || { ok: false, error: noResponse() });
      });
    });
  }

  // 每個畫面的提示停留時間、文字不一樣，用參數帶進來。copyFailed(原因) 是複製失敗時要顯示的文字
  function pageHelpers({ noResponse, toastMs, copyFailed }) {
    const send = (msg) => callBackground(msg, noResponse);

    let toastTimer = null;
    function toast(text) {
      const box = $('toast');
      box.textContent = text;
      box.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => box.classList.remove('show'), toastMs);
    }

    // 跟 send 一樣，失敗時順便跳提示。failText 把原因換成要顯示的整句，沒給就直接顯示原因
    async function sendOrToast(msg, failText = (reason) => reason) {
      const res = await send(msg);
      if (!res.ok) toast(failText(res.error));
      return res;
    }

    // 回傳有沒有複製成功。secret 是密碼這類要自動清除的，見 background/clipboard.js
    async function copy(text, doneText, { secret = false } = {}) {
      try {
        await navigator.clipboard.writeText(text);
      } catch (err) {
        toast(copyFailed(err.message));
        return false;
      }
      if (secret) send({ type: 'clipboard.copied', text });
      toast(doneText);
      return true;
    }

    return { copy, send, sendOrToast, toast };
  }

  PK.page = { $, MASK, callBackground, el, fromBackground, initialOf, matchesSearch, newPasswordError, onEnter, pageHelpers, setupEye, whileDisabled };
})();
