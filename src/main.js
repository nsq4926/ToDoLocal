'use strict';

/* ---------- 启动痕迹 ----------
   必须在 require('electron') 之前执行：即使之后 Chromium 初始化失败、主进程崩溃，
   也能确认“进程到底有没有执行到 JS”。绿色版写在 <软件目录>/ToDoLocal-Data/launch.log，
   开发态写系统临时目录。 */
function appendLog(dir, message) {
  try {
    const fs = require('fs');
    const path = require('path');
    const file = path.join(dir, 'launch.log');
    try { if (fs.statSync(file).size > 64 * 1024) fs.truncateSync(file, 0); } catch (_) { /* 首次写入 */ }
    fs.appendFileSync(file, `${new Date().toISOString()} ${message}\n`, 'utf8');
    return true;
  } catch (_) {
    return false;
  }
}

function traceBoot(message) {
  try {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');
    const dirs = [];
    if (!process.defaultApp) dirs.push(path.join(path.dirname(process.execPath), 'ToDoLocal-Data'));
    dirs.push(os.tmpdir());
    for (const dir of dirs) {
      try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* 已存在或不可写 */ }
      if (appendLog(dir, message)) return;
    }
  } catch (_) { /* 诊断日志失败不影响启动 */ }
}

let appVersion = '?';
try { appVersion = require('../package.json').version || '?'; } catch (_) { /* 读不到版本不影响启动 */ }

traceBoot(`boot v${appVersion} electron=${process.versions.electron || '-'} node=${process.versions.node} `
  + `runAsNode=${process.env.ELECTRON_RUN_AS_NODE || ''} packaged=${!process.defaultApp} `
  + `exec=${process.execPath} argv=${JSON.stringify(process.argv.slice(1))}`);

/* 部分宿主（IDE、自动化壳、注入了 ELECTRON_RUN_AS_NODE=1 的终端）会让 Electron 退化成纯 Node，
   表现为双击后进程秒退、没有任何窗口。检测到后以干净环境重新拉起自身。 */
if (process.env.ELECTRON_RUN_AS_NODE && process.versions.electron) {
  traceBoot('run-as-node：以干净环境重启自身');
  const { spawn } = require('child_process');
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  const args = process.argv.slice(1).filter((a) => !/\.(c|m)?js$/i.test(a));
  try {
    const child = spawn(process.execPath, args, { env, detached: true, stdio: 'ignore' });
    traceBoot(`run-as-node：已拉起新进程 pid=${child.pid}`);
    child.unref();
  } catch (err) {
    traceBoot(`run-as-node：自动重启失败 ${err.message}`);
  }
  process.exit(0);
}

const { app, BrowserWindow, ipcMain, Menu, Notification, dialog, session, shell, Tray, nativeImage, screen, globalShortcut, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { buildWorkbook } = require('./xlsx');

// 禁止 Electron 自身的后台联网行为（更新探测、组件更新、DNS 预取等）。
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('no-first-run');
// 部分机器/受限环境下 Chromium 子进程（GPU、渲染器）创建会被拒绝，表现为双击后秒退且不留日志。
// 本应用严格离线、只加载本地文件，这里关闭 Chromium 沙箱以保证能启动。
const SANDBOX_DISABLED = process.env.TODOLOCAL_KEEP_SANDBOX !== '1';
if (SANDBOX_DISABLED) {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}
app.setAppUserModelId('cn.local.todolist.app');

const LARGE = { width: 1280, height: 820 };
const MINI = { width: 380, height: 620 };
// 方向 A 设计稿的最小窗口尺寸：大/小面板统一 380×620。
const MIN_WINDOW = { width: 380, height: 620 };
const DEFAULT_BACKGROUND = '#F5F2EB';
const MAX_NOTIFICATION_REFS = 30;

let win = null;
// 大/小面板各自记住自己的窗口位置与大小（切换时互不覆盖），首次用默认尺寸并居中。
let currentWinMode = 'large';
let winModeInitialized = false;
let windowModeTransition = false;
let windowConfig = defaultWindowConfig();
let windowConfigSaveTimer = null;
let WINDOW_FILE = null;
let rendererCrashTimer = null;
let rendererCrashTimestamps = [];
let shortcutAccelerator = '';
let trayTasksSignature = '';
const notificationRefs = new Set();

function isValidRect(b) {
  return Boolean(b) && Number.isFinite(b.x) && Number.isFinite(b.y)
    && Number.isFinite(b.width) && Number.isFinite(b.height)
    && b.width > 0 && b.height > 0;
}

function normalizeRect(b) {
  return {
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.round(b.width),
    height: Math.round(b.height),
  };
}

function defaultWindowConfig() {
  return {
    mode: 'large',
    bounds: { large: null, mini: null },
    maximized: false,
    largeMaximized: false,
    closeAction: 'tray',
    trayHintShown: false,
  };
}

function cloneWindowConfig() {
  return JSON.parse(JSON.stringify(windowConfig));
}

/** 仅接受 #RGB / #RRGGBB / #RRGGBBAA，其它值（含超长字符串）一律忽略。 */
function normalizeBackgroundColor(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s || s.length > 9) return null;
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s) ? s : null;
}

function applyWindowBackground(color) {
  if (!win || win.isDestroyed()) return;
  if (typeof win.setBackgroundColor !== 'function') return;
  try { win.setBackgroundColor(color); } catch (_) { /* 忽略非法颜色或平台限制 */ }
}

/** 判断一组窗口边界是否仍落在某个显示器的工作区内（避免还原到已拔掉的屏幕）。 */
function boundsOnScreen(b) {
  try {
    if (!b) return false;
    return screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return b.x < a.x + a.width - 40 && b.x + b.width > a.x + 40
        && b.y < a.y + a.height - 40 && b.y + b.height > a.y + 40;
    });
  } catch (_) { return true; }
}

/** 读取 window.json 中的窗口配置；损坏或缺失时退回默认配置。 */
function loadWindowConfig() {
  const def = defaultWindowConfig();
  if (!WINDOW_FILE) return def;
  try {
    if (!fs.existsSync(WINDOW_FILE)) return def;
    const raw = fs.readFileSync(WINDOW_FILE, 'utf8');
    if (!raw.trim()) return def;
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return def;
    const cfg = def;
    cfg.mode = obj.mode === 'mini' ? 'mini' : 'large';
    const largeMaximized = typeof obj.largeMaximized === 'boolean'
      ? obj.largeMaximized
      : (obj.mode === 'large' && Boolean(obj.maximized));
    cfg.largeMaximized = largeMaximized;
    cfg.maximized = cfg.mode === 'large' && (typeof obj.largeMaximized === 'boolean'
      ? largeMaximized
      : Boolean(obj.maximized));
    cfg.closeAction = obj.closeAction === 'quit' ? 'quit' : 'tray';
    cfg.trayHintShown = Boolean(obj.trayHintShown);
    if (obj.bounds && typeof obj.bounds === 'object') {
      for (const mode of ['large', 'mini']) {
        const b = obj.bounds[mode];
        if (isValidRect(b)) cfg.bounds[mode] = normalizeRect(b);
      }
    }
    const bg = normalizeBackgroundColor(obj.backgroundColor);
    if (bg) cfg.backgroundColor = bg;
    return cfg;
  } catch (err) {
    logLine(`窗口配置读取失败：${err.message}`);
    return def;
  }
}

function writeFileAtomic(file, content) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

function saveWindowConfig() {
  if (!WINDOW_FILE) return false;
  try {
    fs.mkdirSync(path.dirname(WINDOW_FILE), { recursive: true });
    writeFileAtomic(WINDOW_FILE, JSON.stringify(windowConfig, null, 2));
    return true;
  } catch (err) {
    logLine(`窗口配置写入失败：${err.message}`);
    return false;
  }
}

function currentNormalBounds() {
  if (!win || win.isDestroyed()) return null;
  try {
    if (typeof win.getNormalBounds === 'function') {
      const b = win.getNormalBounds();
      if (isValidRect(b)) return normalizeRect(b);
    }
  } catch (_) { /* 回退到 getBounds */ }
  try {
    const b = win.getBounds();
    return isValidRect(b) ? normalizeRect(b) : null;
  } catch (_) { return null; }
}

/** 把当前窗口位置/大小记到当前形态下；最大化时使用还原后的正常尺寸。 */
function captureCurrentWindowBounds() {
  const b = currentNormalBounds();
  if (!b) return;
  windowConfig.bounds[currentWinMode] = b;
}

function scheduleWindowConfigSave() {
  clearTimeout(windowConfigSaveTimer);
  windowConfigSaveTimer = setTimeout(() => {
    windowConfigSaveTimer = null;
    if (!win || win.isDestroyed()) return;
    captureCurrentWindowBounds();
    saveWindowConfig();
  }, 300);
}

function saveWindowConfigNow() {
  clearTimeout(windowConfigSaveTimer);
  windowConfigSaveTimer = null;
  captureCurrentWindowBounds();
  saveWindowConfig();
}

/** 取某个形态已保存的 bounds，校验仍位于可用屏幕内并按最小尺寸兜底。 */
function savedBoundsFor(mode) {
  const b = windowConfig.bounds[mode];
  if (!isValidRect(b)) return null;
  if (!boundsOnScreen(b)) return null;
  return {
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.max(MIN_WINDOW.width, Math.round(b.width)),
    height: Math.max(MIN_WINDOW.height, Math.round(b.height)),
  };
}

let tray = null;
let DATA_FILE = null;
let isQuitting = false;
// 托盘顶部展示的重要任务（由渲染层推送：{ view, label, total, tasks:[{id,title,completed?}] }，最多 5 项）。
let trayTasks = { view: 'upcoming', label: '即将到期', total: 0, tasks: [] };

/** 运行期日志：与启动痕迹写同一个文件；数据文件尚未确定时退回临时目录。 */
function logLine(message) {
  if (DATA_FILE) appendLog(path.dirname(DATA_FILE), message);
  else traceBoot(message);
}

/** 是否以管理员身份运行。提权进程会被 Windows（UIPI）拦截来自普通资源管理器的拖放。
    只在需要时探测一次并缓存——whoami 是同步子进程，放在启动路径上会拖慢冷启动。 */
let elevatedCache = null;
function detectElevated() {
  if (elevatedCache !== null) return elevatedCache;
  if (process.platform !== 'win32') { elevatedCache = false; return elevatedCache; }
  try {
    const { execFileSync } = require('child_process');
    const out = execFileSync('whoami.exe', ['/groups'], { encoding: 'utf8', windowsHide: true });
    elevatedCache = out.includes('S-1-16-12288'); // High Mandatory Level
  } catch (_) {
    elevatedCache = false;
  }
  return elevatedCache;
}

function iconFile() {
  const packaged = path.join(process.resourcesPath || '', 'icon.ico');
  if (app.isPackaged && fs.existsSync(packaged)) return packaged;
  const local = path.join(__dirname, 'icon.ico');
  if (fs.existsSync(local)) return local;
  return path.join(__dirname, '..', 'build', 'icon.ico');
}

/** 在注册表登记任务栏身份（显示名 + 图标），让任务栏按钮使用应用自己的名称与图标。 */
function registerAppIdentity() {
  if (process.platform !== 'win32') return;
  const appId = 'cn.local.todolist.app';
  const icon = iconFile();
  const display = 'To Do · 本地版';
  const key = `HKCU\\Software\\Classes\\AppUserModelId\\${appId}`;
  try {
    const { execFile } = require('child_process');
    const run = (args) => new Promise((resolve) => execFile('reg', args, { windowsHide: true }, resolve));
    run(['add', key, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', display, '/f'])
      .then(() => run(['add', key, '/v', 'IconUri', '/t', 'REG_SZ', '/d', icon, '/f']))
      .then(() => logLine('任务栏身份已登记'))
      .catch((err) => logLine(`登记任务栏身份失败：${err.message}`));
  } catch (err) {
    logLine(`登记任务栏身份失败：${err.message}`);
  }
}

/** 绿色版数据强制固定在软件目录；开发态使用 userData，避免污染依赖目录。 */
function pickDataFile() {
  const exeDir = path.dirname(app.getPath('exe'));
  const hasBundle = fs.existsSync(path.join(exeDir, 'resources', 'app.asar'))
    || fs.existsSync(path.join(exeDir, 'resources', 'app'));
  if (app.isPackaged || hasBundle) {
    const dir = path.join(exeDir, 'ToDoLocal-Data');
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return path.join(dir, 'data.json');
    } catch (_) { /* 只读安装目录时回退到用户目录 */ }
  }

  const dirs = [];
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    dirs.push(path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'ToDoLocal-Data'));
  }
  dirs.push(path.join(app.getPath('userData'), 'data'));
  dirs.push(path.join(app.getPath('documents'), 'ToDoLocal'));

  for (const dir of dirs) {
    try { if (fs.existsSync(path.join(dir, 'data.json'))) return path.join(dir, 'data.json'); } catch (_) { /* 忽略 */ }
  }
  for (const dir of dirs) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return path.join(dir, 'data.json');
    } catch (_) { /* 尝试下一个位置 */ }
  }
  return path.join(app.getPath('temp'), 'ToDoLocal-data.json');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function backupsDir() {
  return path.join(path.dirname(DATA_FILE), 'backups');
}

function ensureBackupsDir() {
  const dir = backupsDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 本地日期 YYYY-MM-DD（每日备份文件名用）。 */
function dateStamp(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 本地时间 YYYYMMDD-HHmmss（损坏文件 / 手动备份文件名用）。 */
function timeStamp(d = new Date()) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

/** 只保留最近 11 份每日备份（data-YYYY-MM-DD.json），多余的按日期删最旧。 */
function pruneDailyBackups() {
  try {
    const dir = backupsDir();
    if (!fs.existsSync(dir)) return;
    const files = fs.readdirSync(dir).filter((name) => /^data-\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort();
    while (files.length > 11) {
      const old = files.shift();
      try {
        fs.unlinkSync(path.join(dir, old));
        logLine(`清理旧备份：${old}`);
      } catch (err) {
        logLine(`清理旧备份失败 ${old}：${err.message}`);
      }
    }
  } catch (err) {
    logLine(`清理备份失败：${err.message}`);
  }
}

/** 当天首次写盘后生成每日备份；备份失败不影响主数据落盘。 */
function dailyBackup(content) {
  try {
    const dir = ensureBackupsDir();
    const name = `data-${dateStamp()}.json`;
    const target = path.join(dir, name);
    if (!fs.existsSync(target)) {
      writeFileAtomic(target, content);
      logLine(`已创建每日备份：${name}`);
      pruneDailyBackups();
    }
  } catch (err) {
    logLine(`每日备份失败：${err.message}`);
  }
}

function corruptDataResult(reason) {
  let backupPath = null;
  try {
    const dir = ensureBackupsDir();
    const now = new Date();
    const base = `corrupt-${timeStamp(now)}-${String(now.getMilliseconds()).padStart(3, '0')}`;
    backupPath = uniqueBackupPath(dir, base);
    fs.copyFileSync(DATA_FILE, backupPath);
    logLine(`数据文件损坏（${reason}），已备份到 ${backupPath}`);
  } catch (err) {
    logLine(`数据文件损坏（${reason}），备份失败：${err.message}`);
  }
  return { __corrupt: true, backupPath };
}

function readData() {
  let raw;
  try {
    raw = fs.readFileSync(DATA_FILE, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    // 读取 I/O 错误不能当成文件损坏处理，否则会用默认数据覆盖掉尚可恢复的文件。
    console.error('[data] 读取失败:', err.message);
    logLine(`读取数据失败：${err.message}`);
    return { __ioError: true, error: err.message || '读取数据失败' };
  }
  if (!raw.trim()) return corruptDataResult('文件为空');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return corruptDataResult(`JSON 解析失败：${err.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return corruptDataResult('内容不是对象');
  }
  if (!Array.isArray(parsed.tasks)) {
    return corruptDataResult('tasks 不是数组');
  }
  return parsed;
}

function writeData(data) {
  const dir = path.dirname(DATA_FILE);
  fs.mkdirSync(dir, { recursive: true });
  // 记录写入前的原始数据，当天首次写盘优先备份这份旧数据；原来没有文件时用本次数据。
  let previous = null;
  try {
    if (fs.existsSync(DATA_FILE)) previous = fs.readFileSync(DATA_FILE);
  } catch (_) { previous = null; }
  const json = JSON.stringify(data, null, 2);
  writeFileAtomic(DATA_FILE, json);
  dailyBackup(previous !== null ? previous : json);
  return true;
}

/** 备份文件名里的 kind 只允许安全字符，避免路径穿越。 */
function safeBackupKind(kind) {
  const raw = String(kind == null ? '' : kind).trim();
  const safe = raw.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^\.+/, '').slice(0, 40).replace(/[-\s]+$/g, '');
  return safe || 'backup';
}

function uniqueBackupPath(dir, baseName) {
  let target = path.join(dir, `${baseName}.json`);
  let i = 2;
  while (fs.existsSync(target)) {
    target = path.join(dir, `${baseName}-${i}.json`);
    i += 1;
  }
  return target;
}

function currentSystemTheme() {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
}

function isSandboxDisabled() {
  try {
    if (app.commandLine.hasSwitch('no-sandbox')) return true;
  } catch (_) { /* 忽略 */ }
  return SANDBOX_DISABLED;
}

function normalizeNotifyPayload(titleOrPayload, body) {
  if (titleOrPayload && typeof titleOrPayload === 'object' && !Array.isArray(titleOrPayload)) {
    const src = titleOrPayload;
    const payload = Object.assign({}, src);
    payload.title = String(src.title == null ? 'To Do · 任务提醒' : src.title);
    payload.body = String(src.body == null ? '' : src.body);
    if (src.kind === 'task' || src.kind === 'missed') payload.kind = src.kind;
    else delete payload.kind;
    if (src.taskId != null) payload.taskId = String(src.taskId);
    if (Array.isArray(src.ids)) payload.ids = src.ids.map((id) => String(id));
    return payload;
  }
  return {
    title: String(titleOrPayload == null ? 'To Do · 任务提醒' : titleOrPayload),
    body: String(body == null ? '' : body),
  };
}

function trimNotificationRefs() {
  while (notificationRefs.size > MAX_NOTIFICATION_REFS) {
    const oldest = notificationRefs.values().next().value;
    if (oldest === undefined) break;
    notificationRefs.delete(oldest);
  }
}

/** 统一创建系统通知并保留引用，防止 Notification 被 GC 后点击事件丢失。 */
function showSystemNotification(payload, onClick) {
  if (!Notification.isSupported()) return false;
  let n = null;
  try {
    n = new Notification({
      title: payload.title || 'To Do · 任务提醒',
      body: payload.body || '',
      silent: false,
    });
    notificationRefs.add(n);
    trimNotificationRefs();
    const release = () => { try { notificationRefs.delete(n); } catch (_) { /* 忽略 */ } };
    n.on('click', () => {
      release();
      if (typeof onClick === 'function') {
        try { onClick(); } catch (err) { logLine(`通知点击处理失败：${err.message}`); }
      }
    });
    n.on('close', release);
    n.on('failed', release);
    n.show();
    return true;
  } catch (err) {
    if (n) {
      try { notificationRefs.delete(n); } catch (_) { /* 忽略 */ }
    }
    logLine(`通知发送失败：${err.message}`);
    return false;
  }
}

function normalizeAccelerator(raw) {
  return String(raw == null ? '' : raw).trim().replace(/\s*\+\s*/g, '+');
}
/** 全局快捷键触发：显示并置前窗口，稍后把焦点放进添加框。 */
function makeShortcutHandler(acc) {
  return () => {
    logLine(`全局快捷键触发：${acc}`);
    showWindow();
    // 从托盘恢复 / 最小化还原存在异步窗口激活；延迟再聚焦一次，避免偶发丢焦。
    setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      showWindow();
      sendToRenderer('shortcut:focus-add');
    }, 40);
  };
}
/** 注册/注销全局快捷键；新快捷键注册失败时保留旧快捷键并返回失败原因。 */
function setGlobalShortcut(accelerator) {
  const next = normalizeAccelerator(accelerator);
  const prev = shortcutAccelerator || '';
  if (!next) {
    if (prev) {
      try { globalShortcut.unregister(prev); } catch (_) { /* 忽略 */ }
    }
    shortcutAccelerator = '';
    logLine('已关闭全局快捷键');
    return { ok: true, accelerator: '', error: null };
  }
  if (prev && next === prev && globalShortcut.isRegistered(prev)) return { ok: true, accelerator: prev, error: null };
  let ok = false;
  let lastErr = null;
  try { ok = globalShortcut.register(next, makeShortcutHandler(next)); }
  catch (err) { lastErr = err; }
  if (ok) {
    if (prev && prev !== next) {
      try { globalShortcut.unregister(prev); } catch (_) { /* 忽略 */ }
    }
    shortcutAccelerator = next;
    logLine(`已注册全局快捷键：${next}`);
    return { ok: true, accelerator: next, error: null };
  }
  // 回退一：部分 Windows 环境下旧键未注销时会拒绝新键（或新旧键为同一组合的别名），先注销旧键再试。
  if (prev && prev !== next) {
    try { globalShortcut.unregister(prev); } catch (_) { /* 忽略 */ }
    try { ok = globalShortcut.register(next, makeShortcutHandler(next)); }
    catch (err) { lastErr = err; }
    if (ok) {
      shortcutAccelerator = next;
      logLine(`已注册全局快捷键：${next}`);
      return { ok: true, accelerator: next, error: null };
    }
    let restored = false;
    try { restored = globalShortcut.register(prev, makeShortcutHandler(prev)); } catch (_) { /* 忽略 */ }
    shortcutAccelerator = restored ? prev : '';
    if (restored) {
      logLine(`新快捷键注册失败，已恢复旧快捷键：${prev}（${(lastErr && lastErr.message) || '注册失败'}）`);
    } else {
      logLine(`新快捷键注册失败且旧快捷键恢复失败：${next}（${(lastErr && lastErr.message) || '注册失败'}）`);
    }
    return {
      ok: false,
      accelerator: shortcutAccelerator,
      error: (lastErr && lastErr.message) || `快捷键 ${next} 注册失败，可能已被其他程序占用或格式无效`,
    };
  }
  // 回退二：同一快捷键但注册状态丢失（例如系统休眠/资源管理器重启后），清理后重试一次。
  try { globalShortcut.unregister(next); } catch (_) { /* 忽略 */ }
  try { ok = globalShortcut.register(next, makeShortcutHandler(next)); }
  catch (err) { lastErr = err; }
  if (ok) {
    shortcutAccelerator = next;
    logLine(`已重新注册全局快捷键：${next}`);
    return { ok: true, accelerator: next, error: null };
  }
  shortcutAccelerator = '';
  logLine(`快捷键 ${next} 注册失败：${(lastErr && lastErr.message) || '可能已被其他程序占用或格式无效'}`);
  return {
    ok: false,
    accelerator: '',
    error: (lastErr && lastErr.message) || `快捷键 ${next} 注册失败，可能已被其他程序占用或格式无效`,
  };
}

function setAutoStart(enable) {
  app.setLoginItemSettings({
    openAtLogin: Boolean(enable),
    enabled: Boolean(enable),
    path: app.getPath('exe'),
  });
  return Boolean(app.getLoginItemSettings().openAtLogin);
}

function showWindow() {
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  try { win.moveTop(); } catch (_) { /* 忽略 */ }
  win.focus();
  try { win.webContents.focus(); } catch (_) { /* 忽略 */ }
  // Windows：从托盘/后台唤起时偶发无法切到前台，短暂置顶再恢复（用户主动置顶时不改动）。
  if (process.platform === 'win32' && !win.isAlwaysOnTop()) {
    try {
      win.setAlwaysOnTop(true);
      win.focus();
      win.setAlwaysOnTop(false);
    } catch (_) { /* 忽略 */ }
  }
}

/** 向渲染进程发送消息；页面尚未加载完成时排队到 did-finish-load，避免丢消息。 */
function sendToRenderer(channel, payload) {
  if (!win || win.isDestroyed()) return;
  const wc = win.webContents;
  if (wc.isLoading()) wc.once('did-finish-load', () => { if (win && !win.isDestroyed()) wc.send(channel, payload); });
  else wc.send(channel, payload);
}

function toggleWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isVisible()) win.hide();
  else showWindow();
}

/** 托盘用 PNG 更稳（ICO 的多尺寸帧交给系统缩放时偶发空白）。 */
function trayIconFile() {
  const base = path.dirname(iconFile());
  for (const name of ['tray.png', 'tray-32.png']) {
    const p = path.join(base, name);
    if (fs.existsSync(p)) return p;
  }
  return iconFile();
}

function createTray() {
  try {
    const src = trayIconFile();
    const img = nativeImage.createFromPath(src);
    logLine(`托盘图标：${src} empty=${img.isEmpty()} size=${JSON.stringify(img.getSize())}`);
    tray = new Tray(img);
    tray.setToolTip('To Do · 本地版');
    refreshTrayMenu();
    tray.on('click', toggleWindow);
    logLine('托盘已创建');
  } catch (err) {
    console.error('[tray] 创建失败:', err.message);
    logLine(`托盘创建失败：${err.message}`);
    tray = null;
  }
}

/** 托盘丢失（被系统回收、创建失败）时重建，避免应用只能靠进程管理器关掉。 */
function ensureTray() {
  try {
    if (tray && !tray.isDestroyed()) return;
  } catch (_) { /* 继续重建 */ }
  createTray();
}

/** Windows 11 默认把新托盘图标收进「^」溢出区；把 NotifyIconSettings 中本程序的项标记为常驻显示。 */
function promoteTrayIcon() {
  if (process.platform !== 'win32') return;
  try {
    const { execFileSync } = require('child_process');
    const base = 'HKCU\\Control Panel\\NotifyIconSettings';
    let out = '';
    try {
      out = execFileSync('reg', ['query', base, '/s'], { encoding: 'utf8', windowsHide: true });
    } catch (_) {
      return; // 键还不存在，下次再试
    }
    const exe = process.execPath.toLowerCase();
    let currentKey = '';
    let matched = 0;
    for (const raw of out.split(/\r?\n/)) {
      const line = raw.trim();
      if (/^HKEY_/i.test(line)) { currentKey = line; continue; }
      if (!currentKey) continue;
      if (!line.toLowerCase().includes(exe)) continue;
      try {
        execFileSync('reg', ['add', currentKey, '/v', 'IsPromoted', '/t', 'REG_DWORD', '/d', '1', '/f'], { windowsHide: true });
        matched += 1;
      } catch (_) { /* 忽略单项失败 */ }
    }
    if (matched) logLine(`托盘图标已设为常驻显示（${matched} 项）`);
  } catch (err) {
    logLine(`设置托盘常驻失败：${err.message}`);
  }
}

/** 托盘项标签：按“东亚显示宽度”截断并用全角/半角空格补齐，保证中英混排菜单宽度固定；
    用码点遍历，避免切断 emoji 等代理对。width 以“全角列”为单位（CJK=1，半角=0.5）。 */
function dispUnits(s) {
  return [...s].reduce((n, ch) => {
    const code = ch.codePointAt(0);
    const wide = code > 0xFFFF
      || (code >= 0x1100 && code <= 0x115F) || (code >= 0x2E80 && code <= 0xA4CF)
      || (code >= 0xAC00 && code <= 0xD7A3) || (code >= 0xF900 && code <= 0xFAFF)
      || (code >= 0xFE30 && code <= 0xFE4F) || (code >= 0xFF00 && code <= 0xFF60)
      || (code >= 0xFFE0 && code <= 0xFFE6);
    return n + (wide ? 1 : 0.5);
  }, 0);
}
function trayLabel(text, width) {
  let chars = [...String(text == null ? '' : text).replace(/\s+/g, ' ').trim()];
  if (dispUnits(chars.join('')) > width) {
    while (chars.length && dispUnits(chars.join('') + '…') > width) chars.pop();
    chars.push('…');
  }
  let out = chars.join('');
  let pad = width - dispUnits(out);
  while (pad >= 1) { out += '\u3000'; pad -= 1; }
  if (pad >= 0.5) out += '\u2007';
  return out;
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const payload = trayTasks || {};
  const label = payload.label || '即将到期';
  const list = Array.isArray(payload.tasks) ? payload.tasks : [];
  const items = [];
  // 顶部：选定的重要清单（即将到期 / 已计划 / 今日完成），按截止日期取前 5 项。
  const total = typeof payload.total === 'number' ? payload.total : list.length;
  items.push({ label: trayLabel(total ? `${label} · 共 ${total} 项` : label, 22), enabled: false });
  if (!list.length) {
    items.push({ label: trayLabel('（暂无任务）', 22), enabled: false });
  } else {
    list.slice(0, 5).forEach((t) => {
      const done = Boolean(t.completed);
      items.push({
        label: trayLabel(t.title, 24),
        submenu: [
          {
            label: '打开详情',
            click: () => {
              showWindow();
              sendToRenderer('tray:open-task', { id: t.id, view: (trayTasks && trayTasks.view) || 'upcoming' });
            },
          },
          {
            label: done ? '标记为未完成' : '标记为已完成',
            click: () => {
              if (win && !win.isDestroyed()) sendToRenderer('tray:toggle-task', { id: t.id, completed: !done });
            },
          },
        ],
      });
    });
  }
  items.push({ type: 'separator' });
  items.push({ label: '切换到小面板', click: () => { showWindow(); sendToRenderer('tray:toggle-mini'); } });
  items.push({
    label: '开机自启', type: 'checkbox', checked: Boolean(app.getLoginItemSettings().openAtLogin),
    click: (item) => {
      const next = setAutoStart(item.checked);
      refreshTrayMenu();
      sendToRenderer('tray:autostart-changed', next);
    },
  });
  items.push({ type: 'separator' });
  items.push({ label: '退出', click: () => { isQuitting = true; app.quit(); } });
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

/** 切换窗口形态：先保存离开形态的 bounds（及大面板最大化状态），再恢复目标形态的 bounds 并持久化 mode。 */
function applyWindowMode(target) {
  if (!win || win.isDestroyed()) return;
  const from = currentWinMode;
  windowModeTransition = true;
  try {
    captureCurrentWindowBounds();
    // 离开大面板前记录它是否最大化；小面板本身不最大化，切回大面板时再恢复。
    if (currentWinMode === 'large') windowConfig.largeMaximized = win.isMaximized();
    if (win.isMaximized()) {
      try { win.unmaximize(); } catch (_) { /* 忽略 */ }
    }
    currentWinMode = target;
    const saved = savedBoundsFor(target);
    if (saved) {
      // 直接沿用并保留目标形态已保存的 bounds；setBounds 在部分平台上异步生效，
      // 不能立刻读回 getBounds 覆盖它（否则会把恢复的 mini/large 尺寸冲掉）。
      windowConfig.bounds[target] = saved;
      win.setBounds(saved);
    } else {
      const size = target === 'mini' ? MINI : LARGE;
      win.setSize(size.width, size.height);
      win.center();
    }
    if (target === 'large' && windowConfig.largeMaximized) {
      try { win.maximize(); } catch (_) { /* 忽略 */ }
    }
    windowConfig.mode = target;
    windowConfig.maximized = target === 'large' && Boolean(windowConfig.largeMaximized);
    saveWindowConfig();
    logLine(`窗口形态切换：${from} → ${target} bounds=${JSON.stringify(windowConfig.bounds[target])} largeMaximized=${windowConfig.largeMaximized}`);
  } finally {
    windowModeTransition = false;
  }
}

function createWindow() {
  const mode = currentWinMode;
  const saved = savedBoundsFor(mode);
  const fallback = mode === 'mini' ? MINI : LARGE;
  win = new BrowserWindow({
    ...(saved || { width: fallback.width, height: fallback.height }),
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    show: false,
    frame: false,
    icon: iconFile(),
    backgroundColor: windowConfig.backgroundColor || DEFAULT_BACKGROUND,
    title: 'To Do · 本地版',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      devTools: false,
      // 隐藏到托盘后仍按正常节奏跑提醒轮询（修复 R7 后台节流）。
      backgroundThrottling: false,
    },
  });

  if (!saved) {
    try { win.center(); } catch (_) { /* 忽略 */ }
  }
  const initialActual = currentNormalBounds();
  if (initialActual) windowConfig.bounds[mode] = initialActual;

  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'index.html'));
  logLine(`窗口已创建，开始加载界面：${path.join(__dirname, 'index.html')} mode=${mode} bounds=${JSON.stringify(windowConfig.bounds[mode])}`);
  // Windows 任务栏按钮取窗口图标：显式设置一次，避免回退到 electron.exe 自带的 Electron 图标。
  try {
    const img = nativeImage.createFromPath(iconFile()).resize({ width: 48, height: 48 });
    if (!img.isEmpty()) win.setIcon(img);
  } catch (err) {
    console.error('[icon] 设置窗口图标失败:', err.message);
  }
  const showMainWindow = () => {
    if (!win || win.isDestroyed()) return;
    // 上次退出时是最大化状态：在窗口显示前恢复最大化。
    if (windowConfig.maximized && currentWinMode === 'large' && !win.isMaximized()) {
      try { win.maximize(); } catch (_) { /* 忽略 */ }
    }
    win.show();
  };
  // 界面迟迟不 ready 时也把窗口显示出来，避免“进程在跑但看不到窗口”。
  const showFallback = setTimeout(() => {
    if (win && !win.isDestroyed() && !win.isVisible()) {
      logLine('界面 3 秒内未就绪，强制显示窗口');
      showMainWindow();
    }
  }, 3000);
  win.once('ready-to-show', () => {
    clearTimeout(showFallback);
    logLine('界面就绪，显示窗口');
    showMainWindow();
  });

  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    logLine(`页面加载失败 code=${code} desc=${desc} url=${url}`);
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    const reason = details && details.reason;
    logLine(`渲染进程退出 reason=${reason} exitCode=${details && details.exitCode}`);
    if (isQuitting || reason === 'clean-exit') return;
    const sourceWin = win;
    if (!sourceWin || sourceWin.isDestroyed()) return;
    // 防止崩溃循环：1 分钟内最多自动重载 3 次；同一轮重载防抖内只记一次时间戳。
    if (rendererCrashTimer) {
      clearTimeout(rendererCrashTimer);
    } else {
      const now = Date.now();
      rendererCrashTimestamps = rendererCrashTimestamps.filter((t) => now - t < 60000);
      if (rendererCrashTimestamps.length >= 3) {
        logLine('渲染进程 1 分钟内连续退出 3 次，停止自动重载');
        return;
      }
      rendererCrashTimestamps.push(now);
    }
    rendererCrashTimer = setTimeout(() => {
      rendererCrashTimer = null;
      if (isQuitting || !sourceWin || sourceWin.isDestroyed() || win !== sourceWin) return;
      logLine('渲染进程恢复：自动重载页面');
      try { sourceWin.reload(); } catch (err) { logLine(`自动重载失败：${err.message}`); }
    }, 800);
  });
  win.webContents.on('preload-error', (_e, preloadPath, error) => {
    logLine(`preload 出错 ${preloadPath} ${error && error.message}`);
  });

  const notifyMax = (value) => {
    if (win && !win.isDestroyed()) win.webContents.send('win:maximized-changed', value);
  };
  win.on('maximize', () => {
    windowConfig.maximized = true;
    if (currentWinMode === 'large') windowConfig.largeMaximized = true;
    if (!windowModeTransition) {
      captureCurrentWindowBounds();
      saveWindowConfig();
    }
    notifyMax(true);
  });
  win.on('unmaximize', () => {
    windowConfig.maximized = false;
    if (currentWinMode === 'large' && !windowModeTransition) windowConfig.largeMaximized = false;
    if (!windowModeTransition) {
      captureCurrentWindowBounds();
      saveWindowConfig();
    }
    notifyMax(false);
  });
  win.on('move', scheduleWindowConfigSave);
  win.on('resize', scheduleWindowConfigSave);

  // 关闭按钮按设置隐藏到托盘或直接退出；隐藏时首次提示并持久化 trayHintShown。
  win.on('close', (event) => {
    if (isQuitting) return;
    saveWindowConfigNow();
    if (windowConfig.closeAction === 'quit') {
      logLine('关闭按钮设置为退出应用');
      if (win && !win.isDestroyed()) win.webContents.send('app:flush');
      isQuitting = true;
      return;
    }
    if (!tray || tray.isDestroyed()) {
      // 没有可用托盘时隐藏窗口会让应用彻底失联，这里直接退出。
      logLine('托盘不可用，关闭窗口即退出应用');
      isQuitting = true;
      return;
    }
    event.preventDefault();
    if (win && !win.isDestroyed()) win.webContents.send('app:flush');
    win.hide();
    if (!windowConfig.trayHintShown) {
      windowConfig.trayHintShown = true;
      saveWindowConfig();
      showSystemNotification({
        title: 'To Do 仍在后台运行',
        body: '已最小化到系统托盘（任务栏右下角「^」里）。右键托盘图标可退出；若看不到图标，可在「设置 → 个性化 → 任务栏 → 其他系统托盘图标」中打开。',
      });
    }
  });
}

// 单实例：避免多个进程同时写同一份数据文件。
// 注意：受限环境里命名对象可能创建失败，requestSingleInstanceLock() 会误报“已有实例”，
// 所以再用自己的 PID 文件复核一次，只有确实存在存活实例时才退出。
DATA_FILE = pickDataFile();
WINDOW_FILE = path.join(path.dirname(DATA_FILE), 'window.json');
const instancePidFile = path.join(path.dirname(DATA_FILE), 'instance.pid');
const wakeFile = path.join(path.dirname(DATA_FILE), 'wake.flag');

/** 请求已运行的实例把窗口唤到前台（不依赖 second-instance 事件是否送达）。 */
function requestWake() {
  try { fs.writeFileSync(wakeFile, String(Date.now()), 'utf8'); } catch (_) { /* 忽略 */ }
}

/** 读取实例 PID 文件，返回仍存活的 PID（0 表示没有）。 */
function liveInstancePid(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    const pid = Number(raw.split(/\s+/)[0]);
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return 0;
    process.kill(pid, 0); // 进程不存在时会抛错
    return pid;
  } catch (_) {
    return 0;
  }
}

/** 退出时删除自己写的 PID 文件，避免留下假实例。 */
function clearInstancePid() {
  try {
    const raw = fs.readFileSync(instancePidFile, 'utf8').trim();
    if (Number(raw.split(/\s+/)[0]) === process.pid) fs.unlinkSync(instancePidFile);
  } catch (_) { /* 文件不存在或被占用，忽略 */ }
}

// 提前确保 userData 目录存在：部分环境下该目录缺失会让 requestSingleInstanceLock 直接崩溃。
try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); } catch (_) { /* 忽略 */ }
let lockAcquired = false;
try { lockAcquired = app.requestSingleInstanceLock(); } catch (err) { traceBoot('single-instance lock failed: ' + err.message); lockAcquired = false; }
const otherInstancePid = lockAcquired ? 0 : liveInstancePid(instancePidFile);

if (!lockAcquired && otherInstancePid) {
  requestWake();
  logLine(`已有实例在运行（pid=${otherInstancePid}），已请求它显示窗口，本次启动退出`);
  app.quit();
} else {
  if (!lockAcquired) logLine('单实例锁不可用但未发现存活实例，按无实例继续启动');
  try {
    fs.mkdirSync(path.dirname(instancePidFile), { recursive: true });
    fs.writeFileSync(instancePidFile, `${process.pid} ${Date.now()}`, 'utf8');
  } catch (_) { /* 写不了 PID 文件不影响启动 */ }

  app.on('second-instance', () => { logLine('检测到重复启动，唤起已有窗口'); ensureTray(); showWindow(); });
  app.on('before-quit', () => {
    isQuitting = true;
    saveWindowConfigNow();
    clearInstancePid();
    logLine('应用退出');
  });
  app.on('will-quit', () => {
    try { globalShortcut.unregisterAll(); } catch (_) { /* 忽略 */ }
  });
  app.on('child-process-gone', (_event, details) => {
    logLine(`子进程退出 type=${details && details.type} reason=${details && details.reason}`);
  });
  // 只观察、不改变 Electron 默认的异常处理（仍会弹出系统错误框）。
  process.on('uncaughtExceptionMonitor', (err) => {
    logLine(`未捕获异常 ${err && err.stack ? err.stack : err}`);
  });
  process.on('unhandledRejection', (reason) => logLine(`未处理的 Promise 拒绝 ${reason}`));

  app.whenReady().then(() => {
    logLine(`启动 v${app.getVersion()} name=${app.getName()} electron=${process.versions.electron} node=${process.versions.node} packaged=${app.isPackaged} data=${DATA_FILE}`);
    // 任务栏身份：部分 Electron 版本在 ready 之前调用不生效，这里在创建窗口前再设一次。
    app.setAppUserModelId('cn.local.todolist.app');

    // 恢复上次的窗口形态 / 位置 / 大小 / 最大化等配置，并清理过旧的每日备份。
    windowConfig = loadWindowConfig();
    currentWinMode = windowConfig.mode === 'mini' ? 'mini' : 'large';
    pruneDailyBackups();
    logLine(`窗口配置：mode=${windowConfig.mode} maximized=${windowConfig.maximized} closeAction=${windowConfig.closeAction} bounds=${JSON.stringify(windowConfig.bounds)}`);

    nativeTheme.on('updated', () => {
      const theme = currentSystemTheme();
      logLine(`系统主题变化：${theme}`);
      sendToRenderer('system-theme-changed', theme);
    });

    // 严格离线：仅允许本地资源，任何外部网络请求一律拦截。
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const url = details.url || '';
      const local = /^(file|data|blob|devtools|about|chrome-extension):/i.test(url);
      callback({ cancel: !local });
    });

    createWindow();
    createTray();
    setTimeout(promoteTrayIcon, 3000);
    setTimeout(promoteTrayIcon, 9000);
    registerAppIdentity();

    // 另一个进程通过 wake.flag 请求唤起窗口（second-instance 不可靠时的兜底）。
    setInterval(() => {
      try {
        if (!fs.existsSync(wakeFile)) return;
        fs.unlinkSync(wakeFile);
        logLine('收到唤醒请求，显示窗口');
        ensureTray();
        showWindow();
      } catch (_) { /* 忽略读取失败 */ }
    }, 800);

    ipcMain.handle('data:load', () => readData());
    ipcMain.handle('data:save', (_event, data) => {
      try {
        writeData(data);
        return { ok: true };
      } catch (err) {
        console.error('[data] 写入失败:', err.message);
        logLine(`写入数据失败：${err.message}`);
        return { ok: false, error: err.message || '写入失败' };
      }
    });
    ipcMain.on('data:save-sync', (event, data) => {
      try { writeData(data); event.returnValue = true; }
      catch (err) {
        console.error('[data] 写入失败:', err.message);
        logLine(`写入数据失败：${err.message}`);
        event.returnValue = false;
      }
    });

    ipcMain.handle('data:backup-now', (_event, kind, data) => {
      try {
        const dir = ensureBackupsDir();
        const target = uniqueBackupPath(dir, `${safeBackupKind(kind)}-${timeStamp()}`);
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          const json = JSON.stringify(data, null, 2);
          if (typeof json !== 'string') return { ok: false, error: '无效的数据快照' };
          writeFileAtomic(target, json);
          logLine(`已备份最新数据快照：${path.basename(target)}`);
          return { ok: true, path: target };
        }
        if (!DATA_FILE || !fs.existsSync(DATA_FILE)) return { ok: false, error: '数据文件不存在' };
        fs.copyFileSync(DATA_FILE, target);
        logLine(`已手动备份数据：${path.basename(target)}`);
        return { ok: true, path: target };
      } catch (err) {
        logLine(`手动备份失败：${err.message}`);
        return { ok: false, error: err.message || '备份失败' };
      }
    });

    ipcMain.handle('data:list-backups', () => {
      const dir = backupsDir();
      try {
        fs.mkdirSync(dir, { recursive: true });
        const backups = [];
        for (const name of fs.readdirSync(dir)) {
          if (/\.tmp/i.test(name) || !/\.json$/i.test(name)) continue;
          const full = path.join(dir, name);
          try {
            const st = fs.statSync(full);
            if (!st.isFile()) continue;
            backups.push({ name, path: full, size: st.size, mtime: st.mtimeMs });
          } catch (_) { /* 忽略单个文件 */ }
        }
        backups.sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
        return { ok: true, dir, backups };
      } catch (err) {
        logLine(`读取备份列表失败：${err.message}`);
        return { ok: false, dir, backups: [], error: err.message || '读取备份列表失败' };
      }
    });

    ipcMain.handle('data:read-backup', (_event, name) => {
      try {
        const raw = String(name == null ? '' : name);
        if (!raw || raw !== path.basename(raw) || raw === '.' || raw === '..' || raw.includes('/') || raw.includes('\\')) {
          return { ok: false, error: '非法文件名' };
        }
        if (/\.tmp/i.test(raw) || !/\.json$/i.test(raw)) return { ok: false, error: '非法备份文件' };
        const dir = path.resolve(backupsDir());
        const target = path.resolve(dir, raw);
        const rel = path.relative(dir, target);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return { ok: false, error: '非法路径' };
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return { ok: false, error: '备份文件不存在' };
        return { ok: true, content: fs.readFileSync(target, 'utf8') };
      } catch (err) {
        logLine(`读取备份失败：${err.message}`);
        return { ok: false, error: err.message || '读取备份失败' };
      }
    });

    ipcMain.handle('data:open-backups-dir', async () => {
      try {
        const dir = ensureBackupsDir();
        const err = await shell.openPath(dir);
        if (err) {
          logLine(`打开备份目录失败：${err}`);
          return false;
        }
        return true;
      } catch (err) {
        logLine(`打开备份目录失败：${err.message}`);
        return false;
      }
    });

    ipcMain.handle('app:info', () => ({
      version: appVersion && appVersion !== '?' ? appVersion : app.getVersion(),
      dataFile: DATA_FILE,
      dataDir: path.dirname(DATA_FILE),
      backupsDir: backupsDir(),
      appDir: app.isPackaged ? path.dirname(app.getPath('exe')) : path.join(__dirname, '..'),
      portable: Boolean(process.env.PORTABLE_EXECUTABLE_DIR),
      packaged: app.isPackaged,
      autoStart: Boolean(app.getLoginItemSettings().openAtLogin),
      electron: process.versions.electron,
      elevated: detectElevated(),
      systemTheme: currentSystemTheme(),
      sandboxDisabled: isSandboxDisabled(),
    }));

    ipcMain.handle('app:get-system-theme', () => currentSystemTheme());

    ipcMain.handle('data:export', async (_event, json) => {
      try {
        const result = await dialog.showSaveDialog(win, {
          title: '导出本地数据',
          defaultPath: 'ToDoLocal-backup.json',
          filters: [{ name: 'JSON 数据文件', extensions: ['json'] }],
        });
        if (result.canceled || !result.filePath) return { ok: false, canceled: true };
        fs.writeFileSync(result.filePath, json, 'utf8');
        return { ok: true, path: result.filePath };
      } catch (err) {
        logLine(`导出数据失败：${err.message}`);
        return { ok: false, error: err.message || '导出失败' };
      }
    });

    ipcMain.handle('data:import', async () => {
      try {
        const result = await dialog.showOpenDialog(win, {
          title: '导入本地数据',
          properties: ['openFile'],
          filters: [{ name: 'JSON 数据文件', extensions: ['json'] }],
        });
        if (result.canceled || !result.filePaths || !result.filePaths[0]) return { ok: false, canceled: true };
        return { ok: true, content: fs.readFileSync(result.filePaths[0], 'utf8') };
      } catch (err) {
        logLine(`导入数据失败：${err.message}`);
        return { ok: false, error: err.message || '导入失败' };
      }
    });

    // 工作区：可多选文件或目录（Windows 不支持同一次对话框混选，故由渲染层指定模式）。
    ipcMain.handle('dialog:pick-workspace', async (_event, mode) => {
      const dir = mode === 'dir';
      const result = await dialog.showOpenDialog(win, {
        title: dir ? '选择工作区目录（可多选）' : '选择工作区文件（可多选）',
        properties: dir ? ['openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'],
      });
      if (result.canceled) return [];
      return result.filePaths || [];
    });

    // 拖入的路径需要判断是文件还是目录，并顺带过滤重复项。
    ipcMain.handle('fs:stat-paths', (_event, targets) => {
      const list = Array.isArray(targets) ? targets : [];
      const out = [];
      const seen = new Set();
      for (const raw of list) {
        const p = String(raw || '').trim();
        if (!p) continue;
        const key = p.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        try {
          const st = fs.statSync(p);
          out.push({ path: p, kind: st.isDirectory() ? 'dir' : 'file', name: path.basename(p), exists: true });
        } catch (_) {
          out.push({ path: p, kind: 'file', name: path.basename(p), exists: false });
        }
      }
      return out;
    });

    // 打开工作区条目：目录用资源管理器，文件用系统默认程序；打不开时退回“在文件夹中显示”。
    ipcMain.handle('shell:open-path', async (_event, target) => {
      const p = String(target || '').trim();
      if (!p) return { ok: false, error: 'empty' };
      try {
        const st = fs.statSync(p);
        const err = await shell.openPath(p);
        if (!err) return { ok: true, kind: st.isDirectory() ? 'dir' : 'file' };
        if (!st.isDirectory()) {
          shell.showItemInFolder(p);
          return { ok: true, kind: 'file', revealed: true };
        }
        return { ok: false, error: err };
      } catch (err) {
        return { ok: false, error: 'not-found' };
      }
    });

    ipcMain.handle('data:export-excel', async (_event, payload) => {
      let buffer;
      try {
        buffer = buildWorkbook(payload || {});
      } catch (err) {
        return { ok: false, error: err.message || '生成失败' };
      }
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      // 默认保存到「文档」，避免对话框停在上次那个没有写入权限的位置（例如只读盘 / 受限目录）。
      const defaultDir = (() => {
        const candidates = [];
        try { candidates.push(app.getPath('documents')); } catch (_) { /* 取不到就跳过 */ }
        try { candidates.push(app.getPath('desktop')); } catch (_) { /* 同上 */ }
        if (DATA_FILE) candidates.push(path.dirname(DATA_FILE));
        for (const dir of candidates) {
          try {
            fs.mkdirSync(dir, { recursive: true });
            fs.accessSync(dir, fs.constants.W_OK);
            return dir;
          } catch (_) { /* 尝试下一个 */ }
        }
        return '';
      })();
      const result = await dialog.showSaveDialog(win, {
        title: '导出到 Excel',
        defaultPath: path.join(defaultDir || '.', `ToDoLocal-任务清单-${stamp}.xlsx`),
        filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
      });
      if (result.canceled || !result.filePath) return { ok: false, canceled: true };
      try {
        fs.writeFileSync(result.filePath, buffer);
        return { ok: true, path: result.filePath };
      } catch (err) {
        const denied = err.code === 'EACCES' || err.code === 'EPERM';
        return {
          ok: false,
          error: denied
            ? `没有写入权限：${path.dirname(result.filePath)}，请换到「文档」或桌面后再试`
            : (err.message || '写入失败'),
        };
      }
    });

    ipcMain.handle('notify', (_event, titleOrPayload, body) => {
      const payload = normalizeNotifyPayload(titleOrPayload, body);
      return showSystemNotification(payload, () => {
        showWindow();
        sendToRenderer('notify:click', payload);
      });
    });

    ipcMain.handle('settings:get-autostart', () => Boolean(app.getLoginItemSettings().openAtLogin));
    ipcMain.handle('settings:set-autostart', (_event, enable) => {
      const result = setAutoStart(enable);
      refreshTrayMenu();
      sendToRenderer('tray:autostart-changed', result);
      return result;
    });

    ipcMain.handle('settings:get-global-shortcut', () => ({
      ok: true,
      accelerator: shortcutAccelerator,
      registered: Boolean(shortcutAccelerator) && globalShortcut.isRegistered(shortcutAccelerator),
    }));
    ipcMain.handle('settings:set-global-shortcut', (_event, accelerator) => setGlobalShortcut(accelerator));

    ipcMain.handle('win:get-config', () => {
      if (win && !win.isDestroyed()) captureCurrentWindowBounds();
      return cloneWindowConfig();
    });
    ipcMain.handle('win:set-config', (_event, patch) => {
      if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
        if (patch.closeAction === 'tray' || patch.closeAction === 'quit') windowConfig.closeAction = patch.closeAction;
        if (typeof patch.trayHintShown === 'boolean') windowConfig.trayHintShown = patch.trayHintShown;
        if (Object.prototype.hasOwnProperty.call(patch, 'backgroundColor')) {
          const raw = patch.backgroundColor;
          if (raw === null || (typeof raw === 'string' && raw.trim() === '')) {
            delete windowConfig.backgroundColor;
            applyWindowBackground(DEFAULT_BACKGROUND);
          } else {
            const color = normalizeBackgroundColor(raw);
            if (color) {
              windowConfig.backgroundColor = color;
              applyWindowBackground(color);
            }
          }
        }
      }
      if (win && !win.isDestroyed()) captureCurrentWindowBounds();
      saveWindowConfig();
      return cloneWindowConfig();
    });

    ipcMain.handle('win:isMaximized', () => (win ? win.isMaximized() : false));
    // 渲染层的诊断日志（拖放、导出等），写到同一个 launch.log，方便排查。
    ipcMain.on('app:log', (_event, message) => logLine(`[ui] ${message}`));
    // 渲染层推送托盘顶部要展示的重要任务（设置中可切换来源），主进程据此重建托盘菜单。
    ipcMain.on('tray:update', (_event, payload) => {
      if (!payload || !Array.isArray(payload.tasks)) return;
      const next = {
        view: payload.view || 'upcoming',
        label: payload.label || '即将到期',
        total: typeof payload.total === 'number' ? payload.total : payload.tasks.length,
        tasks: payload.tasks.slice(0, 5).map((t) => ({
          id: t && t.id,
          title: t && t.title != null ? String(t.title) : '',
          completed: Boolean(t && t.completed),
        })),
      };
      const sig = JSON.stringify(next);
      // 内容没变化就不重建托盘菜单，避免每次保存都刷新菜单（R10）。
      if (sig === trayTasksSignature) return;
      trayTasksSignature = sig;
      trayTasks = next;
      refreshTrayMenu();
    });
    // 只允许打开 http(s) 链接（关于页的 GitHub 地址），其它一律忽略。
    ipcMain.handle('shell:open-external', async (_event, url) => {
      const target = String(url || '');
      if (!/^https?:\/\//i.test(target)) return false;
      try { await shell.openExternal(target); return true; } catch (err) { logLine(`打开链接失败：${err.message}`); return false; }
    });
    ipcMain.handle('win:set-pin', (_event, flag) => {
      if (!win || win.isDestroyed()) return false;
      win.setAlwaysOnTop(Boolean(flag));
      return win.isAlwaysOnTop();
    });
    ipcMain.on('win:action', (_event, action) => {
      if (!win || win.isDestroyed()) return;
      if (action === 'min') win.minimize();
      else if (action === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
      else if (action === 'close') win.close();
    });
    ipcMain.on('win:mode', (_event, mode) => {
      if (!win || win.isDestroyed()) return;
      const target = mode === 'mini' ? 'mini' : 'large';
      const firstCall = !winModeInitialized;
      winModeInitialized = true;
      // 首次启动渲染层会同步形态：与已恢复形态一致时保留恢复的 bounds / 最大化状态，
      // 不能把窗口重置回默认居中的尺寸；崩溃重载后的同步也走这里。
      if (target === currentWinMode) {
        if (firstCall) logLine(`窗口形态已恢复：${target}`);
        if (windowConfig.mode !== target) { windowConfig.mode = target; saveWindowConfig(); }
        return;
      }
      applyWindowMode(target);
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showWindow();
    });
  });

  app.on('window-all-closed', () => { if (isQuitting) app.quit(); });
}
