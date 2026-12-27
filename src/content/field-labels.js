'use strict';
// 「填錯了？」：登入框每一欄旁邊標出填了什麼，點標籤就能換，上方橫條按「記住」或「取消」。
// 只管畫面和誰選了什麼，填值和存檔由 content.js 做。
(() => {
  const PK = (globalThis.PK ??= {});
  const { el, logoMark, ui, unsearchable, watchSeen } = PK.contentUi;

  const GAP = 8;
  // 這兩個可以好幾欄都選，其他的一個只能在一欄
  const SHARED = ['typed', 'none'];

  // 目前開著的：{ inputs, choices, chosen, chips, bar, menu, ... }，沒開是 null
  let view = null;

  // 橫條平常在最上面，欄位也在上面時移到下面，才不會互相蓋住
  function placeBar() {
    const { bar, inputs } = view;
    const end = GAP + bar.offsetHeight + GAP * 2;
    const clash = inputs.some((input) => {
      const r = input.getBoundingClientRect();
      return r.width > 0 && r.bottom > 0 && r.top < end;
    });
    bar.classList.toggle('low', clash);
  }

  function place() {
    if (!view) return;
    placeBar();
    view.chips.forEach((chip, i) => {
      const r = view.inputs[i].getBoundingClientRect();
      chip.hidden = !view.inputs[i].isConnected || r.width < 2 || r.height < 2;
      if (chip.hidden) return;
      const beside = r.right + GAP;
      // 右邊放不下就放在欄位裡面靠右
      const left = beside + chip.offsetWidth <= innerWidth - GAP ? beside : Math.max(GAP, r.right - chip.offsetWidth - 4);
      Object.assign(chip.style, { left: left + 'px', top: r.top + (r.height - chip.offsetHeight) / 2 + 'px' });
    });
    if (!view.menu) return;
    const { box, index } = view.menu;
    const r = view.chips[index].getBoundingClientRect();
    const below = r.bottom + 4;
    Object.assign(box.style, {
      left: Math.max(GAP, Math.min(r.left, innerWidth - box.offsetWidth - GAP)) + 'px',
      top: (below + box.offsetHeight <= innerHeight - GAP ? below : Math.max(GAP, r.top - box.offsetHeight - 4)) + 'px',
    });
  }

  function closeMenu() {
    if (!view || !view.menu) return;
    view.menu.seen.stop();
    view.menu.box.remove();
    view.chips[view.menu.index].setAttribute('aria-expanded', 'false');
    view.menu = null;
  }

  const labelOf = (key) => view.choices.find((c) => c.key === key).label;

  function drawChips() {
    view.chips.forEach((chip, i) => {
      chip.firstChild.textContent = labelOf(view.chosen[i]);
      chip.setAttribute('aria-label', [view.names[i], labelOf(view.chosen[i])].filter(Boolean).join(' '));
    });
    // 密碼一定要有一欄，不然記住了也不能登入
    view.save.disabled = !view.chosen.includes('pass');
    place();
  }

  // 選的東西原本在別的欄位就對調
  function choose(index, key) {
    const before = view.chosen.slice();
    const other = SHARED.includes(key) ? -1 : before.indexOf(key);
    if (other >= 0) view.chosen[other] = SHARED.includes(before[index]) ? 'none' : before[index];
    view.chosen[index] = key;
    closeMenu();
    const changed = view.chosen.flatMap((k, i) => (k === before[i] ? [] : [i]));
    view.onChange(view.chosen.slice(), changed);
    drawChips();
  }

  function openMenu(index) {
    closeMenu();
    const box = el('div', 'field-menu');
    box.setAttribute('role', 'menu');
    const shownAt = Date.now();
    for (const choice of view.choices) {
      const item = el('button', view.chosen[index] === choice.key ? 'on' : '');
      item.type = 'button';
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('aria-checked', String(view.chosen[index] === choice.key));
      item.setAttribute('aria-label', [choice.label, choice.hint].filter(Boolean).join(' '));
      item.appendChild(el('span', null, choice.label));
      if (choice.hint) item.appendChild(unsearchable(el('span', 'h', choice.hint)));
      item.addEventListener('click', (e) => {
        if (view && view.menu && view.menu.box === box && view.meant(e, box, shownAt, view.menu.seen)) choose(index, choice.key);
      });
      box.appendChild(item);
    }
    ui().appendChild(box);
    // 放進畫面之後才看得出有沒有被網頁蓋住
    view.menu = { box, index, seen: watchSeen(box, view.armMs) };
    view.chips[index].setAttribute('aria-expanded', 'true');
    place();
    box.querySelector('.on').focus();
  }

  function drawBar({ title, hint, cancel, save }) {
    const bar = el('div', 'banner bar');
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-label', title);
    const top = el('div', 'bar-top');
    top.appendChild(logoMark('logo'));
    const text = el('div', 'bar-text');
    text.appendChild(el('div', 'bar-title', title));
    text.appendChild(el('div', 'bar-also', hint));
    top.appendChild(text);
    const actions = el('div', 'bar-actions');
    const buttons = [el('button', null, cancel), el('button', 'primary', save)];
    for (const b of buttons) {
      b.type = 'button';
      actions.appendChild(b);
    }
    top.appendChild(actions);
    bar.appendChild(top);
    return { bar, cancelButton: buttons[0], saveButton: buttons[1] };
  }

  // inputs 是網頁上的欄位，names 是每一欄的名稱（給讀螢幕軟體），chosen 是每一欄現在選的 key。
  // choices 是 { key, label, hint }，一定要有 typed（記住使用者打的）和 none（不要填）。
  // meant(事件, 畫面, 出現的時間, watchSeen 的結果) 判斷是不是使用者真的要按，見 content.js 的 userMeant。
  // onChange(chosen, 換了哪幾欄)、onSave(chosen)、onCancel()。
  function open({ inputs, names, choices, chosen, texts, armMs, meant, onChange, onSave, onCancel }) {
    close();
    const { bar, cancelButton, saveButton } = drawBar(texts);
    const shownAt = Date.now();
    view = { inputs, names, choices, chosen: chosen.slice(), armMs, meant, onChange, onCancel, bar, save: saveButton, menu: null, chips: [] };
    view.chips = inputs.map((_, i) => {
      const chip = el('button', 'field-chip');
      chip.type = 'button';
      chip.setAttribute('aria-haspopup', 'menu');
      chip.setAttribute('aria-expanded', 'false');
      chip.appendChild(el('span'));
      chip.addEventListener('click', (e) => {
        if (!view || !view.meant(e, chip, shownAt, null)) return;
        if (view.menu && view.menu.index === i) closeMenu();
        else openMenu(i);
      });
      return chip;
    });
    cancelButton.addEventListener('click', cancel);
    saveButton.addEventListener('click', (e) => {
      if (view && view.meant(e, bar, shownAt, null)) onSave(view.chosen.slice());
    });
    const root = ui();
    for (const node of [bar, ...view.chips]) root.appendChild(node);
    drawChips();
    // 網頁的欄位可能還在動畫中，或換了位置
    view.timer = setInterval(place, 300);
  }

  function close() {
    if (!view) return;
    closeMenu();
    clearInterval(view.timer);
    for (const node of [view.bar, ...view.chips]) node.remove();
    view = null;
  }

  function cancel() {
    if (!view) return;
    const { onCancel } = view;
    close();
    onCancel();
  }

  document.addEventListener(
    'keydown',
    (e) => {
      if (!view || !e.isTrusted || e.key !== 'Escape') return;
      if (view.menu) closeMenu();
      else cancel();
      e.preventDefault();
      e.stopPropagation();
    },
    true
  );
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (view && view.menu && e.isTrusted && e.target !== PK.contentUi.host()) closeMenu();
    },
    true
  );
  window.addEventListener('scroll', place, { capture: true, passive: true });
  window.addEventListener('resize', place);

  PK.fieldLabels = { cancel, close, isOpen: () => !!view, open };
})();
