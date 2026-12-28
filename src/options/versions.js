'use strict';
// 「版本」分頁：每一版改了什麼、檢查新版。
(() => {
  const PK = (globalThis.PK ??= {});
  const { formatLang, pickLocale, t, tn } = PK.i18n;
  const { $, el } = PK.page;
  const CHANGELOG = PK.changelog;
  const { fmtDate, send, toast } = PK.parts;
  const state = PK.optionsState;

  // 依照使用的瀏覽器顯示對應的擴充功能頁面網址
  (function browserHint() {
    const { name, extensionsUrl } = PK.platform.browserInfo();
    $('browserHint').textContent = t('opt_browser_hint', name, extensionsUrl);
  })();

  const RECENT_VERSIONS = 3;
  let showAllVersions = false;

  function currentVersion() {
    return (chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '';
  }

  function renderVersions() {
    const current = currentVersion();
    $('versionNow').textContent = current ? t('opt_version_now', current) : '';
    $('headerVersion').textContent = current ? 'v' + current : '';
    renderVersionList();
  }

  function renderVersionList() {
    const current = currentVersion();
    const list = $('versionList');
    list.textContent = '';
    for (const v of showAllVersions ? CHANGELOG : CHANGELOG.slice(0, RECENT_VERSIONS)) {
      const isCurrent = v.version === current;
      const box = el('div', isCurrent ? 'ver current' : 'ver');
      const h3 = el('h3');
      h3.appendChild(el('span', null, v.version));
      h3.appendChild(el('span', 'date', v.date));
      if (isCurrent) h3.appendChild(el('span', 'tag', t('opt_version_current')));
      box.appendChild(h3);
      const ul = el('ul');
      for (const item of pickLocale(v.items)) ul.appendChild(el('li', null, item));
      box.appendChild(ul);
      for (const n of v.notes ? pickLocale(v.notes) : []) box.appendChild(el('div', 'note', t('opt_version_note', n)));
      list.appendChild(box);
    }
    const older = CHANGELOG.length - RECENT_VERSIONS;
    $('versionMore').hidden = older <= 0;
    $('versionMore').textContent = showAllVersions ? t('opt_versions_less') : tn('opt_versions_more', older);
  }

  $('versionMore').addEventListener('click', () => {
    showAllVersions = !showAllVersions;
    renderVersionList();
  });

  // 標題旁邊寫的版本種類，channel 見 background/update.js 的 releaseChannel()
  function channelName(channel) {
    if (channel === 'store') return t('opt_update_channel_store');
    if (channel === 'github') return t('opt_update_channel_github');
    if (channel === 'firefox') return t('opt_update_channel_firefox');
    return t('opt_update_channel_dev');
  }

  function renderUpdate(info) {
    state.update = info;
    const status = $('updateState');
    const latest = info.latest;
    // 商店版由商店更新，不連 GitHub，檢查新版的東西都不顯示
    const store = info.channel === 'store';
    const firefox = info.channel === 'firefox';
    const available = !store && info.available;
    const failed = !store && !available && !!info.error;
    let kind = '';
    if (store) status.textContent = t('opt_update_store');
    else if (available) {
      kind = 'available';
      status.textContent = t('opt_update_available', latest.version, latest.publishedAt ? new Date(latest.publishedAt).toLocaleDateString(formatLang()) : '—');
    } else if (failed) {
      kind = 'failed';
      status.textContent = t('opt_update_failed', info.error);
    } else if (!info.checkedAt) {
      kind = 'never';
      status.textContent = t('opt_update_never');
    } else if (!latest) status.textContent = t('opt_update_no_release');
    else {
      kind = 'ok';
      status.textContent = t('opt_update_latest');
    }
    status.className = kind;
    // 狀態卡片：有新版是淡綠底，檢查失敗是淡紅底
    $('updateBox').className = 'update-box' + (available ? ' available' : failed ? ' failed' : '');
    $('updateCheckedAt').textContent = !store && info.checkedAt ? t('opt_update_checked_at', fmtDate(info.checkedAt)) : '';
    // 標題旁邊的字區塊收起來也看得到。有新版時換成綠色標籤
    const summary = $('updateSummary');
    summary.classList.toggle('available', available);
    summary.textContent = available ? t('opt_update_summary_available', latest.version) : t('opt_update_summary', channelName(info.channel), info.current);
    if (store) $('versionNow').textContent = t('opt_version_now_store', info.current);
    $('updateCheckNow').hidden = store;
    // 商店版不用自己重新載入，說明擴充功能管理頁在哪的那一行也收掉
    $('browserHint').hidden = store;
    $('updateGet').hidden = !available;
    $('updateSteps').hidden = !available || firefox;
    $('updateStepsFirefox').hidden = !available || !firefox;
    $('updateDownload').hidden = !(available && latest.zipUrl);
    $('updateExtensions').hidden = !available || !PK.platform.can('openExtensionsPage');
    $('updatePage').hidden = !(available && latest.pageUrl);
    // 只有正式版會每天自動檢查，其他版本不顯示勾選框。設定本身留著，換成正式版時照舊
    $('updateAutoWrap').hidden = !info.release;
    $('updateAuto').checked = info.auto && info.release;
    $('updateAuto').disabled = !info.release;
    $('updateDev').hidden = info.channel !== 'dev';
    $('updateFirefox').hidden = !firefox;
    $('headerUpdate').hidden = !available;
    if (available) $('headerUpdate').title = t('opt_header_update_title', latest.version);
    $('updateCurrent').textContent = 'v' + info.current;
    $('updateChannel').textContent = channelName(info.channel);
    PK.about.renderAbout();
  }

  async function loadUpdate() {
    const res = await send({ type: 'update.status' });
    if (res.ok) renderUpdate(res.data);
  }

  $('updateCheckNow').addEventListener('click', async () => {
    const btn = $('updateCheckNow');
    btn.disabled = true;
    btn.textContent = t('opt_update_checking');
    const res = await send({ type: 'update.check' });
    btn.disabled = false;
    btn.textContent = t('opt_update_check_now');
    if (res.ok) renderUpdate(res.data);
    else toast(t('opt_update_failed', res.error));
  });

  $('updateAuto').addEventListener('change', async (e) => {
    const res = await send({ type: 'update.setAuto', enabled: e.target.checked });
    if (res.ok) renderUpdate(res.data);
    else {
      e.target.checked = !e.target.checked;
      toast(t('opt_setting_failed', res.error));
    }
  });

  $('updateDownload').addEventListener('click', async () => {
    const res = await send({ type: 'update.download' });
    toast(res.ok ? t('opt_update_download_started') : t('opt_update_download_failed', res.error));
  });

  // chrome:// 的頁面網頁連不過去，擴充功能可以用 tabs.create 開。Edge 會自己轉到 edge://extensions。
  $('updateExtensions').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id }));
  $('updatePage').addEventListener('click', () => state.update && state.update.latest && chrome.tabs.create({ url: state.update.latest.pageUrl }));

  PK.versions = { channelName, currentVersion, loadUpdate, renderVersions };
})();
