'use strict';

/* 子 Electron 进程：在隔离的 userData 下写入损坏的 data.json 并启动真实应用，
   检查启动后是否生成 corrupt 备份、主文件是否未被默认数据覆盖、页面是否显示损坏弹窗。
   结果写入环境变量指定的 result 文件，父进程 tools/verify.js 读取并断言。 */
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const base = process.env.TODO_VERIFY_CORRUPT_DIR;
if (!base) {
  process.exit(2);
}
const userData = path.join(base, 'userData');
const dataDir = path.join(userData, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const dataFile = path.join(dataDir, 'data.json');
const corruptRaw = '{"version":1,"settings":{},"lists":[],"tasks":[{"id":"keep-me","title":"用户重要数据被截断';
fs.writeFileSync(dataFile, corruptRaw, 'utf8');
app.setPath('userData', userData);

require(path.join(__dirname, '..', 'src', 'main.js'));

const outFile = path.join(base, 'result.json');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function inspect(wc) {
  return wc.executeJavaScript(`(() => {
    const mask = document.getElementById('modalMask');
    const body = document.getElementById('modalBody');
    return {
      modalVisible: !!mask && !mask.classList.contains('hidden'),
      modalTitle: (document.getElementById('modalTitle') || {}).textContent || '',
      modalBody: body ? body.textContent : '',
      tasks: typeof state !== 'undefined' && state ? state.tasks.length : -1,
      savePaused: typeof savePaused !== 'undefined' ? !!savePaused : null,
      title: document.getElementById('pageTitle') ? document.getElementById('pageTitle').textContent : ''
    };
  })()`, true);
}

async function run() {
  let page = null;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const win = BrowserWindow.getAllWindows()[0];
    if (win && !win.isDestroyed() && !win.webContents.isLoading()) {
      try {
        const p = await inspect(win.webContents);
        if (p && p.modalVisible) { page = p; break; }
      } catch (_) { /* 页面脚本尚未初始化完成 */ }
    }
    await wait(200);
  }
  await wait(250);
  const win = BrowserWindow.getAllWindows()[0];
  if (!page && win && !win.isDestroyed()) {
    try { page = await inspect(win.webContents); } catch (err) { page = { error: String(err) }; }
  }
  const backupsDir = path.join(dataDir, 'backups');
  const backups = fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir) : [];
  const corruptFiles = backups.filter((n) => /^corrupt-.*\.json$/.test(n)).sort();
  let backupMatch = false;
  if (corruptFiles.length) {
    try {
      backupMatch = fs.readFileSync(path.join(backupsDir, corruptFiles[0]), 'utf8') === corruptRaw;
    } catch (_) { backupMatch = false; }
  }
  const afterRaw = fs.readFileSync(dataFile, 'utf8');
  const result = {
    page,
    corruptFiles,
    backups,
    backupMatch,
    fileUnchanged: afterRaw === corruptRaw,
    afterHead: afterRaw.slice(0, 120),
  };
  fs.writeFileSync(outFile, JSON.stringify(result), 'utf8');
}

app.whenReady().then(() => {
  setTimeout(() => {
    run().then(() => {
      setTimeout(() => app.exit(0), 100);
    }).catch((err) => {
      try {
        fs.writeFileSync(outFile, JSON.stringify({ fatal: String((err && err.stack) || err) }), 'utf8');
      } catch (_) { /* 忽略 */ }
      setTimeout(() => app.exit(1), 50);
    });
  }, 900);
});
