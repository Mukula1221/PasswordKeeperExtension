// 檢查新版：存著的網址只收本專案自己的 Releases，被改過也不會下載到別的地方。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS } = require('./load-background');

const RELEASES = 'https://github.com/Mukula1221/PasswordKeeperExtension/releases/';

// 開頭是本專案的 Releases，解析之後往上跳四層，到 https://github.com/attacker/evil/
const ESCAPES = ['../', '%2e%2e/', '..\\', '..;/', '..%2F'];
const escaped = (kind, up) => RELEASES + kind + '/' + up.repeat(4) + 'attacker/evil/releases/' + kind + '/v99.0.0/password-keeper-99.0.0.zip';

// 把 updateInfo 寫成指定的網址，回傳 update.status 給管理頁的 latest，和 update.download 的結果
async function withStoredUrls(pageUrl, zipUrl, version = '99.0.0') {
  const bg = loadBackground();
  const downloads = [];
  bg.chrome.downloads.download = async (opts) => {
    downloads.push(opts.url);
    return 1;
  };
  await bg.chrome.storage.local.set({ updateInfo: { checkedAt: Date.now(), error: '', latest: { version, publishedAt: 0, pageUrl, zipUrl } } });
  const status = await bg.send({ type: 'update.status' }, OPTIONS);
  assert.equal(status.ok, true, JSON.stringify(status));
  const download = await bg.send({ type: 'update.download' }, OPTIONS);
  return { bg, latest: status.data.latest, download, downloads };
}

for (const up of ESCAPES) {
  test('存著的網址用 ' + up + ' 跳到別的 repo：不顯示也不下載', async () => {
    const { bg, latest, download, downloads } = await withStoredUrls(escaped('tag', up), escaped('download', up));
    assert.equal(latest.pageUrl, '');
    assert.equal(latest.zipUrl, '');
    assert.equal(download.ok, false);
    assert.equal(download.error, bg.text('bg_update_no_download'));
    assert.deepEqual(downloads, []);
  });
}

test('本專案 Releases 的網址照樣保留，下載也照常', async () => {
  const zip = RELEASES + 'download/v99.0.0/password-keeper-99.0.0.zip';
  const { latest, download, downloads } = await withStoredUrls(RELEASES + 'tag/v99.0.0', zip);
  assert.equal(latest.pageUrl, RELEASES + 'tag/v99.0.0');
  assert.equal(latest.zipUrl, zip);
  assert.equal(download.ok, true, JSON.stringify(download));
  assert.deepEqual(downloads, [zip]);
});

test('版本號是 99.0.0，網址卻是舊版的：換成空的，不下載', async () => {
  const { bg, latest, download, downloads } = await withStoredUrls(RELEASES + 'tag/v1.10.0', RELEASES + 'download/v1.10.0/password-keeper-1.10.0.zip');
  assert.equal(latest.pageUrl, '');
  assert.equal(latest.zipUrl, '');
  assert.equal(download.ok, false);
  assert.equal(download.error, bg.text('bg_update_no_download'));
  assert.deepEqual(downloads, []);
});

test('版本號本身塞了 ..;/：兩個網址照版本號組出來也要換成空的，不下載', async () => {
  const version = '1.0.0/..;/..;/..;/attacker/evil/releases/download/v9.9.9/x';
  const { bg, latest, download, downloads } = await withStoredUrls(
    RELEASES + 'tag/v' + version,
    RELEASES + 'download/v' + version + '/password-keeper-' + version + '.zip',
    version
  );
  assert.equal(latest.pageUrl, '');
  assert.equal(latest.zipUrl, '');
  assert.equal(download.ok, false);
  assert.equal(download.error, bg.text('bg_update_no_download'));
  assert.deepEqual(downloads, []);
});
