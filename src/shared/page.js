'use strict';
// 小視窗、管理頁、引導頁共用的小工具：$ 拿元素、el 建元素、send 叫背景程式、toast 在畫面下方跳提示、fromBackground 認出背景程式送來的訊息、newPasswordError 檢查新密碼、onEnter 按 Enter 送出、whileDisabled 處理中停用按鈕。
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

  // 兩個畫面的提示停留時間、背景程式沒回應時的文字不一樣，用參數帶進來
  function pageHelpers({ noResponse, toastMs }) {
    function send(msg) {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) return resolve({ ok: false, error: chrome.runtime.lastError.message });
          resolve(res || { ok: false, error: noResponse() });
        });
      });
    }

    let toastTimer = null;
    function toast(text) {
      const box = $('toast');
      box.textContent = text;
      box.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => box.classList.remove('show'), toastMs);
    }

    return { send, toast };
  }

  PK.page = { $, el, fromBackground, newPasswordError, onEnter, pageHelpers, whileDisabled };
})();
