'use strict';

/* 子 Electron 进程：在隔离的 userData 下写入带回收站条目的 data.json 并启动真实应用，
   检查启动回收站清理逻辑是否移除 31 天前条目、保留 29 天内条目。
   结果写入环境变量指定的 result 文件，父进程 tools/verify-v20.js 读取并断言。 */
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow } = require('electron');

const base = process.env.TODO_VERIFY_TRASH_DIR;
if (!base) {
  process.exit(2);
}
const userData = path.join(base, 'userData');
const dataDir = path.join(userData, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const dataFile = path.join(dataDir, 'data.json');
const now = Date.now();
const oldAt = new Date(now - 31 * 86400000).toISOString();
const recentAt = new Date(now - 29 * 86400000).toISOString();
const seed = {
  version: 1,
  settings: {},
  lists: [{ id: 'inbox', name: '任务', color: '#2563c9', builtin: true }],
  tasks: [{ id: 't_live', title: '仍然存在的任务', listId: 'inbox' }],
  trash: [
    { kind: 'task', data: { id: 't_old_31', title: '31 天前删除的任务', listId: 'inbox' }, deletedAt: oldAt, originListId: 'inbox' },
    { kind: 'task', data: { id: 't_recent_29', title: '29 天前删除的任务', listId: 'inbox' }, deletedAt: recentAt, originListId: 'inbox' },
  ],
};
fs.writeFileSync(dataFile, JSON.stringify(seed, null, 2), 'utf8');
app.setPath('userData', userData);

require(path.join(__dirname, '..', 'src', 'main.js'));

const outFile = path.join(base, 'result.json');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function inspect(wc) {
  return wc.executeJavaScript(`(() => {
    const trash = (typeof state !== 'undefined' && state && Array.isArray(state.trash)) ? state.trash : null;
    return {
      hasState: typeof state !== 'undefined' && !!state,
      trash: trash ? trash.map((x) => ({
        kind: x && x.kind,
        deletedAt: x && x.deletedAt,
        title: x && x.data && (x.data.title || x.data.name) || '',
        id: x && x.data && x.data.id || '',
      })) : null,
      tasks: typeof state !== 'undefined' && state && Array.isArray(state.tasks) ? state.tasks.map((t) => t.id) : [],
      view: typeof view !== 'undefined' ? view : '',
    };
  })()`, true);
}

async function run() {
  let page = null;
  const deadline = Date.now() + 16000;
  while (Date.now() < deadline) {
    const win = BrowserWindow.getAllWindows()[0];
    if (win && !win.isDestroyed() && !win.webContents.isLoading()) {
      try {
        const p = await inspect(win.webContents);
        if (p && p.hasState && p.trash) { page = p; break; }
      } catch (_) { /* 页面脚本尚未初始化完成 */ }
    }
    await wait(180);
  }
  await wait(650);
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !win.isDestroyed()) {
    try { page = await inspect(win.webContents); } catch (err) { page = { error: String(err) }; }
  }
  let fileTrash = null;
  let fileRawOk = false;
  try {
    const raw = fs.readFileSync(dataFile, 'utf8');
    const parsed = JSON.parse(raw);
    fileRawOk = true;
    fileTrash = Array.isArray(parsed.trash) ? parsed.trash.map((x) => ({
      kind: x && x.kind,
      deletedAt: x && x.deletedAt,
      title: x && x.data && (x.data.title || x.data.name) || '',
      id: x && x.data && x.data.id || '',
    })) : null;
  } catch (_) { /* 解析失败 */ }
  const result = { page, fileTrash, fileRawOk, oldAt, recentAt };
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
