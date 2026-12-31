'use strict';
/* 真实 Electron 入口的自动化验收（Style2 / v1.4）：窗口、交互、截图、落盘与 v1.4 回归。 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const cp = require('child_process');
const { app, BrowserWindow, dialog, ipcMain } = require('electron');

const tmpData = path.join(os.tmpdir(), 'todo-verify-' + Date.now());
app.setPath('userData', tmpData);
const outDir = path.join(__dirname, '..', 'verify-out');
fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) {
  if (/\.png$/i.test(f)) { try { fs.unlinkSync(path.join(outDir, f)); } catch (_) { /* 忽略 */ } }
}

const exportTarget = path.join(tmpData, 'ToDoLocal-verify.xlsx');
const exportJsonTarget = path.join(tmpData, 'ToDoLocal-export.json');
let saveDialogImpl = async () => ({ canceled: false, filePath: exportTarget });
let openDialogImpl = async () => ({ canceled: true, filePaths: [] });
dialog.showSaveDialog = async (...args) => saveDialogImpl(...args);
dialog.showOpenDialog = async (...args) => openDialogImpl(...args);

require('../src/main.js');

const trayUpdates = [];
ipcMain.on('tray:update', (_event, payload) => {
  try { trayUpdates.push({ at: Date.now(), payload: JSON.parse(JSON.stringify(payload)) }); } catch (_) { /* 忽略 */ }
});

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function evalPage(wc, code) {
  return wc.executeJavaScript(`(async () => { const wait = (ms) => new Promise(r => setTimeout(r, ms)); ${code}\n })()`, true);
}

async function step(wc, name, code) {
  try {
    const value = await evalPage(wc, code);
    check(name, value && value.ok !== false, value);
    return value;
  } catch (err) {
    check(name, false, String((err && err.stack) || err));
    return null;
  }
}

async function shot(wc, file) {
  try {
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(outDir, file), img.toPNG());
  } catch (err) {
    console.error('[shot] ' + file + ': ' + err.message);
  }
}

function readEntries(buf) {
  const entries = new Map();
  let p = 0;
  while (p + 30 <= buf.length && buf.readUInt32LE(p) === 0x04034b50) {
    const method = buf.readUInt16LE(p + 8);
    const compSize = buf.readUInt32LE(p + 18);
    const nameLen = buf.readUInt16LE(p + 26);
    const extraLen = buf.readUInt16LE(p + 28);
    const name = buf.slice(p + 30, p + 30 + nameLen).toString('utf8');
    const start = p + 30 + nameLen + extraLen;
    const body = buf.slice(start, start + compSize);
    entries.set(name, method === 8 ? zlib.inflateRawSync(body) : body);
    p = start + compSize;
  }
  return entries;
}

function localDateStamp(d) {
  const x = d || new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}

async function waitPageReady(wc, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const ready = await wc.executeJavaScript("typeof state !== 'undefined' && !!state && document.querySelectorAll('#smartNav .nav-item').length > 0", true);
      if (ready) return true;
    } catch (_) { /* 继续等 */ }
    await wait(120);
  }
  return false;
}

async function run() {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { check('窗口创建', false, '未找到 BrowserWindow'); return finish(); }
  const wc = win.webContents;
  const repoRoot = path.resolve(__dirname, '..');
  const repoRootPosix = repoRoot.replace(/\\/g, '/');
  const wsDir = repoRootPosix + '/src';
  const wsFile = repoRootPosix + '/README.md';
  const dataDir = path.join(tmpData, 'data');
  const dataFile = path.join(dataDir, 'data.json');
  const backupDir = path.join(dataDir, 'backups');
  const windowFile = path.join(dataDir, 'window.json');
  const wsHeader = '工作区目录' + String.fromCharCode(92) + '文件';
  const consoleErrors = [];
  wc.on('console-message', (...args) => {
    let level = '';
    let text = '';
    if (args[0] && typeof args[0] === 'object' && 'message' in args[0]) {
      level = String(args[0].level == null ? '' : args[0].level).toLowerCase();
      text = String(args[0].message == null ? '' : args[0].message);
    } else {
      level = String(args[1] == null ? '' : args[1]).toLowerCase();
      text = String(args[2] == null ? '' : args[2]);
    }
    if (level === 'error' || level === '3' || /Uncaught|TypeError|ReferenceError|\[data\] 写入失败/.test(text)) {
      consoleErrors.push(text.slice(0, 400));
    }
  });

  if (wc.isLoading()) { await wait(500); }
  const ready = await waitPageReady(wc);
  await wait(400);
  check('窗口创建', !win.isDestroyed() && ready, { title: win.getTitle(), size: win.getSize(), ready });

  const helperSrc = fs.readFileSync(path.join(__dirname, 'verify-page-helper.js'), 'utf8');
  await wc.executeJavaScript('(function(){\n' + helperSrc + '\n})(); true;', true);

  /* ============================ 一、旧 34 项（适配当前实现） ============================ */
  await step(wc, '初始渲染', `
    const cards = document.querySelectorAll('#taskList .task-item').length;
    const sections = document.querySelectorAll('#taskList .sec-head').length;
    const title = document.getElementById('pageTitle').textContent;
    return {
      ok: typeof state !== 'undefined' && state.tasks.length === 4 && title === '即将到期'
        && cards === 2 && sections === 2,
      tasks: state.tasks.length, title, cards, sections,
      sub: document.getElementById('pageDate').textContent
    };`);
  await shot(wc, '01-initial.png');

  await step(wc, '添加任务', `
    const inp = document.getElementById('addInput');
    inp.value = '自动化验证任务';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(100);
    const t = state.tasks.find((x) => x.title === '自动化验证任务');
    return { ok: !!t && t.listId === 'inbox', count: state.tasks.length, id: t && t.id, due: t && t.dueDate, time: t && t.dueTime };`);

  await step(wc, '完成任务', `
    const t = state.tasks.find((x) => x.title === '自动化验证任务');
    const card = document.querySelector('.task-item[data-id="' + t.id + '"]');
    const cb = card && card.querySelector('.checkbox');
    if (!cb) return { ok: false, error: '缺少任务卡片或复选框' };
    cb.click();
    await wait(320);
    const after = getTask(t.id);
    const stillOpen = !!document.querySelector('#taskList .task-item[data-id="' + t.id + '"]');
    return { ok: after.completed === true && !!after.completedAt && !stillOpen, completed: after.completed, completedAt: after.completedAt, stillOpen };`);

  await step(wc, '标记重要', `
    const t = state.tasks.find((x) => !x.completed && x.dueDate);
    const card = document.querySelector('.task-item[data-id="' + t.id + '"]');
    const star = card && card.querySelector('.task-star');
    if (!star) return { ok: false, error: '缺少星标按钮' };
    star.click();
    await wait(80);
    return { ok: getTask(t.id).important === true, id: t.id, important: getTask(t.id).important };`);

  await step(wc, '打开任务详情', `
    const t = state.tasks.find((x) => x.important && !x.completed) || state.tasks.find((x) => !x.completed);
    const main = document.getElementById('main');
    const beforeW = main.getBoundingClientRect().width;
    const card = document.querySelector('.task-item[data-id="' + t.id + '"]');
    card.querySelector('.task-title').click();
    await wait(330);
    const el = document.getElementById('detail');
    const r = el.getBoundingClientRect();
    const afterW = document.getElementById('main').getBoundingClientRect().width;
    return {
      ok: el.classList.contains('open') && !!document.getElementById('dTitle')
        && r.width >= 340 && r.width <= 380 && Math.abs(afterW - beforeW) < 1,
      width: r.width, beforeW, afterW, selectedId
    };`);
  await shot(wc, '02-detail.png');

  await step(wc, '添加步骤与备注', `
    const id = selectedId;
    const before = getTask(id).steps.length;
    const inp = document.getElementById('dStepInput');
    inp.value = '验证步骤';
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(100);
    const note = document.getElementById('dNote');
    note.value = '本地持久化验证备注';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(100);
    const t = getTask(id);
    return { ok: t.steps.length === before + 1 && t.steps.some((s) => s.title === '验证步骤') && t.note.includes('本地持久化'), steps: t.steps.length };`);

  await step(wc, '切换智能视图', `
    document.querySelector('.nav-item[data-view="important"]').click();
    await wait(100);
    return { ok: document.getElementById('pageTitle').textContent === '重要' && view === 'important', title: document.getElementById('pageTitle').textContent };`);

  await step(wc, '搜索任务', `
    const s = document.getElementById('searchInput');
    s.value = '自动化验证';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    const clearVisible = !document.getElementById('searchClear').classList.contains('hidden');
    await wait(220);
    const title = document.getElementById('pageTitle').textContent;
    const found = currentTasks().some((t) => t.title === '自动化验证任务');
    const count = currentTasks().length;
    document.getElementById('searchClear').click();
    await wait(100);
    return {
      ok: clearVisible && title === '搜索结果' && found && count >= 1
        && document.getElementById('pageTitle').textContent === '重要'
        && document.getElementById('searchInput').value === ''
        && document.getElementById('searchClear').classList.contains('hidden'),
      title, count, clearVisible
    };`);

  await step(wc, '新建自定义列表', `
    document.getElementById('btnNewList').click();
    await wait(60);
    document.getElementById('newListName').value = '工作';
    document.getElementById('nleCreate').click();
    await wait(100);
    const l = state.lists.find((x) => x.name === '工作');
    return { ok: state.lists.length === 2 && !!l && view === 'list:' + l.id && document.getElementById('pageTitle').textContent === '工作', lists: state.lists.length, view };`);

  await step(wc, '切换深色主题', `
    document.getElementById('btnSettings').click();
    await wait(240);
    const themeBtn = document.querySelector('#settingsBody [data-act="set-theme-color"][data-value="night"]');
    const accentBtn = document.querySelector('#settingsBody .ink-opt[data-act="set-accent"][data-value="blue"]');
    if (!themeBtn || !accentBtn) return { ok: false, themeBtn: !!themeBtn, accentBtn: !!accentBtn };
    themeBtn.click();
    await wait(80);
    const accentBtn2 = document.querySelector('#settingsBody .ink-opt[data-act="set-accent"][data-value="blue"]');
    accentBtn2.click();
    await wait(80);
    const ds = document.documentElement.dataset;
    const out = {
      ok: ds.theme === 'night' && ds.accent === 'blue' && ds.mode === 'dark'
        && state.settings.theme === 'night' && state.settings.accent === 'blue',
      theme: ds.theme, accent: ds.accent, mode: ds.mode,
      inkOpts: document.querySelectorAll('#settingsBody .ink-opt').length,
    };
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(100);
    return out;`);
  await shot(wc, '03-dark.png');

  await step(wc, '开机自启接口与主进程信息', `
    const cur = await API.getAutoStart();
    const back = await API.setAutoStart(false);
    const info = await API.info();
    return { ok: typeof cur === 'boolean' && back === false && !!info.appDir && !!info.electron && !!info.version, cur, back, appDir: info.appDir, electron: info.electron, version: info.version };`);

  await step(wc, '侧栏清理与设置按钮位置', `
    const btn = document.getElementById('btnSettings');
    return {
      ok: !document.querySelector('.account') && !document.querySelector('.offline-note')
        && !!btn && !!btn.closest('.tb-actions')
        && !!btn.nextElementSibling && btn.nextElementSibling.id === 'btnMini'
        && !!document.getElementById('btnNewListFoot') && !!document.getElementById('sidebar'),
      next: btn && btn.nextElementSibling && btn.nextElementSibling.id
    };`);

  await step(wc, '设置弹窗结构与数据文件行位置', `
    if (document.getElementById('settingsMask').classList.contains('hidden')) {
      document.getElementById('btnSettings').click();
      await wait(240);
    }
    const tabs = Array.from(document.querySelectorAll('#settingsBody .settings-tab')).map((x) => x.textContent.trim());
    const info = await API.info();
    const appearanceText = document.getElementById('settingsBody').textContent;
    const appearanceHasFile = appearanceText.includes('数据文件') || (info.dataFile && appearanceText.includes(info.dataFile));
    document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="behavior"]').click();
    await wait(100);
    const behaviorText = document.getElementById('settingsBody').textContent;
    const switches = Array.from(document.querySelectorAll('#settingsBody .st-toggle'));
    const hasCloseAction = behaviorText.includes('点击关闭按钮') && behaviorText.includes('收到托盘') && behaviorText.includes('退出');
    const hasAutoStart = behaviorText.includes('开机自启');
    const behaviorHasFile = behaviorText.includes('数据文件') || (info.dataFile && behaviorText.includes(info.dataFile));
    document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="appearance"]').click();
    await wait(80);
    const menuOpen = !document.getElementById('popMenu').classList.contains('hidden');
    return {
      ok: tabs.length === 4 && tabs.join(',') === '外观,行为,数据,关于'
        && document.querySelectorAll('#settingsBody .theme-swatch').length === 4
        && document.querySelectorAll('#settingsBody .ink-opt').length === 5
        && hasCloseAction && hasAutoStart && switches.length >= 2
        && !appearanceHasFile && !behaviorHasFile && !menuOpen,
      tabs, switches: switches.length, hasCloseAction, hasAutoStart, appearanceHasFile, behaviorHasFile
    };`);
  await shot(wc, '08-settings-menu.png');

  await step(wc, '关于/版本、作者与安全说明', `
    document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="about"]').click();
    await wait(100);
    const aboutText = document.getElementById('settingsBody').textContent;
    const info = await API.info();
    document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="data"]').click();
    await wait(100);
    const dataText = document.getElementById('settingsBody').textContent;
    const dataHasBackupsDir = !!info.backupsDir && dataText.includes(info.backupsDir);
    const dataHasBackups = dataText.includes('数据备份') && dataText.includes('清空所有数据');
    document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="about"]').click();
    await wait(100);
    return {
      ok: aboutText.includes('版本 v' + info.version) && aboutText.includes('nsq4926')
        && aboutText.includes('github.com/nsq4926/ToDoLocal') && aboutText.includes('安全说明')
        && aboutText.includes('数据文件：' + info.dataFile) && dataHasBackupsDir && dataHasBackups,
      version: info.version, hasAuthor: aboutText.includes('nsq4926'),
      hasGithub: aboutText.includes('github.com/nsq4926/ToDoLocal'),
      hasSecurity: aboutText.includes('安全说明'),
      hasDataFile: aboutText.includes('数据文件：' + info.dataFile),
      dataHasBackupsDir
    };`);
  await shot(wc, '09-about.png');

  await step(wc, '更多菜单无重复项', `
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(100);
    document.getElementById('btnMore').click();
    await wait(160);
    const menu = document.getElementById('popMenu');
    const items = () => Array.from(menu.querySelectorAll('.pm-item'));
    const labels = items().map((x) => x.textContent.replace(/\\s+/g, ' ').trim());
    const cmds = items().map((x) => x.dataset.cmd);
    const expectedCmds = ['more-sort-sub', 'more-group-sub', 'toggle-completed', 'clear-completed', 'more-export-sub'];
    const topText = labels.join('|');
    const topOk = !menu.classList.contains('hidden')
      && JSON.stringify(cmds) === JSON.stringify(expectedCmds)
      && labels.length === 5
      && topText.includes('排序方式') && topText.includes('分组')
      && topText.includes('已完成') && topText.includes('清除已完成任务') && topText.includes('导出')
      && !topText.includes('更改主题') && !topText.includes('切换到小面板') && !topText.includes('设置与数据');
    menu.querySelector('[data-cmd="more-sort-sub"]').click();
    await wait(100);
    const sortText = menu.textContent;
    const sortOpts = Array.from(menu.querySelectorAll('[data-cmd="sort"]')).map((x) => x.textContent.replace(/\\s+/g, ' ').trim());
    const sortOk = sortText.includes('返回') && sortOpts.length >= 4
      && sortOpts.some((x) => x.includes('截止日期')) && sortOpts.some((x) => x.includes('按字母顺序'));
    menu.querySelector('[data-cmd="more-main"]').click();
    await wait(100);
    menu.querySelector('[data-cmd="more-group-sub"]').click();
    await wait(100);
    const groupVals = Array.from(menu.querySelectorAll('[data-cmd="group-mode"]')).map((x) => x.dataset.value);
    const groupOk = JSON.stringify(groupVals) === JSON.stringify(['auto', 'on', 'off']);
    menu.querySelector('[data-cmd="more-main"]').click();
    await wait(100);
    menu.querySelector('[data-cmd="more-export-sub"]').click();
    await wait(100);
    const exportCmds = Array.from(menu.querySelectorAll('.pm-item[data-cmd]')).map((x) => x.dataset.cmd);
    const exportText = menu.textContent;
    const exportOk = exportCmds.includes('export-excel') && exportCmds.includes('export')
      && exportText.includes('导出到 Excel') && exportText.includes('导出 JSON');
    closeMenu();
    return { ok: topOk && sortOk && groupOk && exportOk, topOk, sortOk, groupOk, exportOk, cmds, sortOpts, groupVals, exportCmds };`);

  await step(wc, '更多菜单：导出到 Excel 数据列', `
    /* 准备导出校验任务：截至时间 21:15、提醒、已完成列、工作区文件链接 */
    let ex = state.tasks.find((x) => x.title === '导出校验任务');
    if (!ex) { ex = mkTask('导出校验任务', { listId: 'inbox' }); state.tasks.push(ex); }
    ex.dueDate = shiftDate(1); ex.dueTime = '21:15'; ex.dueTime = '21:15';
    ex.remindOffsetMin = 60;
    ex.remindAt = TS.safeRemindAt(TS.dueStamp(ex), 60, Date.now());
    ex.repeat = 'weekly'; ex.repeatAnchorDay = Number(ex.dueDate.slice(8, 10));
    ex.workspace = [{ path: ${JSON.stringify(wsFile)}, kind: 'file' }];
    ex.updatedAt = Date.now();
    renderAll(); persist();
    const payload = buildExcelPayload();
    const headers = payload.headers.map((h) => h.title);
    const expected = ['完成情况', '是否星标（重要）', '待办标题', '步骤', '添加日期', '截至日期', '提醒时间', '完成时间', '重复状态', '所属列表', '备注', ${JSON.stringify(wsHeader)}];
    const rowIndex = payload.rows.findIndex((r) => r[2] && r[2].v === '导出校验任务');
    const row = payload.rows[rowIndex] || [];
    const dueCell = row[5] && row[5].v;
    const remCell = row[6] && row[6].v;
    const completedTask = state.tasks.find((x) => x.completed && x.completedAt);
    const completedRow = completedTask ? payload.rows.find((r) => r[2] && r[2].v === completedTask.title) : null;
    const wsCell = row[11];
    return {
      ok: headers.length === expected.length && expected.every((h, i) => headers[i] === h)
        && rowIndex >= 0 && typeof dueCell === 'string' && dueCell.split(' ')[1] === '21:15'
        && dueCell.slice(0, 10) === shiftDate(1) && !!remCell && headers[6] === '提醒时间' && headers[7] === '完成时间'
        && payload.rows.length === state.tasks.length
        && !!wsCell && !!wsCell.link && wsCell.link.startsWith('file:///')
        && !!completedRow && !!completedRow[7] && !!completedRow[7].v,
      headers, dueCell, remCell, completedCell: completedRow && completedRow[7] && completedRow[7].v,
      rows: payload.rows.length, linked: payload.rows.filter((r) => r[11] && r[11].link).length
    };`);

  await step(wc, '导出 Excel 写入磁盘', `
    document.getElementById('btnMore').click();
    await wait(140);
    const sub = document.querySelector('#popMenu [data-cmd="more-export-sub"]');
    if (!sub) return { ok: false, error: '更多菜单缺少导出子菜单' };
    sub.click();
    await wait(100);
    const item = document.querySelector('#popMenu [data-cmd="export-excel"]');
    if (!item) return { ok: false, error: '更多菜单导出子菜单缺少 Excel 项' };
    item.click();
    await wait(700);
    const toast = document.getElementById('toastText').textContent;
    return { ok: toast.includes('已导出 Excel'), toast };`);

  await wait(200);
  try {
    const buf = fs.readFileSync(exportTarget);
    const entries = readEntries(buf);
    const sheet = entries.has('xl/worksheets/sheet1.xml') ? entries.get('xl/worksheets/sheet1.xml').toString('utf8') : '';
    const rels = entries.has('xl/worksheets/_rels/sheet1.xml.rels') ? entries.get('xl/worksheets/_rels/sheet1.xml.rels').toString('utf8') : '';
    check('导出 Excel 文件有效', buf[0] === 0x50 && buf[1] === 0x4b && buf.length > 1500
      && sheet.includes('完成情况') && sheet.includes('截至日期') && sheet.includes('提醒时间') && sheet.includes('完成时间')
      && sheet.includes('21:15') && sheet.includes('<hyperlinks>')
      && rels.includes('TargetMode="External"') && rels.includes('file:///'), {
      path: exportTarget, size: buf.length, entries: entries.size,
    });
  } catch (err) {
    check('导出 Excel 文件有效', false, String(err));
  }

  await step(wc, '任务右键菜单完整项', `
    switchView('list:inbox');
    await wait(100);
    const item = document.querySelector('#taskList .task-item');
    if (!item) return { ok: false, error: '列表视图中没有任务卡片' };
    const r = item.getBoundingClientRect();
    item.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 20, clientY: r.top + 10 }));
    await wait(120);
    const menu = document.getElementById('popMenu');
    const items = Array.from(menu.querySelectorAll('.pm-item'));
    const cmds = items.map((x) => x.dataset.cmd);
    const labels = items.map((x) => x.textContent.replace(/\\s+/g, ' ').trim());
    const expected = ['task-important', 'task-complete', 'task-due-sub', 'task-organize-sub', 'task-delete'];
    const text = labels.join('|');
    const ok = !menu.classList.contains('hidden')
      && JSON.stringify(cmds) === JSON.stringify(expected)
      && labels.length === 5
      && text.includes('重要') && text.includes('完成')
      && text.includes('截止日期') && text.includes('整理')
      && text.includes('删除任务') && !text.includes('重命名');
    return { ok, cmds, labels };`);
  await shot(wc, '07-context-menu.png');

  await step(wc, '右键移动子菜单与返回', `
    const menu = document.getElementById('popMenu');
    if (menu.classList.contains('hidden')) {
      const card = document.querySelector('#taskList .task-item');
      if (!card) return { ok: false, error: '缺少任务卡片' };
      const r = card.getBoundingClientRect();
      card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 20, clientY: r.top + 10 }));
      await wait(100);
    }
    const org = document.querySelector('#popMenu [data-cmd="task-organize-sub"]');
    if (!org) return { ok: false, error: '右键菜单缺少整理子菜单' };
    org.click();
    await wait(100);
    const orgText = menu.textContent;
    const orgOk = orgText.includes('整理') && orgText.includes('重命名')
      && orgText.includes('根据此任务创建新列表')
      && orgText.includes('将任务移动到') && orgText.includes('将任务复制到');
    const move = document.querySelector('#popMenu [data-cmd="task-move-sub"]');
    if (!move) return { ok: false, error: '整理子菜单缺少移动项', orgOk, orgText };
    move.click();
    await wait(120);
    const sub = menu.textContent;
    const hasLists = state.lists.every((l) => sub.includes(l.name));
    const moveItems = menu.querySelectorAll('[data-cmd="task-move"]').length;
    const subOk = sub.includes('将任务移动到') && hasLists && moveItems === state.lists.length;
    document.querySelector('#popMenu [data-cmd="task-sub-back"]').click();
    await wait(120);
    const backOrg = menu.textContent;
    document.querySelector('#popMenu [data-cmd="task-sub-back"]').click();
    await wait(120);
    const back = menu.textContent;
    return {
      ok: orgOk && subOk && backOrg.includes('将任务移动到') && back.includes('删除任务') && !back.includes('将任务移动到'),
      orgOk, subOk, hasLists, moveItems, backToOrganize: backOrg.includes('将任务移动到'), backMain: back.includes('删除任务')
    };`);

  await step(wc, '右键设置到期与据此建列表', `
    closeMenu();
    const first = document.querySelector('#taskList .task-item');
    if (!first) return { ok: false, error: '缺少任务卡片' };
    const id = first.dataset.id;
    let r = first.getBoundingClientRect();
    first.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 20, clientY: r.top + 10 }));
    await wait(100);
    const dueSub = document.querySelector('#popMenu [data-cmd="task-due-sub"]');
    if (!dueSub) return { ok: false, error: '右键菜单缺少截止日期子菜单' };
    dueSub.click();
    await wait(100);
    const dueCmds = Array.from(document.querySelectorAll('#popMenu [data-cmd]')).map((x) => x.dataset.cmd);
    const dueOptionsOk = ['task-due-today', 'task-due-tomorrow', 'task-due-weekend', 'task-due-nextweek', 'task-due-pick']
      .every((c) => dueCmds.includes(c));
    document.querySelector('#popMenu [data-cmd="task-due-today"]').click();
    await wait(140);
    const dueOk = getTask(id).dueDate === today();
    const beforeLists = state.lists.length;
    const again = document.querySelector('.task-item[data-id="' + id + '"]') || document.querySelector('#taskList .task-item');
    r = again.getBoundingClientRect();
    again.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 20, clientY: r.top + 10 }));
    await wait(100);
    document.querySelector('#popMenu [data-cmd="task-organize-sub"]').click();
    await wait(100);
    document.querySelector('#popMenu [data-cmd="task-new-list"]').click();
    await wait(160);
    const t = getTask(id);
    const newList = t && getList(t.listId);
    return {
      ok: dueOptionsOk && dueOk && state.lists.length === beforeLists + 1 && !!newList
        && t.listId !== 'inbox' && view === 'list:' + t.listId,
      dueOk, dueOptionsOk, dueCmds, lists: state.lists.length, due: t && t.dueDate, listId: t && t.listId,
      newList: newList && newList.name
    };`);

  await step(wc, '卡片内步骤展开与圆圈完成', `
    const lid = listIdOfView();
    let t = state.tasks.find((x) => x.listId === lid && x.title === '卡片步骤测试');
    if (!t) { t = mkTask('卡片步骤测试', { listId: lid }); state.tasks.push(t); }
    updateTask(t.id, { steps: [{ id: 'vs1', title: '步骤 A', done: false }, { id: 'vs2', title: '步骤 B', done: false }] });
    switchView('list:' + t.listId);
    await wait(100);
    renderAll();
    const card = document.querySelector('.task-item[data-id="' + t.id + '"]');
    const hasToggle = !!card && !!card.querySelector('.steps-toggle');
    if (!hasToggle) return { ok: false, error: '缺少步骤展开按钮' };
    card.querySelector('.steps-toggle').click();
    await wait(100);
    const card2 = document.querySelector('.task-item[data-id="' + t.id + '"]');
    const steps = card2.querySelectorAll('.task-step');
    card2.querySelector('.task-step .checkbox').click();
    await wait(280);
    return { ok: hasToggle && steps.length === 2 && getTask(t.id).steps[0].done === true, steps: steps.length, done: getTask(t.id).steps[0].done };`);
  await wait(200);
  await shot(wc, '06-steps-expanded.png');

  await step(wc, '详情工作区：多条目编辑区与打开接口', `
    const t = state.tasks.find((x) => x.title === '自动化验证任务') || state.tasks[0];
    switchView('list:' + t.listId);
    await wait(80);
    updateTask(t.id, { workspace: [
      { path: ${JSON.stringify(wsDir)}, kind: 'dir' },
      { path: ${JSON.stringify(wsFile)}, kind: 'file' },
    ] });
    selectedId = t.id; detailEditor = null; renderAll();
    await wait(150);
    const detail = document.getElementById('detailInner');
    const text = detail.textContent;
    const items = detail.querySelectorAll('#wsBox .ws-item');
    const box = document.getElementById('wsBox');
    const invalid = await API.openPath('Z:/__不存在的目录__');
    const stat = await API.statPaths([${JSON.stringify(wsFile)}]);
    return {
      ok: text.includes('工作区') && !text.includes('设置工作文件夹') && !detail.innerHTML.includes('data-field="workspace"')
        && items.length === 2 && !!box && box.textContent.includes('README.md')
        && invalid.ok === false && !!stat[0] && stat[0].kind === 'file'
        && typeof API.pickWorkspace === 'function' && typeof API.pathForFile === 'function',
      items: items.length, kind: stat[0] && stat[0].kind, invalidOpen: invalid.ok
    };`);
  await shot(wc, '10-workspace.png');

  await step(wc, '工作区空状态提示与移除条目', `
    const t = getTask(selectedId) || state.tasks[0];
    selectedId = t.id;
    updateTask(t.id, { workspace: [] });
    detailEditor = null; renderAll();
    await wait(120);
    const box = document.getElementById('wsBox');
    const placeholder = !!box && box.textContent.includes('点击选择文件目录或文件，可选择多项，可拖入添加');
    updateTask(t.id, { workspace: [
      { path: 'D:/__verify__/a.txt', kind: 'file' },
      { path: 'D:/__verify__/b.txt', kind: 'file' },
    ] });
    renderAll();
    await wait(120);
    const del = document.querySelector('#wsBox .ws-item .ws-del');
    if (del) del.click();
    await wait(160);
    return { ok: placeholder && wsItems(getTask(t.id)).length === 1, placeholder, left: wsItems(getTask(t.id)).length };`);

  await step(wc, '切换到小面板', `
    const openTasks = state.tasks.filter((x) => !x.completed);
    const t = openTasks.find((x) => x.listId === 'inbox') || openTasks[0];
    updateTask(t.id, { workspace: [{ path: ${JSON.stringify(wsFile)}, kind: 'file' }] });
    window.__vMiniTarget = t.id;
    switchView('list:inbox');
    selectedId = null; detailEditor = null; miniDetail = false; renderAll();
    setMiniMode(true);
    await wait(180);
    const miniTasks = document.querySelectorAll('#miniList .mini-task');
    return {
      ok: miniMode === true && document.body.classList.contains('mini-mode')
        && !document.getElementById('miniView').classList.contains('hidden')
        && miniTasks.length > 0 && state.settings.miniMode === true,
      tasks: miniTasks.length, target: t.id
    };`);
  await wait(450);
  await shot(wc, '04-mini-list.png');

  await step(wc, '小面板平推到任务详情', `
    const target = window.__vMiniTarget;
    const taskEl = document.querySelector('#miniList .mini-task[data-id="' + target + '"]') || document.querySelector('#miniList .mini-task');
    if (!taskEl) return { ok: false, error: '小面板列表无任务' };
    taskEl.click();
    await wait(360);
    return {
      ok: miniDetail === true && document.getElementById('miniPages').classList.contains('show-detail')
        && !document.getElementById('miniBack').classList.contains('hidden')
        && !!document.getElementById('miniTitleInput')
        && !!document.querySelector('#miniDetailInner [data-act="mini-ws-open"]'),
      miniDetail
    };`);
  await shot(wc, '05-mini-detail.png');

  await step(wc, '左上箭头返回并切回大面板', `
    document.getElementById('miniBack').click();
    await wait(300);
    const backOk = miniDetail === false && !document.getElementById('miniPages').classList.contains('show-detail');
    setMiniMode(false);
    await wait(200);
    return {
      ok: backOk && miniMode === false
        && !document.getElementById('appShell').classList.contains('hidden')
        && state.settings.miniMode === false,
      miniDetail, miniMode
    };`);
  await wait(350);

  await step(wc, '无外部资源引用', `
    const urls = Array.from(document.querySelectorAll('[src],[href]'))
      .map((e) => e.getAttribute('src') || e.getAttribute('href')).filter(Boolean);
    const re = new RegExp('^https?://', 'i');
    return { ok: urls.length > 0 && urls.every((u) => !re.test(u)), count: urls.length };`);

  await wait(700);
  try {
    const raw = fs.readFileSync(dataFile, 'utf8');
    const data = JSON.parse(raw);
    const autoTask = data.tasks.find((t) => t.title === '自动化验证任务');
    const notedTask = data.tasks.find((t) => typeof t.note === 'string'
      && t.note.includes('本地持久化验证备注') && Array.isArray(t.steps)
      && t.steps.some((s) => s.title === '验证步骤'));
    const topKeys = Object.keys(data);
    const hasRuntimeKey = topKeys.some((k) => k.indexOf('__') === 0);
    check('本地数据落盘', data.tasks.length >= 5 && !!autoTask && autoTask.completed === true && !!notedTask
      && 'miniMode' in data.settings && data.settings.miniMode === false
      && data.tasks.some((t) => Array.isArray(t.workspace) && t.workspace.length), {
      file: dataFile, tasks: data.tasks.length, lists: data.lists.length,
      theme: data.settings.theme, accent: data.settings.accent, miniMode: data.settings.miniMode,
      hasRuntimeKey, notedTask: !!notedTask,
      workspace: data.tasks.filter((t) => (t.workspace || []).length).length,
    });
  } catch (err) {
    check('本地数据落盘', false, String(err));
  }

  try {
    await wc.executeJavaScript("window.todoAPI.win('close')", true);
    await wait(450);
    check('关闭隐藏到托盘（进程常驻）', !win.isVisible() && !win.isDestroyed(), {
      visible: win.isVisible(), destroyed: win.isDestroyed(),
    });
    win.show();
    await wait(200);
  } catch (err) {
    check('关闭隐藏到托盘（进程常驻）', false, String((err && err.stack) || err));
  }

  const iconPath = path.join(__dirname, '..', 'src', 'icon.ico');
  try {
    const srcIco = fs.readFileSync(iconPath);
    const frames = srcIco.readUInt16LE(4);
    check('托盘图标资源', fs.existsSync(iconPath) && frames >= 5, { path: iconPath, bytes: srcIco.length, frames });
  } catch (err) {
    check('托盘图标资源', false, String(err));
  }

  try {
    const buildIco = fs.readFileSync(path.join(repoRoot, 'build', 'icon.ico'));
    const srcIco = fs.readFileSync(iconPath);
    const frames = buildIco.readUInt16LE(4);
    check('窗口与托盘图标同源且多尺寸', buildIco.equals(srcIco) && frames >= 5, { bytes: buildIco.length, frames });
  } catch (err) {
    check('窗口与托盘图标同源且多尺寸', false, String(err));
  }

  /* ============================ 二、v1.4 回归用例 ============================ */

  /* ---------- 1. 重复 ---------- */
  await step(wc, 'v1.4 重复·月末钳制保留时间且锚点不二次漂移', `
    const nd1 = TS.nextDue({ dueDate: '2026-01-31', dueTime: '18:00', repeat: 'monthly', repeatAnchorDay: 31, repeatRule: null }, new Date(2026, 0, 31, 19, 0, 0).getTime());
    const nd2 = TS.nextDue({ dueDate: nd1.dueDate, dueTime: nd1.dueTime, repeat: 'monthly', repeatAnchorDay: nd1.repeatAnchorDay, repeatRule: null }, new Date(2026, 1, 28, 19, 0, 0).getTime());
    const pureOk = nd1.dueDate === '2026-02-28' && nd1.dueTime === '18:00' && nd1.repeatAnchorDay === 31
      && nd2.dueDate === '2026-03-31' && nd2.dueTime === '18:00' && nd2.repeatAnchorDay === 31;
    const t = mkTask('月度重复', { dueDate: '2027-01-31', dueTime: '18:00', repeat: 'monthly', repeatAnchorDay: 31 });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(60);
    let card = document.querySelector('.task-item[data-id="' + t.id + '"]');
    card.querySelector('.checkbox').click();
    await wait(320);
    const child = state.tasks.find((x) => x.repeatFrom === t.id);
    if (!child) return { ok: false, pureOk, error: '未生成下一期' };
    const firstOk = child.dueDate === '2027-02-28' && child.dueTime === '18:00' && child.repeatAnchorDay === 31;
    const ccard = document.querySelector('.task-item[data-id="' + child.id + '"]');
    if (!ccard) return { ok: false, pureOk, firstOk, error: '下一期未出现在列表' };
    ccard.querySelector('.checkbox').click();
    await wait(320);
    const child2 = state.tasks.find((x) => x.repeatFrom === child.id);
    const secondOk = !!child2 && child2.dueDate === '2027-03-31' && child2.dueTime === '18:00' && child2.repeatAnchorDay === 31;
    return { ok: pureOk && firstOk && secondOk, pureOk, firstDue: child.dueDate, secondDue: child2 && child2.dueDate, anchor: child.repeatAnchorDay };`);

  await step(wc, 'v1.4 重复·逾期完成后下一期不早于今天', `
    const t = mkTask('每日逾期', { dueDate: shiftDate(-5), repeat: 'daily' });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(60);
    document.querySelector('.task-item[data-id="' + t.id + '"] .checkbox').click();
    await wait(320);
    const child = state.tasks.find((x) => x.repeatFrom === t.id);
    return { ok: !!child && !!child.dueDate && child.dueDate >= today(), nextDue: child && child.dueDate, today: today() };`);

  await step(wc, 'v1.4 重复·无截止下一期仍无截止', `
    const t = mkTask('无截止重复', { repeat: 'daily', dueDate: null });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(60);
    document.querySelector('.task-item[data-id="' + t.id + '"] .checkbox').click();
    await wait(320);
    const child = state.tasks.find((x) => x.repeatFrom === t.id);
    return { ok: !!child && child.dueDate === null && child.dueTime === null && child.repeat === 'daily', nextDue: child && child.dueDate };`);

  await step(wc, 'v1.4 重复·取消完成删除刚生成的下一期', `
    const t = mkTask('取消完成', { dueDate: today(), repeat: 'daily' });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(60);
    document.querySelector('.task-item[data-id="' + t.id + '"] .checkbox').click();
    await wait(320);
    const child = state.tasks.find((x) => x.repeatFrom === t.id);
    if (!child) return { ok: false, error: '未生成下一期' };
    const childId = child.id;
    toggleTask(t.id);
    await wait(150);
    return { ok: !getTask(childId) && getTask(t.id).completed === false && state.tasks.length === 1, left: state.tasks.length };`);

  await step(wc, 'v1.4 重复·复制任务与步骤拖出均不继承重复', `
    const t = mkTask('带重复源任务', {
      dueDate: shiftDate(2), repeat: 'weekly', repeatAnchorDay: 15,
      steps: [{ id: 'sa', title: '拖出步骤', done: false }],
    });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(60);
    await handleCommand('task-copy', { task: t.id, value: 'inbox' });
    await wait(60);
    const copy = state.tasks.find((x) => x.id !== t.id && x.title === t.title);
    const copyNoRepeat = !!copy && copy.repeat === 'none' && copy.repeatRule === null && copy.repeatAnchorDay === null && copy.repeatFrom === null;
    stepToMainTask(t.id, 'sa');
    await wait(60);
    const newTask = state.tasks.find((x) => x.title === '拖出步骤');
    const stepNoRepeat = !!newTask && newTask.repeat === 'none' && newTask.repeatRule === null && newTask.repeatAnchorDay === null && newTask.repeatFrom === null;
    return { ok: copyNoRepeat && stepNoRepeat, copyRepeat: copy && copy.repeat, stepRepeat: newTask && newTask.repeat };`);

  await step(wc, 'v1.4 重复·下一期提醒仅在未过去时保留', `
    const futureSrc = mkTask('未来提醒重复', { dueDate: today(), repeat: 'daily' });
    setTaskReminderOffset(futureSrc, 60);
    __V.reset({ tasks: [futureSrc], view: 'list:inbox' });
    await wait(60);
    document.querySelector('.task-item[data-id="' + futureSrc.id + '"] .checkbox').click();
    await wait(320);
    const fc = state.tasks.find((x) => x.repeatFrom === futureSrc.id);
    const futureOk = !!fc && !!fc.remindAt && new Date(fc.remindAt).getTime() > Date.now() && fc.remindOffsetMin === 60;

    const pastSrc = mkTask('过去提醒重复', { dueDate: shiftDate(-1), dueTime: '00:00', repeat: 'daily' });
    setTaskReminderOffset(pastSrc, 2880);
    __V.reset({ tasks: [pastSrc], view: 'list:inbox' });
    await wait(60);
    document.querySelector('.task-item[data-id="' + pastSrc.id + '"] .checkbox').click();
    await wait(320);
    const pc = state.tasks.find((x) => x.repeatFrom === pastSrc.id);
    const pastOk = !!pc && pc.remindAt === null;
    return { ok: futureOk && pastOk, futureRemind: fc && fc.remindAt, pastRemind: pc && pc.remindAt };`);

  await step(wc, 'v1.4 重复·完成提示包含下一次文案', `
    const t = mkTask('提示重复', { dueDate: today(), repeat: 'daily' });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(60);
    document.querySelector('.task-item[data-id="' + t.id + '"] .checkbox').click();
    await wait(80);
    const text = document.getElementById('toastText').textContent;
    const visible = document.getElementById('toast').classList.contains('show');
    const action = document.getElementById('toastAction');
    return { ok: visible && text.includes('下一次') && text.includes('每天') && !action.classList.contains('hidden') && action.textContent === '撤销', text };`);

  /* ---------- 2. 提醒 ---------- */
  await step(wc, 'v1.4 提醒·行内与详情编辑器均可取消提醒', `
    const t = mkTask('可取消提醒', { dueDate: shiftDate(2), dueTime: '10:00', remindOffsetMin: 60 });
    t.remindAt = TS.safeRemindAt(TS.dueStamp(t), 60, Date.now());
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(80);
    const remindBtn = document.querySelector('.task-item[data-id="' + t.id + '"] .ts-remind');
    if (!remindBtn) return { ok: false, error: '缺少行内提醒入口' };
    remindBtn.click();
    await wait(100);
    const pop = document.querySelector('.ed-pop[data-remind-editor]');
    const inlineClear = pop && pop.querySelector('[data-act="remind-clear"]');
    if (!inlineClear) return { ok: false, error: '行内编辑器没有不提醒按钮' };
    inlineClear.click();
    await wait(100);
    const inlineOk = getTask(t.id).remindAt === null && getTask(t.id).remindOffsetMin === null;
    const t2 = getTask(t.id);
    setTaskReminderOffset(t2, 60);
    renderAll();
    selectTask(t.id);
    await wait(100);
    const row = document.getElementById('detailInner').querySelector('.d-row[data-field="remind"]');
    row.click();
    await wait(100);
    const detailEditor = document.getElementById('detailInner').querySelector('[data-remind-editor]');
    const detailClear = detailEditor && detailEditor.querySelector('[data-act="remind-clear"]');
    if (detailClear) detailClear.click();
    await wait(100);
    const detailOk = getTask(t.id).remindAt === null && getTask(t.id).remindOffsetMin === null;
    return { ok: inlineOk && !!detailClear && detailOk, inlineOk, hasDetailClear: !!detailClear, detailOk };`);

  await step(wc, 'v1.4 提醒·添加截止后自动生成默认提醒（默认设置）', `
    __V.reset({ tasks: [], view: 'upcoming', settings: { autoRemindOnDue: false, defaultRemind: { n: 1, unit: 'hour' }, defaultDueTime: '17:00' } });
    await wait(80);
    document.querySelector('.add-tool[data-add="due"]').click();
    await wait(80);
    const quick = document.querySelector('#addOptions [data-act="ao-quick"][data-value="tomorrow"]');
    if (!quick) return { ok: false, error: '缺少明天快捷日期' };
    quick.click();
    await wait(80);
    const reminderChip = document.querySelector('#addPreview [data-act="add-clear"][data-key="remind"]');
    const inp = document.getElementById('addInput');
    inp.value = '栏添加自动提醒';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(120);
    const t = state.tasks.find((x) => x.title === '栏添加自动提醒');
    const remMs = t && t.remindAt ? new Date(t.remindAt).getTime() : null;
    return {
      ok: !!t && t.dueDate === shiftDate(1) && t.dueTime === '17:00' && t.remindOffsetMin === 60
        && Number.isFinite(remMs) && remMs > Date.now() && !!reminderChip,
      due: t && t.dueDate, dueTime: t && t.dueTime, remindAt: t && t.remindAt, offset: t && t.remindOffsetMin,
      hasPreviewChip: !!reminderChip,
    };`);

  await step(wc, 'v1.4 提醒·开启默认提醒后今天截止不生成过去时间', `
    __V.reset({ tasks: [], view: 'upcoming', settings: { autoRemindOnDue: true, defaultRemind: { n: 1, unit: 'day' }, defaultDueTime: '17:00' } });
    await wait(80);
    document.querySelector('.add-tool[data-add="due"]').click();
    await wait(80);
    document.querySelector('#addOptions [data-act="ao-quick"][data-value="today"]').click();
    await wait(60);
    const inp = document.getElementById('addInput');
    inp.value = '自动提醒生成校验';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(120);
    const t = state.tasks.find((x) => x.title === '自动提醒生成校验');
    const remMs = t && t.remindAt ? new Date(t.remindAt).getTime() : null;
    return {
      ok: !!t && t.dueDate === today() && (t.remindAt === null || (Number.isFinite(remMs) && remMs > Date.now())),
      due: t && t.dueDate, dueTime: t && t.dueTime, remindAt: t && t.remindAt, offset: t && t.remindOffsetMin, now: Date.now()
    };`);

  await step(wc, 'v1.4 提醒·无截止任务拒绝过去绝对提醒', `
    const t = mkTask('无截止拒绝过去', { dueDate: null, dueTime: null });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(80);
    selectTask(t.id);
    await wait(60);
    document.querySelector('#detailInner .d-row[data-field="remind"]').click();
    await wait(100);
    const picked = await __V.pickCalendarDate('.d-editor[data-remind-editor]', 'remind', shiftDate(-1));
    if (!picked) return { ok: false, error: '未找到过去日期格' };
    await wait(80);
    const toast = document.getElementById('toastText').textContent;
    const now = getTask(t.id);
    return { ok: toast.includes('晚于当前时间') && now.remindAt === null && now.remindOffsetMin === null, picked, toast, remindAt: now.remindAt };`);

  await step(wc, 'v1.4 提醒·无截止任务可设置未来绝对提醒', `
    const t = mkTask('无截止设未来', { dueDate: null, dueTime: null });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(80);
    selectTask(t.id);
    await wait(60);
    document.querySelector('#detailInner .d-row[data-field="remind"]').click();
    await wait(100);
    const picked = await __V.pickCalendarDate('.d-editor[data-remind-editor]', 'remind', shiftDate(1));
    if (!picked) return { ok: false, error: '未找到未来日期格' };
    await wait(100);
    const now = getTask(t.id);
    return {
      ok: !!now.remindAt && new Date(now.remindAt).getTime() > Date.now() && now.remindOffsetMin === null
        && new Date(now.remindAt).toDateString() === new Date(shiftDate(1) + 'T00:00:00').toDateString(),
      remindAt: now.remindAt, offset: now.remindOffsetMin
    };`);

  await step(wc, 'v1.4 提醒·改截止日期保持偏移并跟随重算', `
    const t = mkTask('改期跟随', { dueDate: shiftDate(2), dueTime: '10:00' });
    setTaskReminderOffset(t, 60);
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(80);
    selectTask(t.id);
    await wait(80);
    document.querySelector('#detailInner .d-row[data-field="due"]').click();
    await wait(100);
    const picked = await __V.pickCalendarDate('.d-editor[data-due-editor]', 'due', shiftDate(5));
    if (!picked) return { ok: false, error: '未找到目标日期格' };
    await wait(100);
    const now = getTask(t.id);
    const offset = now.remindOffsetMin;
    const remMs = now.remindAt ? new Date(now.remindAt).getTime() : NaN;
    const gapMin = Math.round((TS.dueStamp(now) - remMs) / 60000);
    return {
      ok: now.dueDate === shiftDate(5) && now.dueTime === '10:00' && offset === 60
        && Number.isFinite(remMs) && remMs > Date.now() && gapMin === 60,
      dueDate: now.dueDate, dueTime: now.dueTime, offset, remindAt: now.remindAt, gapMin
    };`);

  /* ---------- 3. 完成联动 ---------- */
  await step(wc, 'v1.4 完成·主任务完成不改写步骤且取消恢复原进度', `
    const t = mkTask('步骤进度', {
      steps: [{ id: 'p1', title: '已完成步骤', done: true }, { id: 'p2', title: '未完成步骤', done: false }],
    });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(80);
    document.querySelector('.task-item[data-id="' + t.id + '"] .checkbox').click();
    await wait(320);
    const afterDone = getTask(t.id).steps.map((s) => s.done);
    toggleTask(t.id);
    await wait(120);
    const afterUndo = getTask(t.id).steps.map((s) => s.done);
    return {
      ok: getTask(t.id).completed === false && afterDone.join() === 'true,false' && afterUndo.join() === 'true,false',
      afterDone, afterUndo
    };`);

  await step(wc, 'v1.4 完成·单步骤不自动完成主任务', `
    const t = mkTask('单步骤任务', { steps: [{ id: 'one', title: '唯一一步', done: false }] });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(80);
    document.querySelector('.task-item[data-id="' + t.id + '"] .steps-toggle').click();
    await wait(80);
    document.querySelector('.task-item[data-id="' + t.id + '"] .task-step .checkbox').click();
    await wait(120);
    const now = getTask(t.id);
    return { ok: now.completed === false && now.steps[0].done === true, completed: now.completed, stepDone: now.steps[0].done };`);

  await step(wc, 'v1.4 完成·开启自动完成后勾选全部步骤自动完成任务', `
    const t = mkTask('全步骤自动完成', {
      steps: [{ id: 'q1', title: '第一步', done: false }, { id: 'q2', title: '第二步', done: false }],
    });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { autoCompleteOnSteps: false } });
    await wait(80);
    document.getElementById('btnSettings').click();
    await wait(240);
    document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="behavior"]').click();
    await wait(80);
    const toggle = document.querySelector('#settingsBody .st-toggle[data-key="autoCompleteOnSteps"]');
    if (!toggle) return { ok: false, error: '缺少自动完成设置开关' };
    toggle.click();
    await wait(100);
    const enabled = state.settings.autoCompleteOnSteps === true;
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(100);
    document.querySelector('.task-item[data-id="' + t.id + '"] .steps-toggle').click();
    await wait(80);
    document.querySelector('.task-item[data-id="' + t.id + '"] .task-step .checkbox').click();
    await wait(140);
    const midCompleted = getTask(t.id).completed;
    const card2 = document.querySelector('.task-item[data-id="' + t.id + '"]');
    if (!card2) return { ok: false, enabled, midCompleted };
    card2.querySelectorAll('.task-step .checkbox')[1].click();
    await wait(260);
    const now = getTask(t.id);
    return {
      ok: enabled && midCompleted === false && now.completed === true && now.steps.every((s) => s.done),
      enabled, midCompleted, completed: now.completed
    };`);

  await step(wc, 'v1.4 完成·已完成任务的步骤复选框禁用', `
    const t = mkTask('已完成步骤禁用', {
      completed: true, completedAt: Date.now(),
      steps: [{ id: 'z1', title: '步骤一', done: true }, { id: 'z2', title: '步骤二', done: false }],
    });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { showCompleted: true } });
    await wait(80);
    expandedSteps.add(t.id);
    document.getElementById('btnCompletedToggle').click();
    await wait(100);
    const cardCbs = Array.from(document.querySelectorAll('#completedList .task-item[data-id="' + t.id + '"] .task-step .checkbox'));
    selectTask(t.id);
    await wait(100);
    const detailCbs = Array.from(document.querySelectorAll('#detailInner .step-item .checkbox'));
    const allDisabled = cardCbs.length === 2 && detailCbs.length === 2
      && cardCbs.every((b) => b.disabled) && detailCbs.every((b) => b.disabled);
    return { ok: allDisabled, cardDisabled: cardCbs.map((b) => b.disabled), detailDisabled: detailCbs.map((b) => b.disabled) };`);

  await step(wc, 'v1.4 完成·Excel 完成情况已完成任务输出 N/N', `
    const t2 = mkTask('完成两步', { completed: true, completedAt: Date.now(), steps: [{ id: 'e1', title: 'a', done: true }, { id: 'e2', title: 'b', done: false }] });
    const t0 = mkTask('完成无步骤', { completed: true, completedAt: Date.now() });
    __V.reset({ tasks: [t2, t0], view: 'list:inbox' });
    await wait(60);
    const payload = buildExcelPayload();
    const row2 = payload.rows.find((r) => r[2] && r[2].v === '完成两步');
    const row0 = payload.rows.find((r) => r[2] && r[2].v === '完成无步骤');
    return { ok: !!row2 && row2[0].v === '2/2' && !!row0 && row0[0].v === '1/1', two: row2 && row2[0], zero: row0 && row0[0] };`);

  /* ---------- 4. 数据安全 ---------- */
  // D1 运行期字段：先注入 __runtimeProbe，再走设置打开/改动与导出。
  saveDialogImpl = async () => ({ canceled: false, filePath: exportJsonTarget });
  try {
    const pageRes = await evalPage(wc, `
      const t = mkTask('字段测试任务', { dueDate: shiftDate(1) });
      __V.reset({ tasks: [t], view: 'list:inbox' });
      await wait(80);
      document.getElementById('btnSettings').click();
      await wait(220);
      const tintTab = document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="appearance"]');
      if (tintTab) tintTab.click();
      await wait(80);
      const accent = document.querySelector('#settingsBody .ink-opt[data-act="set-accent"][data-value="green"]');
      if (accent) accent.click();
      await wait(80);
      document.querySelector('#settingsMask [data-act="settings-close"]').click();
      await wait(80);
      state.__runtimeProbe = { secret: 'should-not-leave' };
      persist();
      await wait(420);
      const sf = stateForSave();
      const sfClean = Array.isArray(sf) ? false : Object.keys(sf).every((k) => k.indexOf('__') !== 0)
        && !JSON.stringify(sf).includes('__runtimeProbe');
      try { await handleCommand('export', { value: '' }); } catch (_) { /* 下面看文件 */ }
      await wait(220);
      return { sfClean, accent: state.settings.accent };
    `);
    let dataClean = false;
    let exportClean = false;
    let dataData = null;
    let exportData = null;
    try {
      const raw = fs.readFileSync(dataFile, 'utf8');
      dataData = JSON.parse(raw);
      dataClean = !raw.includes('__runtimeProbe') && !raw.includes('"__') && Object.keys(dataData).every((k) => k.indexOf('__') !== 0);
    } catch (_) { dataClean = false; }
    try {
      const raw = fs.readFileSync(exportJsonTarget, 'utf8');
      exportData = JSON.parse(raw);
      exportClean = !raw.includes('__runtimeProbe') && !raw.includes('"__') && Object.keys(exportData).every((k) => k.indexOf('__') !== 0);
    } catch (_) { exportClean = false; }
    check('v1.4 数据·data.json 与导出均不含运行期字段', pageRes && pageRes.sfClean && pageRes.accent === 'green' && dataClean && exportClean, {
      sfClean: pageRes && pageRes.sfClean, accent: pageRes && pageRes.accent,
      dataClean, exportClean, dataTasks: dataData && dataData.tasks && dataData.tasks.length,
      exportTasks: exportData && exportData.tasks && exportData.tasks.length,
    });
  } catch (err) {
    check('v1.4 数据·data.json 与导出均不含运行期字段', false, String((err && err.stack) || err));
  } finally {
    saveDialogImpl = async () => ({ canceled: false, filePath: exportTarget });
  }

  // D6 API.backupNow('import', stateForSave())
  await step(wc, 'v1.4 数据·backupNow(import) 生成备份文件', `
    const t = mkTask('手动备份测试', { dueDate: shiftDate(1) });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(60);
    const r = await API.backupNow('import', stateForSave());
    return { ok: !!(r && r.ok === true && r.path), path: r && r.path, error: r && r.error, tasks: state.tasks.length };`).then((r) => {
      if (!r || !r.ok) return;
      try {
        const exists = fs.existsSync(r.path);
        const parsed = JSON.parse(fs.readFileSync(r.path, 'utf8'));
        Object.assign(r, {
          exists, insideBackups: path.dirname(r.path) === backupDir,
          backupTasks: parsed.tasks && parsed.tasks.length,
          ok: r.ok && exists && path.dirname(r.path) === backupDir && /^import-/.test(path.basename(r.path))
            && parsed.tasks && parsed.tasks.length === r.tasks,
        });
        // 用修正后的 detail 替换最后一次结果
        results[results.length - 1].ok = r.ok;
        results[results.length - 1].detail = r;
      } catch (err) {
        results[results.length - 1].ok = false;
        results[results.length - 1].detail = { error: String(err), path: r.path };
      }
    });

  // D2 每日备份（移除当日备份后真实写盘应再生成）
  try {
    fs.mkdirSync(backupDir, { recursive: true });
    const dailyName = 'data-' + localDateStamp() + '.json';
    const dailyPath = path.join(backupDir, dailyName);
    try { fs.unlinkSync(dailyPath); } catch (_) { /* 原本不存在 */ }
    const pageRes = await evalPage(wc, `
      const t = mkTask('每日备份测试', { dueDate: shiftDate(1) });
      __V.reset({ tasks: [t], view: 'list:inbox' });
      await wait(60);
      updateTask(t.id, { title: '每日备份测试改' });
      await wait(420);
      return { ok: state.tasks[0].title === '每日备份测试改' };
    `);
    let dailyOk = false;
    let backupTasks = -1;
    try {
      dailyOk = fs.existsSync(dailyPath) && fs.statSync(dailyPath).size > 20;
      if (dailyOk) {
        const parsed = JSON.parse(fs.readFileSync(dailyPath, 'utf8'));
        backupTasks = parsed.tasks && parsed.tasks.length;
      }
    } catch (_) { dailyOk = false; }
    check('v1.4 数据·日常写盘生成当日备份', pageRes && pageRes.ok && dailyOk && backupTasks >= 1, {
      dailyName, dailyOk, backupTasks,
    });
  } catch (err) {
    check('v1.4 数据·日常写盘生成当日备份', false, String((err && err.stack) || err));
  }

  await step(wc, 'v1.4 数据·normalize 净化坏数据并拒绝非对象', `
    const raw = {
      lists: [{ id: 'bad"list', name: '列表一' }, { id: 'l_ok', name: '列表二', color: 'nope' }],
      tasks: [
        {
          id: 'bad"id', title: '   ', listId: 'missing', dueDate: '2026-02-30', dueTime: '25:99',
          repeat: 'workday', workspace: [null, '', '   ', { path: '  C:/a.txt  ', kind: 'dir' }, { path: 'c:/A.txt', kind: 'x' }],
          steps: [{ id: 's"1', title: '步骤', done: 'yes' }]
        },
        {
          id: 't2', title: '有效二', listId: 'l_ok', dueDate: '2026-02-28', dueTime: '23:15',
          repeat: 'not-a-repeat', repeatAnchorDay: 31, remindAt: 'not-a-date', workspace: 'bad-ws'
        },
        { id: 't2', title: '重复 id', listId: 'l_ok' }
      ]
    };
    const n = normalize(raw);
    if (!n) return { ok: false, error: 'normalize 返回 null' };
    const [t0, t1, t2] = n.tasks;
    const listIds = n.lists.map((l) => l.id);
    const invalidReturns = [normalize(null), normalize([]), normalize('x'), normalize({}), normalize({ tasks: 'x' })];
    const t0ws = t0.workspace || [];
    const ok = n.lists.length === 2 && n.tasks.length === 3
      && !listIds[0].includes('"') && !t0.id.includes('"') && !t0.steps[0].id.includes('"')
      && t0.title === '未命名任务' && t0.listId === n.lists[0].id
      && t0.dueDate === null && t0.dueTime === null && t0.repeat === 'none' && t0.repeatAnchorDay === null
      && t0.steps[0].done === false
      && t0ws.length === 1 && t0ws[0].path === 'C:/a.txt' && t0ws[0].kind === 'dir'
      && t1.dueDate === '2026-02-28' && t1.dueTime === '23:15' && t1.repeat === 'none'
      && t1.repeatAnchorDay === null && t1.remindAt === null && Array.isArray(t1.workspace) && t1.workspace.length === 0
      && t2.id !== 't2' && new Set(n.tasks.map((t) => t.id)).size === 3
      && invalidReturns.every((x) => x === null);
    return { ok, listIds, ids: n.tasks.map((t) => t.id), t0ws, invalidReturns: invalidReturns.map((x) => x === null) };`);

  // D4 写盘失败提示与恢复
  try {
    await evalPage(wc, `
      __V.reset({ tasks: [mkTask('写盘前任务', { dueDate: shiftDate(1) })], view: 'list:inbox' });
      await wait(380);
      return { ok: true };
    `);
    fs.chmodSync(dataDir, 0o555);
    let failRes = null;
    try {
      failRes = await evalPage(wc, `
        const t = mkTask('写盘失败恢复验证', { dueDate: shiftDate(1) });
        state.tasks.push(t);
        persist();
        await wait(520);
        const banner = document.getElementById('saveBanner');
        return {
          visible: !banner.classList.contains('hidden'),
          text: banner.textContent,
          stateTitle: t.title
        };
      `);
    } finally {
      fs.chmodSync(dataDir, 0o755);
    }
    const recoverRes = await evalPage(wc, `
      const btn = document.querySelector('#saveBanner [data-act="save-retry"]');
      if (btn) btn.click(); else retrySaveNow();
      await wait(460);
      const banner = document.getElementById('saveBanner');
      const toast = document.getElementById('toastText').textContent;
      return { hidden: banner.classList.contains('hidden'), bannerText: banner.textContent, toast };
    `);
    let savedAfterRecover = false;
    try {
      const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      savedAfterRecover = parsed.tasks.some((t) => t.title === '写盘失败恢复验证');
    } catch (_) { savedAfterRecover = false; }
    check('v1.4 数据·写盘失败可见且恢复后消失', failRes && failRes.visible && /保存失败/.test(failRes.text)
      && recoverRes && recoverRes.hidden && savedAfterRecover, {
      bannerVisible: failRes && failRes.visible, bannerText: failRes && failRes.text,
      hiddenAfter: recoverRes && recoverRes.hidden, toastAfter: recoverRes && recoverRes.toast,
      savedAfterRecover,
    });
  } catch (err) {
    try { fs.chmodSync(dataDir, 0o755); } catch (_) { /* 忽略 */ }
    check('v1.4 数据·写盘失败可见且恢复后消失', false, String((err && err.stack) || err));
  }

  // D5 损坏数据文件：独立子 Electron 进程 + 隔离 userData
  try {
    const base = path.join(os.tmpdir(), 'todo-verify-corrupt-' + Date.now());
    fs.mkdirSync(base, { recursive: true });
    const childScript = path.join(__dirname, 'verify-corrupt-child.js');
    const env = Object.assign({}, process.env);
    delete env.ELECTRON_RUN_AS_NODE;
    env.TODO_VERIFY_CORRUPT_DIR = base;
    const child = cp.spawnSync(process.execPath, [childScript], {
      env, encoding: 'utf8', timeout: 45000,
    });
    const resultFile = path.join(base, 'result.json');
    let result = null;
    try { result = JSON.parse(fs.readFileSync(resultFile, 'utf8')); } catch (_) { result = null; }
    const p = result && result.page ? result.page : {};
    const ok = !!result && !result.fatal && !!p.modalVisible && p.modalTitle === '数据文件损坏'
      && typeof p.modalBody === 'string' && (p.modalBody.includes('损坏文件已备份到') || p.modalBody.includes('备份'))
      && p.savePaused === true
      && Array.isArray(result.corruptFiles) && result.corruptFiles.length >= 1 && result.backupMatch === true
      && result.fileUnchanged === true;
    check('v1.4 数据·损坏数据文件备份且不被默认数据覆盖', ok, {
      status: child.status, signal: child.signal, stdout: String(child.stdout || '').slice(0, 200),
      stderr: String(child.stderr || '').slice(-500),
      modalVisible: p.modalVisible, modalTitle: p.modalTitle, savePaused: p.savePaused,
      corruptFiles: result && result.corruptFiles, backupMatch: result && result.backupMatch,
      fileUnchanged: result && result.fileUnchanged, fatal: result && result.fatal,
    });
    try { fs.rmSync(base, { recursive: true, force: true }); } catch (_) { /* 忽略 */ }
  } catch (err) {
    check('v1.4 数据·损坏数据文件备份且不被默认数据覆盖', false, String((err && err.stack) || err));
  }

  /* ---------- 5. 交互 ---------- */
  await step(wc, 'v1.4 交互·Esc 一次只关一层', `
    const t = mkTask('弹层测试', { dueDate: shiftDate(1) });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(80);
    selectTask(t.id);
    document.getElementById('btnSettings').click();
    await wait(200);
    const layers1 = {
      settings: !document.getElementById('settingsMask').classList.contains('hidden'),
      detail: document.getElementById('detail').classList.contains('open'),
    };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(80);
    const after1 = {
      settings: !document.getElementById('settingsMask').classList.contains('hidden'),
      detail: document.getElementById('detail').classList.contains('open'),
      selectedId,
    };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(80);
    const after2 = {
      detail: document.getElementById('detail').classList.contains('open'),
      selectedId,
    };
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(80);
    document.querySelector('.add-tool[data-add="due"]').click();
    await wait(80);
    document.getElementById('btnMore').click();
    await wait(140);
    const layers2 = {
      menu: !document.getElementById('popMenu').classList.contains('hidden'),
      add: !document.getElementById('addOptions').classList.contains('hidden'),
    };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(80);
    const afterMenuEsc = {
      menu: !document.getElementById('popMenu').classList.contains('hidden'),
      add: !document.getElementById('addOptions').classList.contains('hidden'),
    };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(80);
    const afterAddEsc = {
      add: !document.getElementById('addOptions').classList.contains('hidden'),
    };
    return {
      ok: layers1.settings && layers1.detail && !after1.settings && after1.detail && after1.selectedId === t.id
        && !after2.detail && after2.selectedId === null
        && layers2.menu && layers2.add && !afterMenuEsc.menu && afterMenuEsc.add && !afterAddEsc.add,
      layers1, after1, after2, layers2, afterMenuEsc, afterAddEsc
    };`);

  await step(wc, 'v1.4 交互·确认框 Enter 确认 Esc 取消且焦点在按钮', `
    const lid = 'l_delcheck';
    const t = mkTask('待确认列表任务', { listId: lid, dueDate: shiftDate(1) });
    const lists = [
      { id: 'inbox', name: '任务', color: '#2563c9', builtin: true },
      { id: lid, name: '待删列表', color: '#6a4fc0', builtin: false },
    ];
    __V.reset({ tasks: [t], lists, view: 'list:' + lid });
    await wait(100);
    const openDeleteList = async () => {
      const li = document.querySelector('#listsNav .list-item[data-list="' + lid + '"]');
      if (!li) return false;
      const r = li.getBoundingClientRect();
      li.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 20, clientY: r.top + 10 }));
      await wait(100);
      const del = document.querySelector('#popMenu [data-cmd="delete-list"]');
      if (!del) return false;
      del.click();
      await wait(120);
      return true;
    };
    const opened1 = await openDeleteList();
    const focus1 = document.activeElement && document.activeElement.id;
    const modalOpen = !document.getElementById('modalMask').classList.contains('hidden')
      && document.getElementById('modalTitle').textContent === '删除列表';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(100);
    const escapedOk = document.getElementById('modalMask').classList.contains('hidden')
      && !!getList(lid) && !!getTask(t.id);
    const opened2 = await openDeleteList();
    const focus2 = document.activeElement && document.activeElement.id;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(140);
    const enteredOk = document.getElementById('modalMask').classList.contains('hidden')
      && !getList(lid) && !getTask(t.id);
    return {
      ok: opened1 && opened2 && modalOpen && focus1 === 'modalOk' && escapedOk
        && focus2 === 'modalOk' && enteredOk,
      focus1, focus2, modalOpen, escapedOk, enteredOk
    };`);

  await step(wc, 'v1.4 交互·拖拽中断与空白松手后界面顺序等于数据顺序', `
    const tasks = [
      mkTask('拖拽一', { order: 1, dueDate: shiftDate(1) }),
      mkTask('拖拽二', { order: 2, dueDate: shiftDate(1) }),
      mkTask('拖拽三', { order: 3, dueDate: shiftDate(1) }),
      mkTask('拖拽四', { order: 4, dueDate: shiftDate(1) }),
    ];
    __V.reset({ tasks, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    const origOrder = state.tasks.slice().sort((a, b) => a.order - b.order).map((t) => t.id);
    const items = Array.from(document.querySelectorAll('#taskList > .task-item'));
    __V.drag('dragstart', items[0], items[0].getBoundingClientRect().top + 5);
    const r3 = items[2].getBoundingClientRect();
    __V.drag('dragover', items[2], r3.top + r3.height * 0.7);
    await wait(40);
    __V.drag('dragend', items[0], r3.top + r3.height * 0.7);
    await wait(100);
    const domAfterInterrupt = __V.domTaskIds('#taskList > .task-item');
    const stateAfterInterrupt = state.tasks.slice().sort((a, b) => a.order - b.order).map((t) => t.id);
    const interruptOk = domAfterInterrupt.join() === stateAfterInterrupt.join() && domAfterInterrupt.join() === origOrder.join();

    const first = document.querySelector('#taskList > .task-item');
    const draggedId = first.dataset.id;
    __V.drag('dragstart', first, first.getBoundingClientRect().top + 5);
    const listRect = document.getElementById('taskList').getBoundingClientRect();
    __V.drag('dragover', document.getElementById('taskList'), listRect.bottom - 4);
    await wait(40);
    __V.drag('drop', document.getElementById('taskList'), listRect.bottom - 4);
    await wait(120);
    const domAfterDrop = __V.domTaskIds('#taskList > .task-item');
    const stateSortedAfter = sortForView(currentTasks().filter((x) => !x.completed)).map((x) => x.id);
    const dropOk = domAfterDrop.join() === stateSortedAfter.join()
      && domAfterDrop[domAfterDrop.length - 1] === draggedId
      && stateSortedAfter[stateSortedAfter.length - 1] === draggedId;
    renderAll();
    const domAfterRerender = __V.domTaskIds('#taskList > .task-item');
    return {
      ok: interruptOk && dropOk && domAfterRerender.join() === stateSortedAfter.join(),
      interruptOk, dropOk, origOrder, domAfterDrop, stateSortedAfter, domAfterRerender
    };`);

  await step(wc, 'v1.4 交互·不可排序视图拖到任务中部不会误并入', `
    const a = mkTask('不可排序A', { important: true, dueDate: shiftDate(1), order: 1 });
    const b = mkTask('不可排序B', { important: true, dueDate: shiftDate(1), order: 2 });
    __V.reset({ tasks: [a, b], view: 'important', settings: { sort: 'manual' } });
    await wait(100);
    const cardA = document.querySelector('.task-item[data-id="' + a.id + '"]');
    const cardB = document.querySelector('.task-item[data-id="' + b.id + '"]');
    if (!cardA || !cardB) return { ok: false, error: '重要视图卡片缺失' };
    const ra = cardA.getBoundingClientRect();
    const rb = cardB.getBoundingClientRect();
    __V.drag('dragstart', cardA, ra.top + 5);
    __V.drag('dragover', cardB, rb.top + rb.height / 2);
    await wait(40);
    const marked = !!document.querySelector('.step-drop-target');
    __V.drag('drop', cardB, rb.top + rb.height / 2);
    await wait(120);
    const modalOpen = !document.getElementById('modalMask').classList.contains('hidden');
    const ok = !modalOpen && !marked && state.tasks.length === 2 && !!getTask(a.id) && !!getTask(b.id)
      && getTask(b.id).steps.length === 0;
    return { ok, modalOpen, marked, count: state.tasks.length, bSteps: getTask(b.id).steps.length };`);

  await step(wc, 'v1.4 交互·副信息不显示未设与步骤 0/0', `
    const t = mkTask('无附加信息任务', {});
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(100);
    const card = document.querySelector('.task-item[data-id="' + t.id + '"]');
    const sub = card.querySelector('.task-sub');
    const subText = sub ? sub.textContent : '';
    const hasStepsToggle = !!card.querySelector('.steps-toggle');
    const allSub = Array.from(document.querySelectorAll('.task-sub')).map((x) => x.textContent).join(' ');
    return {
      ok: !hasStepsToggle && !subText.includes('未设') && !allSub.includes('未设')
        && !new RegExp('步骤\\s*0/0').test(allSub),
      subText, hasSub: !!sub, hasStepsToggle
    };`);

  await step(wc, 'v1.4 交互·列表视图不重复显示列表名', `
    const t = mkTask('列表内任务', { important: true, dueDate: shiftDate(1) });
    __V.reset({ tasks: [t], view: 'list:inbox' });
    await wait(100);
    const listCard = document.querySelector('.task-item[data-id="' + t.id + '"]');
    const listHasTsList = listCard.querySelectorAll('.ts-list').length;
    const listSubText = (listCard.querySelector('.task-sub') || {}).textContent || '';
    switchView('important');
    await wait(100);
    const smartCard = document.querySelector('.task-item[data-id="' + t.id + '"]');
    const smartListPart = smartCard && smartCard.querySelector('.ts-list');
    return {
      ok: listHasTsList === 0 && !listSubText.includes('任务')
        && !!smartListPart && smartListPart.textContent.includes('任务'),
      listHasTsList, listSubText, smartListText: smartListPart && smartListPart.textContent
    };`);

  await step(wc, 'v1.4 交互·即将到期副标题说明含逾期', `
    const t = mkTask('即将到期示例', { dueDate: shiftDate(1) });
    __V.reset({ tasks: [t], view: 'upcoming' });
    await wait(80);
    const sub = document.getElementById('pageDate').textContent;
    return {
      ok: sub.includes('含已逾期') && sub.includes('未来 3 天内到期'),
      sub
    };`);

  await step(wc, 'v1.4 交互·删除列表只关闭属于该列表的详情', `
    const a = mkTask('列表A任务', { listId: 'la' });
    const b = mkTask('列表B任务', { listId: 'lb' });
    const lists = [
      { id: 'inbox', name: '任务', color: '#2563c9', builtin: true },
      { id: 'la', name: '列表A', color: '#6a4fc0', builtin: false },
      { id: 'lb', name: '列表B', color: '#b8467e', builtin: false },
    ];
    __V.reset({ tasks: [a, b], lists, view: 'list:la' });
    await wait(80);
    selectTask(a.id);
    await wait(80);
    await handleCommand('delete-list', { value: 'lb' });
    await wait(60);
    document.getElementById('modalOk').click();
    await wait(120);
    const keepOk = !!getTask(a.id) && selectedId === a.id && document.getElementById('detail').classList.contains('open');
    await handleCommand('delete-list', { value: 'la' });
    await wait(60);
    document.getElementById('modalOk').click();
    await wait(120);
    const closeOk = !getTask(a.id) && selectedId === null && !document.getElementById('detail').classList.contains('open');
    return { ok: keepOk && closeOk, keepOk, closeOk, selectedId };`);

  // 导出/导入错误 toast + 导入预览
  try {
    const badImport = path.join(tmpData, 'bad-import.json');
    fs.writeFileSync(badImport, 'this is not json', 'utf8');
    const badExport = path.join(tmpData, 'no-such-dir-for-export', 'out.json');
    saveDialogImpl = async () => ({ canceled: false, filePath: badExport });
    openDialogImpl = async () => ({ canceled: false, filePaths: [badImport] });
    const res = await evalPage(wc, `
      __V.reset({ tasks: [mkTask('导入导出原任务', {})], view: 'list:inbox' });
      await wait(80);
      await handleCommand('export', { value: '' });
      await wait(100);
      const exportToast = document.getElementById('toastText').textContent;
      const exportVisible = document.getElementById('toast').classList.contains('show');
      hideToast();
      await handleCommand('import', { value: '' });
      await wait(120);
      const importToast = document.getElementById('toastText').textContent;
      const importVisible = document.getElementById('toast').classList.contains('show');
      return { exportToast, exportVisible, importToast, importVisible };
    `);
    check('v1.4 交互·导出与导入失败 toast 可见', res && res.exportVisible && res.exportToast.includes('导出失败')
      && res.importVisible && res.importToast.includes('导入失败'), res);

    const goodImport = path.join(tmpData, 'good-import.json');
    fs.writeFileSync(goodImport, JSON.stringify({
      version: 1,
      lists: [{ id: 'inbox', name: '任务', color: '#2563c9', builtin: true }],
      tasks: [
        { id: 'g1', title: '导入预览一', listId: 'inbox' },
        { id: 'g2', title: '导入预览二', listId: 'inbox' },
      ],
    }), 'utf8');
    openDialogImpl = async () => ({ canceled: false, filePaths: [goodImport] });
    const preview = await evalPage(wc, `
      __V.reset({ tasks: [mkTask('保留原任务', {})], view: 'list:inbox' });
      await wait(80);
      await handleCommand('import', { value: '' });
      await wait(120);
      const modalVisible = !document.getElementById('modalMask').classList.contains('hidden');
      const title = document.getElementById('modalTitle').textContent;
      const body = document.getElementById('modalBody').textContent;
      const okText = document.getElementById('modalOk').textContent;
      document.getElementById('modalCancel').click();
      await wait(80);
      return {
        modalVisible, title, body, okText,
        afterCancelHidden: document.getElementById('modalMask').classList.contains('hidden'),
        kept: state.tasks.length === 1 && state.tasks[0].title === '保留原任务'
      };
    `);
    check('v1.4 数据·导入前显示数量预览且取消不覆盖', preview && preview.modalVisible
      && preview.title === '导入数据' && preview.body.includes('将导入 2 条任务') && preview.body.includes('1 个列表')
      && preview.okText === '导入并覆盖' && preview.afterCancelHidden && preview.kept, preview);
  } catch (err) {
    check('v1.4 交互·导出与导入失败 toast 可见', false, String((err && err.stack) || err));
    check('v1.4 数据·导入前显示数量预览且取消不覆盖', false, String((err && err.stack) || err));
  } finally {
    saveDialogImpl = async () => ({ canceled: false, filePath: exportTarget });
    openDialogImpl = async () => ({ canceled: true, filePaths: [] });
  }

  /* ---------- 6. 窗口 / 系统 ---------- */
  try {
    const pageRes = await evalPage(wc, `
      const setRes = await API.setWinConfig({ closeAction: 'quit', trayHintShown: true });
      await wait(120);
      const got = await API.getWinConfig();
      return {
        setClose: setRes && setRes.closeAction, setHint: setRes && setRes.trayHintShown,
        gotClose: got && got.closeAction, gotHint: got && got.trayHintShown,
        rendererClose: winConfig.closeAction, rendererHint: winConfig.trayHintShown
      };
    `);
    let fileCfg = null;
    try { fileCfg = JSON.parse(fs.readFileSync(windowFile, 'utf8')); } catch (_) { fileCfg = null; }
    const persistOk = !!fileCfg && fileCfg.closeAction === 'quit' && fileCfg.trayHintShown === true;
    // 恢复默认，避免影响后续逻辑
    await evalPage(wc, `
      await API.setWinConfig({ closeAction: 'tray', trayHintShown: false });
      await wait(100);
      return { ok: true };
    `);
    check('v1.4 窗口·closeAction 与 trayHintShown 可持久化', pageRes && pageRes.setClose === 'quit'
      && pageRes.setHint === true && pageRes.gotClose === 'quit' && pageRes.gotHint === true
      && persistOk, { page: pageRes, windowFile, fileCfg });
  } catch (err) {
    check('v1.4 窗口·closeAction 与 trayHintShown 可持久化', false, String((err && err.stack) || err));
  }

  await step(wc, 'v1.4 系统·托盘勾选任务切换完成并重绘推托盘', `
    const t = mkTask('托盘切换任务', { dueDate: today() });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { trayList: 'upcoming' } });
    await wait(80);
    const beforeJSON = lastTrayJSON;
    handleTrayToggleTask({ id: t.id, completed: true });
    await wait(120);
    const afterTrue = {
      completed: getTask(t.id).completed,
      cardGone: !document.querySelector('#taskList .task-item[data-id="' + t.id + '"]'),
      trayChanged: lastTrayJSON !== beforeJSON,
      trayHasIdFalse: (JSON.parse(lastTrayJSON || '{}').tasks || []).every((x) => x.id !== t.id),
      footer: document.getElementById('mainFooter').textContent,
    };
    handleTrayToggleTask({ id: t.id, completed: false });
    await wait(120);
    const afterFalse = {
      completed: getTask(t.id).completed,
      cardBack: !!document.querySelector('#taskList .task-item[data-id="' + t.id + '"]'),
      trayHasIdTrue: (JSON.parse(lastTrayJSON || '{}').tasks || []).some((x) => x.id === t.id),
    };
    const ok = afterTrue.completed === true && afterTrue.cardGone && afterTrue.trayChanged && afterTrue.trayHasIdFalse
      && afterFalse.completed === false && afterFalse.cardBack && afterFalse.trayHasIdTrue;
    return { ok, afterTrue, afterFalse };`);

  await step(wc, 'v1.4 系统·快捷键聚焦大/小面板添加框', `
    const t = mkTask('聚焦测试任务', { dueDate: shiftDate(1) });
    __V.reset({ tasks: [t], view: 'list:inbox', miniMode: false });
    await wait(80);
    focusAddInput();
    await wait(60);
    const largeFocus = document.activeElement && document.activeElement.id;
    const largeOk = largeFocus === 'addInput';
    setMiniMode(true, { silent: true });
    await wait(120);
    selectedId = t.id; miniDetail = true; renderMini();
    await wait(60);
    focusAddInput();
    await wait(80);
    const miniFocus = document.activeElement && document.activeElement.id;
    const miniOk = miniDetail === false && miniFocus === 'miniAddInput';
    setMiniMode(false, { silent: true });
    await wait(100);
    return { ok: largeOk && miniOk, largeFocus, miniFocus, miniDetail };`);

  await step(wc, 'v1.4 系统·系统主题接口返回 light 或 dark', `
    const theme = await API.getSystemTheme();
    const info = await API.info();
    return { ok: (theme === 'light' || theme === 'dark') && info.systemTheme === theme, theme, infoTheme: info.systemTheme };`);

  /* ---------- 7. 可选性能 / 结构 ---------- */
  await step(wc, 'v1.4 性能·500 条任务渲染与搜索仅重绘必要区域', `
    const prevView = view;
    const snapshot = JSON.stringify({ version: 1, tasks: state.tasks, lists: state.lists, settings: state.settings });
    const lists = [{ id: 'inbox', name: '任务', color: '#2563c9', builtin: true }];
    const many = [];
    for (let i = 0; i < 500; i++) {
      many.push(mkTask('性能任务 ' + i, {
        listId: 'inbox', order: i, dueDate: i % 2 ? shiftDate(1) : null,
        steps: i % 3 === 0 ? [{ id: 'ps' + i, title: '步骤' + i, done: false }] : [],
        createdAt: Date.now() + i,
      }));
    }
    __V.reset({ tasks: many, lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(80);
    const t0 = performance.now();
    renderTasks();
    const renderMs = performance.now() - t0;
    const origSidebar = renderSidebar;
    const origDetail = renderDetail;
    const origTasks = renderTasks;
    const origHeader = renderHeader;
    const origMini = renderMini;
    const counts = { sidebar: 0, detail: 0, tasks: 0, header: 0, mini: 0 };
    renderSidebar = function () { counts.sidebar++; return origSidebar.apply(this, arguments); };
    renderDetail = function () { counts.detail++; return origDetail.apply(this, arguments); };
    renderTasks = function () { counts.tasks++; return origTasks.apply(this, arguments); };
    renderHeader = function () { counts.header++; return origHeader.apply(this, arguments); };
    renderMini = function () { counts.mini++; return origMini.apply(this, arguments); };
    try {
      const s = document.getElementById('searchInput');
      s.value = '性能任务 42';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(220);
      s.value = '';
      s.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(180);
    } finally {
      renderSidebar = origSidebar;
      renderDetail = origDetail;
      renderTasks = origTasks;
      renderHeader = origHeader;
      renderMini = origMini;
    }
    // 搜索态会同步刷新侧栏选中态（sidebar >= 1），但仍不重建详情面板
    const ok = Number.isFinite(renderMs) && renderMs < 2500
      && counts.tasks >= 1 && counts.header >= 1 && counts.sidebar >= 1 && counts.sidebar <= 4 && counts.detail === 0;
    const restored = normalize(JSON.parse(snapshot));
    if (restored) {
      state = restored;
      view = restored.settings && restored.settings.miniMode ? 'list:inbox' : (prevView || 'upcoming');
      if (view.startsWith('list:') && !getList(view.slice(5))) view = 'upcoming';
      selectedId = null; detailEditor = null;
      applyTheme(); syncCollapsed(); renderAll(); persist();
    }
    await wait(160);
    return { ok, renderMs: Math.round(renderMs * 10) / 10, counts };`);

  /* ---------- 8. v1.5 验收用例 ---------- */
  try {
    const runV15 = require('./verify-v15');
    await runV15({ wc, step, check, evalPage, wait, fs, path, dataDir, dataFile, outDir });
  } catch (err) {
    check('v1.5 验证脚本异常', false, String((err && err.stack) || err));
  }

  /* ---------- 9. v2.0 验收用例 ---------- */
  try {
    const runV20 = require('./verify-v20');
    await runV20({
      wc, step, check, evalPage, wait, fs, path, os, cp,
      dataDir, dataFile, tmpData, outDir, trayUpdates,
      setOpenDialog: (fn) => { openDialogImpl = fn; },
    });
  } catch (err) {
    check('v2.0 验证脚本异常', false, String((err && err.stack) || err));
  }

  await wait(400);
  check('页面运行无报错', consoleErrors.length === 0, consoleErrors.slice(0, 5));
  finish();
}

function finish() {
  const report = { time: new Date().toISOString(), passed: results.filter((r) => r.ok).length, total: results.length, results };
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('VERIFY_REPORT=' + JSON.stringify(report));
  setTimeout(() => app.exit(report.passed === report.total ? 0 : 1), 150);
}

app.whenReady().then(() => setTimeout(() => {
  run().catch((err) => {
    check('验证脚本异常', false, String((err && err.stack) || err));
    finish();
  });
}, 1600));
