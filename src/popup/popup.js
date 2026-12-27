'use strict';
// 工具列圖示點開的小視窗：列出目前網站的帳號，可以填入、複製密碼、新增。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t, tn } = PK.i18n;
  const pkWebAuthn = PK.webauthnClient;

  const { $, el, fromBackground, onEnter, whileDisabled } = PK.page;
  const { send, toast } = PK.page.pageHelpers({ noResponse: () => t('pop_no_response'), toastMs: 2000 });

  let tab = null;
  let host = '';
  let origin = '';

  function siteOf(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      return { host: u.hostname.toLowerCase(), origin: u.origin };
    } catch {
      return null;
    }
  }

  // 叫網頁裡的 content.js 做事
  function sendToPage(msg) {
    return new Promise((resolve) => {
      if (!tab) return resolve({ ok: false, error: t('pop_page_unavailable') });
      chrome.tabs.sendMessage(tab.id, msg, (res) => {
        if (chrome.runtime.lastError) {
          // 擴充功能裝好之前就開著的分頁沒有 content.js，會走到這裡
          return resolve({ ok: false, error: t('pop_page_not_ready') });
        }
        resolve(res || { ok: false, error: t('pop_page_no_response') });
      });
    });
  }

  // what：{ id } 是帳號，{ generatedPassword } 是產生的密碼。由背景程式決定交給哪個網頁，見 pages.js
  async function fillInPage(what) {
    if (!tab) return { ok: false, error: t('pop_page_unavailable') };
    return send({ type: 'fill.page', tabId: tab.id, ...what });
  }

  async function copyPassword(entry) {
    try {
      await navigator.clipboard.writeText(entry.password);
      send({ type: 'clipboard.copied', text: entry.password });
      toast(t('pop_password_copied'));
    } catch (err) {
      toast(t('pop_copy_failed', err.message));
    }
  }

  // 帳號前面的字首方塊。用 Array.from 拆字，emoji 這種兩個字元的字才不會被切一半
  function initialOf(name) {
    const box = el('span', 'initial', Array.from(String(name || '?').trim() || '?')[0]);
    box.setAttribute('aria-hidden', 'true');
    return box;
  }

  async function render() {
    const res = await send({ type: 'entries.forHost', host, url: tab ? tab.url : '' });
    if (!res.ok) {
      $('status').textContent = t('pop_load_failed', res.error);
      return;
    }
    $('status').textContent = '';
    const entries = res.data.entries;
    // 這兩個勾選框只管這個網站，沒存帳號就不用設。管理頁的總開關關著時都不能勾。
    $('autoFillWrap').hidden = !entries.length;
    $('autoSubmitWrap').hidden = !entries.length;
    $('autoFill').checked = !!res.data.siteAutoFill;
    $('autoFill').disabled = !res.data.autoFillMaster;
    $('autoFillOff').hidden = !!res.data.autoFillMaster;
    $('autoSubmit').checked = !!res.data.autoSubmit;
    $('autoSubmit').disabled = !res.data.autoFillMaster || !res.data.siteAutoFill;

    const list = $('list');
    list.textContent = '';
    if (!entries.length) {
      list.appendChild(el('div', 'empty', t('pop_empty')));
    }
    for (const entry of entries) {
      const row = el('div', 'entry');
      row.appendChild(initialOf(entry.username || entry.host));
      const u = el('div', 'u', PK.accountName.of(entry) || t('pop_no_username'));
      if (entry.host !== host) u.appendChild(el('div', 'h', entry.host));
      const fill = el('button', 'primary small', t('pop_fill'));
      fill.addEventListener('click', async () => {
        // 網頁沒加密、帳號卻是在 https 存的：第一下只提醒，再按一次才填
        if (entry.insecure && !fill.dataset.confirmed) {
          fill.dataset.confirmed = '1';
          fill.textContent = t('pop_fill_anyway');
          toast(t('pop_fill_insecure'));
          return;
        }
        const r = await fillInPage({ id: entry.id });
        if (!r.ok) {
          toast(r.error);
          return;
        }
        window.close();
      });
      const copy = el('button', 'small', t('pop_copy_password'));
      copy.addEventListener('click', () => copyPassword(entry));
      row.appendChild(u);
      row.appendChild(fill);
      row.appendChild(copy);
      list.appendChild(row);
    }
    $('count').textContent = entries.length ? tn('pop_account_count', entries.length) : '';

    const rules = await send({ type: 'clickRules.forHost', host, url: tab.url });
    const pageCount = rules.ok ? rules.data.pageCount : 0;
    $('pickCount').hidden = !pageCount;
    $('pickCount').textContent = tn('pop_page_rule_count', pageCount);
  }

  // 已經問過「要更新嗎」的帳號，null 是還沒問過。帳號可以是空的
  let askedUser = null;

  function resetAsked() {
    askedUser = null;
    $('addError').textContent = '';
    $('addSave').textContent = t('pop_save');
  }

  function showAddForm(show) {
    $('addForm').hidden = !show;
    $('addBtn').hidden = show;
    resetAsked();
    if (show) {
      $('addUser').value = '';
      $('addPass').value = '';
      $('addUser').focus();
    }
  }

  $('addBtn').addEventListener('click', () => showAddForm(true));
  $('addCancel').addEventListener('click', () => showAddForm(false));
  $('addEye').addEventListener('click', () => {
    const p = $('addPass');
    const show = p.type === 'password';
    p.type = show ? 'text' : 'password';
    $('addEye').textContent = show ? t('pop_hide') : t('pop_show');
  });
  $('addUser').addEventListener('input', resetAsked);

  async function saveNew() {
    const username = $('addUser').value.trim();
    const password = $('addPass').value;
    if (!password) {
      $('addError').textContent = t('pop_password_required');
      return;
    }
    await whileDisabled($('addSave'), async () => {
      const res = await send({ type: 'entries.save', entry: { host, origin, username, password }, ask: askedUser !== username });
      if (!res.ok) {
        $('addError').textContent = res.error;
        return;
      }
      // 已經存過的，第一下只問，再按一次才更新
      if (res.data.action === 'exists') {
        askedUser = username;
        $('addError').textContent = t('opt_confirm_update_existing', host, PK.accountName.of(res.data.entry) || t('pop_no_username'));
        $('addSave').textContent = t('cs_banner_update');
        return;
      }
      showAddForm(false);
      toast(res.data.action === 'updated' ? t('pop_updated') : t('pop_added'));
      await render();
    });
  }
  $('addSave').addEventListener('click', (e) => {
    // 連點兩下的第二下不算，不然問完「要更新嗎」馬上就更新了
    if (e.detail < 2) saveNew();
  });
  $('addForm').addEventListener('keydown', onEnter(saveNew));

  $('autoFill').addEventListener('change', async (e) => {
    const res = await send({ type: 'autoFill.setSite', host, enabled: e.target.checked });
    if (!res.ok) {
      toast(t('pop_setting_failed', res.error));
      e.target.checked = !e.target.checked;
      return;
    }
    toast(e.target.checked ? t('pop_autofill_on') : t('pop_autofill_off'));
    // 關掉自動填入會一起取消自動按登入，重畫才看得到
    await render();
  });

  $('manage').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });

  $('autoSubmit').addEventListener('change', async (e) => {
    const res = await send({ type: 'autoSubmit.set', host, enabled: e.target.checked });
    if (!res.ok) {
      toast(t('pop_setting_failed', res.error));
      e.target.checked = !e.target.checked;
      return;
    }
    toast(e.target.checked ? t('pop_autosubmit_on', host) : t('pop_autosubmit_off'));
  });

  // 小視窗要關掉，使用者才點得到網頁，所以選按鈕的事交給網頁裡的 content.js
  $('pickBtn').addEventListener('click', async () => {
    const r = await sendToPage({ type: 'pickStart' });
    if (!r.ok) {
      toast(r.error);
      return;
    }
    window.close();
  });

  $('pickCount').addEventListener('click', async () => {
    await chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#settings') });
    window.close();
  });

  // ---- 底部分頁：這個網站、產生密碼。「管理所有密碼」直接開管理頁 ----

  function showPane(name) {
    // 搜尋中按分頁，先清掉搜尋，不然搜尋結果會蓋住分頁的內容
    if ($('search').value) {
      $('search').value = '';
      renderSearch();
    }
    $('paneSite').hidden = name !== 'site';
    $('paneGen').hidden = name !== 'gen';
    for (const [id, pane] of [['siteTab', 'site'], ['genBtn', 'gen']]) {
      if (pane === name) $(id).setAttribute('aria-current', 'page');
      else $(id).removeAttribute('aria-current');
    }
    if (name === 'gen') {
      regenerate();
      renderGenHistory();
    }
  }

  $('siteTab').addEventListener('click', () => showPane('site'));
  $('genBtn').addEventListener('click', () => showPane('gen'));

  // ---- 搜尋所有網站的帳號（登入捷徑）----

  // 一次最多列幾筆，帳號很多時小視窗才不會卡住
  const SEARCH_MAX = 20;

  let allEntries = null;
  let searchResults = [];

  async function searchEntries(q) {
    if (!allEntries) {
      const res = await send({ type: 'entries.all' });
      if (!res.ok) {
        toast(res.error);
        return [];
      }
      allEntries = res.data;
    }
    q = q.toLowerCase();
    return allEntries
      .filter((e) => e.host.includes(q) || e.username.toLowerCase().includes(q) || (e.note || '').toLowerCase().includes(q));
  }

  // 開新分頁到那個網站。先記一下「最近用過」，頁面載好自動填的才會是這一組。
  async function openSite(entry) {
    await send({ type: 'entries.touch', id: entry.id });
    await chrome.tabs.create({ url: entry.origin || 'https://' + entry.host });
    window.close();
  }

  async function renderSearch() {
    const q = $('search').value.trim();
    const list = $('searchList');
    if (!q) {
      list.hidden = true;
      $('main').hidden = false;
      searchResults = [];
      return;
    }
    searchResults = await searchEntries(q);
    list.textContent = '';
    list.hidden = false;
    $('main').hidden = true;
    if (!searchResults.length) {
      list.appendChild(el('div', 'empty', t('pop_search_none', q)));
      return;
    }
    for (const entry of searchResults.slice(0, SEARCH_MAX)) {
      const row = el('div', 'entry');
      row.appendChild(initialOf(entry.host));
      const u = el('div', 'u', PK.accountName.of(entry) || t('pop_search_no_username'));
      u.appendChild(el('div', 'h', entry.host));
      const open = el('button', 'primary small', t('pop_open'));
      open.addEventListener('click', () => openSite(entry));
      const copy = el('button', 'small', t('pop_copy_password'));
      copy.addEventListener('click', () => copyPassword(entry));
      row.appendChild(u);
      row.appendChild(open);
      row.appendChild(copy);
      list.appendChild(row);
    }
    if (searchResults.length > SEARCH_MAX) list.appendChild(el('div', 'empty', t('pop_search_more', SEARCH_MAX, searchResults.length)));
  }

  $('search').addEventListener('input', () => renderSearch().catch((err) => toast(String(err))));
  $('search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && $('search').value.trim() && searchResults.length) {
      e.preventDefault();
      openSite(searchResults[0]);
    } else if (e.key === 'Escape') {
      $('search').value = '';
      renderSearch();
    }
  });

  // ---- 私密視窗：不能在私密視窗用的瀏覽器只顯示提示，見 platform.js 的 privateWindows ----

  function showPrivateBlocked() {
    for (const id of ['search', 'searchList', 'main', 'lockScreen', 'lockNow', 'tabbar']) $(id).hidden = true;
    $('search').closest('label').hidden = true;
    $('privateScreen').hidden = false;
  }

  // ---- 工具鎖定：系統驗證或自訂密碼，都在獨立的解鎖視窗裡做 ----

  function showLocked(locked) {
    $('lockScreen').hidden = !locked;
    $('main').hidden = locked;
    $('search').closest('label').hidden = locked;
    $('tabbar').hidden = locked;
    $('searchList').hidden = true;
  }

  async function refreshLockUi() {
    const res = await send({ type: 'lock.status' });
    const st = res.ok ? res.data : { enabled: false, locked: false };
    $('lockNow').hidden = !(st.enabled && !st.locked);
    // 自訂密碼加密只能打自訂密碼
    $('helloBtn').textContent = st.mode === 'password' ? t('pop_unlock_password') : t('pop_unlock_with', pkWebAuthn.label());
    showLocked(!!st.locked);
    return st;
  }

  // 小視窗一失去焦點就會關掉，系統的驗證視窗一跳出來它就沒了，所以要開一個獨立的小視窗來做
  $('helloBtn').addEventListener('click', async () => {
    await chrome.windows.create({ url: chrome.runtime.getURL('src/unlock/unlock.html'), type: 'popup', width: 460, height: 300, focused: true });
    window.close();
  });

  $('lockNow').addEventListener('click', async () => {
    const res = await send({ type: 'lock.now' });
    if (!res.ok) {
      toast(res.error);
      return;
    }
    await refreshLockUi();
  });

  // ---- 產生密碼 ----

  const GEN_FIELD_IDS = ['genMin', 'genMax', 'genUpper', 'genLower', 'genDigits', 'genSymbols', 'genSymbolSet', 'genModeChars', 'genModeWords', 'genWordCount', 'genSeparator', 'genCapitalize', 'genAddNumber'];

  function readGenOptions() {
    return {
      mode: $('genModeWords').checked ? 'words' : 'chars',
      minLength: $('genMin').value,
      maxLength: $('genMax').value,
      upper: $('genUpper').checked,
      lower: $('genLower').checked,
      digits: $('genDigits').checked,
      symbols: $('genSymbols').checked,
      symbolSet: $('genSymbolSet').value,
      words: $('genWordCount').value,
      separator: $('genSeparator').value,
      capitalize: $('genCapitalize').checked,
      addNumber: $('genAddNumber').checked,
    };
  }

  function writeGenOptions(o) {
    if (!o) return;
    const words = o.mode === 'words';
    $('genModeWords').checked = words;
    $('genModeChars').checked = !words;
    // 兩種模式的選項只顯示用得到的那一組
    $('genChars').hidden = words;
    $('genWords').hidden = !words;
    $('genMin').value = o.minLength;
    $('genMax').value = o.maxLength;
    $('genUpper').checked = !!o.upper;
    $('genLower').checked = !!o.lower;
    $('genDigits').checked = !!o.digits;
    $('genSymbols').checked = !!o.symbols;
    $('genSymbolSet').value = o.symbolSet || '';
    $('genWordCount').value = o.words;
    $('genSeparator').value = o.separator;
    $('genCapitalize').checked = !!o.capitalize;
    $('genAddNumber').checked = !!o.addNumber;
  }

  // 每次產生都把選項存回設定，網頁清單裡的「產生強密碼」用的就是這一組
  async function regenerate() {
    $('genError').textContent = '';
    const res = await send({ type: 'password.generate', options: readGenOptions(), save: true });
    if (!res.ok) {
      $('genError').textContent = res.error;
      $('genOut').value = '';
      return;
    }
    $('genOut').value = res.data.password;
    // 背景程式會把超出範圍的值修正回來（例如上限比下限小），寫回畫面讓使用者看到實際用的值
    writeGenOptions(res.data.options);
  }


  // 按了「複製」或「填入頁面」才算用到，記進最近產生的
  async function noteGenerated(value) {
    await send({ type: 'generated.note', password: value, host });
    await renderGenHistory();
  }

  function fmtWhen(ts) {
    const d = new Date(ts);
    return d.toLocaleDateString(PK.i18n.formatLang(), { month: 'numeric', day: 'numeric' }) + ' ' + d.toLocaleTimeString(PK.i18n.formatLang(), { hour: '2-digit', minute: '2-digit' });
  }

  // 最近產生的：密碼先遮起來，按「顯示」才看得到
  async function renderGenHistory() {
    const res = await send({ type: 'generated.list' });
    const box = $('genHistory');
    const list = $('genHistoryList');
    list.textContent = '';
    if (!res.ok || !res.data.length) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    $('genHistoryCount').textContent = String(res.data.length);
    for (const g of res.data) {
      const row = el('div', 'entry');
      const pw = el('div', 'gen-pw', '••••••••');
      pw.appendChild(el('span', 'when', fmtWhen(g.at) + (g.host ? ' · ' + g.host : '')));
      let shown = false;
      const eye = el('button', 'link small', t('pop_show'));
      eye.addEventListener('click', () => {
        shown = !shown;
        pw.firstChild.nodeValue = shown ? g.password : '••••••••';
        eye.textContent = shown ? t('pop_hide') : t('pop_show');
      });
      const copy = el('button', 'small', t('pop_copy'));
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(g.password);
          send({ type: 'clipboard.copied', text: g.password });
          toast(t('pop_copied'));
        } catch (err) {
          toast(t('pop_copy_failed', err.message));
        }
      });
      const del = el('button', 'link small danger', '×');
      del.title = t('pop_gen_history_delete');
      del.setAttribute('aria-label', t('pop_gen_history_delete'));
      del.addEventListener('click', async () => {
        await send({ type: 'generated.delete', id: g.id });
        await renderGenHistory();
      });
      row.appendChild(pw);
      row.appendChild(eye);
      row.appendChild(copy);
      row.appendChild(del);
      list.appendChild(row);
    }
  }

  $('genAgain').addEventListener('click', regenerate);
  for (const id of GEN_FIELD_IDS) $(id).addEventListener('change', regenerate);
  $('genCopy').addEventListener('click', async () => {
    const value = $('genOut').value;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      send({ type: 'clipboard.copied', text: value });
      toast(t('pop_copied'));
    } catch (err) {
      toast(t('pop_copy_failed', err.message));
      return;
    }
    await noteGenerated(value);
  });
  $('genFill').addEventListener('click', async () => {
    const value = $('genOut').value;
    if (!value) return;
    const r = await fillInPage({ generatedPassword: value });
    toast(r.ok ? t('pop_gen_filled') : r.error);
    if (r.ok) await noteGenerated(value);
  });
  $('genHistoryClear').addEventListener('click', async () => {
    await send({ type: 'generated.delete' });
    await renderGenHistory();
  });

  // ---- 備份提醒 ----

  async function renderBackupBar() {
    const res = await send({ type: 'backup.status' });
    if (!res.ok || !res.data.due) return;
    const bar = $('backupBar');
    bar.textContent = res.data.lastBackupAt ? tn('pop_backup_days', res.data.days) : t('pop_backup_never');
    bar.hidden = false;
    bar.addEventListener('click', async () => {
      // 直接開到管理頁的「備份」分頁
      await chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#backup') });
      window.close();
    });
  }

  // ---- 有新版的提醒：背景程式每天到 GitHub 問一次，點了開管理頁「版本」分頁看怎麼更新 ----

  async function renderUpdateBar() {
    const res = await send({ type: 'update.status' });
    if (!res.ok || !res.data.available) return;
    const bar = $('updateBar');
    bar.textContent = t('pop_update_bar', res.data.latest.version);
    bar.hidden = false;
    bar.addEventListener('click', async () => {
      await chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#versions') });
      window.close();
    });
  }

  // ---- 網站存取權：使用者在瀏覽器收回這個網站的權限後，網頁上不會跳儲存提示，也不會自動填入 ----
  // Firefox 可以逐站收回，Chrome 可以改成「點選時」。要權限一定要在使用者點擊時叫，所以做成提示列。
  // 權限的網址規則不能寫連接埠，用通訊協定加主機名稱，同一台主機的每個連接埠都算。

  async function renderAccessBar(url) {
    const u = new URL(url);
    const pattern = u.protocol + '//' + u.hostname + '/*';
    if (await chrome.permissions.contains({ origins: [pattern] })) return;
    const bar = $('accessBar');
    bar.textContent = t('pop_site_access_off');
    bar.hidden = false;
    bar.addEventListener('click', async () => {
      if (!(await chrome.permissions.request({ origins: [pattern] }))) return;
      bar.hidden = true;
      toast(t('pop_site_access_granted'));
    });
  }

  // 加密的保護方式鎖上時整頁重新載入，解密過的帳號才不會留在小視窗裡。重新載入後 refreshLockUi() 看到鎖著，只顯示解鎖按鈕。
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg && msg.type === 'lockChanged' && msg.locked && msg.encrypted && fromBackground(sender)) location.reload();
  });

  (async function init() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = tabs[0] || null;
    if (tab && PK.platform.privateBlocked(tab.incognito)) {
      showPrivateBlocked();
      return;
    }
    const site = tab ? siteOf(tab.url || '') : null;
    const settings = await send({ type: 'settings.get' });
    if (settings.ok) writeGenOptions(settings.data.generator);
    const lock = await refreshLockUi();
    if (!lock.locked) {
      renderUpdateBar();
      renderBackupBar();
    }
    if (!site) {
      $('site').textContent = t('pop_unsupported_page');
      $('addBtn').disabled = true;
      $('pickBtn').disabled = true;
      return;
    }
    host = site.host;
    origin = site.origin;
    $('site').textContent = host;
    if (!lock.locked) {
      renderAccessBar(tab.url);
      await render();
    }
  })();
})();
