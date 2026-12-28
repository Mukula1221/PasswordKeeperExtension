'use strict';
// 打開獨立的解鎖視窗（src/unlock/）。同時只開一個，已經開著就拉到最前面。
(() => {
  const PK = (globalThis.PK ??= {});

  const opening = PK.queue.createQueue();

  async function bringToFront(id) {
    try {
      // 只給 focused 的話，被最小化的視窗不會動
      await chrome.windows.update(id, { state: 'normal', focused: true });
      return true;
    } catch {
      // 視窗已經被使用者關掉
      return false;
    }
  }

  function open() {
    return opening.run(async () => {
      // 放 storage.session：背景程式閒置就會被瀏覽器關掉，記在變數裡會忘記
      const { unlockWindowId } = await chrome.storage.session.get('unlockWindowId');
      if (unlockWindowId != null && (await bringToFront(unlockWindowId))) return;
      const { id } = await chrome.windows.create({ url: chrome.runtime.getURL('src/unlock/unlock.html'), type: 'popup', width: 460, height: 300, focused: true });
      await chrome.storage.session.set({ unlockWindowId: id });
    });
  }

  PK.unlockWindow = { open };
})();
