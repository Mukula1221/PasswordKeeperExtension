// 匯出檔案：瀏覽器會把下載網址記進下載紀錄、寫進硬碟，所以明碼的內容不能放在網址裡，以前留下的也要清掉。
// 執行：node --test test/unit/
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, OPTIONS } = require('./load-background');

const EXT = 'chrome-extension://unittestextensionid';

// 假的下載：記下要下載什麼，馬上算存好了
async function setUp({ history = [] } = {}) {
  const bg = loadBackground();
  await bg.settle();
  const started = [];
  const erased = [];
  bg.chrome.downloads.download = async (options) => {
    started.push(structuredClone(options));
    return 5;
  };
  bg.chrome.downloads.search = async (query) => {
    if (query.id === 5) return [{ id: 5, state: 'complete', filename: 'C:\\fake\\passwords.csv' }];
    return query.urlRegex ? history.filter((d) => new RegExp(query.urlRegex).test(d.url)) : [];
  };
  bg.chrome.downloads.erase = async ({ id }) => {
    erased.push(id);
    return [id];
  };
  const exportFile = (url) => bg.send({ type: 'backup.download', url, filename: 'passwords.csv', kind: 'csv', count: 3 }, OPTIONS);
  return { bg, started, erased, exportFile };
}

test('匯出：用管理頁給的 blob 網址下載，跳另存新檔，存完記一筆備份紀錄', async () => {
  const { bg, started, exportFile } = await setUp();
  const res = await exportFile('blob:' + EXT + '/0b1c');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.data.path, 'C:\\fake\\passwords.csv');
  assert.equal(started.length, 1);
  assert.equal(started[0].url, 'blob:' + EXT + '/0b1c');
  assert.equal(started[0].saveAs, true);
  const [log] = await bg.run('getBackupLog()');
  assert.deepEqual([log.kind, log.count, log.downloadId], ['csv', 3, 5]);
});

test('匯出：內容寫在網址裡的 data 網址不收', async () => {
  const { started, exportFile } = await setUp();
  const res = await exportFile('data:text/csv;base64,' + Buffer.from('Test-Only-pass').toString('base64'));
  assert.equal(res.ok, false);
  assert.deepEqual(started, []);
});

test('更新之後，清掉以前匯出 CSV 留在下載紀錄裡的內容，別的下載不動', async () => {
  const own = 'unittestextensionid';
  const { bg, erased } = await setUp({
    history: [
      { id: 1, url: 'data:text/csv;charset=utf-8;base64,AAAA', byExtensionId: own },
      { id: 2, url: 'data:text/csv;charset=utf-8;base64,BBBB', byExtensionId: 'someotherextension' },
      { id: 3, url: 'data:application/json;base64,CCCC', byExtensionId: own },
      { id: 4, url: 'https://example.com/report.csv', byExtensionId: own },
    ],
  });
  for (const listener of bg.chrome.runtime.onInstalled.listeners) listener({ reason: 'update' });
  await bg.settle();
  assert.deepEqual(erased, [1]);
});
