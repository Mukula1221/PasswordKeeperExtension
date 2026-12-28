'use strict';
// 每天到 GitHub 檢查有沒有新版。
(() => {
  const PK = (globalThis.PK ??= {});
  const { t } = PK.i18n;

  // 到 GitHub 的 Releases 問最新的版本號。只送一個不帶 cookie 的 GET，不會送出任何帳密、網站或設定。
  // 瀏覽器不讓「載入解壓縮」裝的擴充功能自己換掉檔案，所以這裡只負責知道有沒有新版、幫忙下載 zip，載入新版要使用者自己按。
  // 自動檢查只在正式版做。開發版用 git 更新，拿下載的 zip 蓋掉原始碼資料夾會讓 ID 變掉，存的資料就看不到了。

  // repo 要是公開的，沒登入的人才問得到 Releases。repo 改名或搬家要改這裡。
  const UPDATE_REPO = 'Mukula1221/PasswordKeeperExtension';

  const UPDATE_API = 'https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest';

  let updateApi = UPDATE_API;

  // e2e 換成本機的假 GitHub，給 null 換回來
  function useUpdateApi(url) {
    updateApi = url || UPDATE_API;
  }

  // 正式版 zip 的 manifest 有固定的公鑰，ID 一定是這個，見 tools/build.js
  const RELEASE_ID = 'fgmjnolhbeohanamhnomcpmolhdapdkg';

  // Firefox 版的 ID 是 platforms/firefox/manifest.json 的 gecko.id，改那邊要一起改，單元測試會比對
  const FIREFOX_ID = '{abde6172-a3db-4533-b9cd-59c288d8529a}';

  const UPDATE_ALARM = 'update-check';

  const UPDATE_TIMEOUT_MS = 15000;

  const SEMVER = /^\d+\.\d+\.\d+$/;

  // 自己載入的版本：用 ID 認出是哪一種、有新版時下載 Releases 上的哪個檔、會不會每天自動問。
  //   github：從 Releases 下載、Edge 和 Chrome 載入解壓縮的正式版。
  //   firefox：Firefox 暫時載入的 Firefox 版。跟開發版一樣按「立即檢查」才問。
  //   dev：直接載入原始碼資料夾的開發版，ID 跟著資料夾變，表裡不寫 id。用 git 更新，按「立即檢查」才問。
  // 從商店裝的不在表裡：商店會自己更新，Edge 商店也規定只能透過商店更新，所以完全不連 GitHub。
  const CHANNELS = {
    github: { id: RELEASE_ID, zip: (version) => 'password-keeper-' + version + '.zip', autoCheck: true },
    firefox: { id: FIREFOX_ID, zip: (version) => 'password-keeper-' + version + '-firefox.zip', autoCheck: false },
    dev: { id: null, zip: (version) => 'password-keeper-' + version + '.zip', autoCheck: false },
  };

  // 回傳 store，或 CHANNELS 裡的名稱。
  // management.getSelf 不用另外要 management 權限。installType 是 development 代表載入解壓縮或 Firefox 暫時載入。
  async function releaseChannel() {
    const self = await chrome.management.getSelf();
    if (self.installType !== 'development') return 'store';
    return Object.keys(CHANNELS).find((name) => CHANNELS[name].id === chrome.runtime.id) || 'dev';
  }

  function autoChecks(channel) {
    return !!(CHANNELS[channel] && CHANNELS[channel].autoCheck);
  }

  function compareVersions(a, b) {
    const x = a.split('.').map(Number);
    const y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  }

  // 網址只收「照版本號組出來」的那一個，字串完全相等才算。
  // 不能只比對開頭：GitHub 的伺服器會把 ..;/ 當成往上一層，new URL() 卻不會，開頭對的網址照樣下載到別的 repo。
  // 版本號也存在 storage.local，先檢查格式，塞了 ..;/ 的版本號組不出合格的網址。
  function releaseUrl(raw, kind, version, channel) {
    if (typeof raw !== 'string' || !SEMVER.test(version) || !CHANNELS[channel]) return '';
    const base = 'https://github.com/' + UPDATE_REPO + '/releases/';
    const expected = kind === 'tag' ? base + 'tag/v' + version : base + 'download/v' + version + '/' + CHANNELS[channel].zip(version);
    return raw === expected ? raw : '';
  }

  // GitHub 的 /releases/latest 只會回正式發布的版本，草稿和預先發行版不算
  function parseRelease(data, channel) {
    const version = String((data && data.tag_name) || '').replace(/^v/, '');
    if (!SEMVER.test(version)) throw new Error(t('bg_update_bad_reply'));
    const zipName = CHANNELS[channel].zip(version);
    const asset = (Array.isArray(data.assets) ? data.assets : []).find((a) => a && a.name === zipName);
    return {
      version,
      publishedAt: Date.parse(data.published_at) || 0,
      pageUrl: releaseUrl(data.html_url, 'tag', version, channel),
      zipUrl: asset ? releaseUrl(asset.browser_download_url, 'download', version, channel) : '',
    };
  }

  // 自己丟的 Error 已經是給使用者看的話；連不上、逾時是 TypeError、DOMException；回的不是 JSON 是 SyntaxError
  function updateErrorText(err) {
    if (err && err.constructor === Error) return err.message;
    if (err instanceof SyntaxError) return t('bg_update_bad_reply');
    return t('bg_update_offline');
  }

  // 結果存在 storage.local 的 updateInfo：{ checkedAt, latest: { version, publishedAt, pageUrl, zipUrl } | null, error }
  async function checkUpdateOnce() {
    // 錯誤訊息要用管理頁指定的語言，背景程式剛醒來時語言可能還沒讀好
    await PK.locale.localeReady();
    const channel = await releaseChannel();
    if (channel === 'store') throw new Error(t('bg_update_store'));
    const { updateInfo } = await chrome.storage.local.get('updateInfo');
    const info = { checkedAt: Date.now(), latest: null, error: '' };
    try {
      const res = await fetch(updateApi, {
        headers: { Accept: 'application/vnd.github+json' },
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(UPDATE_TIMEOUT_MS),
      });
      // 404 是還沒發布過正式版，或 repo 不是公開的
      if (res.status !== 404) {
        if (res.status === 403 || res.status === 429) throw new Error(t('bg_update_busy'));
        if (!res.ok) throw new Error(t('bg_update_http', res.status));
        info.latest = parseRelease(await res.json(), channel);
      }
    } catch (err) {
      info.error = updateErrorText(err);
      // 這次沒問到就沿用上次知道的新版，提醒不會因為一時連不上就消失
      info.latest = (updateInfo && updateInfo.latest) || null;
    }
    await chrome.storage.local.set({ updateInfo: info });
  }

  // 管理頁連按「立即檢查」、背景程式剛好也在問的時候，共用同一次
  let updateRun = null;

  function checkUpdate() {
    if (!updateRun) updateRun = checkUpdateOnce().finally(() => (updateRun = null));
    return updateRun;
  }

  async function updateStatus() {
    const settings = await PK.settings.getSettings();
    const { updateInfo } = await chrome.storage.local.get('updateInfo');
    const info = updateInfo || { checkedAt: 0, latest: null, error: '' };
    const current = chrome.runtime.getManifest().version;
    const channel = await releaseChannel();
    // 網址存在 storage.local，不是這次剛從 GitHub 收的。回給管理頁前再檢查一次，存的資料被改過也不會指到別的網站。
    const latest = info.latest
      ? { ...info.latest, pageUrl: releaseUrl(info.latest.pageUrl, 'tag', info.latest.version, channel), zipUrl: releaseUrl(info.latest.zipUrl, 'download', info.latest.version, channel) }
      : null;
    return {
      auto: !!settings.updateCheck,
      channel,
      // 會不會每天自動問。管理頁照這個決定「每天自動檢查」能不能勾。
      release: autoChecks(channel),
      current,
      checkedAt: info.checkedAt || 0,
      error: info.error || '',
      latest,
      available: !!(latest && compareVersions(latest.version, current) > 0),
    };
  }

  // 背景程式每次醒來都看一次，距離上次檢查超過一天才問。關機、瀏覽器沒開錯過的，下次醒來就補。
  async function updateTick() {
    const settings = await PK.settings.getSettings();
    if (!settings.updateCheck || !autoChecks(await releaseChannel())) return;
    const { updateInfo } = await chrome.storage.local.get('updateInfo');
    if (updateInfo && Math.abs(Date.now() - updateInfo.checkedAt) < PK.limits.DAY_MS) return;
    await checkUpdate();
  }

  // 背景程式一直沒被叫醒時，靠這個計時器每 6 小時叫一次
  chrome.alarms.get(UPDATE_ALARM).then((alarm) => {
    if (!alarm) chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: 360 });
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === UPDATE_ALARM) updateTick().catch((err) => console.warn('[密碼小管家] 檢查新版失敗', err)); // i18n-ignore：給開發者看的
  });

  updateTick().catch((err) => console.warn('[密碼小管家] 檢查新版失敗', err)); // i18n-ignore：給開發者看的

  PK.update = { RELEASE_ID, FIREFOX_ID, UPDATE_REPO, checkUpdate, updateStatus, updateTick, useUpdateApi };
})();
