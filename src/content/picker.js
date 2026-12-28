'use strict';
// 自動點選：讓使用者在網頁上選要點的按鈕，選好跳出確認卡片。
(() => {
  const PK = (globalThis.PK ??= {});
  if (!PK.contentFrame.active) return;
  const { HOST, IS_TOP, TAG, TRUSTED, currentRoute, send } = PK.contentFrame;
  const { el, logoMark, toast, ui } = PK.contentUi;
  const { isVisible } = PK.contentFields;
  const { CLICKABLE, clickableOf, elementText, selectorFor } = PK.clickTarget;
  const { TEXT, formatText } = PK.contentTexts;
  const { userMeant } = PK.userMeant;

  // 每個 frame 各自進選取模式，因為最上層碰不到 iframe 裡面的元素。選好或按 Esc 時由背景程式通知其他 frame 收掉。

  const PICK_SWALLOW = ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick'];
  let picker = null;
  let pickBox = null;
  let pickBoxTarget = null;

  // 正在選，或選好了、確認卡片還開著
  const isPicking = () => !!picker || !!pickBoxTarget;

  function drawPickBox(target) {
    pickBoxTarget = target;
    if (!pickBox) {
      pickBox = el('div', 'pick-box');
      ui().appendChild(pickBox);
    }
    const r = target.getBoundingClientRect();
    pickBox.style.left = r.left - 2 + 'px';
    pickBox.style.top = r.top - 2 + 'px';
    pickBox.style.width = r.width + 4 + 'px';
    pickBox.style.height = r.height + 4 + 'px';
  }

  function clearPickBox() {
    if (pickBox) pickBox.remove();
    pickBox = null;
    pickBoxTarget = null;
  }

  function redrawPickBox() {
    if (pickBoxTarget) drawPickBox(pickBoxTarget);
  }
  window.addEventListener('scroll', redrawPickBox, { capture: true, passive: true });
  window.addEventListener('resize', redrawPickBox);

  // 還不能按的按鈕有些設成 pointer-events: none（Nexus 就是），座標只找得到包著它的那層，要自己比位置
  function pointerlessButtonAt(node, x, y) {
    return Array.from(node.querySelectorAll(CLICKABLE)).find((c) => {
      const r = c.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && isVisible(c) && getComputedStyle(c).pointerEvents === 'none';
    });
  }

  // 用座標找而不是看 e.target：滑鼠在 disabled 的按鈕上時，瀏覽器不一定把事件發給它
  function pickTargetAt(e) {
    const node = document.elementFromPoint(e.clientX, e.clientY);
    if (!node || node === PK.contentUi.host() || node === document.documentElement) return null;
    const pointerless = node.closest(CLICKABLE) ? null : pointerlessButtonAt(node, e.clientX, e.clientY);
    if (pointerless) return pointerless;
    return node === document.body ? null : clickableOf(node);
  }

  function startPicker() {
    if (picker) return;
    PK.dropdown.closeDropdown();
    PK.saveBanner.closeBanner();
    const hint = IS_TOP ? el('div', 'pick-hint', TEXT.pickHint) : null;
    if (hint) ui().appendChild(hint);
    // 只理真人的操作，不然網頁可以自己發 click 替使用者選按鈕
    const swallow = (e) => {
      if (!e.isTrusted) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onMove = (e) => {
      if (!e.isTrusted) return;
      const target = pickTargetAt(e);
      if (target) drawPickBox(target);
      else clearPickBox();
    };
    const onUp = (e) => {
      if (!e.isTrusted) return;
      swallow(e);
      if (e.button !== 0) return;
      const target = pickTargetAt(e);
      if (target) finishPicker(target);
    };
    const onKey = (e) => {
      if (!e.isTrusted || e.key !== 'Escape') return;
      swallow(e);
      stopPicker();
      send({ type: 'clickRules.pickDone' });
    };
    for (const type of PICK_SWALLOW) window.addEventListener(type, swallow, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('keydown', onKey, true);
    picker = { hint, swallow, onMove, onUp, onKey };
  }

  function stopPicker() {
    if (!picker) return;
    const { hint, swallow, onMove, onUp, onKey } = picker;
    picker = null;
    if (hint) hint.remove();
    clearPickBox();
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('keydown', onKey, true);
    // 放開滑鼠後瀏覽器還會補發一個 click，晚一點才拿掉攔截，不然網頁會收到這一下
    setTimeout(() => {
      for (const type of PICK_SWALLOW) window.removeEventListener(type, swallow, true);
    }, 300);
  }

  function finishPicker(target) {
    stopPicker();
    send({ type: 'clickRules.pickDone' });
    // 別人網站框進來的頁面不自動點，跟不自動填是同一個原因
    if (!TRUSTED) {
      toast(TEXT.pickUntrustedFrame);
      return;
    }
    showPickCard(target).catch((err) => {
      console.warn(TAG, err);
      toast(formatText(TEXT.pickCardFailed, err.message));
    });
  }

  async function showPickCard(target) {
    const selector = selectorFor(target);
    const text = elementText(target);
    const path = currentRoute();
    let when = PK.content.findGroups().some((g) => g.kind !== 'signup') ? 'afterFill' : 'onLoad';
    const { entries, autoFill } = await PK.content.getEntries(true);

    const box = el('div', 'banner');
    const h2 = el('h2');
    h2.appendChild(logoMark('logo'));
    h2.appendChild(el('span', null, TEXT.pickTitle));
    box.appendChild(h2);
    box.appendChild(el('div', 'site', HOST + path));
    box.appendChild(el('label', null, TEXT.pickButton));
    box.appendChild(el('div', 'picked', text || TEXT.pickNoText));
    box.appendChild(el('label', null, TEXT.pickWhen));

    const note = el('div', 'note');
    const showNote = () => {
      if (when !== 'afterFill') note.textContent = '';
      else if (!entries.length) note.textContent = TEXT.pickNoteNoAccount;
      else if (!autoFill) note.textContent = TEXT.pickNoteAutofillOff;
      else note.textContent = '';
    };
    for (const [value, label] of [
      ['afterFill', TEXT.pickAfterFill],
      ['onLoad', TEXT.pickOnLoad],
    ]) {
      const wrap = el('label', 'radio');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = 'pk-when';
      radio.checked = when === value;
      radio.addEventListener('change', () => {
        when = value;
        showNote();
      });
      wrap.appendChild(radio);
      wrap.appendChild(el('span', null, label));
      box.appendChild(wrap);
    }
    box.appendChild(note);
    showNote();

    const row = el('div', 'row');
    const cancel = el('button', null, TEXT.cancel);
    const save = el('button', 'primary', TEXT.save);
    row.appendChild(cancel);
    row.appendChild(save);
    box.appendChild(row);
    cancel.addEventListener('click', PK.saveBanner.closeBanner);
    const shownAt = Date.now();
    save.addEventListener('click', async (e) => {
      if (!userMeant(e, box, shownAt, PK.saveBanner.closeBanner)) return;
      save.disabled = true;
      const res = await send({ type: 'clickRules.save', rule: { host: HOST, path, selector, text, when } });
      if (!res.ok) {
        save.disabled = false;
        toast(formatText(TEXT.saveFailed, res.error));
        return;
      }
      PK.saveBanner.closeBanner();
      toast(TEXT.pickSaved);
    });

    PK.saveBanner.closeBanner();
    drawPickBox(target);
    PK.saveBanner.openBanner(box);
  }

  PK.picker = { clearPickBox, isPicking, startPicker, stopPicker };
})();
