'use strict';
// 小視窗、管理頁、引導頁共用的小工具：$ 拿元素、el 建元素、send 叫背景程式、toast 在畫面下方跳提示、fromBackground 認出背景程式送來的訊息、newPasswordError 檢查新密碼。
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

  PK.page = { $, el, fromBackground, newPasswordError, pageHelpers };
})();
