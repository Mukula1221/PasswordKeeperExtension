'use strict';
// 回收桶的訊息：刪掉的帳號先移過來，放滿保留天數（預設 30 天）之前都可以復原。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;
  const { DAY_MS, DAYS_MAX } = PK.limits;

  // 移到回收桶，新刪的在前面，回傳移了幾筆。同一批的時間一樣。
  // 找不到的 id 跳過：連按兩下時第二次送的都已經不在了
  function moveToTrash(vault, ids) {
    const deletedAt = Date.now();
    let n = 0;
    for (const id of ids) {
      const i = vault.entries.findIndex((e) => e.id === id);
      if (i < 0) continue;
      const [entry] = vault.entries.splice(i, 1);
      vault.trash.unshift({ ...entry, deletedAt });
      n++;
    }
    return n;
  }

  // 從回收桶放回去一筆。同網站已經有同一個帳號時不放，回傳 { item, restored: null }。找不到回傳 null
  function putBack(vault, id) {
    const i = vault.trash.findIndex((x) => x.id === id);
    if (i < 0) return null;
    const item = vault.trash[i];
    if (vault.entries.some((e) => e.host === item.host && e.username === item.username)) return { item, restored: null };
    vault.trash.splice(i, 1);
    const { deletedAt, ...restored } = item;
    vault.entries.push(restored);
    return { item, restored };
  }

  // 帳號變多或變少了，工具列圖示上的數字要跟著變
  async function changeAccounts(mutator) {
    const result = await PK.vault.modifyVault(mutator);
    PK.badge.refreshActiveBadges();
    return result;
  }

  // 永久刪除，回傳刪了幾筆
  function purge(ids) {
    const wanted = new Set(ids);
    return PK.vault.modifyVault((vault) => {
      const before = vault.trash.length;
      vault.trash = vault.trash.filter((x) => !wanted.has(x.id));
      return before - vault.trash.length;
    });
  }

  PK.trashHandlers = {
    async 'entries.delete'({ id }) {
      return (await changeAccounts((vault) => moveToTrash(vault, [id]))) > 0;
    },

    // 管理頁勾選的幾筆一起移到回收桶，回傳移了幾筆
    async 'entries.deleteMany'({ ids }) {
      return changeAccounts((vault) => moveToTrash(vault, ids || []));
    },

    async 'entries.deleteAll'() {
      // 跟清單一樣的順序放進回收桶
      await changeAccounts((vault) => moveToTrash(vault, vault.entries.map((e) => e.id).reverse()));
      return true;
    },

    async 'trash.list'() {
      // 走 modifyVault 是為了順便把過期的清掉，沒有過期的就不寫
      return PK.vault.modifyVault((vault, unchanged) => {
        unchanged();
        return vault.trash.slice().sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
      });
    },

    async 'trash.restore'({ id }) {
      return changeAccounts((vault) => {
        const found = putBack(vault, id);
        if (!found) throw new Error(t('bg_trash_not_found'));
        if (!found.restored) throw new Error(t('bg_restore_duplicate'));
        return found.restored;
      });
    },

    // 批次復原：同網站已經有同一個帳號的那幾筆跳過，其他照常復原，回傳跳過哪幾筆。
    // 一筆一筆檢查，所以勾到兩筆同網站同帳號的（刪掉、新增、又刪掉）時，只會復原第一筆。
    async 'trash.restoreMany'({ ids }) {
      return changeAccounts((vault) => {
        const out = { restored: 0, skipped: [] };
        for (const id of ids || []) {
          const found = putBack(vault, id);
          if (!found) continue;
          const { host, username, form } = found.item;
          if (found.restored) out.restored++;
          else out.skipped.push({ host, username, form });
        }
        return out;
      });
    },

    async 'trash.purge'({ id }) {
      return (await purge([id])) > 0;
    },

    async 'trash.purgeMany'({ ids }) {
      return purge(ids || []);
    },

    async 'trash.purgeAll'() {
      await PK.vault.modifyVault((vault) => {
        vault.trash.length = 0;
      });
      return true;
    },

    // 改保留天數。改短的話，已經放超過新天數的會在這次寫入時一起清掉，回傳清掉幾筆。
    // 管理頁會先列出會被清掉的讓使用者確認，這裡不再問。
    async 'trash.setDays'({ days }) {
      const n = parseInt(days, 10);
      if (!(n >= 1 && n <= DAYS_MAX)) throw new Error(t('bg_trash_days_range'));
      const cutoff = Date.now() - n * DAY_MS;
      const expired = (await PK.vault.loadVault()).trash.filter((x) => (x.deletedAt || 0) <= cutoff).length;
      await PK.settings.setSettings({ trashDays: n });
      await PK.vault.modifyVault(() => {});
      return { days: n, purged: expired };
    },
  };
})();
