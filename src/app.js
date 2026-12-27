'use strict';

/* ============================ 运行宿主适配 ============================
   Electron 下使用 preload 暴露的本地文件 API；
   直接用浏览器打开 index.html 时降级到 localStorage，便于离线预览。 */
const API = window.todoAPI || {
  isElectron: false,
  load: async () => {
    try { return JSON.parse(localStorage.getItem('todo-local-v1') || 'null'); } catch (_) { return null; }
  },
  save: async (data) => { localStorage.setItem('todo-local-v1', JSON.stringify(data)); return { ok: true }; },
  saveSync: (data) => { localStorage.setItem('todo-local-v1', JSON.stringify(data)); return true; },
  exportData: async (json) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = 'ToDoLocal-backup.json'; a.click();
    return { ok: true };
  },
  importData: async () => ({ ok: false }),
  exportExcel: async () => ({ ok: false, error: '浏览器预览模式不支持导出 Excel' }),
  backupNow: async () => ({ ok: false, error: '浏览器预览模式不支持备份' }),
  listBackups: async () => ({ ok: true, backups: [] }),
  readBackup: async () => ({ ok: false, error: '浏览器预览模式不支持备份' }),
  openBackupsDir: async () => false,
  notify: async (payload, body) => console.log('[提醒]', payload, body),
  onNotifyClick: () => {},
  info: async () => ({ version: '1.4.0', dataFile: '浏览器预览模式（localStorage）', portable: false, autoStart: false, electron: '', elevated: false, sandboxDisabled: true }),
  getSystemTheme: async () => 'light',
  onSystemTheme: () => {},
  win: () => {}, winMode: () => {}, isMaximized: async () => false, onMaximizedChange: () => {},
  getWinConfig: async () => ({ closeAction: 'tray', trayHintShown: false }),
  setWinConfig: async (patch) => Object.assign({ closeAction: 'tray', trayHintShown: false }, patch || {}),
  log: () => {},
  openExternal: async () => false,
  onFlush: () => {}, onTrayAction: () => {}, onTrayTask: () => {}, onTrayToggleTask: () => {},
  updateTray: () => {},
  getAutoStart: async () => false, setAutoStart: async (v) => !!v, onAutoStartChanged: () => {},
  getGlobalShortcut: async () => ({ ok: true, accelerator: '', registered: false }),
  setGlobalShortcut: async () => ({ ok: false, error: '不支持' }),
  onShortcutFocusAdd: () => {},
  pickWorkspace: async () => [],
  statPaths: async (targets) => (Array.isArray(targets) ? targets : []).map((p) => ({
    path: p, kind: 'file', name: String(p).split(/[\\/]/).filter(Boolean).pop() || String(p), exists: true,
  })),
  pathForFile: () => '',
  openPath: async () => ({ ok: false }),
  setPin: async () => false,
};

const TS = window.TodoSchedule;
if (!TS) throw new Error('TodoSchedule 未加载：请确认 schedule.js 在 app.js 之前引入');

/* ============================ 基础工具 ============================ */
const $ = (id) => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad2 = (n) => String(n).padStart(2, '0');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ico = (name, cls = 'ic ic-16') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const tickSVG = () => '<svg class="cb-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const dateStr = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const today = () => dateStr();
const shiftDate = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return dateStr(d); };
const longToday = () => { const d = new Date(); return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}`; };
const shortDate = (s) => { const p = String(s || '').split('-'); return `${Number(p[1])}月${Number(p[2])}日`; };
const dueLabel = (s) => {
  if (!s) return '';
  if (s === today()) return '今天';
  if (s === shiftDate(1)) return '明天';
  if (s === shiftDate(-1)) return '昨天';
  if (String(s).slice(0, 4) !== today().slice(0, 4)) return `${Number(String(s).slice(0, 4))}年${shortDate(s)}`;
  return shortDate(s);
};
const dueTimeStr = (t) => (t && t.dueTime ? ' ' + t.dueTime : '');
const dueStamp = (t) => TS.dueStamp(t);
const dueText = (t) => (t && t.dueDate ? dueLabel(t.dueDate) + dueTimeStr(t) : '');
const dueDisplayText = (t) => {
  if (!t || !t.dueDate) return '';
  const diff = dayDiff(t.dueDate);
  if (isOverdue(t) && diff < 0) return `已逾期 ${-diff} 天`;
  return dueLabel(t.dueDate) + (t.dueTime ? ' ' + t.dueTime : '');
};
const dueAriaText = (t) => {
  if (!t || !t.dueDate) return '';
  return dueText(t) + (isOverdue(t) ? '（已逾期）' : '');
};
const dayDiff = (s) => {
  if (!s) return NaN;
  const a = new Date(`${s}T00:00:00`).getTime();
  const b = new Date(`${today()}T00:00:00`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  return Math.round((a - b) / 86400000);
};
const isOverdue = (t) => !!(t && !t.completed && t.dueDate && Number.isFinite(dueStamp(t)) && dueStamp(t) < Date.now());
const sameDay = (ts, dayStr) => Number.isFinite(ts) && dateStr(new Date(ts)) === (dayStr || today());
const dtLabel = (iso) => {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return `${shortDate(dateStr(d))} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const basename = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';
const dirnameOf = (p) => {
  const s = String(p || '').replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  return i > 0 ? s.slice(0, i) : '';
};
const fileUrl = (p) => {
  const raw = String(p || '').trim();
  if (!raw) return '';
  const encode = (s) => s.replace(/[ #?%&]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  if (/^[\\/]{2}/.test(raw)) return 'file:' + encode(raw.replace(/\\/g, '/'));
  return 'file:///' + encode(raw.replace(/\//g, '\\').replace(/^\\+/, ''));
};
const mqReduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const reducedMotion = () => !!(mqReduce && mqReduce.matches);
const clampInt = (v, lo, hi, fallback) => {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};

/* ============================ 常量 ============================ */
const LIST_COLORS = ['#2563c9', '#6a4fc0', '#b8467e', '#c4314b', '#c1622a', '#237a55', '#00838f', '#5c6470'];
const LIST_COLOR_NAMES = ['蓝色', '紫色', '玫红', '红色', '橙色', '绿色', '青色', '灰色'];
const COLORS = LIST_COLORS;
const THEME_OPTIONS = [
  { id: 'paper', name: '暖纸', dark: false, swatch: '#F5F2EB' },
  { id: 'frost', name: '霜白', dark: false, swatch: '#F1F3F6' },
  { id: 'night', name: '墨夜', dark: true, swatch: '#1E1D1A' },
  { id: 'dusk', name: '黛夜', dark: true, swatch: '#1B1E24' },
];
const ACCENT_OPTIONS = [
  { id: 'blue', name: '墨蓝', light: '#2F5B8F', dark: '#93B9E6' },
  { id: 'green', name: '松绿', light: '#2A6550', dark: '#8FCBAD' },
  { id: 'red', name: '绛红', light: '#9B3A4C', dark: '#E69AA8' },
  { id: 'orange', name: '赭橙', light: '#8A4C14', dark: '#E3AA6C' },
  { id: 'purple', name: '梅紫', light: '#6A4E93', dark: '#C3A9E8' },
];
const LEGACY_THEME_MAP = {
  blue: { theme: 'paper', accent: 'blue' },
  purple: { theme: 'paper', accent: 'purple' },
  green: { theme: 'paper', accent: 'green' },
  peach: { theme: 'paper', accent: 'orange' },
  pink: { theme: 'paper', accent: 'red' },
  dark: { theme: 'night', accent: 'blue' },
};
const SMART = [
  { id: 'upcoming', label: '即将到期', icon: 'clock' },
  { id: 'important', label: '重要', icon: 'star' },
  { id: 'planned', label: '已计划', icon: 'calendar' },
  { id: 'todaydone', label: '今日完成', icon: 'check-circle' },
];
const UPCOMING_UNITS = [
  { id: 'hour', label: '小时', ms: 3600000, minutes: 60 },
  { id: 'day', label: '天', ms: 86400000, minutes: 1440 },
  { id: 'week', label: '周', ms: 604800000, minutes: 10080 },
];
const unitMs = (id) => (UPCOMING_UNITS.find((u) => u.id === id) || UPCOMING_UNITS[1]).ms;
const unitLabel = (id) => (UPCOMING_UNITS.find((u) => u.id === id) || UPCOMING_UNITS[1]).label;
const REMIND_EDITOR_UNITS = [
  { id: 'minute', label: '分钟', minutes: 1 },
  { id: 'hour', label: '小时', minutes: 60 },
  { id: 'day', label: '天', minutes: 1440 },
  { id: 'week', label: '周', minutes: 10080 },
];
const unitMinutes = (id) => (REMIND_EDITOR_UNITS.find((u) => u.id === id) || { minutes: 60 }).minutes;
const TRAY_SOURCES = [
  { id: 'upcoming', label: '即将到期' },
  { id: 'important', label: '重要' },
  { id: 'planned', label: '已计划' },
  { id: 'todaydone', label: '今日完成' },
];
const UI_REPEATS = [
  { id: 'none', label: '不重复' },
  { id: 'daily', label: '每天' },
  { id: 'weekly', label: '每周' },
  { id: 'monthly', label: '每月' },
];
const SORTS = [
  ['manual', '我的顺序'],
  ['importance', '重要性'],
  ['due', '截止日期'],
  ['alpha', '按字母顺序'],
  ['created', '创建日期'],
];
const BUCKETS = [
  { id: 'overdue', label: '已逾期', danger: true },
  { id: 'today', label: '今天' },
  { id: 'tomorrow', label: '明天' },
  { id: 'week', label: '7 天内' },
  { id: 'later', label: '更晚' },
  { id: 'remind', label: '仅设提醒' },
  { id: 'none', label: '无日期' },
];
const REMIND_PRESETS = [
  { min: 0, label: '截止时' },
  { min: 60, label: '提前 1 小时' },
  { min: 1440, label: '提前 1 天' },
  { min: 10080, label: '提前 1 周' },
];
const QUICK_DATES = [
  ['today', '今天'],
  ['tomorrow', '明天'],
  ['weekend', '本周末'],
  ['nextweek', '下周一'],
];
function quickDateValue(kind) {
  const w = new Date().getDay();
  if (kind === 'today') return today();
  if (kind === 'tomorrow') return shiftDate(1);
  if (kind === 'weekend') return shiftDate((6 - w + 7) % 7);
  return shiftDate(((1 - w + 7) % 7) || 7);
}
function repeatLabelOf(id, rule) {
  if (typeof TS.repeatLabel === 'function') return TS.repeatLabel(id, rule);
  const r = UI_REPEATS.find((x) => x.id === id);
  return r ? r.label : '不重复';
}

/* ============================ 状态 ============================ */
let state = null;
let view = 'upcoming';
let searchText = '';
let selectedId = null;
let detailEditor = null;
let dueView = null;
let dueCalOpen = false;
let addOptsView = null;
let addOptsCalOpen = false;
let miniView = null;
let miniCalOpen = false;
let completedOpen = false;
let addOpts = emptyAddOpts();
let miniAddOpts = emptyAddOpts();
let listEditor = null;
let saveTimer = null;
let saveQueued = false;
let saving = false;
let saveFailed = null;
let retryTimer = null;
let savePaused = false;
let toastTimer = null;
let toastActionFn = null;
let modalOkFn = null;
let modalOpener = null;
let modalBlocking = false;
let settingsOpener = null;
let settingsTab = 'appearance';
let dragId = null;
let dragStep = null;
let listDragId = null;
let stepPlaceholder = null;
let expandedSteps = new Set();
let miniMode = false;
let miniDetail = false;
let miniStepsCollapsed = new Set();
let miniListStepsOpen = new Set();
let miniCompletedOpen = false;
let animateListOnce = false;
let pinned = false;
let appElevated = false;
let autoStartState = false;
let appInfo = null;
let winConfig = { closeAction: 'tray', trayHintShown: false };
let corruptBackupPath = '';
let lastTrayJSON = '';
let ctxTaskId = null;
let ctxSub = null;
let ctxXY = { x: 0, y: 0 };
let menuDesired = { x: 0, y: 0, anchor: null };
let neuMenuEl = null;
let neuMenuSel = null;
let inlineEditCancel = null;
let searchTimer = null;
let timeSigCache = '';
let lastDay = '';
let remindCalOpen = false;
let remindCalView = null;
let remindDraft = { taskId: null, date: null, h: null, m: null };
let addRemindCalOpen = false;
let addRemindView = null;
let addRemind = { date: null, h: null, m: null };

function emptyAddOpts() {
  return { due: null, dueTime: null, allDay: false, remindOffsetMin: null, remindAt: null, repeat: 'none' };
}
function resetAddOpts() { addOpts = emptyAddOpts(); addOptsView = null; addOptsCalOpen = false; }
function resetMiniAddOpts() { miniAddOpts = emptyAddOpts(); miniView = null; miniCalOpen = false; }

const DEFAULT_SETTINGS = {
  theme: 'paper', accent: 'blue', themeMode: 'fixed', fontScale: 'md',
  collapsed: false, sort: 'manual', showCompleted: true, miniMode: false,
  upcoming: { n: 3, unit: 'day' }, trayList: 'upcoming',
  defaultDueTime: '17:00', defaultRemind: { n: 1, unit: 'day' },
  autoRemindOnDue: false, autoCompleteOnSteps: false,
};

function defaultState() {
  const now = Date.now();
  return {
    version: 1,
    settings: deepClone(DEFAULT_SETTINGS),
    lists: [{ id: 'inbox', name: '任务', color: LIST_COLORS[0], builtin: true }],
    tasks: [
      mkTask('欢迎使用 To Do 本地版', { note: '这是一个完全离线的单机版任务管理器。所有数据只保存在本机，不会连接网络、邮箱或任何外部服务。', dueDate: shiftDate(1), order: 0, createdAt: now }),
      mkTask('点击左侧圆圈即可完成任务', { dueDate: shiftDate(2), order: 1, createdAt: now + 1 }),
      mkTask('点击任务可添加步骤、提醒、截止日期和备注', { order: 2, createdAt: now + 2 }),
      mkTask('今天已完成的示例任务', { completed: true, completedAt: now - 3600000, order: 3, createdAt: now - 7200000 }),
    ],
  };
}
function deepClone(o) { return JSON.parse(JSON.stringify(o)); }

function mkTask(title, extra = {}) {
  const out = Object.assign({
    id: uid(), title, listId: 'inbox', completed: false, completedAt: null,
    important: false, dueDate: null, dueTime: null,
    remindAt: null, reminded: false, remindOffsetMin: null,
    repeat: 'none', repeatRule: null, repeatAnchorDay: null, repeatFrom: null,
    note: '', steps: [], workspace: [],
    createdAt: Date.now(), updatedAt: Date.now(), order: Date.now(),
  }, extra);
  out.repeat = TS.normalizeRepeatValue(out.repeat);
  if (out.repeat === 'none') {
    out.repeatAnchorDay = null;
    out.repeatRule = null;
  } else {
    if (out.repeat === 'custom') out.repeatRule = TS.normalizeRepeatRule(out.repeatRule);
    else out.repeatRule = null;
    if (out.dueDate && !(Number.isInteger(out.repeatAnchorDay) && out.repeatAnchorDay >= 1 && out.repeatAnchorDay <= 31)) {
      const d = Number(String(out.dueDate).slice(8, 10));
      out.repeatAnchorDay = d >= 1 && d <= 31 ? d : null;
    }
  }
  if (!out.dueDate) out.dueTime = null;
  if (out.dueDate && out.dueTime && !TS.isValidTimeStr(out.dueTime)) out.dueTime = null;
  return out;
}

/* ============================ 数据净化 / 迁移 ============================ */
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
function cleanId(v) { return typeof v === 'string' && ID_RE.test(v) ? v : null; }
function cleanTitle(v, max = 300, fallback = '未命名任务') {
  const s = typeof v === 'string' ? v : (v == null ? '' : String(v));
  const cut = s.slice(0, max);
  return cut.trim() ? cut : fallback;
}
function cleanIso(v) {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const d = new Date(v);
  const ms = d.getTime();
  return Number.isFinite(ms) ? d.toISOString() : null;
}
function cleanFiniteNumber(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
function normalizeWorkspace(t) {
  const raw = Array.isArray(t.workspace) ? t.workspace.slice() : [];
  if (t.folder) raw.push({ path: t.folder, kind: 'dir' });
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const p = typeof item === 'string' ? item : (item && item.path);
    const path = String(p == null ? '' : p).trim();
    if (!path) continue;
    const key = path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path: path.slice(0, 4096), kind: item && item.kind === 'dir' ? 'dir' : 'file' });
  }
  return out;
}
const wsItems = (t) => (t && Array.isArray(t.workspace) ? t.workspace : []).filter((w) => w && w.path);
const wsKind = (w) => (w && w.kind === 'dir' ? 'dir' : 'file');

function strictBool(v, fallback) { return typeof v === 'boolean' ? v : fallback; }
function normalizeSettings(raw) {
  const rs = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const st = deepClone(DEFAULT_SETTINGS);
  let theme = typeof rs.theme === 'string' ? rs.theme : null;
  let accent = typeof rs.accent === 'string' ? rs.accent : null;
  if (theme && LEGACY_THEME_MAP[theme]) {
    const legacy = LEGACY_THEME_MAP[theme];
    theme = legacy.theme;
    if (!accent) accent = legacy.accent;
  }
  if (!THEME_OPTIONS.some((t) => t.id === theme)) theme = 'paper';
  if (!ACCENT_OPTIONS.some((a) => a.id === accent)) accent = 'blue';
  st.theme = theme;
  st.accent = accent;
  st.themeMode = rs.themeMode === 'system' ? 'system' : 'fixed';
  st.fontScale = ['sm', 'md', 'lg'].includes(rs.fontScale) ? rs.fontScale : 'md';
  st.collapsed = strictBool(rs.collapsed, false);
  st.sort = ['manual', 'created', 'alpha', 'importance', 'due'].includes(rs.sort) ? rs.sort : 'manual';
  st.showCompleted = strictBool(rs.showCompleted, true);
  st.miniMode = strictBool(rs.miniMode, false);
  st.autoRemindOnDue = strictBool(rs.autoRemindOnDue, false);
  st.autoCompleteOnSteps = strictBool(rs.autoCompleteOnSteps, false);
  const up = rs.upcoming && typeof rs.upcoming === 'object' ? rs.upcoming : {};
  let un = Number(up.n);
  if (!Number.isFinite(un) || un < 1) un = 3;
  un = Math.min(999, Math.floor(un));
  st.upcoming = { n: un, unit: UPCOMING_UNITS.some((u) => u.id === up.unit) ? up.unit : 'day' };
  st.trayList = TRAY_SOURCES.some((x) => x.id === rs.trayList) ? rs.trayList : 'upcoming';
  st.defaultDueTime = TS.isValidTimeStr(rs.defaultDueTime) ? rs.defaultDueTime : '17:00';
  const dr = rs.defaultRemind && typeof rs.defaultRemind === 'object' ? rs.defaultRemind : {};
  let dn = Number(dr.n);
  if (!Number.isFinite(dn) || dn < 1) dn = 1;
  dn = Math.min(999, Math.floor(dn));
  st.defaultRemind = { n: dn, unit: UPCOMING_UNITS.some((u) => u.id === dr.unit) ? dr.unit : 'day' };
  return st;
}

function normalize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.tasks)) return null;
  const settings = normalizeSettings(raw.settings);
  const rawLists = Array.isArray(raw.lists) ? raw.lists : [];
  const lists = [];
  const listIds = new Set();
  for (const rl of rawLists) {
    if (!rl || typeof rl !== 'object') continue;
    let id = cleanId(rl.id);
    if (!id || listIds.has(id)) {
      do { id = 'l_' + uid(); } while (listIds.has(id));
    }
    listIds.add(id);
    const name = String(rl.name == null ? '' : rl.name).trim().slice(0, 40) || '未命名列表';
    const color = HEX_RE.test(String(rl.color || '')) ? String(rl.color) : LIST_COLORS[lists.length % LIST_COLORS.length];
    lists.push({ id, name, color, builtin: !!rl.builtin });
  }
  if (!lists.length) lists.push({ id: 'inbox', name: '任务', color: LIST_COLORS[0], builtin: true });
  const inbox = lists.find((l) => l.id === 'inbox');
  const fallbackListId = inbox ? inbox.id : lists[0].id;

  const taskIds = new Set();
  const tasks = [];
  let baseOrder = 0;
  for (const rt of raw.tasks) {
    if (!rt || typeof rt !== 'object') { baseOrder++; continue; }
    let id = cleanId(rt.id);
    if (!id || taskIds.has(id)) {
      do { id = uid() + (taskIds.has(uid()) ? '' : ''); } while (taskIds.has(id));
    }
    taskIds.add(id);
    const title = cleanTitle(rt.title);
    let listId = cleanId(rt.listId);
    if (!listId || !listIds.has(listId)) listId = fallbackListId;
    const dueDate = TS.isValidDateStr(rt.dueDate) ? rt.dueDate : null;
    const dueTime = dueDate && TS.isValidTimeStr(rt.dueTime) ? rt.dueTime : null;
    const remindAt = cleanIso(rt.remindAt);
    let remindOffsetMin = null;
    if (dueDate) {
      if (typeof rt.remindOffsetMin === 'number' && Number.isFinite(rt.remindOffsetMin) && rt.remindOffsetMin >= 0) {
        remindOffsetMin = Math.round(rt.remindOffsetMin);
      } else if (remindAt) {
        const derived = TS.deriveRemindOffset({ dueDate, dueTime, remindAt });
        if (typeof derived === 'number' && Number.isFinite(derived) && derived >= 0) remindOffsetMin = derived;
      }
    }
    const repeat = TS.normalizeRepeatValue(rt.repeat);
    let repeatAnchorDay = null;
    if (repeat !== 'none' && dueDate) {
      const d = Number(String(dueDate).slice(8, 10));
      if (Number.isInteger(rt.repeatAnchorDay) && rt.repeatAnchorDay >= 1 && rt.repeatAnchorDay <= 31) repeatAnchorDay = rt.repeatAnchorDay;
      else repeatAnchorDay = d >= 1 && d <= 31 ? d : null;
    }
    const repeatRule = repeat === 'custom' ? TS.normalizeRepeatRule(rt.repeatRule) : null;
    const repeatFrom = cleanId(rt.repeatFrom);
    const steps = [];
    const stepIds = new Set();
    if (Array.isArray(rt.steps)) {
      for (const rs of rt.steps) {
        if (!rs || typeof rs !== 'object') continue;
        let sid = cleanId(rs.id);
        if (!sid || stepIds.has(sid)) {
          do { sid = uid(); } while (stepIds.has(sid));
        }
        stepIds.add(sid);
        steps.push({ id: sid, title: cleanTitle(rs.title, 200, '步骤'), done: strictBool(rs.done, false) });
      }
    }
    const workspace = normalizeWorkspace(rt);
    const completed = strictBool(rt.completed, false);
    let completedAt = typeof rt.completedAt === 'number' && Number.isFinite(rt.completedAt) ? rt.completedAt : null;
    if (completed && completedAt === null) completedAt = null;
    const order = typeof rt.order === 'number' && Number.isFinite(rt.order) ? rt.order : baseOrder;
    baseOrder++;
    const createdAt = typeof rt.createdAt === 'number' && Number.isFinite(rt.createdAt) ? rt.createdAt : Date.now();
    const updatedAt = typeof rt.updatedAt === 'number' && Number.isFinite(rt.updatedAt) ? rt.updatedAt : createdAt;
    const note = typeof rt.note === 'string' ? rt.note.slice(0, 20000) : '';
    const t = mkTask(title, {
      id, listId, completed, completedAt, important: strictBool(rt.important, false),
      dueDate, dueTime, remindAt, reminded: strictBool(rt.reminded, false), remindOffsetMin,
      repeat, repeatRule, repeatAnchorDay, repeatFrom, note, steps, workspace,
      createdAt, updatedAt, order,
    });
    t.id = id;
    tasks.push(t);
  }
  return { version: 1, settings, lists, tasks };
}

/* ============================ 主题 / 侧栏折叠 ============================ */
function effectiveThemeOption() {
  const id = state && state.settings ? state.settings.theme : 'paper';
  return THEME_OPTIONS.find((t) => t.id === id) || THEME_OPTIONS[0];
}
function applyTheme() {
  const html = document.documentElement;
  const th = effectiveThemeOption();
  const accentId = state && state.settings ? state.settings.accent : 'blue';
  const acc = ACCENT_OPTIONS.find((a) => a.id === accentId) || ACCENT_OPTIONS[0];
  html.dataset.theme = th.id;
  html.dataset.accent = acc.id;
  html.dataset.mode = th.dark ? 'dark' : 'light';
  html.dataset.font = (state && state.settings && state.settings.fontScale) || 'md';
}
function syncCollapsed() {
  const collapsed = !!(state && state.settings && state.settings.collapsed);
  const shell = $('appShell');
  if (shell) shell.classList.toggle('collapsed', collapsed);
  const btn = $('btnSidebar');
  if (btn) {
    btn.title = collapsed ? '展开侧边栏' : '折叠侧边栏';
    btn.setAttribute('aria-expanded', String(!collapsed));
    btn.setAttribute('aria-label', collapsed ? '展开侧边栏' : '折叠侧边栏');
  }
}
function expandSidebar() {
  if (!state || !state.settings.collapsed) return;
  state.settings.collapsed = false;
  syncCollapsed();
  persist();
}
function toggleSidebar() {
  if (!state) return;
  state.settings.collapsed = !state.settings.collapsed;
  syncCollapsed();
  persist();
}

/* ============================ 持久化 / 数据安全 ============================ */
function stateForSave() {
  const data = Object.assign({}, state);
  for (const k of Object.keys(data)) if (k.indexOf('__') === 0) delete data[k];
  return data;
}
function normalizeSaveResult(res) {
  if (res === false) return { ok: false, error: '保存失败' };
  if (res && typeof res === 'object' && res.ok === false) return { ok: false, error: res.error || '保存失败' };
  return { ok: true };
}
function persist() {
  if (!state) return;
  try { pushTray(); } catch (_) { /* 忽略 */ }
  if (savePaused) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { doSave(); }, 140);
}
async function doSave() {
  if (!state || savePaused) return;
  if (saving) { saveQueued = true; return; }
  saving = true;
  saveQueued = false;
  let res;
  try { res = await API.save(stateForSave()); }
  catch (err) { res = { ok: false, error: (err && err.message) || String(err) }; }
  const norm = normalizeSaveResult(res);
  saving = false;
  if (norm.ok) {
    const had = !!saveFailed;
    saveFailed = null;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    renderSaveBanner();
    if (had) showToast('已恢复保存');
    try { pushTray(); } catch (_) { /* 忽略 */ }
  } else {
    saveFailed = { error: norm.error || '保存失败', at: Date.now() };
    renderSaveBanner();
    scheduleSaveRetry();
  }
  if (saveQueued) { saveQueued = false; doSave(); }
}
function scheduleSaveRetry() {
  if (retryTimer || savePaused) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (saveFailed) doSave();
  }, 10000);
}
function retrySaveNow() {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  doSave();
}
function flushSaveSync() {
  if (!state || savePaused) return;
  clearTimeout(saveTimer);
  let res;
  try { res = API.saveSync(stateForSave()); }
  catch (err) { res = { ok: false, error: (err && err.message) || String(err) }; }
  const norm = normalizeSaveResult(res);
  if (!norm.ok) {
    saveFailed = { error: norm.error || '保存失败', at: Date.now() };
    renderSaveBanner();
    scheduleSaveRetry();
  }
}
function renderSaveBanner() {
  const el = $('saveBanner');
  if (!el) return;
  if (!saveFailed) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = `${ico('alert', 'ic ic-16')}<span class="save-banner-text">保存失败：${esc(saveFailed.error)}（每 10 秒自动重试）</span><button type="button" class="link-btn is-accent" data-act="save-retry">立即重试</button>`;
}

/* ============================ 配置 / 系统集成数据 ============================ */
async function loadWinConfig() {
  try {
    if (typeof API.getWinConfig === 'function') {
      const cfg = await API.getWinConfig();
      if (cfg && typeof cfg === 'object') winConfig = Object.assign({}, winConfig, cfg);
    }
  } catch (_) { /* 忽略 */ }
  if (winConfig.closeAction !== 'tray' && winConfig.closeAction !== 'quit') winConfig.closeAction = 'tray';
}
async function updateWinConfig(patch) {
  winConfig = Object.assign({}, winConfig, patch || {});
  try {
    if (typeof API.setWinConfig === 'function') {
      const res = await API.setWinConfig(patch);
      if (res && typeof res === 'object') winConfig = Object.assign({}, winConfig, res);
    }
  } catch (_) { /* 忽略 */ }
}
async function refreshAutoStart() {
  try { autoStartState = Boolean(await API.getAutoStart()); } catch (_) { autoStartState = false; }
}

/* ============================ 数据访问 / 视图 ============================ */
const getList = (id) => (state ? state.lists.find((l) => l.id === id) : null);
const getTask = (id) => (state ? state.tasks.find((t) => t.id === id) : null);
const isSearching = () => searchText.trim().length > 0;
const listIdOfView = () => (view.startsWith('list:') ? view.slice(5) : null);
function defaultListId() {
  if (!state || !Array.isArray(state.lists) || !state.lists.length) return 'inbox';
  const inbox = state.lists.find((l) => l.id === 'inbox');
  return inbox ? inbox.id : state.lists[0].id;
}
function matchTask(t, q) {
  const ql = String(q || '').toLowerCase();
  if (!ql) return true;
  const text = [t.title, t.note, ...((t.steps || []).map((s) => s.title))].join(' ').toLowerCase();
  return text.includes(ql);
}
function upcomingWindowMs() {
  const u = (state && state.settings && state.settings.upcoming) || { n: 3, unit: 'day' };
  return Math.max(1, Number(u.n) || 1) * unitMs(u.unit);
}
function matchesUpcoming(t) {
  if (!t) return false;
  const ts = dueStamp(t);
  if (Number.isFinite(ts)) return ts <= Date.now() + upcomingWindowMs();
  if (t.remindAt) {
    const r = new Date(t.remindAt).getTime();
    return Number.isFinite(r) && r <= Date.now() + upcomingWindowMs();
  }
  return false;
}
const isUpcoming = (t) => !!(t && !t.completed && matchesUpcoming(t));

function currentTasks() {
  if (!state) return [];
  if (isSearching()) {
    const q = searchText.trim().toLowerCase();
    return state.tasks.filter((t) => matchTask(t, q));
  }
  if (view === 'upcoming') return state.tasks.filter(matchesUpcoming);
  if (view === 'important') return state.tasks.filter((t) => t.important);
  if (view === 'planned') return state.tasks.filter((t) => !!(t.dueDate || t.remindAt));
  if (view === 'todaydone') return state.tasks.filter((t) => t.completed && sameDay(t.completedAt));
  const lid = listIdOfView();
  return state.tasks.filter((t) => t.listId === lid);
}
function smartCount(id) {
  if (!state) return 0;
  if (id === 'upcoming') return state.tasks.filter(isUpcoming).length;
  if (id === 'important') return state.tasks.filter((t) => !t.completed && t.important).length;
  if (id === 'planned') return state.tasks.filter((t) => !t.completed && (!!(t.dueDate || t.remindAt))).length;
  if (id === 'todaydone') return state.tasks.filter((t) => t.completed && sameDay(t.completedAt)).length;
  return 0;
}
function sortTasks(arr) {
  const mode = (state && state.settings && state.settings.sort) || 'manual';
  const cmp = {
    manual: (a, b) => (a.order || 0) - (b.order || 0),
    created: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
    alpha: (a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN'),
    importance: (a, b) => (b.important ? 1 : 0) - (a.important ? 1 : 0) || (a.order || 0) - (b.order || 0),
    due: (a, b) => {
      const ka = Number.isFinite(dueStamp(a)) ? dueStamp(a) : Infinity;
      const kb = Number.isFinite(dueStamp(b)) ? dueStamp(b) : Infinity;
      return ka - kb || (a.order || 0) - (b.order || 0);
    },
  }[mode] || ((a, b) => (a.order || 0) - (b.order || 0));
  return arr.slice().sort(cmp);
}
function isGroupedView() {
  return !isSearching() && (view === 'upcoming' || view === 'planned' || view === 'important');
}
function sortForView(arr) {
  if (isGroupedView() && (state.settings.sort === 'manual' || state.settings.sort === 'due')) {
    return arr.slice().sort((a, b) => {
      const ka = Number.isFinite(dueStamp(a)) ? dueStamp(a) : Infinity;
      const kb = Number.isFinite(dueStamp(b)) ? dueStamp(b) : Infinity;
      return ka - kb || (a.order || 0) - (b.order || 0);
    });
  }
  return sortTasks(arr);
}
function bucketOf(t) {
  if (!t || !t.dueDate) return t && t.remindAt ? 'remind' : 'none';
  const n = dayDiff(t.dueDate);
  if (!Number.isFinite(n)) return 'none';
  if (n < 0) return 'overdue';
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n <= 7) return 'week';
  return 'later';
}
function trayImportantTasks() {
  const src = (state && state.settings && state.settings.trayList) || 'upcoming';
  let arr;
  if (src === 'planned') arr = state.tasks.filter((t) => !t.completed && !!(t.dueDate || t.remindAt));
  else if (src === 'todaydone') arr = state.tasks.filter((t) => t.completed && sameDay(t.completedAt));
  else if (src === 'important') arr = state.tasks.filter((t) => !t.completed && t.important);
  else arr = state.tasks.filter(isUpcoming);
  const key = (t) => (Number.isFinite(dueStamp(t)) ? dueStamp(t) : (t.completedAt || t.createdAt || 0));
  arr = arr.slice().sort((a, b) => key(a) - key(b));
  const label = (TRAY_SOURCES.find((x) => x.id === src) || TRAY_SOURCES[0]).label;
  return { view: src, label, total: arr.length, tasks: arr.slice(0, 5).map((t) => ({ id: t.id, title: t.title, completed: !!t.completed })) };
}
function pushTray() {
  if (!state) return;
  const payload = trayImportantTasks();
  const json = JSON.stringify(payload);
  if (json === lastTrayJSON) return;
  lastTrayJSON = json;
  try { if (typeof API.updateTray === 'function') API.updateTray(payload); } catch (_) { /* 忽略 */ }
}

/* ============================ 提醒模型辅助 ============================ */
function defDueTime() {
  return (state && state.settings && state.settings.defaultDueTime) || '17:00';
}
function defaultDueTimeFor(date) {
  const def = defDueTime();
  if (!TS.isValidTimeStr(def)) return date === today() ? null : '17:00';
  if (date !== today()) return def;
  const parts = def.split(':');
  const cutoff = new Date();
  cutoff.setHours(Number(parts[0]), Number(parts[1]), 0, 0);
  return Date.now() >= cutoff.getTime() ? null : def;
}
function offsetParts(min) {
  const v = Math.max(0, Math.round(Number(min) || 0));
  if (v > 0 && v % 10080 === 0) return { n: v / 10080, unit: 'week' };
  if (v > 0 && v % 1440 === 0) return { n: v / 1440, unit: 'day' };
  if (v > 0 && v % 60 === 0) return { n: v / 60, unit: 'hour' };
  return { n: v || 1, unit: 'minute' };
}
function formatOffsetLabel(min) {
  if (min === 0) return '截止时';
  const p = offsetParts(min);
  const u = p.unit === 'week' ? '周' : p.unit === 'day' ? '天' : p.unit === 'hour' ? '小时' : '分钟';
  return `提前 ${p.n} ${u}`;
}
function setTaskReminderOffset(t, offsetMin) {
  if (offsetMin == null || !t.dueDate) {
    t.remindAt = null;
    t.remindOffsetMin = null;
    t.reminded = false;
    t.updatedAt = Date.now();
    return;
  }
  const off = Math.max(0, Math.round(Number(offsetMin) || 0));
  t.remindOffsetMin = off;
  t.reminded = false;
  t.updatedAt = Date.now();
  const due = dueStamp(t);
  t.remindAt = Number.isFinite(due) ? TS.safeRemindAt(due, off, Date.now()) : null;
}
function clearTaskReminder(t) {
  t.remindAt = null;
  t.remindOffsetMin = null;
  t.reminded = false;
  t.updatedAt = Date.now();
}
function setTaskReminderAbsolute(t, iso) {
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms <= Date.now()) return false;
  t.remindAt = new Date(ms).toISOString();
  t.remindOffsetMin = null;
  t.reminded = false;
  t.updatedAt = Date.now();
  return true;
}
function syncRemindDraftFromTask(t) {
  if (t.remindAt) {
    const d = new Date(t.remindAt);
    if (Number.isFinite(d.getTime())) {
      remindDraft = { taskId: t.id, date: dateStr(d), h: pad2(d.getHours()), m: pad2(d.getMinutes()) };
      return;
    }
  }
  remindDraft = { taskId: t.id, date: null, h: null, m: null };
}
function ensureRemindDraft(t) {
  if (remindDraft.taskId !== t.id) {
    syncRemindDraftFromTask(t);
    remindCalOpen = false;
    remindCalView = null;
  }
  return remindDraft;
}
function suggestRemindTime(date) {
  if (date && date > today()) return { h: '09', m: '00' };
  const d = new Date(Date.now() + 3600000);
  if (date === today() && dateStr(d) !== date) return { h: '23', m: '55' };
  return { h: pad2(d.getHours()), m: pad2(d.getMinutes()) };
}
function ensureRemindCalView(selDate) {
  if (remindCalView) return;
  const base = selDate && TS.isValidDateStr(selDate) ? selDate : today();
  remindCalView = { y: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) - 1 };
}

/* ============================ 渲染：侧栏 / 页头 / 添加栏预览 ============================ */
function pageMeta() {
  if (isSearching()) {
    return { title: '搜索结果', sub: `“${searchText.trim()}” · 共 ${currentTasks().length} 项`, icon: 'search', color: '' };
  }
  if (view === 'upcoming') {
    const u = state.settings.upcoming || { n: 3, unit: 'day' };
    return { title: '即将到期', sub: `含已逾期 · 未来 ${u.n} ${unitLabel(u.unit)}内到期 · ${longToday()}`, icon: 'clock', color: '' };
  }
  if (view === 'important') return { title: '重要', sub: `标记为重要的任务 · ${longToday()}`, icon: 'star', color: '' };
  if (view === 'planned') return { title: '已计划', sub: `设置了截止日期或提醒的任务 · ${longToday()}`, icon: 'calendar', color: '' };
  if (view === 'todaydone') return { title: '今日完成', sub: '今天完成的任务 · 隔日自动刷新', icon: 'check-circle', color: '' };
  const l = getList(listIdOfView());
  return {
    title: l ? l.name : '任务',
    sub: `${currentTasks().filter((t) => !t.completed).length} 项待办`,
    icon: null,
    color: l ? l.color : LIST_COLORS[0],
  };
}
function renderSidebar() {
  if (!state) return;
  const active = isSearching() ? '' : view;
  $('smartNav').innerHTML = SMART.map((s) => {
    const n = smartCount(s.id);
    const on = active === s.id;
    return `<button type="button" class="nav-item ${on ? 'active is-active' : ''}" data-act="view" data-view="${s.id}" ${on ? 'aria-current="page"' : ''} title="${esc(s.label)}">
      <span class="nav-icon">${ico(s.icon, 'ic ic-18')}</span>
      <span class="nav-label">${esc(s.label)}</span><span class="nav-count">${n || ''}</span></button>`;
  }).join('');
  $('listsNav').innerHTML = state.lists.map((l) => {
    const n = state.tasks.filter((t) => !t.completed && t.listId === l.id).length;
    const on = active === 'list:' + l.id;
    return `<button type="button" class="nav-item list-item ${on ? 'active is-active' : ''}" data-act="view" data-view="list:${esc(l.id)}" data-list="${esc(l.id)}" draggable="true" ${on ? 'aria-current="page"' : ''} title="${esc(l.name)}（双击编辑，可拖动排序）">
      <span class="list-dot dot" style="background:${esc(l.color)}" aria-hidden="true"></span>
      <span class="nav-label list-name">${esc(l.name)}</span><span class="list-count">${n || ''}</span></button>`;
  }).join('');
  syncCollapsed();
}
function renderHeader() {
  if (!state) return;
  const m = pageMeta();
  $('pageTitle').textContent = m.title;
  $('pageDate').textContent = m.sub;
  const iconEl = $('pageIcon');
  if (iconEl) {
    iconEl.innerHTML = m.icon
      ? ico(m.icon, 'ic ic-26')
      : `<span class="list-dot" style="background:${esc(m.color || LIST_COLORS[0])};width:12px;height:12px;margin:0;display:inline-block"></span>`;
    iconEl.style.color = m.icon ? '' : esc(m.color || LIST_COLORS[0]);
  }
  document.title = `${m.title} · To Do 本地版`;
}
function syncAddToolStates() {
  const box = $('addOptions');
  const remOn = addOpts.due ? addOpts.remindOffsetMin != null : !!addOpts.remindAt;
  const states = { due: !!addOpts.due, remind: remOn, repeat: addOpts.repeat !== 'none' };
  document.querySelectorAll('.add-tool').forEach((b) => {
    const k = b.dataset.add;
    const on = !!states[k];
    b.classList.toggle('on', on);
    b.classList.toggle('is-on', on);
    const open = !!(box && !box.classList.contains('hidden') && box.dataset.kind === k);
    b.setAttribute('aria-expanded', String(open));
  });
}
function addEffectiveRemindAt() {
  if (addOpts.due) {
    if (addOpts.remindOffsetMin != null) {
      const due = TS.dueStamp({ dueDate: addOpts.due, dueTime: addOpts.dueTime });
      if (!Number.isFinite(due)) return null;
      return TS.safeRemindAt(due, addOpts.remindOffsetMin, Date.now());
    }
    return addOpts.remindAt && new Date(addOpts.remindAt).getTime() > Date.now() ? addOpts.remindAt : null;
  }
  return addOpts.remindAt && new Date(addOpts.remindAt).getTime() > Date.now() ? addOpts.remindAt : null;
}
function renderAddPreview() {
  if (!state) return;
  const input = $('addInput');
  if (input) {
    const lid = listIdOfView();
    if (lid) input.placeholder = '添加任务';
    else {
      const l = getList(defaultListId());
      input.placeholder = l ? `添加到「${l.name}」` : '添加任务';
    }
  }
  const box = $('addPreview');
  if (!box) return;
  const pills = [];
  if (addOpts.due) {
    const timePart = addOpts.dueTime ? ` ${addOpts.dueTime}` : ' 全天';
    pills.push(`<span class="parse-chip add-pill">${ico('calendar', 'ic ic-12')}<span>截止 ${esc(dueLabel(addOpts.due) + timePart)}</span><button type="button" class="ib ib-sm pill-clear" data-act="add-clear" data-key="due" aria-label="清除截止日期" title="清除截止日期">${ico('close', 'ic ic-12')}</button></span>`);
  }
  const hasRemind = addOpts.due ? addOpts.remindOffsetMin != null : !!addOpts.remindAt;
  if (hasRemind) {
    let remLabel;
    if (addOpts.due && addOpts.remindOffsetMin != null) {
      const eff = addEffectiveRemindAt();
      remLabel = eff ? `提醒 ${dtLabel(eff)}` : `提醒 ${formatOffsetLabel(addOpts.remindOffsetMin)}（已过）`;
    } else if (addOpts.remindAt) remLabel = `提醒 ${dtLabel(addOpts.remindAt)}`;
    else remLabel = '提醒';
    pills.push(`<span class="parse-chip add-pill">${ico('bell', 'ic ic-12')}<span>${esc(remLabel)}</span><button type="button" class="ib ib-sm pill-clear" data-act="add-clear" data-key="remind" aria-label="清除提醒" title="清除提醒">${ico('close', 'ic ic-12')}</button></span>`);
  }
  if (addOpts.repeat !== 'none') {
    pills.push(`<span class="parse-chip add-pill">${ico('repeat', 'ic ic-12')}<span>重复 ${esc(repeatLabelOf(addOpts.repeat))}</span><button type="button" class="ib ib-sm pill-clear" data-act="add-clear" data-key="repeat" aria-label="清除重复" title="清除重复">${ico('close', 'ic ic-12')}</button></span>`);
  }
  box.innerHTML = pills.join('');
  box.classList.toggle('hidden', pills.length === 0);
  syncAddToolStates();
}

/* ============================ 渲染：任务行 ============================ */
function taskSubHTML(t) {
  const parts = [];
  const inListView = !isSearching() && view.startsWith('list:');
  const l = getList(t.listId);
  if (l && !inListView) {
    parts.push(`<span class="ts-part ts-list meta"><span class="list-dot" style="background:${esc(l.color)}"></span>${esc(l.name)}</span>`);
  }
  const steps = t.steps || [];
  if (steps.length) {
    const done = steps.filter((s) => s.done || t.completed).length;
    const open = expandedSteps.has(t.id);
    parts.push(`<button type="button" class="steps-toggle ts-part meta" data-act="expand-steps" data-id="${esc(t.id)}" aria-expanded="${open}" title="${open ? '收起步骤' : '展开步骤'}">${ico(open ? 'down' : 'right', 'ic ic-12')} 步骤 ${done}/${steps.length}</button>`);
  }
  if (t.repeat && t.repeat !== 'none') {
    parts.push(`<span class="ts-part meta">${ico('repeat', 'ic ic-12')} ${esc(repeatLabelOf(t.repeat, t.repeatRule))}</span>`);
  }
  if (t.remindAt) {
    parts.push(`<button type="button" class="ts-part ts-remind meta" data-act="edit-remind-inline" data-id="${esc(t.id)}" title="修改提醒">${ico('bell', 'ic ic-12')} ${esc(dtLabel(t.remindAt))}</button>`);
  }
  const ws = wsItems(t);
  if (ws.length) {
    const first = ws[0];
    parts.push(`<button type="button" class="ts-part ts-ws meta" data-act="ws-open-inline" data-id="${esc(t.id)}" title="打开工作区文件">${ico(wsKind(first) === 'dir' ? 'folder' : 'file', 'ic ic-12')} ${esc(basename(first.path))}${ws.length > 1 ? ` +${ws.length - 1}` : ''}</button>`);
  }
  if (!parts.length) return '';
  return `<div class="task-sub">${parts.join('')}</div>`;
}
function stepsBlockHTML(t) {
  if (!expandedSteps.has(t.id)) return '';
  const st = t.steps || [];
  const rows = st.map((s) => {
    const sd = !!(s.done || t.completed);
    return `<div class="task-step step ${sd ? 'done is-done' : ''}" draggable="${t.completed ? 'false' : 'true'}" data-act="step-edit" data-id="${esc(t.id)}" data-sid="${esc(s.id)}">
      <span class="step-grip" aria-hidden="true">${ico('grip', 'ic ic-12')}</span>
      <button type="button" class="checkbox cb-sm ${sd ? 'done' : ''}" data-act="step-toggle" data-id="${esc(t.id)}" data-sid="${esc(s.id)}" role="checkbox" aria-checked="${sd}" ${t.completed ? 'disabled' : ''} aria-label="${sd ? '标记步骤为未完成' : '标记步骤为已完成'}：${esc(s.title)}" title="完成步骤">${tickSVG()}</button>
      <span class="task-step-text step-title">${esc(s.title)}</span>
      <button type="button" class="step-del" data-act="step-del" data-id="${esc(t.id)}" data-sid="${esc(s.id)}" title="删除步骤" aria-label="删除步骤：${esc(s.title)}">${ico('close', 'ic ic-12')}</button>
    </div>`;
  }).join('');
  const add = t.completed ? '' : `<div class="task-step-add step-add" data-act="step-add" data-id="${esc(t.id)}">${ico('plus', 'ic ic-14')}<input class="task-step-input" data-id="${esc(t.id)}" type="text" placeholder="添加步骤，回车继续" aria-label="添加步骤" maxlength="200"></div>`;
  return `<div class="task-steps steps" data-id="${esc(t.id)}">${rows}${add}</div>`;
}
function taskHTML(t) {
  const overdue = isOverdue(t);
  const isToday = t.dueDate === today();
  const dueCls = ['due', 'ts-due'];
  if (overdue) dueCls.push('is-overdue', 'ts-overdue');
  if (isToday && !t.completed) dueCls.push('is-today');
  const dueBtn = t.dueDate
    ? `<button type="button" class="${dueCls.join(' ')}" data-act="edit-due-inline" data-id="${esc(t.id)}" title="修改截止日期" aria-label="截止日期：${esc(dueAriaText(t))}">${esc(dueDisplayText(t))}</button>`
    : '<span class="due-slot" aria-hidden="true" style="grid-column:3"></span>';
  const steps = t.steps || [];
  const selected = selectedId === t.id;
  return `<div class="task-item ${t.completed ? 'done is-done' : ''} ${selected ? 'selected is-selected' : ''}" data-id="${esc(t.id)}" data-act="select" draggable="true" role="listitem">
    <button type="button" class="checkbox ${t.completed ? 'done' : ''}" data-act="toggle" data-id="${esc(t.id)}" role="checkbox" aria-checked="${t.completed}" aria-label="${t.completed ? '标记为未完成' : '标记为已完成'}：${esc(t.title)}" title="${t.completed ? '标记为未完成' : '标记为已完成'}">${tickSVG()}</button>
    <div class="task-body">
      <div class="task-title" data-act="select">${esc(t.title)}</div>
      ${taskSubHTML(t)}
    </div>
    ${dueBtn}
    <button type="button" class="task-star ${t.important ? 'on is-on' : ''}" data-act="star" data-id="${esc(t.id)}" role="button" aria-pressed="${t.important}" aria-label="${t.important ? '取消重要标记' : '标记为重要'}：${esc(t.title)}" title="${t.important ? '取消重要' : '标记为重要'}">${ico(t.important ? 'star-fill' : 'star', 'ic ic-18')}</button>
    <span class="task-drag" aria-hidden="true">${ico('grip', 'ic ic-16')}</span>
    ${expandedSteps.has(t.id) && steps.length ? stepsBlockHTML(t) : (expandedSteps.has(t.id) ? stepsBlockHTML(t) : '')}
  </div>`;
}
function emptyStateHTML() {
  let m;
  if (isSearching()) m = { icon: 'search', title: '没有找到匹配的任务', desc: '尝试使用其他关键词，或检查任务标题、步骤和备注。', action: '清除搜索', act: 'clear-search', view: '' };
  else if (view === 'upcoming') m = { icon: 'clock', title: '近期没有到期任务', desc: '给任务加上截止日期后，会按设置的时间窗口自动出现在这里。', action: '查看全部任务', act: 'empty-view', view: 'list:' + defaultListId() };
  else if (view === 'important') m = { icon: 'star', title: '没有重要的任务', desc: '点击任务右侧的星标，即可将它标记为重要。', action: '查看即将到期', act: 'empty-view', view: 'upcoming' };
  else if (view === 'planned') m = { icon: 'calendar', title: '暂无计划', desc: '为任务设置截止日期或提醒后，会显示在这里。', action: '查看全部任务', act: 'empty-view', view: 'list:' + defaultListId() };
  else if (view === 'todaydone') m = { icon: 'check-circle', title: '今天还没有完成的任务', desc: '勾选完成的任务会在当天出现在这里，隔日自动清空。', action: '查看即将到期', act: 'empty-view', view: 'upcoming' };
  else m = { icon: 'check-circle', title: '这里还没有任务', desc: '在上方输入框中添加第一项任务。', action: '添加任务', act: 'focus-add', view: '' };
  return `<div class="empty-art">${ico(m.icon, 'ic ic-32')}</div><div class="empty-title">${esc(m.title)}</div><div class="empty-desc">${esc(m.desc)}</div><button type="button" class="btn ghost empty-action" data-act="${m.act}" ${m.view ? `data-view="${esc(m.view)}"` : ''}>${esc(m.action)}</button>`;
}
function renderCompletedSection(done) {
  const section = $('completedSection');
  const show = !!state.settings.showCompleted && done.length > 0;
  section.classList.toggle('hidden', !show);
  $('completedCount').textContent = done.length ? `(${done.length})` : '';
  const btn = $('btnCompletedToggle');
  if (btn) btn.setAttribute('aria-expanded', String(completedOpen));
  const chev = $('completedChevron');
  if (chev) chev.innerHTML = `<use href="#i-${completedOpen ? 'down' : 'right'}"/>`;
  const list = $('completedList');
  list.innerHTML = completedOpen ? done.map(taskHTML).join('') : '';
  list.classList.toggle('hidden', !completedOpen);
}
function renderTasks() {
  if (!state) return;
  const all = currentTasks();
  const todayDoneView = !isSearching() && view === 'todaydone';
  const openAll = todayDoneView ? [] : all.filter((t) => !t.completed);
  const done = all.filter((t) => t.completed).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  const open = todayDoneView ? [] : sortForView(openAll);
  const tl = $('taskList');
  if (!tl) return;
  if (animateListOnce) {
    tl.classList.add('anim-in');
    setTimeout(() => { if (tl) tl.classList.remove('anim-in'); }, 170);
    animateListOnce = false;
  }
  if (todayDoneView) {
    tl.innerHTML = done.map(taskHTML).join('');
    $('completedSection').classList.add('hidden');
    $('completedList').innerHTML = '';
  } else if (isGroupedView()) {
    let html = '';
    for (const b of BUCKETS) {
      const items = open.filter((t) => bucketOf(t) === b.id);
      if (!items.length) continue;
      html += `<div class="sec-head ${b.danger ? 'is-danger' : ''}" role="heading" aria-level="2"><span>${b.label}</span><span class="sec-count">${items.length}</span><span class="sec-line" aria-hidden="true"></span></div>`;
      html += items.map(taskHTML).join('');
    }
    tl.innerHTML = html;
    renderCompletedSection(done);
  } else {
    tl.innerHTML = open.map(taskHTML).join('');
    renderCompletedSection(done);
  }
  const empty = $('emptyState');
  if (empty) {
    if (all.length === 0) {
      empty.innerHTML = emptyStateHTML();
      empty.classList.remove('hidden');
    } else {
      empty.innerHTML = '';
      empty.classList.add('hidden');
    }
  }
}
function renderFooter() {
  if (!state) return;
  const all = currentTasks();
  const todayDoneView = !isSearching() && view === 'todaydone';
  const openCount = todayDoneView ? 0 : all.filter((t) => !t.completed).length;
  const doneCount = all.filter((t) => t.completed).length;
  const isList = !isSearching() && view.startsWith('list:');
  const l = isList ? getList(listIdOfView()) : null;
  const left = todayDoneView
    ? `${doneCount} 项已完成`
    : `${openCount} 项待办${doneCount ? ` · ${doneCount} 项已完成` : ''}`;
  const el = $('mainFooter');
  if (!el) return;
  el.innerHTML = `<span>${left}</span><div style="display:flex;gap:2px;align-items:center">
    ${todayDoneView ? '' : `<button type="button" class="footer-link link-btn" data-act="toggle-completed" aria-pressed="${!!state.settings.showCompleted}">${ico(state.settings.showCompleted ? 'eye' : 'eye-off', 'ic ic-14')} ${state.settings.showCompleted ? '隐藏已完成' : '显示已完成'}</button>`}
    ${isList && l ? `<button type="button" class="footer-link link-btn" data-act="list-menu" data-list="${esc(l.id)}" aria-haspopup="menu">${ico('dots', 'ic ic-14')} 列表选项</button>` : ''}
  </div>`;
}

/* ============================ 渲染：详情面板 ============================ */
function workspaceSectionHTML(t) {
  const items = wsItems(t);
  const body = items.length
    ? items.map((w) => `<div class="ws-item" data-act="ws-open" data-ws="${esc(w.path)}" title="${esc(w.path)}">
        <span class="ws-ico">${ico(wsKind(w) === 'dir' ? 'folder' : 'file', 'ic ic-14')}</span>
        <span class="ws-name">${esc(basename(w.path))}</span>
        <span class="ws-dir">${esc(dirnameOf(w.path))}</span>
        <button type="button" class="ws-del" data-act="ws-remove" data-ws="${esc(w.path)}" title="从工作区移除" aria-label="从工作区移除 ${esc(basename(w.path))}">${ico('close', 'ic ic-12')}</button>
      </div>`).join('')
    : '<div class="ws-empty">点击选择文件目录或文件，可选择多项，可拖入添加</div>';
  return `<div class="ws-section">
    <div class="ws-box ${items.length ? 'has-items' : ''}" id="wsBox" data-act="ws-pick-file" title="点击选择文件，或把文件 / 文件夹拖到这里">
      ${body}
    </div>
    <div class="ws-actions">
      <button type="button" class="ao-chip chip-btn" data-act="ws-pick-file">添加文件…</button>
      <button type="button" class="ao-chip chip-btn" data-act="ws-pick-dir">添加目录…</button>
      ${items.length ? '<button type="button" class="ao-chip chip-btn" data-act="ws-clear">清空</button>' : ''}
    </div>
    <div class="ws-tip">${appElevated
      ? '当前以管理员身份运行：Windows 会拦截从资源管理器拖入，请用「添加文件…」或改用普通权限启动'
      : '支持多选与拖入；点击条目打开对应文件或目录'}</div>
  </div>`;
}
function detailStepRowHTML(t, s) {
  const sd = !!(s.done || t.completed);
  return `<div class="step-item ${sd ? 'done is-done' : ''}" draggable="${t.completed ? 'false' : 'true'}" data-sid="${esc(s.id)}" data-id="${esc(t.id)}">
    <span class="step-grip" aria-hidden="true">${ico('grip', 'ic ic-12')}</span>
    <button type="button" class="checkbox ${sd ? 'done' : ''}" data-act="d-step-toggle" data-sid="${esc(s.id)}" role="checkbox" aria-checked="${sd}" ${t.completed ? 'disabled' : ''} aria-label="${sd ? '标记步骤为未完成' : '标记步骤为已完成'}：${esc(s.title)}" title="完成步骤">${tickSVG()}</button>
    <span class="step-text">${esc(s.title)}</span>
    <button type="button" class="step-del" data-act="d-step-del" data-sid="${esc(s.id)}" title="删除步骤" aria-label="删除步骤：${esc(s.title)}">${ico('close', 'ic ic-12')}</button>
  </div>`;
}
function detailRowHTML(field, iconName, label, valueHTML, active, editorHTML) {
  return `<div class="d-row prop prop-wrap ${active ? 'active is-set' : ''}" data-act="d-edit" data-field="${field}" role="button" tabindex="0" aria-expanded="${!!editorHTML}">
      <span class="dr-icon prop-icon">${ico(iconName, 'ic ic-18')}</span>
      <span class="dr-label prop-label">${esc(label)}</span>
      ${valueHTML ? `<span class="dr-value prop-val">${valueHTML}</span>` : ''}
    </div>
    ${editorHTML || ''}`;
}
function renderDetail() {
  if (!state) return;
  const d = $('detail');
  const inner = $('detailInner');
  const t = selectedId ? getTask(selectedId) : null;
  if (d) {
    d.classList.toggle('open', !!t);
    d.setAttribute('aria-hidden', String(!t));
  }
  const shell = $('appShell');
  if (shell) shell.classList.toggle('detail-open', !!t);
  if (!inner) return;
  if (!t) { inner.innerHTML = ''; return; }
  const l = getList(t.listId);
  const steps = t.steps || [];
  const ws = wsItems(t);
  const sDone = steps.filter((s) => s.done || t.completed).length;

  let dueEditor = '';
  if (detailEditor === 'due') {
    dueEditor = `<div class="d-editor de-panel ed-pop-inline" data-due-editor data-ed-id="${esc(t.id)}">${dueEditorInner(t, true)}</div>`;
  }
  let remindEditor = '';
  if (detailEditor === 'remind') {
    remindEditor = `<div class="d-editor de-panel ed-pop-inline" data-remind-editor data-ed-id="${esc(t.id)}">${remindEditorInner(t)}</div>`;
  }
  let repeatEditor = '';
  if (detailEditor === 'repeat') {
    repeatEditor = `<div class="d-editor de-panel"><select data-act="de-repeat" aria-label="重复规则">
      ${UI_REPEATS.map((r) => `<option value="${r.id}" ${t.repeat === r.id ? 'selected' : ''}>${r.label}</option>`).join('')}
    </select></div>`;
  }
  let moveEditor = '';
  if (detailEditor === 'move') {
    moveEditor = `<div class="d-editor de-panel"><select data-act="de-move" aria-label="所属列表">
      ${state.lists.map((x) => `<option value="${esc(x.id)}" ${t.listId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
    </select></div>`;
  }
  const listVal = l ? `<span class="list-dot" style="background:${esc(l.color)};margin-right:5px"></span><span class="dr-text" title="${esc(l.name)}">${esc(l.name)}</span>` : '';
  const dueVal = t.dueDate ? esc(dueText(t)) : '';
  const remVal = t.remindAt ? esc(dtLabel(t.remindAt)) : '';
  const repVal = t.repeat !== 'none' ? esc(repeatLabelOf(t.repeat, t.repeatRule)) : '';

  inner.innerHTML = `
    <div class="detail-top"><span class="dt-label">任务详情</span>
      <button type="button" class="icon-btn" data-act="d-close" title="关闭" aria-label="关闭详情">${ico('close', 'ic ic-16')}</button></div>
    <div class="detail-scroll">
      <div class="d-card">
        <div class="d-main">
          <button type="button" class="checkbox ${t.completed ? 'done' : ''}" data-act="d-toggle" role="checkbox" aria-checked="${t.completed}" aria-label="${t.completed ? '标记为未完成' : '标记为已完成'}" title="${t.completed ? '标记为未完成' : '标记为已完成'}">${tickSVG()}</button>
          <textarea class="d-title-input" id="dTitle" rows="1" spellcheck="false" aria-label="任务标题" maxlength="300">${esc(t.title)}</textarea>
          <button type="button" class="task-star ${t.important ? 'on is-on' : ''}" data-act="d-star" role="button" aria-pressed="${t.important}" aria-label="${t.important ? '取消重要标记' : '标记为重要'}" title="重要">${ico(t.important ? 'star-fill' : 'star', 'ic ic-18')}</button>
        </div>
        ${detailRowHTML('due', 'calendar', t.dueDate ? '截止日期' : '添加截止日期', dueVal, !!t.dueDate, dueEditor)}
        ${detailRowHTML('remind', 'bell', t.remindAt ? '提醒' : '提醒我', remVal, !!t.remindAt, remindEditor)}
        ${detailRowHTML('repeat', 'repeat', '重复', repVal, t.repeat !== 'none', repeatEditor)}
        ${detailRowHTML('move', 'move', '所属列表', listVal, !!l, moveEditor)}
      </div>

      <div class="d-card">
        <div class="d-section-title">步骤${steps.length ? ` · ${sDone}/${steps.length}` : ''}</div>
        ${steps.map((s) => detailStepRowHTML(t, s)).join('')}
        <div class="step-add">${ico('plus', 'ic ic-16')}<input class="d-step-input" id="dStepInput" type="text" placeholder="添加步骤" aria-label="添加步骤" maxlength="200"></div>
      </div>

      <div class="d-card">
        <div class="d-section-title">备注</div>
        <textarea class="d-note" id="dNote" placeholder="添加备注…" aria-label="备注" spellcheck="false">${esc(t.note)}</textarea>
      </div>

      <div class="d-card">
        <div class="d-section-title">${ws.length ? `工作区 · ${ws.length} 项` : '工作区'}</div>
        ${workspaceSectionHTML(t)}
      </div>
    </div>
    <div class="detail-bottom"><span>创建于 ${new Date(t.createdAt).toLocaleDateString('zh-CN')}</span>
      <button type="button" class="d-delete" data-act="d-delete" title="删除任务" aria-label="删除任务">${ico('trash', 'ic ic-18')}</button></div>`;
  const ta = $('dTitle');
  if (ta) autoGrow(ta);
}
function autoGrow(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
}
function setDetailRowValue(field, label, valueHtml) {
  const inner = $('detailInner');
  if (!inner) return;
  const row = inner.querySelector(`.d-row[data-field="${field}"]`);
  if (!row) return;
  const lbl = row.querySelector('.dr-label');
  if (lbl) lbl.textContent = label || '';
  let val = row.querySelector('.dr-value');
  if (valueHtml) {
    if (!val) { val = document.createElement('span'); val.className = 'dr-value prop-val'; row.appendChild(val); }
    val.innerHTML = valueHtml;
  } else if (val) val.remove();
  row.classList.toggle('active', !!valueHtml);
  row.classList.toggle('is-set', !!valueHtml);
}
function syncDetailRowValues(t) {
  if (!t) return;
  setDetailRowValue('due', t.dueDate ? '截止日期' : '添加截止日期', t.dueDate ? esc(dueText(t)) : '');
  setDetailRowValue('remind', t.remindAt ? '提醒' : '提醒我', t.remindAt ? esc(dtLabel(t.remindAt)) : '');
}

/* ============================ 渲染：迷你面板 ============================ */
function miniTaskHTML(t) {
  const l = getList(t.listId);
  const st = t.steps || [];
  const openSt = miniListStepsOpen.has(t.id);
  const overdue = isOverdue(t);
  const inListView = !isSearching() && view.startsWith('list:');
  const parts = [];
  if (l && !inListView) parts.push(`<span class="mini-ts-list ts-part"><span class="list-dot" style="background:${esc(l.color)}"></span>${esc(l.name)}</span>`);
  if (t.repeat && t.repeat !== 'none') parts.push(`<span class="mini-ts-repeat ts-part">${ico('repeat', 'ic ic-12')} ${esc(repeatLabelOf(t.repeat, t.repeatRule))}</span>`);
  if (st.length) {
    const done = st.filter((s) => s.done || t.completed).length;
    parts.push(`<button type="button" class="mini-ts-steps ts-part" data-act="mini-list-steps" data-id="${esc(t.id)}" aria-expanded="${openSt}">${ico(openSt ? 'down' : 'right', 'ic ic-12')} 步骤 ${done}/${st.length}</button>`);
  }
  if (t.dueDate) parts.push(`<button type="button" class="mini-ts-due ts-due ${overdue ? 'ts-overdue is-overdue' : ''}" data-act="edit-due-inline" data-id="${esc(t.id)}" title="修改截止日期">${ico('calendar', 'ic ic-12')} ${esc(dueDisplayText(t))}</button>`);
  if (t.remindAt) parts.push(`<button type="button" class="mini-ts-remind ts-remind" data-act="edit-remind-inline" data-id="${esc(t.id)}" title="修改提醒">${ico('bell', 'ic ic-12')} ${esc(dtLabel(t.remindAt))}</button>`);
  return `<div class="mini-task ${t.completed ? 'done is-done' : ''}" data-id="${esc(t.id)}" data-act="mini-select">
    <button type="button" class="checkbox ${t.completed ? 'done' : ''}" data-act="toggle" data-id="${esc(t.id)}" role="checkbox" aria-checked="${t.completed}" aria-label="${t.completed ? '标记为未完成' : '标记为已完成'}：${esc(t.title)}" title="完成">${tickSVG()}</button>
    <div class="mini-task-body">
      <div class="mini-task-title">${esc(t.title)}</div>
      ${parts.length ? `<div class="mini-task-sub">${parts.join('')}</div>` : ''}
    </div>
    <button type="button" class="task-star ${t.important ? 'on is-on' : ''}" data-act="star" data-id="${esc(t.id)}" role="button" aria-pressed="${t.important}" aria-label="${t.important ? '取消重要标记' : '标记为重要'}" title="重要">${ico(t.important ? 'star-fill' : 'star', 'ic ic-18')}</button>
    ${openSt && st.length ? `<div class="mini-task-steps">${st.map((s) => {
      const sd = !!(s.done || t.completed);
      return `<div class="mini-task-step ${sd ? 'done is-done' : ''}"><button type="button" class="checkbox cb-sm ${sd ? 'done' : ''}" data-act="step-toggle" data-id="${esc(t.id)}" data-sid="${esc(s.id)}" role="checkbox" aria-checked="${sd}" ${t.completed ? 'disabled' : ''} aria-label="${sd ? '标记步骤为未完成' : '标记步骤为已完成'}：${esc(s.title)}" title="完成步骤">${tickSVG()}</button><span>${esc(s.title)}</span></div>`;
    }).join('')}</div>` : ''}
  </div>`;
}
function renderMiniDetail() {
  const t = selectedId ? getTask(selectedId) : null;
  if (!t) return '<div class="mini-empty">任务已不存在</div>';
  const l = getList(t.listId);
  const steps = t.steps || [];
  const ws = wsItems(t);
  const meta = [];
  if (t.dueDate) meta.push(dueDisplayText(t));
  if (t.remindAt) meta.push(dtLabel(t.remindAt));
  if (t.repeat !== 'none') meta.push(repeatLabelOf(t.repeat, t.repeatRule));
  const stepsOpen = !miniStepsCollapsed.has(t.id);
  const sDone = steps.filter((s) => s.done || t.completed).length;
  return `
    <div class="mini-d-card">
      <div class="mini-d-main">
        <button type="button" class="checkbox ${t.completed ? 'done' : ''}" data-act="mini-toggle" role="checkbox" aria-checked="${t.completed}" aria-label="${t.completed ? '标记为未完成' : '标记为已完成'}" title="完成">${tickSVG()}</button>
        <textarea class="mini-d-title" id="miniTitleInput" rows="1" spellcheck="false" maxlength="300" aria-label="任务标题">${esc(t.title)}</textarea>
        <button type="button" class="task-star ${t.important ? 'on is-on' : ''}" data-act="mini-star" role="button" aria-pressed="${t.important}" aria-label="${t.important ? '取消重要标记' : '标记为重要'}" title="重要">${ico(t.important ? 'star-fill' : 'star', 'ic ic-18')}</button>
      </div>
      <div class="mini-d-row" data-act="edit-due-inline" data-id="${esc(t.id)}" data-mode="detail"><span class="dr-icon">${ico('calendar', 'ic ic-16')}</span><span class="dr-label">${t.dueDate ? esc(dueText(t)) + ' 到期' : '添加截止日期'}</span></div>
      <div class="mini-d-row" data-act="edit-remind-inline" data-id="${esc(t.id)}"><span class="dr-icon">${ico('bell', 'ic ic-16')}</span><span class="dr-label">${t.remindAt ? esc(dtLabel(t.remindAt)) : '提醒我'}</span></div>
      <div class="mini-d-row" style="cursor:default"><span class="dr-icon">${ico('move', 'ic ic-16')}</span><span class="dr-label">${l ? `<span class="list-dot" style="background:${esc(l.color)};margin-right:5px"></span>${esc(l.name)}` : '任务'}</span></div>
    </div>
    <div class="mini-d-card">
      <div class="mini-d-label">工作区 · ${ws.length} 项</div>
      ${ws.length
        ? ws.map((w) => `<div class="mini-d-row" data-act="mini-ws-open" data-ws="${esc(w.path)}" title="${esc(w.path)}">
            <span class="dr-icon">${ico(wsKind(w) === 'dir' ? 'folder' : 'file', 'ic ic-16')}</span>
            <span class="dr-label">${esc(basename(w.path))}</span>
            <button type="button" class="ws-del" data-act="mini-ws-remove" data-ws="${esc(w.path)}" title="从工作区移除" aria-label="从工作区移除">${ico('close', 'ic ic-12')}</button>
          </div>`).join('')
        : '<div class="mini-d-row" style="cursor:default"><span class="dr-label">尚未添加文件或目录</span></div>'}
      <div class="mini-ws-actions">
        <button type="button" class="ao-chip chip-btn" data-act="mini-ws-add-file">添加文件…</button>
        <button type="button" class="ao-chip chip-btn" data-act="mini-ws-add-dir">添加目录…</button>
      </div>
    </div>
    <div class="mini-d-card">
      <button type="button" class="mini-d-label mini-d-label-btn" data-act="mini-steps-toggle" data-id="${esc(t.id)}" aria-expanded="${stepsOpen}">
        ${ico(stepsOpen ? 'down' : 'right', 'ic ic-12')} 步骤 · ${sDone}/${steps.length}
      </button>
      ${stepsOpen ? `
        ${steps.map((s) => {
          const sd = !!(s.done || t.completed);
          return `<div class="mini-d-step ${sd ? 'done is-done' : ''}" data-act="step-edit" data-id="${esc(t.id)}" data-sid="${esc(s.id)}"><button type="button" class="checkbox cb-sm ${sd ? 'done' : ''}" data-act="mini-step-toggle" data-sid="${esc(s.id)}" role="checkbox" aria-checked="${sd}" ${t.completed ? 'disabled' : ''} aria-label="${sd ? '标记步骤为未完成' : '标记步骤为已完成'}：${esc(s.title)}" title="完成步骤">${tickSVG()}</button><span class="mini-d-step-text">${esc(s.title)}</span><button type="button" class="step-del" data-act="step-del" data-id="${esc(t.id)}" data-sid="${esc(s.id)}" title="删除步骤" aria-label="删除步骤">${ico('close', 'ic ic-12')}</button></div>`;
        }).join('')}
        <div class="mini-step-add">${ico('plus', 'ic ic-14')}<input class="mini-step-input" data-id="${esc(t.id)}" type="text" placeholder="添加步骤，回车继续" aria-label="添加步骤" maxlength="200"></div>` : ''}
    </div>
    <div class="mini-d-card">
      <div class="mini-d-label">备注 · ${esc(meta.join(' · ') || '无附加信息')}</div>
      <textarea class="mini-d-note" id="miniNote" placeholder="添加备注…" aria-label="备注" spellcheck="false">${esc(t.note)}</textarea>
    </div>
    <div class="mini-d-bottom"><span>创建于 ${new Date(t.createdAt).toLocaleDateString('zh-CN')}</span>
      <button type="button" class="mini-d-delete" data-act="mini-delete">删除任务</button></div>`;
}
function renderMini() {
  if (!miniMode || !state) return;
  const m = pageMeta();
  $('miniCaption').textContent = miniDetail ? '任务详情' : 'To Do · 本地版';
  $('miniBack').classList.toggle('hidden', !miniDetail);
  $('miniListTitle').textContent = m.title;
  $('miniListSub').textContent = m.sub;
  const input = $('miniAddInput');
  if (input) {
    const lid = listIdOfView();
    if (lid) input.placeholder = '添加任务';
    else { const l = getList(defaultListId()); input.placeholder = l ? `添加到「${l.name}」` : '添加任务'; }
  }
  const all = currentTasks();
  const open = sortForView(all.filter((t) => !t.completed));
  const done = all.filter((t) => t.completed).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  const showDone = !!state.settings.showCompleted && done.length > 0;
  let listHTML = open.map(miniTaskHTML).join('');
  if (showDone) {
    listHTML += `<div class="mini-completed">
      <button type="button" class="mini-completed-head" data-act="mini-completed-toggle" aria-expanded="${miniCompletedOpen}">
        ${ico(miniCompletedOpen ? 'down' : 'right', 'ic ic-12')}
        <span>已完成</span><span class="mini-completed-count">${done.length}</span>
      </button>
      <div class="mini-completed-list${miniCompletedOpen ? ' open' : ''}">${miniCompletedOpen ? done.map(miniTaskHTML).join('') : ''}</div>
    </div>`;
  }
  if (!all.length) listHTML = '<div class="empty-state">' + emptyStateHTML() + '</div>';
  else if (!listHTML) listHTML = '';
  $('miniList').innerHTML = listHTML;
  $('miniFoot').innerHTML = `<span>${open.length} 项待办 · ${done.length} 项已完成</span>` +
    `<button type="button" class="footer-link link-btn mini-eye" data-act="toggle-completed" aria-pressed="${!!state.settings.showCompleted}" title="${state.settings.showCompleted ? '隐藏已完成' : '显示已完成'}">${ico(state.settings.showCompleted ? 'eye' : 'eye-off', 'ic ic-12')} ${state.settings.showCompleted ? '隐藏已完成' : '显示已完成'}</button>`;
  $('miniDetailInner').innerHTML = miniDetail ? renderMiniDetail() : '';
  if (miniDetail) autoGrow($('miniTitleInput'));
  $('miniPages').classList.toggle('show-detail', miniDetail);
}
function applyMiniMode() {
  document.body.classList.toggle('mini-mode', miniMode);
  const shell = $('appShell');
  if (shell) shell.classList.toggle('hidden', miniMode);
  const mv = $('miniView');
  if (mv) mv.classList.toggle('hidden', !miniMode);
}
function renderAll() {
  if (!state) return;
  renderSidebar();
  renderHeader();
  renderAddPreview();
  renderTasks();
  renderFooter();
  renderDetail();
  renderMini();
  timeSigCache = timeSignature();
}

/* ============================ 编辑器：日历 / 截止 / 提醒 ============================ */
function ensureDueView(t) {
  if (dueView) return;
  if (t && TS.isValidDateStr(t.dueDate)) dueView = { y: +t.dueDate.slice(0, 4), m: +t.dueDate.slice(5, 7) - 1 };
  else { const d = new Date(); dueView = { y: d.getFullYear(), m: d.getMonth() }; }
}
function calendarHTML(view, selDate, navAct, dayAct, clearAct, id) {
  const y = view.y, m = view.m, sel = selDate || '', td = today();
  const start = (new Date(y, m, 1).getDay() + 6) % 7;
  const dim = new Date(y, m + 1, 0).getDate();
  let cells = '';
  for (let i = 0; i < start; i++) cells += '<span class="de-cal-day cal-d cal-blank other" aria-hidden="true"></span>';
  for (let d = 1; d <= dim; d++) {
    const ds = `${y}-${pad2(m + 1)}-${pad2(d)}`;
    const isSel = ds === sel, isToday = ds === td;
    const cls = ['de-cal-day', 'cal-d'];
    if (isSel) cls.push('sel', 'is-sel');
    if (isToday) cls.push('today', 'is-today');
    cells += `<button type="button" class="${cls.join(' ')}" data-act="${dayAct}" data-id="${esc(id || '')}" data-date="${ds}" aria-pressed="${isSel}" aria-label="${m + 1}月${d}日${isToday ? '，今天' : ''}">${d}</button>`;
  }
  const idAttr = id ? ` data-id="${esc(id)}"` : '';
  const wd = ['一', '二', '三', '四', '五', '六', '日'].map((w) => `<span>${w}</span>`).join('');
  return `<div class="de-cal cal" role="group" aria-label="日历">
    <div class="de-cal-head cal-head"><button type="button" class="de-cal-nav cal-nav ib ib-sm" data-act="${navAct}"${idAttr} data-delta="-1" aria-label="上个月">${ico('back', 'ic ic-12')}</button><span>${y}年 ${m + 1}月</span><button type="button" class="de-cal-nav cal-nav ib ib-sm" data-act="${navAct}"${idAttr} data-delta="1" aria-label="下个月">${ico('right', 'ic ic-12')}</button></div>
    <div class="de-cal-week cal-week" aria-hidden="true">${wd}</div>
    <div class="de-cal-days cal-days">${cells}</div>
    ${sel && clearAct ? `<div class="de-cal-foot"><button type="button" class="de-clear link-btn" data-act="${clearAct}"${idAttr}>清除日期</button></div>` : ''}
  </div>`;
}
function dueCalHTML(t) {
  ensureDueView(t);
  return calendarHTML(dueView, t.dueDate, 'due-nav', 'due-day', 'due-clear', t.id);
}
function dueTimePartsOf(t) {
  if (t && t.dueTime && TS.isValidTimeStr(t.dueTime)) {
    const a = t.dueTime.split(':');
    return { h: Number(a[0]), m: Number(a[1]) };
  }
  return { h: null, m: null };
}
function dueEditorInner(t, compact) {
  const { h, m } = dueTimePartsOf(t);
  const dateLabel = t.dueDate ? shortDate(t.dueDate) : '选择日期';
  const disabled = !t.dueDate;
  const id = esc(t.id);
  return `<div class="de-line">
      <button type="button" class="de-datebtn${t.dueDate ? ' on' : ''}" data-act="due-caltoggle" data-id="${id}">${ico('calendar', 'ic ic-14')} ${esc(dateLabel)} <span class="de-caret">▾</span></button>
      <span class="de-lbl">时间</span>
      <input class="de-tnum de-h" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-act="due-h" data-id="${id}" data-min="0" data-max="23" value="${h == null ? '' : pad2(h)}" placeholder="--" ${disabled ? 'disabled' : ''} aria-label="截止时间：时">
      <span class="de-colon">:</span>
      <input class="de-tnum de-m" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-act="due-m" data-id="${id}" data-min="0" data-max="59" value="${m == null ? '' : pad2(m)}" placeholder="--" ${disabled ? 'disabled' : ''} aria-label="截止时间：分">
      <button type="button" class="chip-btn de-allday ${t.dueDate && !t.dueTime ? 'is-on' : ''}" data-act="due-clear-time" data-id="${id}" ${disabled ? 'disabled' : ''} aria-pressed="${!!(t.dueDate && !t.dueTime)}">全天</button>
    </div>
    ${t.dueDate && !t.dueTime ? '<div class="ed-hint">全天任务按当天 23:59 截止</div>' : (!t.dueDate ? '<div class="ed-hint">先选择日期，再设置时间</div>' : '')}
    ${dueCalOpen ? dueCalHTML(t) : ''}`;
}
function openDueEditor(taskId, anchorEl) {
  const t = getTask(taskId); if (!t) return;
  dueView = null; dueCalOpen = false; ensureDueView(t);
  menuAt(anchorEl, `<div class="ed-pop ed-due" data-due-editor data-ed-id="${esc(taskId)}"><div class="ed-head">截止日期</div>${dueEditorInner(t, false)}</div>`);
}
function refreshDueEditors(t, rebuild) {
  renderSidebar(); renderHeader(); renderTasks(); renderFooter(); renderMini();
  if (!state || !t) return;
  if (selectedId === t.id && detailEditor === 'due') {
    if (rebuild) renderDetail();
    else syncDetailRowValues(t);
  }
  const pop = document.querySelector('.ed-pop[data-due-editor]');
  if (pop && String(pop.dataset.edId) === String(t.id) && rebuild) {
    pop.innerHTML = `<div class="ed-head">截止日期</div>${dueEditorInner(t, false)}`;
    positionMenu();
  }
}
function applyDueTimeInput(el) {
  const box = el.closest ? el.closest('[data-due-editor]') : null;
  if (!box) return;
  const id = (el.dataset && el.dataset.id) || box.dataset.edId || selectedId;
  const t = getTask(id); if (!t || !t.dueDate) return;
  const hEl = box.querySelector('[data-act="due-h"]');
  const mEl = box.querySelector('[data-act="due-m"]');
  const hv = hEl ? String(hEl.value).trim() : '';
  const mv = mEl ? String(mEl.value).trim() : '';
  if (!hv || !mv) {
    updateTask(t.id, { dueTime: null });
    if (hEl) hEl.value = '';
    if (mEl) mEl.value = '';
  } else {
    const h = pad2(clampInt(hv, 0, 23, 0));
    const mm = pad2(clampInt(mv, 0, 59, 0));
    updateTask(t.id, { dueTime: `${h}:${mm}` });
    if (hEl) hEl.value = h;
    if (mEl) mEl.value = mm;
  }
  renderSidebar(); renderHeader(); renderTasks(); renderFooter(); renderMini();
  if (selectedId === t.id && detailEditor === 'due') syncDetailRowValues(t);
  const pop = document.querySelector('.ed-pop[data-due-editor]');
  if (pop && String(pop.dataset.edId) === String(t.id)) {
    const adBtn = pop.querySelector('.de-allday');
    if (adBtn) adBtn.classList.toggle('is-on', !t.dueTime);
  }
}
function setDueDay(id, date) {
  const t = getTask(id); if (!t) return;
  if (date != null && !TS.isValidDateStr(date)) return;
  let dueTime = null;
  if (date) {
    if (t.dueTime) dueTime = t.dueTime;
    else if (t.dueDate) dueTime = null;
    else dueTime = defaultDueTimeFor(date);
  }
  dueCalOpen = false;
  updateTask(id, { dueDate: date || null, dueTime: date ? dueTime : null });
  refreshDueEditors(t, true);
}
function clearDueTime(id) {
  const t = getTask(id); if (!t) return;
  if (!t.dueDate) return;
  updateTask(id, { dueTime: null });
  refreshDueEditors(t, true);
}
function clearDue(id) {
  const t = getTask(id); if (!t) return;
  dueCalOpen = false;
  updateTask(id, { dueDate: null, dueTime: null });
  refreshDueEditors(t, true);
}
function navDueCal(id, delta) {
  const t = getTask(id); if (!t) return;
  ensureDueView(t);
  let m = dueView.m + (Number(delta) || 0), y = dueView.y;
  if (m < 0) { m = 11; y--; }
  if (m > 11) { m = 0; y++; }
  dueView = { y, m };
  refreshDueEditors(t, true);
}

/* ---------- 提醒编辑器 ---------- */
function remindEditorInner(t) {
  const id = esc(t.id);
  if (t.dueDate) {
    const off = t.remindOffsetMin != null ? t.remindOffsetMin : (t.remindAt ? TS.deriveRemindOffset(t) : null);
    const parts = off === 0 ? { n: 1, unit: 'hour' } : (off != null ? offsetParts(off) : { n: 1, unit: 'hour' });
    const unitOpts = REMIND_EDITOR_UNITS.map((u) => `<option value="${u.id}" ${u.id === parts.unit ? 'selected' : ''}>${u.label}</option>`).join('');
    const presets = REMIND_PRESETS.map((p) => `<button type="button" class="chip-btn ${off === p.min ? 'is-on' : ''}" data-act="remind-preset" data-id="${id}" data-min="${p.min}" aria-pressed="${off === p.min}">${p.label}</button>`).join('');
    const effective = off != null && Number.isFinite(dueStamp(t)) ? TS.safeRemindAt(dueStamp(t), off, Date.now()) : null;
    const hint = off != null && !effective
      ? '按当前截止时间计算已过去，暂不提醒；修改截止日期后会自动恢复。'
      : (effective ? `提醒时间：${dtLabel(effective)}` : '相对截止日期计算，不生成已过去的时间。');
    return `<div class="ed-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px"><span>提醒（截止前）</span><button type="button" class="btn ghost btn-sm remind-clear" data-act="remind-clear" data-id="${id}">不提醒</button></div>
      <div class="remind-quick pk-quick">${presets}</div>
      <div class="de-time">
        <span class="de-lbl">提前</span>
        <input class="de-num" type="number" min="1" max="999" value="${parts.n}" data-act="rem-n" data-id="${id}" aria-label="提前量">
        <select class="de-sel" data-act="rem-u" data-id="${id}" aria-label="提前单位">${unitOpts}</select>
        <span>提醒</span>
      </div>
      <div class="ed-hint">${esc(hint)}</div>`;
  }
  const draft = ensureRemindDraft(t);
  if (remindCalOpen) ensureRemindCalView(draft.date);
  const dateLabel = draft.date ? shortDate(draft.date) : '选择日期';
  const disabled = !draft.date;
  const cal = remindCalOpen ? calendarHTML(remindCalView, draft.date, 'remind-nav', 'remind-day', '', t.id) : '';
  return `<div class="ed-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px"><span>提醒（绝对时间）</span><button type="button" class="btn ghost btn-sm remind-clear" data-act="remind-clear" data-id="${id}">不提醒</button></div>
    <div class="remind-quick pk-quick">
      <button type="button" class="chip-btn" data-act="remind-abs-quick" data-id="${id}" data-kind="1h">1 小时后</button>
      <button type="button" class="chip-btn" data-act="remind-abs-quick" data-id="${id}" data-kind="tomorrow9">明天 9:00</button>
    </div>
    <div class="de-line">
      <button type="button" class="de-datebtn${draft.date ? ' on' : ''}" data-act="remind-caltoggle" data-id="${id}">${ico('calendar', 'ic ic-14')} ${esc(dateLabel)} <span class="de-caret">▾</span></button>
      <span class="de-lbl">时间</span>
      <input class="de-tnum de-h" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-act="remind-h" data-id="${id}" data-min="0" data-max="23" value="${draft.h == null ? '' : esc(draft.h)}" ${disabled ? 'disabled' : ''} aria-label="提醒时间：时">
      <span class="de-colon">:</span>
      <input class="de-tnum de-m" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-act="remind-m" data-id="${id}" data-min="0" data-max="59" value="${draft.m == null ? '' : esc(draft.m)}" ${disabled ? 'disabled' : ''} aria-label="提醒时间：分">
    </div>
    ${cal}
    <div class="ed-hint">${disabled ? '先选择日期，再设置时间；不会生成已过去的时间。' : '没有截止日期时使用绝对时间；不会生成已过去的时间。'}</div>`;
}
function openRemindEditor(taskId, anchorEl) {
  const t = getTask(taskId); if (!t) return;
  remindCalOpen = false; remindCalView = null;
  if (!t.dueDate) syncRemindDraftFromTask(t);
  menuAt(anchorEl, `<div class="ed-pop ed-remind" data-remind-editor data-ed-id="${esc(taskId)}">${remindEditorInner(t)}</div>`);
}
function redrawAfterReminderChange(t, opts) {
  opts = opts || {};
  renderSidebar(); renderHeader(); renderTasks(); renderFooter(); renderMini();
  if (selectedId === t.id && detailEditor === 'remind') {
    if (opts.keepDetail) syncDetailRowValues(t);
    else renderDetail();
  }
  const pop = document.querySelector('.ed-pop[data-remind-editor]');
  if (pop && String(pop.dataset.edId) === String(t.id)) {
    if (!opts.keepPopup) {
      pop.innerHTML = remindEditorInner(t);
      positionMenu();
    }
  }
}
function applyRemindOffsetFromInput(el) {
  const box = el.closest ? (el.closest('[data-remind-editor]') || el.closest('.d-editor')) : null;
  if (!box) return;
  const id = (el.dataset && el.dataset.id) || box.dataset.edId || selectedId;
  const t = getTask(id); if (!t || !t.dueDate) return;
  const nEl = box.querySelector('[data-act="rem-n"]');
  const uEl = box.querySelector('[data-act="rem-u"]');
  const n = clampInt(nEl && nEl.value, 1, 999, 1);
  const unit = (uEl && uEl.value) || 'hour';
  setTaskReminderOffset(t, n * unitMinutes(unit));
  persist();
  renderSidebar(); renderHeader(); renderTasks(); renderFooter(); renderMini();
  if (selectedId === t.id && detailEditor === 'remind') syncDetailRowValues(t);
  if (box && box.isConnected) {
    const off = t.remindOffsetMin;
    box.querySelectorAll('[data-act="remind-preset"]').forEach((b) => {
      const on = Number(b.dataset.min) === off;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    const hint = box.querySelector('.ed-hint');
    if (hint) {
      const eff = off != null && Number.isFinite(dueStamp(t)) ? TS.safeRemindAt(dueStamp(t), off, Date.now()) : null;
      hint.textContent = off != null && !eff ? '按当前截止时间计算已过去，暂不提醒；修改截止日期后会自动恢复。' : (eff ? `提醒时间：${dtLabel(eff)}` : '相对截止日期计算，不生成已过去的时间。');
    }
  }
}
function applyAbsoluteReminderInput(t, date, h, m) {
  if (!date || !TS.isValidDateStr(date)) return false;
  if (String(h == null ? '' : h).trim() === '' || String(m == null ? '' : m).trim() === '') return false;
  const hh = pad2(clampInt(h, 0, 23, 0));
  const mm = pad2(clampInt(m, 0, 59, 0));
  const ms = new Date(`${date}T${hh}:${mm}:00`).getTime();
  if (!Number.isFinite(ms) || ms <= Date.now()) return false;
  t.remindAt = new Date(ms).toISOString();
  t.remindOffsetMin = null;
  t.reminded = false;
  t.updatedAt = Date.now();
  remindDraft = { taskId: t.id, date, h: hh, m: mm };
  return true;
}
function applyRemindTimeInput(el) {
  const box = el.closest ? (el.closest('[data-remind-editor]') || el.closest('.d-editor')) : null;
  if (!box) return;
  const id = (el.dataset && el.dataset.id) || box.dataset.edId || selectedId;
  const t = getTask(id); if (!t) return;
  if (t.dueDate) return;
  const draft = ensureRemindDraft(t);
  if (!draft.date) return;
  const hEl = box.querySelector('[data-act="remind-h"]');
  const mEl = box.querySelector('[data-act="remind-m"]');
  const hv = hEl ? String(hEl.value).trim() : '';
  const mv = mEl ? String(mEl.value).trim() : '';
  const ok = applyAbsoluteReminderInput(t, draft.date, hv, mv);
  if (!ok) {
    showToast('提醒时间需晚于当前时间');
    if (hEl) hEl.value = draft.h == null ? '' : pad2(draft.h);
    if (mEl) mEl.value = draft.m == null ? '' : pad2(draft.m);
    return;
  }
  persist();
  redrawAfterReminderChange(t, { keepDetail: true, keepPopup: true });
  if (hEl) hEl.value = remindDraft.h;
  if (mEl) mEl.value = remindDraft.m;
}
function handleRemindPreset(id, min) {
  const t = getTask(id); if (!t || !t.dueDate) return;
  setTaskReminderOffset(t, Number(min) || 0);
  persist();
  redrawAfterReminderChange(t, {});
}
function handleRemindClear(id) {
  const t = getTask(id); if (!t) return;
  clearTaskReminder(t);
  if (!t.dueDate) {
    remindDraft = { taskId: t.id, date: null, h: null, m: null };
    remindCalOpen = false; remindCalView = null;
  }
  persist();
  redrawAfterReminderChange(t, {});
}
function handleRemindAbsQuick(id, kind) {
  const t = getTask(id); if (!t) return;
  let ms;
  if (kind === 'tomorrow9') {
    const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); ms = d.getTime();
  } else ms = Date.now() + 3600000;
  if (!setTaskReminderAbsolute(t, new Date(ms).toISOString())) { showToast('提醒时间需晚于当前时间'); return; }
  syncRemindDraftFromTask(t);
  persist();
  redrawAfterReminderChange(t, {});
}
function handleRemindCalToggle(id) {
  const t = getTask(id); if (!t || t.dueDate) return;
  const draft = ensureRemindDraft(t);
  remindCalOpen = !remindCalOpen;
  if (remindCalOpen) { remindCalView = null; ensureRemindCalView(draft.date); }
  persist(); // no-op but keeps helper path simple
  redrawAfterReminderChange(t, {});
}
function handleRemindCalNav(id, delta) {
  const t = getTask(id); if (!t || t.dueDate) return;
  const draft = ensureRemindDraft(t);
  ensureRemindCalView(draft.date);
  let m = remindCalView.m + (Number(delta) || 0), y = remindCalView.y;
  if (m < 0) { m = 11; y--; }
  if (m > 11) { m = 0; y++; }
  remindCalView = { y, m };
  redrawAfterReminderChange(t, {});
}
function handleRemindCalDay(id, date) {
  const t = getTask(id); if (!t || t.dueDate) return;
  const draft = ensureRemindDraft(t);
  if (!TS.isValidDateStr(date)) return;
  const sug = suggestRemindTime(date);
  const hh = draft.h != null ? draft.h : sug.h;
  const mm = draft.m != null ? draft.m : sug.m;
  const ok = applyAbsoluteReminderInput(t, date, hh, mm);
  if (!ok) { showToast('提醒时间需晚于当前时间，请调整时间'); remindCalOpen = true; redrawAfterReminderChange(t, {}); return; }
  remindCalOpen = false;
  persist();
  redrawAfterReminderChange(t, {});
}

/* ============================ 添加栏选项编辑器 ============================ */
function ensureAddOptsView() {
  if (addOptsView) return;
  if (addOpts.due && TS.isValidDateStr(addOpts.due)) addOptsView = { y: +addOpts.due.slice(0, 4), m: +addOpts.due.slice(5, 7) - 1 };
  else { const d = new Date(); addOptsView = { y: d.getFullYear(), m: d.getMonth() }; }
}
function ensureAddRemindDraft(force) {
  if (!force && addRemind._init) return;
  addRemind._init = true;
  if (addOpts.remindAt) {
    const d = new Date(addOpts.remindAt);
    if (Number.isFinite(d.getTime())) {
      addRemind.date = dateStr(d);
      addRemind.h = pad2(d.getHours());
      addRemind.m = pad2(d.getMinutes());
      return;
    }
  }
  addRemind.date = null; addRemind.h = null; addRemind.m = null;
}
function addRemindPanelHTML() {
  const idAttr = '';
  if (addOpts.due) {
    const off = addOpts.remindOffsetMin;
    const parts = off === 0 ? { n: 1, unit: 'hour' } : (off != null ? offsetParts(off) : { n: 1, unit: 'hour' });
    const unitOpts = REMIND_EDITOR_UNITS.map((u) => `<option value="${u.id}" ${u.id === parts.unit ? 'selected' : ''}>${u.label}</option>`).join('');
    const presets = REMIND_PRESETS.map((p) => `<button type="button" class="chip-btn ${off === p.min ? 'is-on' : ''}" data-act="ao-remind-preset" data-min="${p.min}" aria-pressed="${off === p.min}">${p.label}</button>`).join('');
    const eff = addEffectiveRemindAt();
    const hint = off != null && !eff ? '按当前截止时间计算已过去，添加后不会生成提醒。' : (eff ? `提醒时间：${dtLabel(eff)}` : '相对截止日期计算，不生成已过去的时间。');
    return `<div class="ao-title">提醒（截止前）</div>
      <div class="pk-quick ao-quick">${presets}</div>
      <div class="ao-row de-time"><span class="ao-lbl de-lbl">提前</span>
        <input class="ao-num" type="number" min="1" max="999" value="${parts.n}" data-act="ao-rem-n" aria-label="提前量">
        <select class="ao-time" data-act="ao-rem-u" aria-label="提前单位">${unitOpts}</select>
        <span>提醒</span>
        <button type="button" class="btn ghost btn-sm" data-act="ao-remind-clear">不提醒</button>
      </div>
      <div class="ao-hint">${esc(hint)}</div>`;
  }
  ensureAddRemindDraft();
  if (addRemindCalOpen) {
    if (!addRemindView) {
      const base = addRemind.date || today();
      addRemindView = { y: +base.slice(0, 4), m: +base.slice(5, 7) - 1 };
    }
  }
  const disabled = !addRemind.date;
  const dateLabel = addRemind.date ? shortDate(addRemind.date) : '选择日期';
  return `<div class="ao-title">提醒（绝对时间）</div>
    <div class="pk-quick ao-quick">
      <button type="button" class="chip-btn" data-act="ao-remind-quick" data-kind="1h">1 小时后</button>
      <button type="button" class="chip-btn" data-act="ao-remind-quick" data-kind="tomorrow9">明天 9:00</button>
      <button type="button" class="btn ghost btn-sm" data-act="ao-remind-clear">不提醒</button>
    </div>
    <div class="de-line">
      <button type="button" class="de-datebtn${addRemind.date ? ' on' : ''}" data-act="ao-remind-caltoggle">${ico('calendar', 'ic ic-14')} ${esc(dateLabel)} <span class="de-caret">▾</span></button>
      <span class="de-lbl">时间</span>
      <input class="de-tnum de-h" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-act="ao-remind-h" data-min="0" data-max="23" value="${addRemind.h == null ? '' : esc(addRemind.h)}" ${disabled ? 'disabled' : ''} placeholder="--" aria-label="提醒时间：时">
      <span class="de-colon">:</span>
      <input class="de-tnum de-m" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-act="ao-remind-m" data-min="0" data-max="59" value="${addRemind.m == null ? '' : esc(addRemind.m)}" ${disabled ? 'disabled' : ''} placeholder="--" aria-label="提醒时间：分">
    </div>
    ${addRemindCalOpen ? calendarHTML(addRemindView, addRemind.date, 'ao-remind-nav', 'ao-remind-day', '', '') : ''}
    <div class="ao-hint">${disabled ? '先选择日期再设置时间；' : ''}不会生成已过去的时间。</div>`;
}
function addOptionsHTML(kind) {
  if (kind === 'due') {
    ensureAddOptsView();
    const h = addOpts.due && addOpts.dueTime ? addOpts.dueTime.split(':')[0] : '';
    const m = addOpts.due && addOpts.dueTime ? addOpts.dueTime.split(':')[1] : '';
    const disabled = !addOpts.due;
    return `<div class="ao-title">截止日期</div>
      <div class="pk-quick ao-quick">${QUICK_DATES.map((q) => `<button type="button" class="chip-btn ${addOpts.due === quickDateValue(q[0]) ? 'is-on' : ''}" data-act="ao-quick" data-value="${q[0]}" aria-pressed="${addOpts.due === quickDateValue(q[0])}">${q[1]}</button>`).join('')}</div>
      <div class="de-line">
        <button type="button" class="de-datebtn${addOpts.due ? ' on' : ''}" data-act="ao-caltoggle">${ico('calendar', 'ic ic-14')} ${addOpts.due ? esc(shortDate(addOpts.due)) : '选择日期'} <span class="de-caret">▾</span></button>
        <span class="de-lbl">时间</span>
        <input class="de-tnum de-h" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-act="ao-due-h" data-min="0" data-max="23" value="${esc(h)}" ${disabled ? 'disabled' : ''} placeholder="--" aria-label="截止时间：时">
        <span class="de-colon">:</span>
        <input class="de-tnum de-m" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-act="ao-due-m" data-min="0" data-max="59" value="${esc(m)}" ${disabled ? 'disabled' : ''} placeholder="--" aria-label="截止时间：分">
        <button type="button" class="chip-btn ${addOpts.due && !addOpts.dueTime ? 'is-on' : ''}" data-act="ao-all-day" ${disabled ? 'disabled' : ''} aria-pressed="${!!(addOpts.due && !addOpts.dueTime)}">全天</button>
      </div>
      ${addOptsCalOpen ? calendarHTML(addOptsView, addOpts.due, 'ao-nav', 'ao-day', '', '') : ''}
      ${addOpts.due ? '<div class="ao-hint"><button type="button" class="link-btn" data-act="ao-clear">清除日期</button></div>' : ''}
      <div class="ao-hint">${disabled ? '先选择日期，再设置时间。' : (addOpts.dueTime ? '清除时间即「全天」。' : '全天任务按当天 23:59 截止。')}</div>`;
  }
  if (kind === 'remind') return addRemindPanelHTML();
  return `<div class="ao-title">重复规则</div><div class="ao-row pk-quick">
    ${UI_REPEATS.map((r) => `<button type="button" class="chip-btn ${addOpts.repeat === r.id ? 'is-on' : ''}" data-act="ao-repeat" data-value="${r.id}" aria-pressed="${addOpts.repeat === r.id}">${r.label}</button>`).join('')}
  </div>`;
}
function renderAddOptions() {
  const box = $('addOptions');
  if (!box || box.classList.contains('hidden')) return;
  box.innerHTML = addOptionsHTML(box.dataset.kind || 'due');
}
function showAddOptions(kind) {
  const box = $('addOptions');
  if (!box) return;
  const same = !box.classList.contains('hidden') && box.dataset.kind === kind;
  if (same) { closeAddOptions(); return; }
  addOptsCalOpen = false; addOptsView = null;
  if (kind === 'remind' && !addOpts.due) {
    addRemindCalOpen = false; addRemindView = null;
    addRemind._init = false;
    ensureAddRemindDraft(true);
  }
  box.dataset.kind = kind;
  box.innerHTML = addOptionsHTML(kind);
  box.classList.remove('hidden');
  syncAddToolStates();
}
function closeAddOptions() {
  const box = $('addOptions');
  if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
  addOptsCalOpen = false;
  addRemindCalOpen = false;
  syncAddToolStates();
}
function clearAddOption(key) {
  if (key === 'due') {
    addOpts.due = null; addOpts.dueTime = null; addOpts.allDay = false;
    if (addOpts.remindOffsetMin != null) addOpts.remindOffsetMin = null;
  } else if (key === 'remind') {
    addOpts.remindOffsetMin = null; addOpts.remindAt = null;
    addRemind = { date: null, h: null, m: null, _init: false };
  } else if (key === 'repeat') addOpts.repeat = 'none';
  if (!$('addOptions').classList.contains('hidden')) renderAddOptions();
  renderAddPreview();
}
function handleAddDueDay(date) {
  if (!TS.isValidDateStr(date)) return;
  addOpts.due = date;
  addOpts.allDay = false;
  addOpts.dueTime = defaultDueTimeFor(date);
  addOptsCalOpen = false;
  addOptsView = null;
  if (!$('addOptions').classList.contains('hidden')) renderAddOptions();
  renderAddPreview();
}
function handleAddDueTimeChange(el) {
  if (!addOpts.due) return;
  const box = el.closest ? el.closest('#addOptions') : null;
  if (!box) return;
  const hEl = box.querySelector('[data-act="ao-due-h"]');
  const mEl = box.querySelector('[data-act="ao-due-m"]');
  const hv = hEl ? String(hEl.value).trim() : '';
  const mv = mEl ? String(mEl.value).trim() : '';
  if (!hv || !mv) {
    addOpts.dueTime = null; addOpts.allDay = true;
    if (hEl) hEl.value = '';
    if (mEl) mEl.value = '';
  } else {
    const h = pad2(clampInt(hv, 0, 23, 0));
    const mm = pad2(clampInt(mv, 0, 59, 0));
    addOpts.dueTime = `${h}:${mm}`;
    addOpts.allDay = false;
    if (hEl) hEl.value = h;
    if (mEl) mEl.value = mm;
  }
  renderAddPreview();
}
function handleAddRemindOffsetChange(el) {
  if (!addOpts.due) return;
  const box = el.closest ? el.closest('#addOptions') : null;
  if (!box) return;
  const nEl = box.querySelector('[data-act="ao-rem-n"]');
  const uEl = box.querySelector('[data-act="ao-rem-u"]');
  const n = clampInt(nEl && nEl.value, 1, 999, 1);
  const unit = (uEl && uEl.value) || 'hour';
  addOpts.remindOffsetMin = n * unitMinutes(unit);
  addOpts.remindAt = null;
  renderAddPreview();
}
function applyAddAbsoluteReminder() {
  if (!addRemind.date) return false;
  const hh = pad2(clampInt(addRemind.h, 0, 23, 0));
  const mm = pad2(clampInt(addRemind.m, 0, 59, 0));
  const ms = new Date(`${addRemind.date}T${hh}:${mm}:00`).getTime();
  if (!Number.isFinite(ms) || ms <= Date.now()) return false;
  addOpts.remindAt = new Date(ms).toISOString();
  addOpts.remindOffsetMin = null;
  addRemind.h = hh; addRemind.m = mm;
  return true;
}
function handleAddRemindTimeChange(el) {
  if (addOpts.due || !addRemind.date) return;
  const box = el.closest ? el.closest('#addOptions') : null;
  if (!box) return;
  const hEl = box.querySelector('[data-act="ao-remind-h"]');
  const mEl = box.querySelector('[data-act="ao-remind-m"]');
  const hv = hEl ? String(hEl.value).trim() : '';
  const mv = mEl ? String(mEl.value).trim() : '';
  const prevH = addRemind.h, prevM = addRemind.m;
  addRemind.h = hv; addRemind.m = mv;
  if (!applyAddAbsoluteReminder()) {
    addRemind.h = prevH; addRemind.m = prevM;
    showToast('提醒时间需晚于当前时间');
    if (hEl) hEl.value = prevH == null ? '' : prevH;
    if (mEl) mEl.value = prevM == null ? '' : prevM;
    return;
  }
  renderAddPreview();
}
/* ---------- 迷你面板添加截止日期小窗 ---------- */
function ensureMiniView() {
  if (miniView) return;
  if (miniAddOpts.due && TS.isValidDateStr(miniAddOpts.due)) miniView = { y: +miniAddOpts.due.slice(0, 4), m: +miniAddOpts.due.slice(5, 7) - 1 };
  else { const d = new Date(); miniView = { y: d.getFullYear(), m: d.getMonth() }; }
}
function miniDuePanelHTML() {
  ensureMiniView();
  const h = miniAddOpts.due && miniAddOpts.dueTime ? miniAddOpts.dueTime.split(':')[0] : '';
  const m = miniAddOpts.due && miniAddOpts.dueTime ? miniAddOpts.dueTime.split(':')[1] : '';
  const disabled = !miniAddOpts.due;
  return `<div class="ed-head">截止日期</div>
    <div class="de-line">
      <button type="button" class="de-datebtn${miniAddOpts.due ? ' on' : ''}" data-act="mini-caltoggle">${ico('calendar', 'ic ic-14')} ${miniAddOpts.due ? esc(shortDate(miniAddOpts.due)) : '选择日期'} <span class="de-caret">▾</span></button>
      <span class="de-lbl">时间</span>
      <input class="de-tnum de-h" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-act="mini-due-h" data-min="0" data-max="23" value="${esc(h)}" ${disabled ? 'disabled' : ''} placeholder="--" aria-label="截止时间：时">
      <span class="de-colon">:</span>
      <input class="de-tnum de-m" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-act="mini-due-m" data-min="0" data-max="59" value="${esc(m)}" ${disabled ? 'disabled' : ''} placeholder="--" aria-label="截止时间：分">
      <button type="button" class="chip-btn ${miniAddOpts.due && !miniAddOpts.dueTime ? 'is-on' : ''}" data-act="mini-all-day" ${disabled ? 'disabled' : ''} aria-pressed="${!!(miniAddOpts.due && !miniAddOpts.dueTime)}">全天</button>
    </div>
    ${miniCalOpen ? calendarHTML(miniView, miniAddOpts.due, 'mini-nav', 'mini-day', '', '') : ''}
    <div class="ed-hint">${miniAddOpts.due && !miniAddOpts.dueTime ? '全天任务按当天 23:59 截止' : (!miniAddOpts.due ? '先选择日期，再设置时间' : '')}</div>`;
}
function openMiniAddDue(anchor) {
  miniView = null; miniCalOpen = false; ensureMiniView();
  menuAt(anchor, `<div class="ed-pop ed-mini-due" data-add-ed="1">${miniDuePanelHTML()}</div>`);
}
function refreshMiniAddDue() {
  const box = document.querySelector('.ed-pop[data-add-ed]');
  if (box) { box.innerHTML = miniDuePanelHTML(); positionMenu(); }
}

/* ============================ 菜单 / 弹层 ============================ */
function showMenu(html, x, y, anchor = null) {
  const m = $('popMenu');
  if (menuDesired.anchor && menuDesired.anchor !== anchor && menuDesired.anchor.setAttribute) {
    menuDesired.anchor.setAttribute('aria-expanded', 'false');
  }
  m.style.maxHeight = '';
  m.style.overflowY = '';
  m.innerHTML = html;
  m.classList.remove('hidden');
  m.setAttribute('role', /pm-item|mi-item/.test(html) ? 'menu' : 'dialog');
  menuDesired = { x, y, anchor };
  if (anchor && anchor.setAttribute) anchor.setAttribute('aria-expanded', 'true');
  positionMenu();
}
function menuAt(anchor, html) {
  if (!anchor || !anchor.getBoundingClientRect) { showMenu(html, 8, 8, anchor); return; }
  const r = anchor.getBoundingClientRect();
  showMenu(html, r.left, r.bottom + 4, anchor);
}
function positionMenu() {
  const m = $('popMenu');
  if (!m || m.classList.contains('hidden')) return;
  const pad = 8;
  const r = m.getBoundingClientRect();
  let x = menuDesired.x, y = menuDesired.y;
  const anchor = menuDesired.anchor;
  if (anchor && anchor.isConnected && anchor.getBoundingClientRect) {
    const a = anchor.getBoundingClientRect();
    const below = innerHeight - a.bottom - 4 - pad;
    const above = a.top - 4 - pad;
    if (r.height > below && above > below) y = a.top - 4 - r.height;
    else y = a.bottom + 4;
  }
  if (r.height > innerHeight - pad * 2) {
    m.style.maxHeight = (innerHeight - pad * 2) + 'px';
    m.style.overflowY = 'auto';
    const r2 = m.getBoundingClientRect();
    y = pad;
    x = Math.max(pad, Math.min(x, innerWidth - r2.width - pad));
  } else {
    y = Math.max(pad, Math.min(y, innerHeight - r.height - pad));
    x = Math.max(pad, Math.min(x, innerWidth - r.width - pad));
  }
  m.style.left = x + 'px'; m.style.top = y + 'px';
}
function closeMenu(keepFocus) {
  const m = $('popMenu');
  const hadFocus = !!(m && m.contains(document.activeElement));
  const anchor = menuDesired.anchor;
  if (anchor && anchor.setAttribute) anchor.setAttribute('aria-expanded', 'false');
  if (m) { m.classList.add('hidden'); m.innerHTML = ''; }
  menuDesired = { x: 0, y: 0, anchor: null };
  if (!keepFocus && hadFocus && anchor && anchor.isConnected && typeof anchor.focus === 'function') {
    try { anchor.focus({ preventScroll: true }); } catch (_) { /* 忽略 */ }
  }
}
function pmItem(cmd, iconName, label, value = '', extra = '') {
  return `<div class="pm-item mi ${extra}" role="menuitem" tabindex="-1" data-cmd="${cmd}" data-value="${esc(value)}"><span class="pm-icon mi-icon">${ico(iconName, 'ic ic-16')}</span><span class="pm-label">${label}</span></div>`;
}
function moreMenuHTML() {
  return `<div class="pm-head m-head">排序方式</div>${SORTS.map(([v, n]) =>
    `<div class="pm-item mi" role="menuitem" tabindex="-1" data-cmd="sort" data-value="${v}"><span class="pm-icon mi-icon">${ico('sort', 'ic ic-16')}</span><span class="pm-label">${n}</span>${state.settings.sort === v ? `<span class="pm-check mi-end">${ico('check', 'ic ic-14')}</span>` : ''}</div>`).join('')}
    <div class="pm-sep m-sep"></div>
    ${pmItem('toggle-completed', state.settings.showCompleted ? 'eye-off' : 'eye', state.settings.showCompleted ? '隐藏已完成任务' : '显示已完成任务')}
    ${pmItem('clear-completed', 'check-circle', '清除已完成任务')}
    <div class="pm-sep m-sep"></div>
    ${pmItem('export-excel', 'excel', '导出到 Excel')}`;
}
function listMenuHTML(id) {
  const l = getList(id); if (!l) return '';
  return `${pmItem('rename-list', 'note', '重命名列表', id)}
    <div class="pm-head m-head">列表颜色</div><div class="theme-grid m-swatches">${LIST_COLORS.map((c, i) =>
      `<button type="button" class="theme-swatch swatch ${l.color === c ? 'sel is-sel' : ''}" role="menuitemradio" tabindex="-1" aria-checked="${l.color === c}" aria-label="列表颜色：${LIST_COLOR_NAMES[i] || c}" data-cmd="list-color" data-value="${c}" data-list="${esc(id)}" style="background:${c}" title="颜色：${LIST_COLOR_NAMES[i] || c}"></button>`).join('')}</div>
    <div class="pm-sep m-sep"></div>${pmItem('delete-list', 'trash', '删除此列表', id, 'danger is-danger')}`;
}
function taskMenuHTML(id) {
  const t = getTask(id);
  if (!t) return '';
  const item = (cmd, iconName, label, extra = '') => `<div class="pm-item mi ${extra}" role="menuitem" tabindex="-1" data-cmd="${cmd}" data-task="${esc(id)}"><span class="pm-icon mi-icon">${ico(iconName, 'ic ic-16')}</span><span class="pm-label">${label}</span></div>`;
  const parent = (cmd, iconName, label) => `<div class="pm-item mi" role="menuitem" tabindex="-1" data-cmd="${cmd}" data-task="${esc(id)}"><span class="pm-icon mi-icon">${ico(iconName, 'ic ic-16')}</span><span class="pm-label">${label}</span><span class="pm-arrow mi-end mi-arrow">${ico('right', 'ic ic-14')}</span></div>`;
  return [
    item('task-important', 'star', t.important ? '取消重要标记' : '标记为重要'),
    item('task-complete', 'check-circle', t.completed ? '标记为未完成' : '标记为已完成'),
    '<div class="pm-sep m-sep"></div>',
    item('task-due-today', 'today', '今天到期'),
    item('task-due-tomorrow', 'calendar', '明天到期'),
    '<div class="pm-sep m-sep"></div>',
    item('task-new-list', 'plus', '根据此任务创建新列表'),
    parent('task-move-sub', 'move', '将任务移动到…'),
    parent('task-copy-sub', 'copy', '将任务复制到…'),
    '<div class="pm-sep m-sep"></div>',
    item('task-delete', 'trash', '删除任务', 'danger is-danger'),
  ].join('');
}
function taskSubMenuHTML(id, kind) {
  const t = getTask(id);
  if (!t) return '';
  return `<div class="pm-item mi pm-back" role="menuitem" tabindex="-1" data-cmd="task-sub-back"><span class="pm-icon mi-icon">${ico('back', 'ic ic-16')}</span><span class="pm-label">返回</span></div>
    <div class="pm-head m-head">${kind === 'move' ? '将任务移动到…' : '将任务复制到…'}</div>` +
    state.lists.map((l) => `<div class="pm-item mi" role="menuitem" tabindex="-1" data-cmd="task-${kind}" data-task="${esc(id)}" data-value="${esc(l.id)}">
      <span class="pm-icon mi-icon"><span class="list-dot" style="background:${esc(l.color)};margin:0"></span></span>
      <span class="pm-label">${esc(l.name)}</span>
      ${t.listId === l.id ? `<span class="pm-check mi-end">${ico('check', 'ic ic-14')}</span>` : ''}</div>`).join('');
}
function miniViewMenuHTML() {
  const row = (val, label, iconName, color) => `<div class="pm-item mi" role="menuitem" tabindex="-1" data-cmd="mini-view" data-value="${esc(val)}">
    <span class="pm-icon mi-icon">${iconName === 'dot'
      ? `<span class="list-dot" style="background:${esc(color)};margin:0"></span>`
      : ico(iconName, 'ic ic-16')}</span>
    <span class="pm-label">${esc(label)}</span>
    ${view === val ? `<span class="pm-check mi-end">${ico('check', 'ic ic-14')}</span>` : ''}</div>`;
  return `<div class="pm-head m-head">切换视图</div>` +
    SMART.map((s) => row(s.id, s.label, s.icon, '')).join('') +
    `<div class="pm-sep m-sep"></div>` +
    state.lists.map((l) => row('list:' + l.id, l.name, 'dot', l.color)).join('');
}

/* ============================ 设置弹窗 ============================ */
function settingsHTML() {
  const s = state.settings;
  const tabs = [
    { id: 'appearance', label: '外观' },
    { id: 'behavior', label: '行为' },
    { id: 'data', label: '数据' },
    { id: 'about', label: '关于' },
  ];
  if (!tabs.some((t) => t.id === settingsTab)) settingsTab = 'appearance';
  const tabHtml = tabs.map((t) => `<button type="button" class="settings-tab ${settingsTab === t.id ? 'active is-active' : ''}" role="tab" id="settingsTab-${t.id}" aria-selected="${settingsTab === t.id}" aria-controls="settingsPanel" data-act="settings-tab" data-tab="${t.id}">${t.label}</button>`).join('');
  let panel = '';
  if (settingsTab === 'appearance') panel = appearanceSettingsHTML(s);
  else if (settingsTab === 'behavior') panel = behaviorSettingsHTML(s);
  else if (settingsTab === 'data') panel = dataSettingsHTML();
  else panel = aboutSettingsHTML();
  return `<div class="settings-tabs" role="tablist" aria-label="设置分类">${tabHtml}</div><div class="settings-panel" id="settingsPanel" role="tabpanel" aria-labelledby="settingsTab-${settingsTab}">${panel}</div>`;
}
function appearanceSettingsHTML(s) {
  const dark = effectiveThemeOption().dark;
  const themeName = (THEME_OPTIONS.find((t) => t.id === s.theme) || THEME_OPTIONS[0]).name;
  const themeBtns = THEME_OPTIONS.map((t) =>
    `<button type="button" class="theme-swatch ${s.theme === t.id ? 'sel is-sel' : ''}" data-act="set-theme-color" data-value="${t.id}" title="${t.name}" aria-label="主题色：${t.name}" aria-pressed="${s.theme === t.id}" style="background:${t.swatch}"></button>`).join('');
  const accentBtns = ACCENT_OPTIONS.map((a) => {
    const c = dark ? a.dark : a.light;
    return `<button type="button" class="ink-opt" role="radio" aria-checked="${s.accent === a.id}" data-act="set-accent" data-value="${a.id}"><i style="--c:${c};background:${c}"></i>${a.name}</button>`;
  }).join('');
  return `<div class="st-group"><div class="st-title">主题色</div>
      <div class="theme-grid" role="group" aria-label="主题色">${themeBtns}</div>
      <div class="st-hint">当前：${esc(themeName)}。暖纸 / 霜白为浅色，墨夜 / 黛夜为深色；与强调色相互独立。</div>
    </div>
    <div class="st-group"><div class="st-title">强调色</div>
      <div class="st-row" role="radiogroup" aria-label="强调色">${accentBtns}</div>
      <div class="st-hint">强调色用于主按钮、当前导航、选中行与焦点环。</div>
    </div>`;
}
function behaviorSettingsHTML(s) {
  const up = s.upcoming;
  const hh = String(s.defaultDueTime || '17:00').slice(0, 2);
  const mm = String(s.defaultDueTime || '17:00').slice(3);
  const sw = (key, on, label) => `<button type="button" class="st-toggle ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(label)}" data-act="${key === 'autostart' ? 'settings-autostart' : 'toggle-setting'}" ${key === 'autostart' ? '' : `data-key="${key}"`}><span class="st-knob"></span></button>`;
  return `<div class="st-group"><div class="st-title">任务行为</div>
      <div class="st-row st-row-between"><span>添加截止日期时默认提醒</span>${sw('autoRemindOnDue', !!s.autoRemindOnDue, '添加截止日期时默认提醒')}</div>
      <div class="st-hint">开启后按默认提醒提前量生成，永不生成已过去的时间；默认关闭。</div>
      <div class="st-row st-row-between"><span>勾选全部步骤时自动完成任务</span>${sw('autoCompleteOnSteps', !!s.autoCompleteOnSteps, '勾选全部步骤时自动完成任务')}</div>
      <div class="st-hint">关闭时，步骤全部勾选不会自动完成主任务。</div>
    </div>
    <div class="st-group"><div class="st-title">窗口与启动</div>
      <div class="st-row st-row-between"><span>点击关闭按钮</span><div class="seg-wide" role="group" aria-label="点击关闭按钮">
        <button type="button" class="seg-btn ${winConfig.closeAction === 'tray' ? 'active' : ''}" data-act="set-close-action" data-value="tray" aria-pressed="${winConfig.closeAction === 'tray'}">收到托盘</button>
        <button type="button" class="seg-btn ${winConfig.closeAction === 'quit' ? 'active' : ''}" data-act="set-close-action" data-value="quit" aria-pressed="${winConfig.closeAction === 'quit'}">退出</button>
      </div></div>
      <div class="st-row st-row-between"><span>开机自启</span>${sw('autostart', autoStartState, '开机自启')}</div>
    </div>
    <div class="st-group"><div class="st-title">即将到期</div>
      <div class="st-row"><span>将未来</span>
        <input class="st-num" type="number" min="1" max="999" value="${up.n}" data-set="up-n" aria-label="即将到期：数量">
        <select class="st-select" data-set="up-unit" aria-label="即将到期：时间单位">${UPCOMING_UNITS.map((u) => `<option value="${u.id}" ${up.unit === u.id ? 'selected' : ''}>${u.label}</option>`).join('')}</select>
        <span>内到期的任务自动列入</span></div>
      <div class="st-hint">视图副标题会注明包含已逾期任务。</div>
    </div>
    <div class="st-group"><div class="st-title">托盘</div>
      <div class="st-row"><span>菜单顶部显示</span>
        <select class="st-select" data-set="tray-list" aria-label="托盘菜单顶部显示的清单">${TRAY_SOURCES.map((x) => `<option value="${x.id}" ${s.trayList === x.id ? 'selected' : ''}>${x.label}</option>`).join('')}</select></div>
      <div class="st-hint">托盘右键菜单顶部会列出该清单中按截止日期排序的前 5 项，点击可打开对应任务详情。</div>
    </div>
    <div class="st-group"><div class="st-title">默认时间</div>
      <div class="st-row"><span>截止时间</span><span class="de-time"><input class="de-tnum de-h" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-set="def-due-time-h" data-min="0" data-max="23" value="${esc(hh)}" aria-label="默认截止时间：时"><span class="de-colon">:</span><input class="de-tnum de-m" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-set="def-due-time-m" data-min="0" data-max="59" value="${esc(mm)}" aria-label="默认截止时间：分"></span></div>
      <div class="st-row"><span>默认提醒</span><span>提前</span>
        <input class="st-num" type="number" min="1" max="999" value="${s.defaultRemind.n}" data-set="def-rem-n" aria-label="默认提醒提前量">
        <select class="st-select" data-set="def-rem-unit" aria-label="默认提醒时间单位">${UPCOMING_UNITS.map((u) => `<option value="${u.id}" ${s.defaultRemind.unit === u.id ? 'selected' : ''}>${u.label}</option>`).join('')}</select>
        <span>提醒</span></div>
      <div class="st-hint">设置截止日期时默认填入该时间；若默认时间当天已过，则自动退回「全天」。</div>
    </div>`;
}
function dataSettingsHTML() {
  const info = appInfo || {};
  const backupsHint = info.backupsDir ? `备份目录：${esc(info.backupsDir)}` : '';
  const canOpenDir = typeof API.openBackupsDir === 'function';
  return `<div class="st-group"><div class="st-title">数据备份</div>
      <div class="st-actions">
        <button type="button" class="btn ghost" data-act="settings-export">导出数据备份</button>
        <button type="button" class="btn ghost" data-act="settings-import">导入数据备份</button>
        ${canOpenDir ? '<button type="button" class="btn ghost" data-act="open-backups-dir">打开备份目录</button>' : ''}
      </div>
      <div class="st-hint">导入前会自动备份当前数据，并先显示将导入的任务 / 列表数量。${backupsHint ? '<br>' + backupsHint : ''}</div>
      ${corruptBackupPath ? `<div class="st-hint">损坏数据文件备份：<span style="word-break:break-all">${esc(corruptBackupPath)}</span></div>` : ''}
    </div>
    <div class="st-group"><div class="st-actions"><button type="button" class="btn danger" data-act="settings-clear">清空所有数据</button></div>
      <div class="st-hint">将删除全部任务、列表与设置，无法撤销。</div>
    </div>`;
}
function aboutSettingsHTML() {
  const info = appInfo || {};
  return `<div class="st-group"><div class="st-title">关于</div>
      <div class="st-about">
        <div class="st-ver">版本 v${esc(info.version || '1.4.0')}</div>
        类 Microsoft To Do 的纯本地离线任务清单，无需联网、数据仅保存在本机。<br>
        作者：<b>nsq4926</b> · GitHub：<a href="#" data-act="open-github">github.com/nsq4926/ToDoLocal</a>
        ${info.dataFile ? `<div class="st-hint" style="word-break:break-all;margin-top:6px">数据文件：${esc(info.dataFile)}</div>` : ''}
        ${corruptBackupPath ? `<div class="st-hint" style="word-break:break-all">损坏文件备份：${esc(corruptBackupPath)}</div>` : ''}
      </div>
    </div>
    <div class="st-group"><div class="st-title">安全说明</div>
      <div class="st-hint">为兼容部分机器，Chromium 沙箱默认关闭；应用已启用严格 CSP 与导入数据净化，只加载本地文件。托盘图标常驻与任务栏身份会写入当前用户注册表（HKCU），不写入系统级目录。</div>
    </div>`;
}
function renderSettings(keepScroll = true) {
  const body = $('settingsBody');
  if (!body) return;
  const top = body.scrollTop;
  body.innerHTML = settingsHTML();
  body.scrollTop = keepScroll ? top : 0;
}
async function openSettings() {
  settingsOpener = document.activeElement;
  closeMenu();
  closeAddOptions();
  await refreshAutoStart();
  try { if (typeof API.info === 'function') appInfo = await API.info(); } catch (_) { /* 忽略 */ }
  await loadWinConfig();
  renderSettings(false);
  const mask = $('settingsMask');
  if (mask) mask.classList.remove('hidden');
  setTimeout(() => {
    const tab = mask && mask.querySelector('.settings-tab.is-active');
    if (tab) tab.focus({ preventScroll: true });
  }, 0);
}
function closeSettings() {
  const mask = $('settingsMask');
  if (mask) mask.classList.add('hidden');
  const op = settingsOpener;
  settingsOpener = null;
  if (op && document.contains(op) && typeof op.focus === 'function') {
    try { op.focus({ preventScroll: true }); } catch (_) { /* 忽略 */ }
  }
}
function setThemeColor(value) {
  if (!THEME_OPTIONS.some((t) => t.id === value)) return;
  state.settings.theme = value;
  applyTheme();
  persist();
  renderSettings();
  const btn = document.querySelector(`#settingsBody [data-act="set-theme-color"][data-value="${value}"]`);
  if (btn) btn.focus({ preventScroll: true });
}
function setAccent(value) {
  if (!ACCENT_OPTIONS.some((a) => a.id === value)) return;
  state.settings.accent = value;
  applyTheme();
  persist();
  renderSettings();
  const btn = document.querySelector(`#settingsBody [data-act="set-accent"][data-value="${value}"]`);
  if (btn) btn.focus({ preventScroll: true });
}
function toggleSetting(key) {
  if (key === 'autostart') { toggleAutoStart(); return; }
  if (!['autoRemindOnDue', 'autoCompleteOnSteps'].includes(key)) return;
  state.settings[key] = !state.settings[key];
  persist();
  renderSettings();
  const btn = document.querySelector(`#settingsBody [data-act="toggle-setting"][data-key="${key}"]`);
  if (btn) btn.focus({ preventScroll: true });
  showToast(`${key === 'autoRemindOnDue' ? '添加截止时默认提醒' : '全部步骤完成时自动完成任务'}：${state.settings[key] ? '已开启' : '已关闭'}`);
}
async function toggleAutoStart() {
  try {
    const next = await API.setAutoStart(!autoStartState);
    autoStartState = !!next;
    renderSettings();
    showToast(autoStartState ? '已开启开机自启' : '已关闭开机自启');
  } catch (_) { showToast('切换开机自启失败'); }
}
async function setCloseAction(value) {
  if (value !== 'tray' && value !== 'quit') return;
  await updateWinConfig({ closeAction: value });
  renderSettings();
  const btn = document.querySelector(`#settingsBody [data-act="set-close-action"][data-value="${value}"]`);
  if (btn) btn.focus({ preventScroll: true });
  showToast(value === 'tray' ? '关闭按钮将收进托盘' : '关闭按钮将退出应用');
}

/* ============================ Modal / Toast / Focus ============================ */
function showModal({ title, body, okText = '确定', onOk = null, info = false, blocking = false }) {
  modalBlocking = !!blocking;
  modalOpener = document.activeElement;
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = body || '';
  $('modalOk').textContent = okText;
  $('modalOk').className = info ? 'btn ghost' : 'btn danger';
  $('modalCancel').classList.toggle('hidden', info);
  modalOkFn = onOk;
  const mask = $('modalMask');
  mask.classList.remove('hidden');
  const ok = $('modalOk');
  if (ok) ok.focus({ preventScroll: true });
}
function closeModal() {
  const mask = $('modalMask');
  if (!mask || mask.classList.contains('hidden')) return;
  mask.classList.add('hidden');
  modalOkFn = null;
  modalBlocking = false;
  const op = modalOpener;
  modalOpener = null;
  if (op && document.contains(op) && typeof op.focus === 'function') {
    try { op.focus({ preventScroll: true }); } catch (_) { /* 忽略 */ }
  }
}
function showToast(text, opts) {
  opts = opts || {};
  const el = $('toast');
  if (!el) return;
  const txt = $('toastText');
  if (txt) txt.textContent = text || '';
  else el.textContent = text || '';
  toastActionFn = typeof opts.onAction === 'function' ? opts.onAction : null;
  const act = $('toastAction');
  if (act) {
    if (opts.action && toastActionFn) {
      act.textContent = opts.action;
      act.classList.remove('hidden');
    } else {
      act.classList.add('hidden');
      act.textContent = '';
    }
  }
  el.classList.add('show', 'is-show');
  clearTimeout(toastTimer);
  const dur = Number(opts.duration) > 0 ? Number(opts.duration) : (opts.action ? 5000 : 2600);
  toastTimer = setTimeout(() => hideToast(), dur);
}
function hideToast() {
  clearTimeout(toastTimer);
  const el = $('toast');
  if (el) el.classList.remove('show', 'is-show');
  toastActionFn = null;
}
function trapFocus(container, e) {
  if (!container) return;
  const f = Array.from(container.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'))
    .filter((el) => !el.disabled && el.offsetParent !== null && !el.classList.contains('hidden'));
  if (!f.length) return;
  const i = f.indexOf(document.activeElement);
  if (e.shiftKey) {
    if (i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
  } else if (i === -1 || i === f.length - 1) {
    e.preventDefault();
    f[0].focus();
  }
}

/* ============================ 任务操作 ============================ */
function newOrder() {
  return state.tasks.reduce((m, t) => Math.max(m, Number(t.order) || 0), 0) + 1;
}
function buildTaskFromAdd(title, opts, listOverride) {
  const opt = opts || {};
  const extra = {
    title,
    order: newOrder(),
    listId: listOverride || listIdOfView() || defaultListId(),
  };
  if (!isSearching()) {
    if (view === 'important') extra.important = true;
  }
  let dueDate = opt.due && TS.isValidDateStr(opt.due) ? opt.due : null;
  let dueTime = null;
  if (dueDate) dueTime = opt.dueTime !== undefined ? opt.dueTime : defaultDueTimeFor(dueDate);
  if (dueTime && !TS.isValidTimeStr(dueTime)) dueTime = null;
  if (!dueDate && !isSearching() && (view === 'upcoming' || view === 'planned')) {
    dueDate = today();
    dueTime = opt.allDay ? null : defaultDueTimeFor(dueDate);
  }
  extra.dueDate = dueDate || null;
  extra.dueTime = dueDate ? (dueTime || null) : null;
  extra.repeat = TS.normalizeRepeatValue(opt.repeat || 'none');
  if (extra.repeat !== 'none' && extra.dueDate) extra.repeatAnchorDay = Number(extra.dueDate.slice(8, 10)) || null;
  let remindAt = null, remindOffsetMin = null;
  if (extra.dueDate) {
    if (opt.remindOffsetMin != null) {
      remindOffsetMin = Math.max(0, Math.round(opt.remindOffsetMin));
      const due = TS.dueStamp(extra);
      remindAt = Number.isFinite(due) ? TS.safeRemindAt(due, remindOffsetMin, Date.now()) : null;
    } else if (opt.remindAt) {
      const ms = new Date(opt.remindAt).getTime();
      if (Number.isFinite(ms) && ms > Date.now()) remindAt = new Date(ms).toISOString();
    } else if (state.settings.autoRemindOnDue) {
      const iso = TS.defaultRemindFor(extra.dueDate, extra.dueTime, state.settings.defaultRemind, Date.now());
      if (iso) {
        remindAt = iso;
        const due = TS.dueStamp(extra);
        if (Number.isFinite(due)) remindOffsetMin = Math.max(0, Math.round((due - new Date(iso).getTime()) / 60000));
      }
    }
  } else if (opt.remindAt) {
    const ms = new Date(opt.remindAt).getTime();
    if (Number.isFinite(ms) && ms > Date.now()) remindAt = new Date(ms).toISOString();
  }
  extra.remindAt = remindAt;
  extra.remindOffsetMin = remindOffsetMin;
  extra.reminded = false;
  return mkTask(title, extra);
}
function addTask() {
  const input = $('addInput');
  if (!input) return;
  const title = input.value.trim();
  if (!title) { input.focus(); return; }
  const task = buildTaskFromAdd(title, addOpts);
  state.tasks.push(task);
  input.value = '';
  const submit = $('addSubmit'); if (submit) submit.classList.add('hidden');
  resetAddOpts();
  closeAddOptions();
  renderAddPreview();
  persist();
  if (view === 'todaydone' && !isSearching()) {
    view = 'list:' + task.listId;
    selectedId = null; detailEditor = null;
    animateListOnce = true;
    renderAll();
    const l = getList(task.listId);
    showToast(`任务已添加到「${l ? l.name : '列表'}」，已切换到该列表`);
  } else {
    renderAll();
  }
  input.focus();
}
function addMiniTask() {
  const input = $('miniAddInput');
  if (!input) return;
  const title = input.value.trim();
  if (!title) { input.focus(); return; }
  const task = buildTaskFromAdd(title, miniAddOpts);
  state.tasks.push(task);
  input.value = '';
  resetMiniAddOpts();
  const btn = $('miniAddDue'); if (btn) btn.classList.remove('on', 'is-on');
  closeMenu();
  persist();
  if (view === 'todaydone' && !isSearching()) {
    view = 'list:' + task.listId;
    selectedId = null; miniDetail = false;
    renderAll();
    const l = getList(task.listId);
    showToast(`任务已添加到「${l ? l.name : '列表'}」，已切换到该列表`);
  } else {
    renderAll();
  }
  input.focus();
}
function applyCompletion(t, flag) {
  if (flag === t.completed) return null;
  let spawned = null;
  if (flag) {
    t.completed = true;
    t.completedAt = Date.now();
    if (t.repeat && t.repeat !== 'none') spawned = spawnRepeat(t, t.completedAt);
  } else {
    t.completed = false;
    t.completedAt = null;
    const kill = state.tasks.filter((x) => x.repeatFrom === t.id && !x.completed).map((x) => x.id);
    if (kill.length) state.tasks = state.tasks.filter((x) => !kill.includes(x.id));
  }
  t.updatedAt = Date.now();
  return spawned;
}
function spawnRepeat(t, completedAt) {
  const ts = Number.isFinite(completedAt) ? completedAt : Date.now();
  const nd = TS.nextDue(t, ts);
  const next = mkTask(t.title, {
    listId: t.listId,
    important: t.important,
    dueDate: nd.dueDate,
    dueTime: nd.dueTime,
    repeat: t.repeat,
    repeatRule: t.repeat === 'custom' ? nd.repeatRule : null,
    repeatAnchorDay: nd.repeatAnchorDay,
    repeatFrom: t.id,
    note: t.note,
    steps: (t.steps || []).map((s) => ({ id: uid(), title: s.title, done: false })),
    workspace: wsItems(t).map((w) => ({ path: w.path, kind: wsKind(w) })),
    order: newOrder(),
  });
  let offset = t.remindOffsetMin;
  if (offset == null && t.dueDate && t.remindAt) offset = TS.deriveRemindOffset(t);
  if (next.dueDate && offset != null) {
    next.remindOffsetMin = offset;
    const due = dueStamp(next);
    next.remindAt = Number.isFinite(due) ? TS.safeRemindAt(due, offset, Date.now()) : null;
    next.reminded = false;
  } else {
    const remMs = t.remindAt ? new Date(t.remindAt).getTime() : NaN;
    if (Number.isFinite(remMs) && remMs > Date.now()) {
      next.remindAt = new Date(remMs).toISOString();
      next.remindOffsetMin = null;
      next.reminded = false;
    } else {
      next.remindAt = null;
      next.remindOffsetMin = null;
      next.reminded = false;
    }
  }
  state.tasks.push(next);
  return next;
}
function completionToast(t, spawned, opts) {
  if (opts && opts.silentToast) return;
  if (t.completed) {
    const msg = spawned
      ? `已完成，下一次「${repeatLabelOf(t.repeat, t.repeatRule)}」任务已创建`
      : '已完成';
    showToast(msg, {
      action: '撤销',
      duration: 5000,
      onAction: () => {
        const cur = getTask(t.id);
        if (cur && cur.completed) toggleTask(cur.id, { animate: false, silentToast: true });
        showToast('已撤销完成');
      },
    });
  } else {
    showToast('已恢复为待办');
  }
}
function toggleTask(id, opts) {
  opts = opts || {};
  const t = getTask(id); if (!t) return;
  const row = opts.row || findTaskRow(id);
  const willComplete = !t.completed;
  const animate = willComplete && opts.animate === true && !!row && !reducedMotion();
  if (animate) {
    const before = captureRowRects();
    const spawned = applyCompletion(t, true);
    persist();
    row.classList.add('is-completing', 'is-leaving');
    const cb = row.querySelector('.checkbox');
    if (cb) cb.setAttribute('aria-checked', 'true');
    completionToast(t, spawned, opts);
    setTimeout(() => {
      renderAll();
      playFlip(before);
    }, 160);
    return;
  }
  const before = captureRowRects();
  const spawned = applyCompletion(t, willComplete);
  persist();
  renderAll();
  playFlip(before);
  completionToast(t, spawned, opts);
}
function toggleStep(taskId, sid) {
  const t = getTask(taskId); if (!t) return;
  if (t.completed) return;
  const s = (t.steps || []).find((x) => x.id === sid); if (!s) return;
  s.done = !s.done;
  t.updatedAt = Date.now();
  const steps = t.steps || [];
  if (s.done && steps.length > 0 && steps.every((x) => x.done) && state.settings.autoCompleteOnSteps) {
    const spawned = applyCompletion(t, true);
    persist();
    renderAll();
    completionToast(t, spawned, {});
    return;
  }
  persist();
  renderAll();
}
function starTask(id) {
  const t = getTask(id); if (!t) return;
  t.important = !t.important;
  t.updatedAt = Date.now();
  persist();
  renderAll();
}
function deleteTask(id) {
  const t = getTask(id); if (!t) return;
  showModal({
    title: '删除任务',
    body: `确定要删除「${esc(t.title)}」吗？此操作无法撤销。`,
    okText: '删除',
    onOk: () => {
      state.tasks = state.tasks.filter((x) => x.id !== id);
      if (selectedId === id) { selectedId = null; detailEditor = null; miniDetail = false; }
      persist(); renderAll(); showToast('任务已删除');
    },
  });
}
function updateTask(id, patch) {
  const t = getTask(id); if (!t) return null;
  const p = patch && typeof patch === 'object' ? Object.assign({}, patch) : {};
  const oldDueDate = t.dueDate, oldDueTime = t.dueTime;
  const hasDueDate = Object.prototype.hasOwnProperty.call(p, 'dueDate');
  const hasDueTime = Object.prototype.hasOwnProperty.call(p, 'dueTime');
  if (hasDueDate && p.dueDate != null && !TS.isValidDateStr(p.dueDate)) delete p.dueDate;
  if (hasDueTime && p.dueTime != null && !TS.isValidTimeStr(p.dueTime)) delete p.dueTime;
  if (Object.prototype.hasOwnProperty.call(p, 'repeat')) p.repeat = TS.normalizeRepeatValue(p.repeat);
  Object.assign(t, p);
  if (!t.dueDate) t.dueTime = null;
  const dueDateChanged = t.dueDate !== oldDueDate;
  const dueChanged = dueDateChanged || t.dueTime !== oldDueTime;
  if (t.repeat === 'none') {
    t.repeatAnchorDay = null;
    t.repeatRule = null;
  } else {
    if (t.repeat !== 'custom') t.repeatRule = null;
    else t.repeatRule = TS.normalizeRepeatRule(t.repeatRule);
    if (!t.dueDate) {
      t.repeatAnchorDay = null;
    } else if (dueDateChanged || !(Number.isInteger(t.repeatAnchorDay) && t.repeatAnchorDay >= 1 && t.repeatAnchorDay <= 31)) {
      const d = Number(String(t.dueDate).slice(8, 10));
      t.repeatAnchorDay = d >= 1 && d <= 31 ? d : null;
    }
  }
  if (hasDueDate || hasDueTime) {
    if (dueChanged) {
      if (!t.dueDate) {
        if (t.remindOffsetMin != null) {
          const remMs = t.remindAt ? new Date(t.remindAt).getTime() : NaN;
          t.remindAt = Number.isFinite(remMs) && remMs > Date.now() ? new Date(remMs).toISOString() : null;
          t.remindOffsetMin = null;
          t.reminded = false;
        }
      } else {
        if (t.remindOffsetMin == null && t.remindAt) {
          const due = dueStamp(t);
          const remMs = new Date(t.remindAt).getTime();
          if (Number.isFinite(due) && Number.isFinite(remMs)) {
            t.remindOffsetMin = remMs <= due ? Math.max(0, Math.round((due - remMs) / 60000)) : 0;
          }
        }
        if (t.remindOffsetMin != null) {
          const due = dueStamp(t);
          t.remindAt = Number.isFinite(due) ? TS.safeRemindAt(due, t.remindOffsetMin, Date.now()) : null;
          t.reminded = false;
        }
      }
    }
  }
  t.updatedAt = Date.now();
  persist();
  return t;
}
function deleteStep(taskId, sid) {
  const t = getTask(taskId); if (!t) return;
  t.steps = (t.steps || []).filter((x) => x.id !== sid);
  t.updatedAt = Date.now();
  persist(); renderAll();
}
function toggleStepsExpanded(id) {
  if (expandedSteps.has(id)) expandedSteps.delete(id);
  else expandedSteps.add(id);
  renderTasks();
}

/* ============================ 列表操作 ============================ */
function openListEditor(id) {
  const editing = id ? getList(id) : null;
  expandSidebar();
  listEditor = { id: id || null, color: editing ? editing.color : LIST_COLORS[Math.floor(Math.random() * LIST_COLORS.length)] };
  const box = $('newListEditor');
  box.classList.remove('hidden');
  box.querySelector('.nle-title').textContent = editing ? '编辑列表' : '新建列表';
  $('newListName').value = editing ? editing.name : '';
  const createBtn = $('nleCreate');
  createBtn.textContent = editing ? '保存' : '创建列表';
  $('nleDelete').classList.toggle('hidden', !editing);
  $('nleColors').innerHTML = LIST_COLORS.map((c) =>
    `<button type="button" class="nle-color swatch ${c === listEditor.color ? 'sel' : ''}" data-act="pick-color" data-color="${c}" aria-label="列表颜色" aria-pressed="${c === listEditor.color}" style="background:${c}"></button>`).join('');
  setTimeout(() => { const inp = $('newListName'); if (inp) { inp.focus(); inp.select(); } }, 30);
}
function closeListEditor() {
  listEditor = null;
  const box = $('newListEditor');
  if (box) box.classList.add('hidden');
}
function commitListEditor() {
  const name = ($('newListName').value || '').trim();
  if (!name) { $('newListName').focus(); return; }
  if (!listEditor) return;
  const editing = !!listEditor.id;
  if (listEditor.id) {
    const l = getList(listEditor.id);
    if (l) { l.name = name; l.color = listEditor.color; }
  } else {
    const id = 'l_' + uid();
    state.lists.push({ id, name, color: listEditor.color, builtin: false });
    view = 'list:' + id;
    selectedId = null; detailEditor = null;
  }
  closeListEditor();
  persist();
  animateListOnce = true;
  renderAll();
  showToast(editing ? '列表已保存' : `已创建列表「${name}」`);
}
function deleteList(id) {
  const l = getList(id); if (!l) return;
  const count = state.tasks.filter((t) => t.listId === id).length;
  showModal({
    title: '删除列表',
    body: `确定删除列表「${esc(l.name)}」吗？其中的 ${count} 项任务也会一并删除。`,
    okText: '删除列表',
    onOk: () => {
      state.tasks = state.tasks.filter((t) => t.listId !== id);
      state.lists = state.lists.filter((x) => x.id !== id);
      if (!state.lists.length) state.lists.push({ id: 'inbox', name: '任务', color: LIST_COLORS[0], builtin: true });
      if (view === 'list:' + id) view = 'upcoming';
      if (selectedId && !getTask(selectedId)) { selectedId = null; detailEditor = null; miniDetail = false; }
      if (listEditor && listEditor.id === id) closeListEditor();
      persist();
      animateListOnce = true;
      renderAll();
      showToast('列表已删除');
    },
  });
}

/* ============================ 拖拽排序 / 步骤并入 ============================ */
function captureRowRects() {
  if (!state || state.tasks.length > 200) return null;
  const map = new Map();
  const vh = window.innerHeight || 800;
  document.querySelectorAll('#taskList > .task-item, #completedList > .task-item, #miniList .mini-task').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.bottom < -80 || r.top > vh + 80) return;
    map.set(el.dataset.id, r);
  });
  return map;
}
function playFlip(before) {
  if (!before || !before.size || reducedMotion() || !state || state.tasks.length > 200) return;
  document.querySelectorAll('#taskList > .task-item, #completedList > .task-item, #miniList .mini-task').forEach((el) => {
    const b = before.get(el.dataset.id);
    if (!b) return;
    const r = el.getBoundingClientRect();
    const dy = b.top - r.top;
    if (Math.abs(dy) < 2) return;
    el.style.transition = 'none';
    el.style.transform = `translateY(${dy}px)`;
    requestAnimationFrame(() => {
      el.style.transition = 'transform 220ms cubic-bezier(.2, 0, 0, 1)';
      el.style.transform = '';
      const end = () => { el.style.transition = ''; el.removeEventListener('transitionend', end); };
      el.addEventListener('transitionend', end);
      setTimeout(end, 260);
    });
  });
}
function flipAnimate(container, selector, mutate) {
  if (!container) { mutate(); return; }
  if (reducedMotion()) { mutate(); return; }
  const first = new Map();
  container.querySelectorAll(selector).forEach((el) => first.set(el, el.getBoundingClientRect()));
  mutate();
  container.querySelectorAll(selector).forEach((el) => {
    const a = first.get(el);
    if (!a) return;
    const b = el.getBoundingClientRect();
    const dy = a.top - b.top;
    if (Math.abs(dy) > 1) {
      el.style.transition = 'none';
      el.style.transform = `translateY(${dy}px)`;
      requestAnimationFrame(() => {
        el.style.transition = 'transform 220ms cubic-bezier(.2, 0, 0, 1)';
        el.style.transform = '';
      });
    }
  });
}
function canDragReorder() {
  return !!state && state.settings.sort === 'manual' && !isSearching() && view.startsWith('list:');
}
function liveReorderTask(targetEl, before) {
  if (!canDragReorder()) return;
  const dragged = document.querySelector('.task-item.dragging');
  if (!dragged || dragged === targetEl || dragged.parentElement !== targetEl.parentElement) return;
  const container = targetEl.parentElement;
  flipAnimate(container, '.task-item', () => {
    if (before) container.insertBefore(dragged, targetEl);
    else container.insertBefore(dragged, targetEl.nextSibling);
  });
}
function liveReorderStep(targetEl, y) {
  const dragged = document.querySelector('.step-dragging');
  if (!dragged || dragged === targetEl || dragged.parentElement !== targetEl.parentElement) return;
  const container = targetEl.parentElement;
  const rect = targetEl.getBoundingClientRect();
  const before = y < rect.top + rect.height / 2;
  flipAnimate(container, '.task-step, .step-item', () => {
    if (before) container.insertBefore(dragged, targetEl);
    else container.insertBefore(dragged, targetEl.nextSibling);
  });
}
function liveReorderList(targetEl, before) {
  const dragged = document.querySelector('.list-item.list-dragging');
  if (!dragged || dragged === targetEl || dragged.parentElement !== targetEl.parentElement) return;
  const container = targetEl.parentElement;
  flipAnimate(container, '.list-item', () => {
    if (before) container.insertBefore(dragged, targetEl);
    else container.insertBefore(dragged, targetEl.nextSibling);
  });
}
function commitTaskOrder() {
  if (!canDragReorder()) return;
  const ids = Array.from(document.querySelectorAll('#taskList > .task-item')).map((el) => el.dataset.id);
  if (!ids.length) return;
  ids.forEach((id, i) => { const t = getTask(id); if (t) t.order = i; });
  persist();
}
function commitStepOrder(taskId, scope) {
  const id = taskId || (dragStep && dragStep.taskId);
  const sc = scope || (dragStep && dragStep.scope) || 'card';
  if (!id) return;
  const sel = sc === 'detail' ? '#detailInner .step-item' : `#taskList .task-steps[data-id="${id}"] .task-step`;
  const els = Array.from(document.querySelectorAll(sel));
  const t = getTask(id); if (!t) return;
  const map = new Map((t.steps || []).map((s) => [s.id, s]));
  const ordered = els.map((el) => map.get(el.dataset.sid)).filter(Boolean);
  if (ordered.length === (t.steps || []).length) { t.steps = ordered; persist(); }
}
function commitListOrder() {
  const ids = Array.from(document.querySelectorAll('#listsNav > .list-item')).map((el) => el.dataset.list);
  if (!ids.length) return;
  const map = new Map(state.lists.map((l) => [l.id, l]));
  const ordered = ids.map((id) => map.get(id)).filter(Boolean);
  if (ordered.length === state.lists.length) {
    state.lists = ordered;
    persist();
    renderSidebar();
  }
}
function makeStep(draggedId, targetId) {
  if (!draggedId || !targetId || draggedId === targetId) return;
  const src = getTask(draggedId), dst = getTask(targetId);
  if (!src || !dst) return;
  if (src.completed || dst.completed) return;
  const repeatNote = '<br>· 该任务的重复规则将不再继续';
  const doMerge = () => {
    dst.steps = (dst.steps || []).concat((src.steps || []).map((s) => ({ id: uid(), title: s.title, done: !!s.done })));
    dst.steps.push({ id: uid(), title: src.title, done: false });
    if (src.note) dst.note = dst.note ? `${dst.note}\n${src.note}` : src.note;
    const ws = wsItems(dst).slice();
    const seen = new Set(ws.map((w) => String(w.path).toLowerCase()));
    for (const w of wsItems(src)) {
      const k = String(w.path).toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      ws.push({ path: w.path, kind: w.kind });
    }
    dst.workspace = ws;
    if (src.important) dst.important = true;
    dst.updatedAt = Date.now();
    state.tasks = state.tasks.filter((t) => t.id !== draggedId);
    if (selectedId === draggedId) selectedId = dst.id;
    detailEditor = null;
    expandedSteps.add(dst.id);
    persist();
    renderAll();
    showToast('已并入为步骤');
  };
  showModal({
    title: '并入为步骤',
    body: `确定把「${esc(src.title)}」作为「${esc(dst.title)}」的步骤吗？<br><br>· 原任务的日期设置将随新主任务${repeatNote}<br>· 备注、工作区和步骤（如有）会合并到新任务`,
    okText: '并入',
    onOk: doMerge,
  });
}
function moveStepToTask(fromId, sid, toId) {
  if (!fromId || !toId || fromId === toId) return;
  const from = getTask(fromId), to = getTask(toId);
  if (!from || !to || to.completed) return;
  const idx = (from.steps || []).findIndex((x) => x.id === sid);
  if (idx < 0) return;
  const s = from.steps.splice(idx, 1)[0];
  to.steps = to.steps || [];
  to.steps.push({ id: uid(), title: s.title, done: !!s.done });
  to.updatedAt = Date.now();
  persist(); renderAll();
  showToast('步骤已移动到其他任务');
}
function createTaskFromStep(fromId, sid) {
  const from = getTask(fromId); if (!from) return null;
  const idx = (from.steps || []).findIndex((x) => x.id === sid);
  if (idx < 0) return null;
  const s = from.steps.splice(idx, 1)[0];
  const futureRem = from.remindAt && new Date(from.remindAt).getTime() > Date.now() ? from.remindAt : null;
  const nt = mkTask(s.title, {
    listId: from.listId,
    dueDate: from.dueDate,
    dueTime: from.dueTime,
    remindAt: futureRem,
    remindOffsetMin: futureRem ? (from.remindOffsetMin != null ? from.remindOffsetMin : (from.dueDate ? TS.deriveRemindOffset(from) : null)) : null,
    reminded: false,
    repeat: 'none',
    repeatRule: null,
    repeatAnchorDay: null,
    repeatFrom: null,
    important: from.important,
    order: newOrder(),
  });
  nt.completed = false; nt.completedAt = null;
  state.tasks.push(nt);
  return nt;
}
function stepToMainTask(fromId, sid) {
  const nt = createTaskFromStep(fromId, sid);
  if (!nt) return;
  persist(); renderAll();
  showToast('步骤已拖出为新任务');
}
function clearStepPlaceholder() {
  if (stepPlaceholder && stepPlaceholder.parentNode) stepPlaceholder.parentNode.removeChild(stepPlaceholder);
  stepPlaceholder = null;
}
function ensureStepPlaceholder() {
  if (!stepPlaceholder) { stepPlaceholder = document.createElement('div'); stepPlaceholder.className = 'task-placeholder'; }
  return stepPlaceholder;
}
function moveStepPlaceholder(clientY) {
  const list = $('taskList'); if (!list) return;
  const ph = ensureStepPlaceholder();
  const items = Array.from(list.children).filter((el) => el.classList && el.classList.contains('task-item'));
  let ref = null;
  for (const it of items) {
    const r = it.getBoundingClientRect();
    if (clientY < r.top + r.height / 2) { ref = it; break; }
  }
  if (ph.parentNode === list && ph.nextElementSibling === ref) return;
  flipAnimate(list, '.task-item', () => { if (ref) list.insertBefore(ph, ref); else list.appendChild(ph); });
}
function createTaskFromStepAtPlaceholder(fromId, sid) {
  const list = $('taskList');
  let insertAt = null;
  const ids = [];
  if (list) {
    for (const child of Array.from(list.children)) {
      if (child === stepPlaceholder) { insertAt = ids.length; continue; }
      if (child.classList && child.classList.contains('task-item')) ids.push(child.dataset.id);
    }
  }
  const nt = createTaskFromStep(fromId, sid);
  if (nt && insertAt !== null) { ids.splice(insertAt, 0, nt.id); ids.forEach((id, i) => { const t = getTask(id); if (t) t.order = i; }); }
  return nt;
}

/* ============================ 工作区 ============================ */
function wsAdd(items, taskId) {
  const t = getTask(taskId || selectedId);
  if (!t) return 0;
  const list = wsItems(t).slice();
  const seen = new Set(list.map((w) => String(w.path).toLowerCase()));
  let added = 0;
  for (const item of items || []) {
    const p = String((item && item.path) || item || '').trim();
    if (!p) continue;
    const key = p.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ path: p.slice(0, 4096), kind: wsKind(item) });
    added++;
  }
  if (!added) { showToast('这些内容已在工作区中'); return 0; }
  updateTask(t.id, { workspace: list });
  renderAll();
  showToast(`已添加 ${added} 项到工作区`);
  return added;
}
async function pickWorkspaceInto(mode) {
  const taskId = selectedId;
  if (!getTask(taskId)) return;
  let paths = [];
  try { paths = (await API.pickWorkspace(mode)) || []; } catch (_) { paths = []; }
  if (!paths.length) return;
  let items = [];
  try { items = await API.statPaths(paths); } catch (_) { items = paths.map((p) => ({ path: p, kind: mode === 'dir' ? 'dir' : 'file' })); }
  wsAdd(items, taskId);
}
function dropPaths(dt) {
  const out = [];
  const push = (p) => {
    const s = String(p || '').trim();
    if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
  };
  if (!dt) return out;
  for (const f of Array.from(dt.files || [])) {
    if (f.path) { push(f.path); continue; }
    try { const p = API.pathForFile(f); if (p) push(p); } catch (_) { /* 继续 */ }
  }
  if (!out.length) {
    for (const type of ['text/uri-list', 'text/plain']) {
      let raw = '';
      try { raw = dt.getData(type) || ''; } catch (_) { continue; }
      for (const line of raw.split(/\r?\n/)) {
        const s = line.trim();
        if (!s || s.startsWith('#')) continue;
        if (/^file:/i.test(s)) {
          let p = s.replace(/^file:\/\//i, '');
          if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
          try { p = decodeURIComponent(p); } catch (_) { /* 保留 */ }
          push(p.replace(/\//g, '\\'));
        } else if (/^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('\\\\')) push(s);
      }
    }
  }
  return out;
}

/* ============================ 迷你 / 模式 / 通知 ============================ */
function applyMiniMode() {
  document.body.classList.toggle('mini-mode', miniMode);
  const shell = $('appShell');
  if (shell) shell.classList.toggle('hidden', miniMode);
  const mv = $('miniView');
  if (mv) mv.classList.toggle('hidden', !miniMode);
}
function setMiniMode(flag, opts) {
  opts = opts || {};
  miniMode = Boolean(flag);
  if (state) state.settings.miniMode = miniMode;
  miniDetail = false;
  detailEditor = null;
  applyMiniMode();
  try { API.winMode(miniMode ? 'mini' : 'large'); } catch (_) { /* 忽略 */ }
  persist();
  renderAll();
  if (!opts.silent) showToast(miniMode ? '已切换到小面板' : '已切换到大面板');
}
async function togglePin() {
  pinned = !pinned;
  try { pinned = Boolean(await API.setPin(pinned)); } catch (_) { /* 保留本地状态 */ }
  for (const id of ['btnPin', 'miniPin']) {
    const btn = $(id);
    if (!btn) continue;
    btn.classList.toggle('on', pinned);
    btn.classList.toggle('is-on', pinned);
    btn.setAttribute('aria-pressed', String(pinned));
    btn.title = pinned ? '取消窗口置顶' : '窗口置顶';
    btn.setAttribute('aria-label', btn.title);
  }
  showToast(pinned ? '窗口已置顶' : '已取消置顶');
}
function switchView(v) {
  if (!v) return;
  if (v.startsWith('list:')) {
    const lid = v.slice(5);
    if (!getList(lid)) v = 'list:' + defaultListId();
  } else if (!['upcoming', 'important', 'planned', 'todaydone'].includes(v)) {
    v = 'upcoming';
  }
  view = v;
  selectedId = null;
  detailEditor = null;
  miniDetail = false;
  if (isSearching()) clearSearchState();
  closeMenu();
  closeAddOptions();
  closeListEditor();
  animateListOnce = true;
  renderAll();
}
function clearSearchState() {
  clearTimeout(searchTimer);
  searchText = '';
  const si = $('searchInput');
  if (si) si.value = '';
  const sc = $('searchClear');
  if (sc) sc.classList.add('hidden');
}
function clearSearch() {
  clearSearchState();
  renderSidebar();
  renderHeader();
  renderTasks();
  renderFooter();
  renderMini();
}
function findTaskRow(id) {
  const rows = document.querySelectorAll('.task-item, .mini-task');
  for (const el of rows) if (el.dataset.id === id) return el;
  return null;
}
function selectTask(id, opts) {
  const t = getTask(id); if (!t) return;
  selectedId = id;
  detailEditor = null;
  if (miniMode) { miniDetail = true; renderMini(); return; }
  document.querySelectorAll('.task-item.selected').forEach((x) => x.classList.remove('selected', 'is-selected'));
  const row = findTaskRow(id);
  if (row) row.classList.add('selected', 'is-selected');
  renderDetail();
}
function handleDetailEdit(field) {
  if (!selectedId) return;
  const t = getTask(selectedId); if (!t) return;
  if (!['due', 'remind', 'repeat', 'move'].includes(field)) return;
  detailEditor = detailEditor === field ? null : field;
  if (detailEditor === 'due') { dueView = null; dueCalOpen = false; ensureDueView(t); }
  if (detailEditor === 'remind') {
    if (!t.dueDate) { syncRemindDraftFromTask(t); remindCalOpen = false; remindCalView = null; }
  }
  renderDetail();
  if (detailEditor) {
    const ed = $('detailInner') && $('detailInner').querySelector(`.d-row[data-field="${field}"]`);
    if (ed) ed.setAttribute('aria-expanded', 'true');
  }
}
function focusAddInput() {
  if (miniMode) {
    if (miniDetail) { miniDetail = false; renderMini(); }
    const mi = $('miniAddInput');
    if (mi) mi.focus();
  } else {
    const ai = $('addInput');
    if (ai) ai.focus();
  }
}
function openTaskDetail(id) {
  const t = getTask(id); if (!t) return;
  closeMenu();
  selectedId = id;
  detailEditor = null;
  if (miniMode) miniDetail = true;
  renderAll();
}
function handleNotifyClick(payload) {
  if (!payload || typeof payload !== 'object') return;
  if (payload.kind === 'task') {
    const id = payload.taskId || payload.id;
    if (id) openTaskDetail(id);
    return;
  }
  if (payload.kind === 'missed') {
    const ids = Array.isArray(payload.ids) ? payload.ids.map(String) : [];
    const tasks = ids.map(getTask).filter(Boolean);
    tasks.forEach((t) => { t.reminded = true; });
    if (tasks.length) persist();
    openMissedModal(tasks);
  }
}
function openMissedModal(tasks) {
  if (!tasks || !tasks.length) { showToast('没有错过的提醒'); return; }
  const rows = tasks.map((t) => `<div>
      <span class="missed-title">${esc(t.title)}</span>
      <span class="missed-time">${esc(t.remindAt ? dtLabel(t.remindAt) : '')}</span>
      <button type="button" class="missed-open" data-act="missed-open" data-id="${esc(t.id)}">打开</button>
    </div>`).join('');
  showModal({
    title: '错过的提醒',
    body: `<p>以下 ${tasks.length} 条错过的提醒在应用未运行时到期，已全部标记为已提醒：</p><div class="missed-list">${rows}</div>`,
    info: true,
    okText: '知道了',
  });
}
function handleTrayToggleTask(payload) {
  if (!payload) return;
  const id = typeof payload === 'string' ? payload : (payload.id || payload.taskId);
  const t = getTask(id); if (!t) return;
  const target = payload && typeof payload.completed === 'boolean' ? payload.completed : !t.completed;
  if (target !== t.completed) {
    const spawned = applyCompletion(t, target);
    persist();
    renderAll();
    pushTray();
    if (target) completionToast(t, spawned, { silentToast: true });
    showToast(target ? `已完成「${t.title}」` : `已恢复「${t.title}」`);
  } else {
    renderAll();
    pushTray();
  }
}

/* ============================ 提醒轮询 ============================ */
let checkRemindersBusy = false;
function sendNotify(payload) {
  try {
    if (typeof API.notify === 'function') API.notify(payload);
  } catch (_) { /* 通知失败不影响标记 */ }
}
function checkReminders() {
  if (!state || checkRemindersBusy) return;
  checkRemindersBusy = true;
  try {
    const now = Date.now();
    const singles = [];
    const missed = [];
    const tooOld = [];
    for (const t of state.tasks) {
      if (t.completed || !t.remindAt || t.reminded) continue;
      const ts = new Date(t.remindAt).getTime();
      if (!Number.isFinite(ts) || ts > now) continue;
      if (now - ts > 7 * 86400000) { t.reminded = true; tooOld.push(t); continue; }
      if (now - ts > 60000) missed.push(t);
      else singles.push(t);
    }
    let changed = tooOld.length > 0;
    for (const t of singles) {
      t.reminded = true;
      changed = true;
      sendNotify({ title: 'To Do · 任务提醒', body: t.title, kind: 'task', taskId: t.id });
    }
    if (missed.length) {
      missed.forEach((t) => { t.reminded = true; });
      changed = true;
      sendNotify({
        title: 'To Do · 错过的提醒',
        body: `你有 ${missed.length} 条错过的提醒`,
        kind: 'missed',
        ids: missed.map((t) => t.id),
      });
    }
    if (changed) {
      persist();
      renderSidebar(); renderHeader(); renderTasks(); renderFooter(); renderMini();
      if (selectedId) { const st = getTask(selectedId); if (st) syncDetailRowValues(st); }
    }
  } finally {
    checkRemindersBusy = false;
  }
}

/* ============================ 时间状态（每分钟） ============================ */
function timeSignature() {
  if (!state) return '';
  const arr = currentTasks();
  const parts = [today(), view, searchText, miniMode ? '1' : '0'];
  for (const t of arr) {
    const ts = dueStamp(t);
    parts.push(`${t.id}:${t.completed ? 'c' : 'o'}:${isOverdue(t) ? '1' : '0'}:${Number.isFinite(ts) ? ts : ''}:${t.remindAt || ''}`);
  }
  parts.push(SMART.map((s) => smartCount(s.id)).join(','));
  return parts.join('|');
}
function refreshTimeState() {
  if (!state) return;
  const sig = timeSignature();
  if (sig === timeSigCache) return;
  timeSigCache = sig;
  renderSidebar(); renderHeader(); renderTasks(); renderFooter(); renderMini();
  if (selectedId) { const t = getTask(selectedId); if (t) syncDetailRowValues(t); }
}

/* ============================ 导出到 Excel ============================ */
const EXCEL_BASE_HEADERS = [
  { title: '完成情况', width: 10 },
  { title: '是否星标（重要）', width: 15 },
  { title: '待办标题', width: 38 },
  { title: '步骤', width: 42 },
  { title: '添加日期', width: 18 },
  { title: '截至日期', width: 18 },
  { title: '提醒时间', width: 18 },
  { title: '完成时间', width: 18 },
  { title: '重复状态', width: 11 },
  { title: '所属列表', width: 14 },
  { title: '备注', width: 42 },
];
const WS_HEADER_BASE = '工作区目录' + String.fromCharCode(92) + '文件';
const excelWorkspaceHeader = (index) => ({
  title: index === 0 ? WS_HEADER_BASE : `${WS_HEADER_BASE}（${index + 1}）`,
  width: 56,
});
const excelDate = (ts) => {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${dateStr(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const excelIso = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return excelDate(d.getTime());
};
function buildExcelRows() {
  const order = new Map(state.lists.map((l, i) => [l.id, i]));
  const tasks = state.tasks.slice().sort((a, b) => {
    const la = order.has(a.listId) ? order.get(a.listId) : 999;
    const lb = order.has(b.listId) ? order.get(b.listId) : 999;
    if (la !== lb) return la - lb;
    return (Number(a.order) || 0) - (Number(b.order) || 0);
  });
  let maxWorkspace = 1;
  for (const t of tasks) maxWorkspace = Math.max(maxWorkspace, wsItems(t).length);
  const rows = [];
  for (const t of tasks) {
    const l = getList(t.listId);
    const stepArr = t.steps || [];
    const stepsText = stepArr.map((s, i) => `${i + 1}. ${s.title}${(s.done || t.completed) ? ' ✔' : ''}`).join('\n');
    let completion;
    if (t.completed) {
      const total = Math.max(1, stepArr.length);
      completion = `${total}/${total}`;
    } else {
      completion = stepArr.length <= 1 ? '1/0' : `${stepArr.length}/${stepArr.filter((s) => s.done).length}`;
    }
    const row = [
      { v: completion },
      { v: t.important ? '是' : '否' },
      { v: t.title || '' },
      { v: stepsText },
      { v: excelDate(t.createdAt) },
      { v: t.dueDate ? (t.dueDate + (t.dueTime ? ' ' + t.dueTime : '')) : '' },
      { v: excelIso(t.remindAt) },
      { v: t.completedAt ? excelDate(t.completedAt) : '' },
      { v: repeatLabelOf(t.repeat, t.repeatRule) },
      { v: l ? l.name : '' },
      { v: String(t.note || '') },
    ];
    const ws = wsItems(t);
    for (let i = 0; i < maxWorkspace; i++) {
      const item = ws[i];
      row.push(item ? { v: item.path, link: fileUrl(item.path) } : { v: '' });
    }
    rows.push(row);
  }
  return { rows, maxWorkspace };
}
function buildExcelPayload() {
  const { rows, maxWorkspace } = buildExcelRows();
  const headers = EXCEL_BASE_HEADERS.concat(Array.from({ length: maxWorkspace }, (_, i) => excelWorkspaceHeader(i)));
  return { sheetName: '任务清单', headers, rows };
}

/* ============================ 命令处理 ============================ */
async function handleCommand(cmd, ds) {
  const d = ds || {};
  const value = d.value;
  switch (cmd) {
    case 'toggle-mini': setMiniMode(!miniMode); break;
    case 'task-important': starTask(d.task); break;
    case 'task-complete': toggleTask(d.task, { animate: false }); break;
    case 'task-due-today': setDueDay(d.task, today()); showToast('已设为今天到期'); break;
    case 'task-due-tomorrow': setDueDay(d.task, shiftDate(1)); showToast('已设为明天到期'); break;
    case 'task-new-list': {
      const t = getTask(d.task); if (!t) break;
      let name = (t.title || '新列表').slice(0, 40);
      if (state.lists.some((l) => l.name === name)) name = `${name} ${state.lists.length + 1}`;
      const lid = 'l_' + uid();
      state.lists.push({ id: lid, name, color: LIST_COLORS[state.lists.length % LIST_COLORS.length], builtin: false });
      updateTask(t.id, { listId: lid });
      view = 'list:' + lid;
      selectedId = null; detailEditor = null;
      persist(); animateListOnce = true; renderAll(); showToast(`已创建列表「${name}」`);
      break;
    }
    case 'task-move-sub': ctxTaskId = d.task; ctxSub = 'move'; showMenu(taskSubMenuHTML(ctxTaskId, 'move'), ctxXY.x, ctxXY.y); break;
    case 'task-copy-sub': ctxTaskId = d.task; ctxSub = 'copy'; showMenu(taskSubMenuHTML(ctxTaskId, 'copy'), ctxXY.x, ctxXY.y); break;
    case 'task-sub-back': showMenu(taskMenuHTML(ctxTaskId), ctxXY.x, ctxXY.y); break;
    case 'task-move': updateTask(d.task, { listId: value }); persist(); renderAll(); showToast('任务已移动'); break;
    case 'task-copy': {
      const src = getTask(d.task); if (!src) break;
      let remAt = null, remOff = null;
      if (src.remindAt) {
        const ms = new Date(src.remindAt).getTime();
        if (Number.isFinite(ms) && ms > Date.now()) {
          remAt = src.remindAt;
          remOff = src.dueDate && src.remindOffsetMin != null ? src.remindOffsetMin : null;
        }
      }
      const copy = mkTask(src.title, {
        listId: value,
        important: src.important,
        dueDate: src.dueDate,
        dueTime: src.dueTime,
        remindAt: remAt,
        remindOffsetMin: remOff,
        reminded: false,
        repeat: 'none',
        repeatRule: null,
        repeatAnchorDay: null,
        repeatFrom: null,
        note: src.note,
        workspace: wsItems(src).map((w) => ({ path: w.path, kind: wsKind(w) })),
        order: newOrder(),
        steps: (src.steps || []).map((s) => ({ id: uid(), title: s.title, done: false })),
      });
      state.tasks.push(copy);
      persist(); renderAll();
      const target = getList(value);
      showToast(`已复制到「${target ? target.name : '列表'}」`);
      break;
    }
    case 'task-delete': deleteTask(d.task); break;
    case 'mini-view':
      view = value; selectedId = null; detailEditor = null; miniDetail = false;
      if (isSearching()) clearSearchState();
      closeMenu(); animateListOnce = true; renderAll(); break;
    case 'sort':
      state.settings.sort = value; persist(); renderTasks(); renderMini(); showToast('排序已更新'); break;
    case 'toggle-completed':
      state.settings.showCompleted = !state.settings.showCompleted; persist(); renderTasks(); renderFooter(); renderMini(); break;
    case 'clear-completed': {
      const n = state.tasks.filter((t) => t.completed).length;
      if (!n) { showToast('没有已完成的任务'); break; }
      showModal({
        title: '清除已完成任务',
        body: `将永久删除<b>所有列表中的 ${n} 项已完成任务</b>，无法撤销。`,
        okText: '清除',
        onOk: () => {
          const ids = state.tasks.filter((t) => t.completed).map((t) => t.id);
          state.tasks = state.tasks.filter((t) => !t.completed);
          if (ids.includes(selectedId)) { selectedId = null; detailEditor = null; miniDetail = false; }
          persist(); renderAll(); showToast(`已清除 ${n} 项任务`);
        },
      });
      break;
    }
    case 'rename-list': expandSidebar(); openListEditor(value); break;
    case 'list-color': {
      const l = getList(d.list || d.id);
      if (l) { l.color = value; persist(); renderAll(); }
      break;
    }
    case 'delete-list': deleteList(value); break;
    case 'export': {
      let r;
      try { r = await API.exportData(JSON.stringify(stateForSave(), null, 2)); }
      catch (err) { showToast('导出失败：' + ((err && err.message) || '未知错误')); break; }
      if (r && r.ok) showToast(`备份已导出${r.path ? '：' + r.path : ''}`);
      else if (r && r.error) showToast('导出失败：' + r.error);
      else showToast('导出已取消');
      break;
    }
    case 'export-excel': {
      const r = await API.exportExcel(buildExcelPayload());
      if (r && r.ok) showToast(`已导出 Excel${r.path ? '：' + r.path : ''}`);
      else if (r && r.canceled) showToast('导出已取消');
      else showToast(`导出失败：${(r && r.error) || '未知错误'}`);
      break;
    }
    case 'import': {
      let r;
      try { r = await API.importData(); } catch (err) { showToast('导入失败：' + ((err && err.message) || '无法读取文件')); break; }
      if (!r || !r.ok) { if (r && r.error) showToast('导入失败：' + r.error); break; }
      let raw;
      try { raw = JSON.parse(r.content); } catch (_) { raw = null; }
      const parsed = normalize(raw);
      if (!parsed) { showToast('导入失败：文件格式不正确'); break; }
      const stats = {
        tasks: parsed.tasks.length,
        lists: parsed.lists.length,
        completed: parsed.tasks.filter((t) => t.completed).length,
        remind: parsed.tasks.filter((t) => !!t.remindAt).length,
        current: state.tasks.length,
      };
      const detail = `将导入 <b>${stats.tasks}</b> 条任务、<b>${stats.lists}</b> 个列表（已完成 ${stats.completed} 条、带提醒 ${stats.remind} 条）。<br>将覆盖当前 <b>${stats.current}</b> 条任务与列表，导入前会自动备份当前数据。`;
      const applyImport = async () => {
        let backup = { ok: false, error: '' };
        try {
          if (typeof API.backupNow === 'function') backup = (await API.backupNow('import', stateForSave())) || { ok: false, error: '' };
        } catch (err) { backup = { ok: false, error: (err && err.message) || '' }; }
        state = parsed;
        selectedId = null; detailEditor = null; miniDetail = false;
        expandedSteps = new Set();
        clearSearchState();
        if (!view || (view.startsWith('list:') && !getList(view.slice(5)))) view = 'upcoming';
        if (view === 'myday') view = 'upcoming';
        if (!view.startsWith('list:') && !['upcoming', 'important', 'planned', 'todaydone'].includes(view)) view = 'upcoming';
        applyTheme();
        syncCollapsed();
        miniMode = !!state.settings.miniMode;
        applyMiniMode();
        persist();
        animateListOnce = true;
        renderAll();
        if (backup && backup.ok) showToast('数据已导入（已自动备份当前数据）');
        else if (backup && backup.error) showToast(`数据已导入（自动备份失败：${backup.error}）`);
        else showToast('数据已导入');
      };
      const confirmMain = () => {
        showModal({
          title: '导入数据',
          body: detail + (stats.tasks === 0 ? '<br><br><b>该备份不含任何任务，导入后会清空当前所有任务。</b>' : ''),
          okText: stats.tasks === 0 ? '继续' : '导入并覆盖',
          onOk: () => {
            if (stats.tasks === 0) {
              showModal({
                title: '再次确认导入',
                body: `导入文件包含 0 条任务，确定要清空当前 ${stats.current} 条任务吗？此操作不可撤销。`,
                okText: '确认清空并导入',
                onOk: () => { applyImport(); },
              });
            } else applyImport();
          },
        });
      };
      confirmMain();
      break;
    }
    case 'clear-all': {
      showModal({
        title: '清空所有数据',
        body: '将删除全部任务、自定义列表与设置，恢复到初始状态。此操作无法撤销。',
        okText: '清空',
        onOk: () => {
          state = defaultState();
          state.tasks = [];
          state.lists = [{ id: 'inbox', name: '任务', color: LIST_COLORS[0], builtin: true }];
          selectedId = null; detailEditor = null; miniDetail = false;
          view = 'upcoming';
          state.settings.miniMode = miniMode;
          clearSearchState();
          applyTheme();
          syncCollapsed();
          persist();
          renderAll();
          showToast('数据已清空');
        },
      });
      break;
    }
    case 'open-github':
      API.openExternal('https://github.com/nsq4926/ToDoLocal').then((ok) => {
        if (!ok) showToast('无法打开浏览器，请手动访问 github.com/nsq4926/ToDoLocal');
      });
      break;
    default: break;
  }
}

/* ============================ 动作处理 ============================ */
async function handleAction(el, ev) {
  if (!el) return;
  const ds = el.dataset || {};
  const act = ds.act;
  const id = ds.id;
  switch (act) {
    case 'view': switchView(ds.view); break;
    case 'select': {
      if (ev && ev.target && ev.target.closest && ev.target.closest('.task-steps')) break;
      const item = el.closest ? el.closest('.task-item') : null;
      if (item) selectTask(item.dataset.id);
      break;
    }
    case 'toggle': {
      const item = el.closest ? el.closest('.task-item') : null;
      toggleTask(id, { animate: true, row: item });
      break;
    }
    case 'star': starTask(id); break;
    case 'expand-steps': toggleStepsExpanded(id); break;
    case 'step-toggle': toggleStep(id, ds.sid); break;
    case 'step-del': deleteStep(id, ds.sid); break;
    case 'step-edit': startInlineEditStep(el); break;
    case 'step-add': {
      const inp = el.querySelector ? el.querySelector('input') : null;
      if (inp) inp.focus();
      break;
    }
    case 'edit-due-inline': openDueEditor(id, el); break;
    case 'edit-remind-inline': openRemindEditor(id, el); break;
    case 'due-caltoggle': {
      const t = getTask(id); if (!t) break;
      dueCalOpen = !dueCalOpen;
      if (dueCalOpen) { dueView = null; ensureDueView(t); }
      refreshDueEditors(t, true);
      break;
    }
    case 'due-nav': navDueCal(id, ds.delta); break;
    case 'due-day': setDueDay(id, ds.date); break;
    case 'due-clear': clearDue(id); break;
    case 'due-clear-time': clearDueTime(id); break;
    case 'remind-preset': handleRemindPreset(id, ds.min); break;
    case 'remind-clear': handleRemindClear(id); break;
    case 'remind-abs-quick': handleRemindAbsQuick(id, ds.kind); break;
    case 'remind-caltoggle': handleRemindCalToggle(id); break;
    case 'remind-nav': handleRemindCalNav(id, ds.delta); break;
    case 'remind-day': handleRemindCalDay(id, ds.date); break;
    case 'ws-open-inline': {
      const t = getTask(id); if (!t) break;
      const items = wsItems(t);
      if (!items.length) break;
      if (items.length === 1) {
        API.openPath(items[0].path).then((r) => { if (!r || !r.ok) showToast('无法打开：文件或目录不存在'); });
        break;
      }
      const r = el.getBoundingClientRect();
      showMenu('<div class="pm-head m-head">打开工作区文件</div>' + items.map((w) =>
        `<div class="pm-item mi" role="menuitem" tabindex="-1" data-act="ws-open-path" data-ws="${esc(w.path)}"><span class="pm-icon mi-icon">${ico(wsKind(w) === 'dir' ? 'folder' : 'file', 'ic ic-16')}</span><span class="pm-label">${esc(basename(w.path))}</span></div>`).join(''), r.left, r.bottom + 4);
      break;
    }
    case 'ws-open-path':
      API.openPath(ds.ws).then((r) => { if (!r || !r.ok) showToast('无法打开：文件或目录不存在'); });
      closeMenu();
      break;
    case 'ws-pick-file': pickWorkspaceInto('file'); break;
    case 'ws-pick-dir': pickWorkspaceInto('dir'); break;
    case 'ws-open':
      API.openPath(ds.ws).then((r) => { if (!r || !r.ok) showToast('无法打开：文件或目录不存在'); });
      break;
    case 'ws-remove': {
      const t = getTask(selectedId); if (!t) break;
      updateTask(t.id, { workspace: wsItems(t).filter((w) => w.path !== ds.ws) });
      renderAll();
      showToast('已从工作区移除');
      break;
    }
    case 'ws-clear': {
      const t = getTask(selectedId); if (!t) break;
      updateTask(t.id, { workspace: [] });
      renderAll();
      showToast('工作区已清空');
      break;
    }
    case 'add-tool': showAddOptions(ds.add); break;
    case 'add-clear': clearAddOption(ds.key); break;
    case 'ao-caltoggle': addOptsCalOpen = !addOptsCalOpen; ensureAddOptsView(); renderAddOptions(); break;
    case 'ao-nav': {
      ensureAddOptsView();
      let m = addOptsView.m + (Number(ds.delta) || 0), y = addOptsView.y;
      if (m < 0) { m = 11; y--; }
      if (m > 11) { m = 0; y++; }
      addOptsView = { y, m };
      renderAddOptions();
      break;
    }
    case 'ao-quick': handleAddDueDay(quickDateValue(ds.value)); break;
    case 'ao-day': handleAddDueDay(ds.date); break;
    case 'ao-clear': {
      addOpts.due = null; addOpts.dueTime = null; addOpts.allDay = false;
      if (addOpts.remindOffsetMin != null) addOpts.remindOffsetMin = null;
      addOptsCalOpen = false;
      renderAddOptions(); renderAddPreview();
      break;
    }
    case 'ao-all-day':
      if (!addOpts.due) break;
      addOpts.dueTime = null; addOpts.allDay = true;
      renderAddOptions(); renderAddPreview();
      break;
    case 'ao-remind-preset':
      if (!addOpts.due) break;
      addOpts.remindOffsetMin = Math.max(0, Math.round(Number(ds.min) || 0));
      addOpts.remindAt = null;
      renderAddOptions(); renderAddPreview();
      break;
    case 'ao-remind-clear':
      addOpts.remindOffsetMin = null; addOpts.remindAt = null;
      addRemind = { date: null, h: null, m: null, _init: false };
      renderAddOptions(); renderAddPreview();
      break;
    case 'ao-remind-quick': {
      if (addOpts.due) break;
      let ms;
      if (ds.kind === 'tomorrow9') { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); ms = d.getTime(); }
      else ms = Date.now() + 3600000;
      const iso = new Date(ms).toISOString();
      const d = new Date(ms);
      addOpts.remindAt = iso; addOpts.remindOffsetMin = null;
      addRemind = { date: dateStr(d), h: pad2(d.getHours()), m: pad2(d.getMinutes()), _init: true };
      renderAddOptions(); renderAddPreview();
      break;
    }
    case 'ao-remind-caltoggle':
      if (addOpts.due) break;
      addRemindCalOpen = !addRemindCalOpen;
      if (addRemindCalOpen) {
        const base = addRemind.date || today();
        addRemindView = { y: +base.slice(0, 4), m: +base.slice(5, 7) - 1 };
      }
      renderAddOptions();
      break;
    case 'ao-remind-nav': {
      if (addOpts.due) break;
      if (!addRemindView) { const base = addRemind.date || today(); addRemindView = { y: +base.slice(0, 4), m: +base.slice(5, 7) - 1 }; }
      let m = addRemindView.m + (Number(ds.delta) || 0), y = addRemindView.y;
      if (m < 0) { m = 11; y--; }
      if (m > 11) { m = 0; y++; }
      addRemindView = { y, m };
      renderAddOptions();
      break;
    }
    case 'ao-remind-day': {
      if (addOpts.due || !TS.isValidDateStr(ds.date)) break;
      const sug = suggestRemindTime(ds.date);
      addRemind.date = ds.date;
      if (addRemind.h == null) addRemind.h = sug.h;
      if (addRemind.m == null) addRemind.m = sug.m;
      if (!applyAddAbsoluteReminder()) {
        showToast('提醒时间需晚于当前时间，请调整时间');
      } else {
        addRemindCalOpen = false;
      }
      renderAddOptions(); renderAddPreview();
      break;
    }
    case 'ao-repeat':
      addOpts.repeat = TS.normalizeRepeatValue(ds.value);
      closeAddOptions();
      renderAddPreview();
      showToast(`重复：${repeatLabelOf(addOpts.repeat)}`);
      break;
    case 'mini-caltoggle': miniCalOpen = !miniCalOpen; refreshMiniAddDue(); break;
    case 'mini-nav': {
      ensureMiniView();
      let m = miniView.m + (Number(ds.delta) || 0), y = miniView.y;
      if (m < 0) { m = 11; y--; }
      if (m > 11) { m = 0; y++; }
      miniView = { y, m };
      refreshMiniAddDue();
      break;
    }
    case 'mini-day': {
      if (!TS.isValidDateStr(ds.date)) break;
      miniAddOpts.due = ds.date;
      miniAddOpts.allDay = false;
      miniAddOpts.dueTime = defaultDueTimeFor(ds.date);
      miniCalOpen = false;
      refreshMiniAddDue();
      const b = $('miniAddDue'); if (b) { b.classList.add('on', 'is-on'); }
      break;
    }
    case 'mini-clear':
      miniAddOpts.due = null; miniAddOpts.dueTime = null; miniAddOpts.allDay = false;
      miniCalOpen = false;
      refreshMiniAddDue();
      { const b = $('miniAddDue'); if (b) b.classList.remove('on', 'is-on'); }
      break;
    case 'mini-all-day':
      if (!miniAddOpts.due) break;
      miniAddOpts.dueTime = null; miniAddOpts.allDay = true;
      refreshMiniAddDue();
      break;
    case 'mini-select': selectedId = id; miniDetail = true; detailEditor = null; renderMini(); break;
    case 'mini-back': miniDetail = false; selectedId = null; detailEditor = null; renderMini(); break;
    case 'mini-toggle': toggleTask(selectedId, { animate: false }); break;
    case 'mini-star': starTask(selectedId); break;
    case 'mini-step-toggle': toggleStep(selectedId, ds.sid); break;
    case 'mini-steps-toggle': {
      if (!selectedId) break;
      if (miniStepsCollapsed.has(selectedId)) miniStepsCollapsed.delete(selectedId); else miniStepsCollapsed.add(selectedId);
      renderMini();
      break;
    }
    case 'mini-list-steps': {
      if (miniListStepsOpen.has(id)) miniListStepsOpen.delete(id); else miniListStepsOpen.add(id);
      renderMini();
      break;
    }
    case 'mini-completed-toggle': miniCompletedOpen = !miniCompletedOpen; renderMini(); break;
    case 'mini-ws-open': {
      const t = getTask(selectedId); if (!t) break;
      const target = ds.ws || (wsItems(t)[0] && wsItems(t)[0].path) || '';
      if (!target) { showToast('请先添加工作区文件或目录'); break; }
      API.openPath(target).then((r) => { if (!r || !r.ok) showToast('无法打开：文件或目录不存在'); });
      break;
    }
    case 'mini-ws-add-file': pickWorkspaceInto('file'); break;
    case 'mini-ws-add-dir': pickWorkspaceInto('dir'); break;
    case 'mini-ws-remove': {
      const t = getTask(selectedId); if (!t) break;
      updateTask(t.id, { workspace: wsItems(t).filter((w) => w.path !== ds.ws) });
      renderAll();
      showToast('已从工作区移除');
      break;
    }
    case 'mini-delete': deleteTask(selectedId); break;
    case 'completed-toggle': completedOpen = !completedOpen; renderTasks(); break;
    case 'toggle-completed':
      state.settings.showCompleted = !state.settings.showCompleted;
      persist(); renderTasks(); renderFooter(); renderMini();
      break;
    case 'list-menu': menuAt(el, listMenuHTML(ds.list)); break;
    case 'pick-color':
      if (listEditor) {
        listEditor.color = ds.color;
        $('nleColors').querySelectorAll('.nle-color').forEach((c) => {
          const on = c.dataset.color === listEditor.color;
          c.classList.toggle('sel', on);
          c.setAttribute('aria-pressed', String(on));
        });
      }
      break;
    case 'd-close': selectedId = null; detailEditor = null; renderDetail(); renderTasks(); break;
    case 'd-toggle': toggleTask(selectedId, { animate: false }); break;
    case 'd-star': starTask(selectedId); break;
    case 'd-delete': deleteTask(selectedId); break;
    case 'd-edit': handleDetailEdit(ds.field); break;
    case 'd-step-toggle': toggleStep(selectedId, ds.sid); break;
    case 'd-step-del': deleteStep(selectedId, ds.sid); break;
    case 'settings-tab':
      settingsTab = ['appearance', 'behavior', 'data', 'about'].includes(ds.tab) ? ds.tab : 'appearance';
      renderSettings(false);
      { const tab = $('settingsBody') && $('settingsBody').querySelector(`.settings-tab[data-tab="${settingsTab}"]`); if (tab) tab.focus({ preventScroll: true }); }
      break;
    case 'settings-close': closeSettings(); break;
    case 'set-theme-color': setThemeColor(ds.value); break;
    case 'set-accent': setAccent(ds.value); break;
    case 'toggle-setting': toggleSetting(ds.key); break;
    case 'set-close-action': await setCloseAction(ds.value); break;
    case 'settings-autostart': await toggleAutoStart(); break;
    case 'settings-export': closeSettings(); await handleCommand('export', { value: '' }); break;
    case 'settings-import': closeSettings(); await handleCommand('import', { value: '' }); break;
    case 'settings-clear': closeSettings(); await handleCommand('clear-all', { value: '' }); break;
    case 'open-backups-dir': {
      try {
        if (typeof API.openBackupsDir === 'function') {
          const ok = await API.openBackupsDir();
          if (!ok) showToast('无法打开备份目录');
        }
      } catch (_) { showToast('无法打开备份目录'); }
      break;
    }
    case 'open-github':
      if (ev && ev.preventDefault) ev.preventDefault();
      API.openExternal('https://github.com/nsq4926/ToDoLocal').then((ok) => { if (!ok) showToast('无法打开浏览器，请手动访问 github.com/nsq4926/ToDoLocal'); });
      break;
    case 'save-retry': retrySaveNow(); break;
    case 'modal-ok': {
      const fn = modalOkFn;
      closeModal();
      if (fn) fn();
      break;
    }
    case 'modal-cancel': closeModal(); break;
    case 'toast-action': {
      const fn = toastActionFn;
      hideToast();
      if (fn) fn();
      break;
    }
    case 'toast-close': hideToast(); break;
    case 'clear-search': clearSearch(); $('searchInput').focus(); break;
    case 'focus-add': focusAddInput(); break;
    case 'empty-view': switchView(ds.view); break;
    case 'missed-open': {
      const tid = id;
      closeModal();
      openTaskDetail(tid);
      break;
    }
    default: break;
  }
}

/* ============================ 内联编辑 ============================ */
function startInlineEditTitle(titleEl, t) {
  const input = document.createElement('input');
  input.className = 'inline-edit';
  input.value = t.title;
  input.maxLength = 300;
  titleEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  let cancelled = false;
  const finish = () => {
    if (done) return;
    done = true;
    inlineEditCancel = null;
    if (!cancelled) {
      const v = input.value.trim();
      if (v && v !== t.title) updateTask(t.id, { title: v });
    }
    renderTasks(); renderDetail(); renderMini();
  };
  inlineEditCancel = () => {
    if (done) return;
    cancelled = true;
    done = true;
    inlineEditCancel = null;
    renderTasks(); renderDetail(); renderMini();
  };
  input.addEventListener('blur', finish);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); finish(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancelled = true; finish(); }
  });
}
function startInlineEditStep(el) {
  const row = el && el.closest ? el.closest('.task-step, .step-item, .mini-d-step') : null;
  if (!row) return;
  const t = getTask(row.dataset.id); if (!t) return;
  const s = (t.steps || []).find((x) => x.id === row.dataset.sid); if (!s) return;
  const span = row.querySelector('.task-step-text') || row.querySelector('.step-text') || row.querySelector('.mini-d-step-text');
  if (!span) return;
  const input = document.createElement('input');
  input.className = 'inline-edit step-inline';
  input.value = s.title;
  input.maxLength = 200;
  span.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  let cancelled = false;
  const finish = () => {
    if (done) return;
    done = true;
    inlineEditCancel = null;
    if (!cancelled) {
      const v = input.value.trim();
      if (v && v !== s.title) { s.title = v; t.updatedAt = Date.now(); persist(); }
    }
    renderTasks(); renderDetail(); renderMini();
  };
  inlineEditCancel = () => {
    if (done) return;
    cancelled = true; done = true; inlineEditCancel = null;
    renderTasks(); renderDetail(); renderMini();
  };
  input.addEventListener('blur', finish);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); finish(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancelled = true; finish(); }
  });
}

/* ============================ 统一控件：自定义下拉 / 数字步进 ============================ */
function ensureNeuMenu() {
  if (neuMenuEl && document.body.contains(neuMenuEl)) return neuMenuEl;
  neuMenuEl = document.createElement('div');
  neuMenuEl.className = 'neu-menu hidden';
  neuMenuEl.setAttribute('role', 'listbox');
  document.body.appendChild(neuMenuEl);
  neuMenuEl.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
  neuMenuEl.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const item = e.target.closest('.neu-menu-item');
    if (item) chooseNeuOption(item.dataset.value);
  });
  return neuMenuEl;
}
function closeNeuMenu() {
  if (neuMenuEl) neuMenuEl.classList.add('hidden');
  neuMenuSel = null;
}
function openNeuMenu(sel) {
  if (!sel || sel.disabled) return;
  const menu = ensureNeuMenu();
  neuMenuSel = sel;
  menu.innerHTML = Array.from(sel.options).map((o) =>
    `<div class="neu-menu-item${o.selected ? ' sel' : ''}" role="option" aria-selected="${o.selected}" data-value="${esc(o.value)}">${esc(o.textContent)}</div>`).join('');
  menu.classList.remove('hidden');
  const r = sel.getBoundingClientRect();
  const mw = Math.max(r.width, 132);
  menu.style.width = mw + 'px';
  menu.style.left = Math.min(r.left, Math.max(8, window.innerWidth - mw - 8)) + 'px';
  const mh = menu.offsetHeight || 180;
  let top = r.bottom + 4;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 4);
  menu.style.top = top + 'px';
}
function chooseNeuOption(val) {
  const sel = neuMenuSel;
  closeNeuMenu();
  if (!sel) return;
  sel.value = val;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}
function initCustomControls() {
  ensureNeuMenu();
  document.addEventListener('mousedown', (e) => {
    if (e.target.closest && e.target.closest('.neu-menu')) return;
    const sel = e.target.closest && e.target.closest('select');
    if (sel) {
      e.preventDefault();
      e.stopPropagation();
      if (neuMenuSel === sel && neuMenuEl && !neuMenuEl.classList.contains('hidden')) closeNeuMenu();
      else openNeuMenu(sel);
      return;
    }
    closeNeuMenu();
  }, true);
  document.addEventListener('click', (e) => {
    if (e.target.closest && e.target.closest('select')) e.stopPropagation();
  }, true);
  window.addEventListener('resize', closeNeuMenu);
  document.addEventListener('mousedown', (e) => {
    const num = e.target.closest && e.target.closest('input[type="number"], input.de-tnum');
    if (!num || num.disabled) return;
    const isTnum = num.classList.contains('de-tnum');
    const r = num.getBoundingClientRect();
    if ((e.clientX - r.left) < r.width - (isTnum ? 16 : 20)) return;
    e.preventDefault();
    e.stopPropagation();
    const dir = (e.clientY - r.top) < r.height / 2 ? 1 : -1;
    const step = Number(num.step) || 1;
    let v = Number(num.value);
    if (!Number.isFinite(v)) v = 0;
    const minV = num.dataset.min !== undefined ? Number(num.dataset.min) : (num.min !== '' ? Number(num.min) : -Infinity);
    const maxV = num.dataset.max !== undefined ? Number(num.dataset.max) : (num.max !== '' ? Number(num.max) : Infinity);
    v += dir * step;
    if (v < minV) v = minV;
    if (v > maxV) v = maxV;
    num.value = isTnum && num.dataset.pad ? String(v).padStart(Number(num.dataset.pad), '0') : String(v);
    num.dispatchEvent(new Event('input', { bubbles: true }));
    num.dispatchEvent(new Event('change', { bubbles: true }));
  }, true);
}

/* ============================ Esc / 键盘导航层 ============================ */
function dismissTopLayer() {
  if (inlineEditCancel) { inlineEditCancel(); return true; }
  if (neuMenuEl && !neuMenuEl.classList.contains('hidden')) { closeNeuMenu(); return true; }
  if (!$('popMenu').classList.contains('hidden')) { closeMenu(); return true; }
  if (!$('addOptions').classList.contains('hidden')) { closeAddOptions(); return true; }
  if (!$('newListEditor').classList.contains('hidden')) { closeListEditor(); return true; }
  if (detailEditor) { detailEditor = null; renderDetail(); return true; }
  if (!$('modalMask').classList.contains('hidden')) { closeModal(); return true; }
  if (!$('settingsMask').classList.contains('hidden')) { closeSettings(); return true; }
  if (selectedId) {
    selectedId = null; detailEditor = null;
    if (miniMode) { miniDetail = false; renderMini(); }
    else { renderDetail(); renderTasks(); }
    return true;
  }
  if (searchText) { clearSearch(); return true; }
  if (miniMode && miniDetail) { miniDetail = false; renderMini(); return true; }
  return false;
}

/* ============================ 事件绑定 ============================ */
function bindSystemCallbacks() {
  API.onMaximizedChange((max) => {
    const icon = $('maxIcon');
    if (icon) icon.innerHTML = `<use href="#i-${max ? 'restore' : 'max'}"/>`;
    const btn = $('btnMax');
    if (btn) { btn.title = max ? '向下还原' : '最大化'; btn.setAttribute('aria-label', btn.title); }
  });
  API.onFlush(() => flushSaveSync());
  API.onTrayAction((action) => { if (!state) return; if (action === 'toggle-mini') setMiniMode(!miniMode); });
  API.onTrayTask((payload) => {
    if (!state || !payload || !payload.id) return;
    if (payload.view && !isSearching()) view = payload.view;
    selectedId = payload.id; detailEditor = null;
    if (miniMode) miniDetail = true;
    renderAll();
  });
  if (typeof API.onTrayToggleTask === 'function') API.onTrayToggleTask((payload) => { if (state) handleTrayToggleTask(payload); });
  if (typeof API.onNotifyClick === 'function') API.onNotifyClick((payload) => { if (state) handleNotifyClick(payload); });
  if (typeof API.onAutoStartChanged === 'function') API.onAutoStartChanged((value) => {
    autoStartState = !!value;
    if (!$('settingsMask').classList.contains('hidden')) renderSettings();
  });
  if (typeof API.onShortcutFocusAdd === 'function') API.onShortcutFocusAdd(() => { if (state) focusAddInput(); });
  if (typeof API.onSystemTheme === 'function') API.onSystemTheme(() => { /* 预留：跟随系统主题（v2.0） */ });
  window.addEventListener('beforeunload', flushSaveSync);
}

function bindEvents() {
  /* ---------- 点击委托 ---------- */
  document.addEventListener('click', async (e) => {
    const tgt = e.target;
    if (!tgt || !tgt.closest) return;
    const menuItem = tgt.closest('#popMenu [data-cmd]');
    if (menuItem) {
      if (menuItem.getAttribute('aria-disabled') === 'true') return;
      const cmd = menuItem.dataset.cmd;
      await handleCommand(cmd, menuItem.dataset);
      const keepOpen = ['task-move-sub', 'task-copy-sub', 'task-sub-back'];
      if (!keepOpen.includes(cmd)) closeMenu();
      return;
    }
    if (!$('popMenu').classList.contains('hidden') && !tgt.closest('#popMenu')) closeMenu();
    if (!tgt.closest('#addBox') && !$('addOptions').classList.contains('hidden')) closeAddOptions();
    if (tgt.id === 'settingsMask') { closeSettings(); return; }
    if (tgt.id === 'modalMask') { if (!modalBlocking) closeModal(); return; }
    const el = tgt.closest('[data-act]');
    if (el) { await handleAction(el, e); return; }
    if (!miniMode && selectedId && !tgt.closest('#detail') && !tgt.closest('#addBox') && !tgt.closest('#popMenu') && !tgt.closest('.task-item') && !tgt.closest('#settingsMask') && !tgt.closest('#modalMask') && !tgt.closest('#toast') && !tgt.closest('#mainFooter') && !tgt.closest('.completed-section')) {
      selectedId = null; detailEditor = null;
      document.querySelectorAll('.task-item.selected').forEach((x) => x.classList.remove('selected', 'is-selected'));
      renderDetail();
      renderTasks();
    }
  });

  /* ---------- 右键菜单 ---------- */
  document.addEventListener('contextmenu', (e) => {
    const ti = e.target.closest && e.target.closest('.task-item, .mini-task');
    if (ti && ti.dataset.id) {
      e.preventDefault();
      ctxTaskId = ti.dataset.id; ctxSub = null;
      ctxXY = { x: e.clientX, y: e.clientY };
      showMenu(taskMenuHTML(ctxTaskId), e.clientX, e.clientY);
      return;
    }
    const li = e.target.closest && e.target.closest('.list-item');
    if (!li) return;
    e.preventDefault();
    showMenu(listMenuHTML(li.dataset.list), e.clientX, e.clientY);
  });

  /* ---------- 工作区拖入 ---------- */
  let dragSeen = false;
  const dropZone = (node) => (node && node.closest ? node.closest('#detail, #miniDetailInner') : null);
  const nodeName = (node) => (node ? (node.id || node.tagName || '') : '');
  const dragTypes = (dt) => { try { return Array.from((dt && dt.types) || []).join(','); } catch (_) { return ''; } };
  const isInternalDrag = () => Boolean(dragId || dragStep || listDragId);
  const clearWsDrag = () => {
    document.querySelectorAll('#wsBox.drag, #detail.drag, #miniDetailInner.drag').forEach((z) => z.classList.remove('drag'));
    dragSeen = false;
  };
  window.addEventListener('dragover', (e) => { if (!isInternalDrag()) e.preventDefault(); });
  window.addEventListener('drop', (e) => { if (!isInternalDrag()) e.preventDefault(); });
  document.addEventListener('dragover', (e) => {
    if (isInternalDrag()) return;
    const types = dragTypes(e.dataTransfer);
    if (!/Files/i.test(types) && !/uri-list/i.test(types)) return;
    const zone = dropZone(e.target);
    if (!zone) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    document.querySelectorAll('#wsBox.drag, #detail.drag, #miniDetailInner.drag').forEach((z) => { if (z !== zone) z.classList.remove('drag'); });
    zone.classList.add('drag');
    if (!dragSeen) {
      dragSeen = true;
      try { API.log(`dragover zone=${nodeName(zone)} types=${types}`); } catch (_) { /* 忽略 */ }
    }
  });
  document.addEventListener('dragleave', (e) => {
    const zone = dropZone(e.target);
    if (zone && !zone.contains(e.relatedTarget)) { zone.classList.remove('drag'); dragSeen = false; }
    if (!e.relatedTarget) clearWsDrag();
  });
  document.addEventListener('drop', async (e) => {
    if (isInternalDrag()) return;
    const zone = dropZone(e.target);
    clearWsDrag();
    if (!zone) {
      try { API.log(`drop ignored target=${nodeName(e.target)} types=${dragTypes(e.dataTransfer)}`); } catch (_) { /* 忽略 */ }
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const taskId = selectedId;
    let paths = [];
    try { paths = dropPaths(e.dataTransfer); } catch (_) { paths = []; }
    try { API.log(`drop zone=${nodeName(zone)} types=${dragTypes(e.dataTransfer)} paths=${paths.length}${paths.length ? ' first=' + paths[0] : ''}`); } catch (_) { /* 忽略 */ }
    if (!taskId) { showToast('请先选中一个任务再拖入'); return; }
    if (!paths.length) {
      showToast(appElevated ? '管理员模式下无法接收拖放，请用「添加文件…」' : '无法获取拖入路径，请使用「添加文件…」');
      return;
    }
    let items = [];
    try { items = await API.statPaths(paths); } catch (_) { items = paths.map((p) => ({ path: p, kind: 'file' })); }
    wsAdd(items, taskId);
  });

  /* ---------- 搜索（防抖 120ms，仅重绘必要区域） ---------- */
  const searchInput = $('searchInput');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      const value = e.target.value;
      const sc = $('searchClear');
      if (sc) sc.classList.toggle('hidden', !value);
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        searchText = value;
        renderSidebar();
        renderHeader();
        renderTasks();
        renderFooter();
        renderMini();
        timeSigCache = timeSignature();
      }, 120);
    });
  }
  const searchClear = $('searchClear');
  if (searchClear) {
    searchClear.addEventListener('click', () => { clearSearch(); searchInput && searchInput.focus(); });
  }

  /* ---------- 添加栏 ---------- */
  const addInput = $('addInput');
  if (addInput) {
    addInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addTask(); }
    });
    addInput.addEventListener('input', (e) => $('addSubmit').classList.toggle('hidden', !e.target.value.trim()));
  }
  $('addPlus').addEventListener('click', addTask);
  $('addSubmit').addEventListener('click', addTask);

  /* ---------- 标题栏 / 窗口 ---------- */
  $('btnMore').addEventListener('click', (e) => {
    e.stopPropagation();
    const m = $('popMenu');
    if (!m.classList.contains('hidden') && menuDesired.anchor === $('btnMore')) { closeMenu(); return; }
    menuAt($('btnMore'), moreMenuHTML());
  });
  $('btnSettings').addEventListener('click', async (e) => { e.stopPropagation(); await openSettings(); });
  $('btnPin').addEventListener('click', togglePin);
  $('miniPin').addEventListener('click', togglePin);
  $('btnMini').addEventListener('click', () => setMiniMode(true));
  $('miniToLarge').addEventListener('click', () => setMiniMode(false));
  $('btnMin').addEventListener('click', () => API.win('min'));
  $('miniMin').addEventListener('click', () => API.win('min'));
  $('btnMax').addEventListener('click', () => API.win('max'));
  $('btnClose').addEventListener('click', () => API.win('close'));
  $('miniClose').addEventListener('click', () => API.win('close'));
  $('btnSidebar').addEventListener('click', toggleSidebar);
  const searchWrapEl = document.querySelector('.search-wrap');
  if (searchWrapEl) searchWrapEl.addEventListener('click', () => {
    if (!$('appShell').classList.contains('collapsed')) return;
    expandSidebar();
    setTimeout(() => { if (searchInput) searchInput.focus(); }, 0);
  });
  $('btnCompletedToggle').addEventListener('click', () => { completedOpen = !completedOpen; renderTasks(); });

  /* ---------- 迷你面板 ---------- */
  $('miniBack').addEventListener('click', () => { miniDetail = false; selectedId = null; detailEditor = null; renderMini(); });
  $('miniViewMenu').addEventListener('click', (e) => {
    e.stopPropagation();
    const m = $('popMenu');
    if (!m.classList.contains('hidden') && menuDesired.anchor === $('miniViewMenu')) { closeMenu(); return; }
    menuAt($('miniViewMenu'), miniViewMenuHTML());
  });
  $('miniAddBtn').addEventListener('click', addMiniTask);
  const miniAddInput = $('miniAddInput');
  if (miniAddInput) miniAddInput.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addMiniTask(); } });
  $('miniAddDue').addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = document.querySelector('.ed-pop[data-add-ed]');
    if (pop) { closeMenu(); return; }
    openMiniAddDue(e.currentTarget);
  });

  /* ---------- 列表编辑器 ---------- */
  $('btnNewList').addEventListener('click', () => openListEditor(null));
  $('btnNewListFoot').addEventListener('click', () => openListEditor(null));
  $('nleCancel').addEventListener('click', closeListEditor);
  $('nleCreate').addEventListener('click', commitListEditor);
  $('nleDelete').addEventListener('click', () => {
    if (listEditor && listEditor.id) { const id = listEditor.id; closeListEditor(); deleteList(id); }
  });
  $('newListName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commitListEditor(); }
  });

  /* ---------- Toast ---------- */
  const toastEl = $('toast');
  if (toastEl) {
    toastEl.addEventListener('mouseenter', () => { if (toastEl.classList.contains('show')) clearTimeout(toastTimer); });
    toastEl.addEventListener('mouseleave', () => {
      if (toastEl.classList.contains('show')) {
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => hideToast(), 1600);
      }
    });
  }

  /* ---------- 输入事件 ---------- */
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el || !el.id) return;
    if (el.id === 'dTitle' && selectedId) {
      autoGrow(el);
      const v = el.value;
      if (v.trim()) {
        const t = updateTask(selectedId, { title: v });
        const row = findTaskRow(selectedId);
        if (row) {
          const titleEl = row.querySelector('.task-title');
          if (titleEl) titleEl.textContent = v;
        }
      }
    } else if (el.id === 'dNote' && selectedId) {
      updateTask(selectedId, { note: el.value });
    } else if (el.id === 'miniTitleInput' && selectedId) {
      autoGrow(el);
      const v = el.value;
      if (v.trim()) updateTask(selectedId, { title: v });
    } else if (el.id === 'miniNote' && selectedId) {
      updateTask(selectedId, { note: el.value });
    } else if (el.id === 'newListName') {
      el.classList.remove('is-error');
      el.removeAttribute('aria-invalid');
    }
  });
  document.addEventListener('focusout', (e) => {
    const el = e.target;
    if (el && el.id === 'dTitle' && selectedId) {
      const t = getTask(selectedId);
      if (t && !el.value.trim()) el.value = t.title;
    }
    if (el && el.id === 'miniTitleInput' && selectedId) {
      const t = getTask(selectedId);
      if (t && !el.value.trim()) el.value = t.title;
    }
  });

  /* ---------- change 事件 ---------- */
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (!el) return;
    const act = el.dataset.act;
    const set = el.dataset.set;
    if (act === 'due-h' || act === 'due-m') { applyDueTimeInput(el); return; }
    if (act === 'rem-n' || act === 'rem-u') { applyRemindOffsetFromInput(el); return; }
    if (act === 'remind-h' || act === 'remind-m') { applyRemindTimeInput(el); return; }
    if (act === 'ao-due-h' || act === 'ao-due-m') { handleAddDueTimeChange(el); return; }
    if (act === 'ao-rem-n' || act === 'ao-rem-u') { handleAddRemindOffsetChange(el); return; }
    if (act === 'ao-remind-h' || act === 'ao-remind-m') { handleAddRemindTimeChange(el); return; }
    if (act === 'mini-due-h' || act === 'mini-due-m') {
      if (!miniAddOpts.due) return;
      const box = el.closest && el.closest('.ed-pop[data-add-ed]');
      if (!box) return;
      const hEl = box.querySelector('[data-act="mini-due-h"]');
      const mEl = box.querySelector('[data-act="mini-due-m"]');
      const hv = hEl ? String(hEl.value).trim() : '';
      const mv = mEl ? String(mEl.value).trim() : '';
      if (!hv || !mv) {
        miniAddOpts.dueTime = null; miniAddOpts.allDay = true;
        if (hEl) hEl.value = '';
        if (mEl) mEl.value = '';
      } else {
        const h = pad2(clampInt(hv, 0, 23, 0));
        const mm = pad2(clampInt(mv, 0, 59, 0));
        miniAddOpts.dueTime = `${h}:${mm}`;
        miniAddOpts.allDay = false;
        if (hEl) hEl.value = h;
        if (mEl) mEl.value = mm;
      }
      return;
    }
    if (act === 'de-repeat') {
      if (!selectedId) return;
      updateTask(selectedId, { repeat: el.value });
      detailEditor = null;
      renderSidebar(); renderHeader(); renderTasks(); renderFooter(); renderDetail(); renderMini();
      return;
    }
    if (act === 'de-move') {
      if (!selectedId) return;
      updateTask(selectedId, { listId: el.value });
      detailEditor = null;
      renderAll();
      return;
    }
    if (set === 'up-n' || set === 'up-unit') {
      const u = state.settings.upcoming;
      if (set === 'up-n') u.n = clampInt(el.value, 1, 999, 3);
      else if (UPCOMING_UNITS.some((x) => x.id === el.value)) u.unit = el.value;
      persist();
      renderHeader(); renderTasks(); renderFooter(); renderMini();
      return;
    }
    if (set === 'tray-list') {
      if (TRAY_SOURCES.some((x) => x.id === el.value)) state.settings.trayList = el.value;
      persist();
      pushTray();
      return;
    }
    if (set === 'def-due-time-h' || set === 'def-due-time-m') {
      const row = el.closest('.st-row');
      if (!row) return;
      const hEl = row.querySelector('[data-set="def-due-time-h"]');
      const mEl = row.querySelector('[data-set="def-due-time-m"]');
      const hh = pad2(clampInt(hEl && hEl.value, 0, 23, 17));
      const mm = pad2(clampInt(mEl && mEl.value, 0, 59, 0));
      if (hEl) hEl.value = hh;
      if (mEl) mEl.value = mm;
      state.settings.defaultDueTime = `${hh}:${mm}`;
      persist();
      return;
    }
    if (set === 'def-rem-n' || set === 'def-rem-unit') {
      const r = state.settings.defaultRemind || { n: 1, unit: 'day' };
      if (set === 'def-rem-n') r.n = clampInt(el.value, 1, 999, 1);
      else if (UPCOMING_UNITS.some((x) => x.id === el.value)) r.unit = el.value;
      state.settings.defaultRemind = r;
      persist();
      return;
    }
  });

  /* ---------- 键盘 ---------- */
  document.addEventListener('keydown', (e) => {
    const key = e.key;
    const tgt = e.target;
    const tag = (tgt && tgt.tagName) || '';
    /* 模态确认框：Enter 确认 / Esc 取消 / Tab 循环 */
    const modalMask = $('modalMask');
    if (modalMask && !modalMask.classList.contains('hidden')) {
      if (key === 'Escape') { e.preventDefault(); if (!modalBlocking) closeModal(); return; }
      if (key === 'Tab') { trapFocus(modalMask, e); return; }
      if (key === 'Enter' && !e.isComposing) {
        const ae = document.activeElement;
        if (ae && ae.tagName === 'TEXTAREA') return;
        if (ae && ae.closest && ae.closest('#modalBody') && ae.tagName === 'BUTTON') return;
        e.preventDefault();
        if (ae === $('modalCancel')) { closeModal(); return; }
        const fn = modalOkFn;
        closeModal();
        if (fn) fn();
        return;
      }
      return;
    }
    /* 设置弹窗 Tab 循环 */
    const settingsMask = $('settingsMask');
    if (settingsMask && !settingsMask.classList.contains('hidden') && key === 'Tab') {
      if (settingsMask.contains(document.activeElement)) { trapFocus(settingsMask, e); return; }
    }
    /* 弹层内 Tab 循环 */
    const popMenuEl = $('popMenu');
    if (popMenuEl && !popMenuEl.classList.contains('hidden') && key === 'Tab') {
      if (popMenuEl.contains(document.activeElement)) { trapFocus(popMenuEl, e); return; }
    }
    /* 内联编辑中的 Esc 由内联编辑器自身处理（stopPropagation），这里兜底 */
    if (key === 'Escape' && inlineEditCancel) { e.preventDefault(); inlineEditCancel(); return; }
    /* 自定义下拉箭头 */
    if (neuMenuEl && !neuMenuEl.classList.contains('hidden')) {
      if (key === 'Escape') { e.preventDefault(); closeNeuMenu(); return; }
    }
    /* Esc 严格逐层 */
    if (key === 'Escape') {
      if (dismissTopLayer()) { e.preventDefault(); return; }
    }
    /* 快捷键 */
    if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'n') {
      e.preventDefault();
      focusAddInput();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'f') {
      e.preventDefault();
      if (miniMode) {
        setMiniMode(false, { silent: true });
        setTimeout(() => { const si = $('searchInput'); if (si) { si.focus(); try { si.select(); } catch (_) {} } }, 60);
      } else {
        expandSidebar();
        const si = $('searchInput');
        if (si) { si.focus(); try { si.select(); } catch (_) {} }
      }
      return;
    }
    if (key === 'Delete' && selectedId && !/^(INPUT|TEXTAREA|SELECT)$/.test(tag) && !(tgt && tgt.isContentEditable)) {
      if (!$('modalMask').classList.contains('hidden') || !$('settingsMask').classList.contains('hidden')) return;
      e.preventDefault();
      deleteTask(selectedId);
      return;
    }
    /* 步骤输入回车 */
    if (key === 'Enter' && !e.isComposing && tgt && tgt.id === 'dStepInput') {
      e.preventDefault();
      const val = tgt.value.trim();
      if (!val || !selectedId) return;
      const t = getTask(selectedId); if (!t) return;
      t.steps = t.steps || [];
      t.steps.push({ id: uid(), title: val, done: false });
      t.updatedAt = Date.now();
      persist(); renderAll();
      setTimeout(() => { const i = $('dStepInput'); if (i) i.focus(); }, 20);
      return;
    }
    if (key === 'Enter' && !e.isComposing && tgt && tgt.classList && tgt.classList.contains('task-step-input')) {
      e.preventDefault();
      const val = tgt.value.trim();
      const tid = tgt.dataset.id;
      if (!val || !tid) return;
      const t = getTask(tid); if (!t) return;
      t.steps = t.steps || [];
      t.steps.push({ id: uid(), title: val, done: false });
      t.updatedAt = Date.now();
      expandedSteps.add(tid);
      persist(); renderTasks(); renderDetail();
      setTimeout(() => { const list = document.querySelectorAll('.task-step-input'); for (const inp of list) if (inp.dataset.id === tid) { inp.focus(); break; } }, 20);
      return;
    }
    if (key === 'Enter' && !e.isComposing && tgt && tgt.classList && tgt.classList.contains('mini-step-input')) {
      e.preventDefault();
      const val = tgt.value.trim();
      const tid = tgt.dataset.id;
      if (!val || !tid) return;
      const t = getTask(tid); if (!t) return;
      t.steps = t.steps || [];
      t.steps.push({ id: uid(), title: val, done: false });
      t.updatedAt = Date.now();
      persist(); renderMini();
      setTimeout(() => { const el = document.querySelector(`.mini-step-input[data-id="${tid}"]`); if (el) el.focus(); }, 20);
      return;
    }
    /* 列表编辑器回车 */
    if (key === 'Enter' && !e.isComposing && tgt && tgt.id === 'newListName') {
      e.preventDefault();
      commitListEditor();
      return;
    }
    /* 菜单键盘导航 */
    const pop = $('popMenu');
    if (pop && !pop.classList.contains('hidden') && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
      const items = Array.from(pop.querySelectorAll('.pm-item:not([aria-disabled="true"]), [role="menuitemradio"]:not([aria-disabled="true"])'));
      if (items.length) {
        e.preventDefault();
        let i = items.indexOf(document.activeElement);
        let next = 0;
        if (key === 'End') next = items.length - 1;
        else if (key === 'ArrowDown') next = (i + 1 + items.length) % items.length;
        else if (key === 'ArrowUp') next = (i - 1 + items.length) % items.length;
        items[next].focus();
        return;
      }
    }
    /* 角色按钮的 Enter / Space */
    if ((key === 'Enter' || key === ' ') && document.activeElement && document.activeElement.matches && document.activeElement.matches('[role="button"][data-act]')) {
      e.preventDefault();
      document.activeElement.click();
    }
  });

  /* ---------- 双击内联编辑 / 列表编辑 ---------- */
  document.addEventListener('dblclick', (e) => {
    const li = e.target.closest && e.target.closest('.list-item');
    if (li && li.dataset.list) { e.preventDefault(); openListEditor(li.dataset.list); return; }
    const title = e.target.closest && e.target.closest('.task-title');
    if (!title) return;
    const item = title.closest('.task-item');
    if (!item) return;
    const t = getTask(item.dataset.id);
    if (!t) return;
    startInlineEditTitle(title, t);
  });

  /* ---------- 拖拽 ---------- */
  document.addEventListener('dragstart', (e) => {
    const stepEl = e.target.closest && e.target.closest('.task-step, .step-item');
    if (stepEl && stepEl.dataset.sid) {
      const parentTask = getTask(stepEl.dataset.id);
      if (parentTask && parentTask.completed) { e.preventDefault(); return; }
      dragStep = { taskId: stepEl.dataset.id, sid: stepEl.dataset.sid, scope: stepEl.classList.contains('step-item') ? 'detail' : 'card' };
      stepEl.classList.add('step-dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', 'step:' + dragStep.sid); } catch (_) { /* 忽略 */ }
      return;
    }
    const listEl = e.target.closest && e.target.closest('.list-item');
    if (listEl && listEl.dataset.list) {
      listDragId = listEl.dataset.list;
      listEl.classList.add('list-dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', 'list:' + listDragId); } catch (_) { /* 忽略 */ }
      return;
    }
    const item = e.target.closest && e.target.closest('.task-item');
    if (!item) return;
    dragId = item.dataset.id;
    item.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', 'task:' + dragId); } catch (_) { /* 忽略 */ }
  });
  document.addEventListener('dragover', (e) => {
    if (listDragId) {
      const nav = e.target.closest && e.target.closest('#listsNav');
      if (!nav) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      document.querySelectorAll('.list-item.list-drop').forEach((x) => x.classList.remove('list-drop'));
      const li = e.target.closest('.list-item');
      const dragged = document.querySelector('.list-item.list-dragging');
      if (li && li.dataset.list !== listDragId) {
        const r = li.getBoundingClientRect();
        const before = (e.clientY - r.top) < r.height / 2;
        li.classList.add('list-drop');
        liveReorderList(li, before);
      } else if (!li && dragged && dragged.parentElement === nav) {
        nav.appendChild(dragged);
      }
      return;
    }
    if (dragStep) {
      const stepEl = e.target.closest && e.target.closest('.task-step, .step-item');
      if (stepEl && stepEl.dataset.id === dragStep.taskId) {
        e.preventDefault();
        clearStepPlaceholder();
        document.querySelectorAll('.step-drop, .step-into-target, .step-out-target').forEach((x) => x.classList.remove('step-drop', 'step-into-target', 'step-out-target'));
        if (stepEl.dataset.sid !== dragStep.sid) stepEl.classList.add('step-drop');
        liveReorderStep(stepEl, e.clientY);
        return;
      }
      const cardBox = e.target.closest && e.target.closest(`.task-steps[data-id="${dragStep.taskId}"]`);
      const detailCard = dragStep.scope === 'detail' && e.target.closest ? e.target.closest('.d-card') : null;
      const sameBox = cardBox || (detailCard && detailCard.querySelector('.step-item, .step-add') ? detailCard : null);
      if (sameBox) {
        e.preventDefault();
        clearStepPlaceholder();
        document.querySelectorAll('.step-drop, .step-into-target, .step-out-target').forEach((x) => x.classList.remove('step-drop', 'step-into-target', 'step-out-target'));
        const dragged = document.querySelector('.step-dragging');
        const container = cardBox || (document.querySelector('#detailInner .step-item') && document.querySelector('#detailInner .step-item').parentElement);
        if (container && dragged && dragged.parentElement === container) flipAnimate(container, '.task-step, .step-item', () => container.appendChild(dragged));
        return;
      }
      const overItem = e.target.closest && e.target.closest('.task-item');
      if (overItem && overItem.dataset.id !== dragStep.taskId) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        const r = overItem.getBoundingClientRect();
        const ratio = r.height ? (e.clientY - r.top) / r.height : 0.5;
        if (ratio < 0.2 || ratio > 0.8) {
          document.querySelectorAll('.step-drop, .step-into-target, .step-out-target').forEach((x) => x.classList.remove('step-drop', 'step-into-target', 'step-out-target'));
          moveStepPlaceholder(e.clientY);
          return;
        }
        clearStepPlaceholder();
        document.querySelectorAll('.step-drop, .step-into-target, .step-out-target').forEach((x) => x.classList.remove('step-drop', 'step-into-target', 'step-out-target'));
        overItem.classList.add('step-into-target');
        return;
      }
      if (overItem) { clearStepPlaceholder(); return; }
      if (e.target.closest && e.target.closest('#taskList')) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        document.querySelectorAll('.step-drop, .step-into-target, .step-out-target').forEach((x) => x.classList.remove('step-drop', 'step-into-target', 'step-out-target'));
        moveStepPlaceholder(e.clientY);
      }
      return;
    }
    if (!dragId) return;
    const item = e.target.closest && e.target.closest('.task-item');
    if (!item) {
      if (e.target.closest && e.target.closest('#taskList')) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      }
      return;
    }
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const draggedEl = document.querySelector('.task-item.dragging');
    const rect = item.getBoundingClientRect();
    const ratio = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
    const targetTask = getTask(item.dataset.id);
    const srcTask = getTask(dragId);
    const sameContainer = Boolean(draggedEl) && item.parentElement === draggedEl.parentElement;
    const inTaskList = Boolean(item.closest('#taskList'));
    const canReorder = canDragReorder();
    const onStepChip = Boolean(e.target.closest && e.target.closest('.steps-toggle, .task-steps, .task-step'));
    const asStep = item.dataset.id !== dragId && inTaskList && targetTask && !targetTask.completed && srcTask && !srcTask.completed && inTaskList && (onStepChip || (canReorder && ratio > 0.85));
    const reorderOk = item.dataset.id !== dragId && sameContainer && inTaskList && canReorder;
    document.querySelectorAll('.drop-target, .step-drop-target').forEach((x) => x.classList.remove('drop-target', 'step-drop-target'));
    if (asStep) item.classList.add('step-drop-target');
    else if (reorderOk) { item.classList.add('drop-target'); liveReorderTask(item, ratio < 0.5); }
  });
  document.addEventListener('drop', (e) => {
    if (listDragId) {
      e.preventDefault();
      commitListOrder();
      listDragId = null;
      document.querySelectorAll('.list-dragging, .list-drop').forEach((x) => x.classList.remove('list-dragging', 'list-drop'));
      return;
    }
    if (dragStep) {
      e.preventDefault();
      const d = dragStep;
      dragStep = null;
      document.querySelectorAll('.step-dragging, .step-drop, .step-into-target, .step-out-target').forEach((x) => x.classList.remove('step-dragging', 'step-drop', 'step-into-target', 'step-out-target'));
      const stepEl = e.target.closest && e.target.closest('.task-step, .step-item');
      const overItem = e.target.closest && e.target.closest('.task-item');
      const cardBox = e.target.closest && e.target.closest(`.task-steps[data-id="${d.taskId}"]`);
      const detailCard = d.scope === 'detail' && e.target.closest ? e.target.closest('.d-card') : null;
      const sameBox = cardBox || (detailCard && detailCard.querySelector('.step-item, .step-add') ? detailCard : null);
      const onPlaceholder = stepPlaceholder && stepPlaceholder.parentNode === $('taskList');
      if (stepEl && stepEl.dataset.id === d.taskId) {
        commitStepOrder(d.taskId, d.scope);
        expandedSteps.add(d.taskId); clearStepPlaceholder(); renderTasks(); renderDetail();
      } else if (sameBox) {
        commitStepOrder(d.taskId, d.scope);
        expandedSteps.add(d.taskId); clearStepPlaceholder(); renderTasks(); renderDetail();
      } else if (onPlaceholder) {
        const nt = createTaskFromStepAtPlaceholder(d.taskId, d.sid);
        clearStepPlaceholder(); persist(); renderAll();
        if (nt) showToast('步骤已拖出为新任务');
      } else if (overItem && overItem.dataset.id !== d.taskId) {
        clearStepPlaceholder();
        moveStepToTask(d.taskId, d.sid, overItem.dataset.id);
      } else {
        clearStepPlaceholder(); renderTasks(); renderDetail();
      }
      return;
    }
    if (!dragId) return;
    const dragged = dragId;
    dragId = null;
    const item = e.target.closest && e.target.closest('.task-item');
    const draggedEl = document.querySelector('.task-item.dragging');
    const canReorder = canDragReorder();
    document.querySelectorAll('.dragging, .drop-target, .step-drop-target').forEach((x) => x.classList.remove('dragging', 'drop-target', 'step-drop-target'));
    if (item) {
      e.preventDefault();
      const rect = item.getBoundingClientRect();
      const ratio = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
      const target = item.dataset.id;
      const targetTask = getTask(target);
      const srcTask = getTask(dragged);
      const sameContainer = Boolean(draggedEl) && item.parentElement === draggedEl.parentElement;
      const inTaskList = Boolean(item.closest('#taskList'));
      const onStepChip = Boolean(e.target.closest && e.target.closest('.steps-toggle, .task-steps, .task-step'));
      const asStep = target !== dragged && inTaskList && targetTask && !targetTask.completed && srcTask && !srcTask.completed && (onStepChip || (canReorder && ratio > 0.85));
      if (asStep) {
        makeStep(dragged, target);
        return;
      }
      if (canReorder) {
        if (draggedEl && sameContainer && target !== dragged) {
          const before = ratio < 0.5;
          const container = item.parentElement;
          if (before) container.insertBefore(draggedEl, item);
          else container.insertBefore(draggedEl, item.nextSibling);
        }
        commitTaskOrder();
      }
      renderTasks();
      return;
    }
    if (canReorder && e.target.closest && e.target.closest('#taskList') && draggedEl) {
      e.preventDefault();
      const list = $('taskList');
      if (list) list.appendChild(draggedEl);
      commitTaskOrder();
    }
    renderTasks();
  });
  document.addEventListener('dragend', () => {
    dragId = null; dragStep = null; listDragId = null;
    clearStepPlaceholder();
    document.querySelectorAll('.dragging, .drop-target, .step-drop-target, .step-dragging, .step-drop, .step-into-target, .step-out-target, .list-dragging, .list-drop')
      .forEach((x) => x.classList.remove('dragging', 'drop-target', 'step-drop-target', 'step-dragging', 'step-drop', 'step-into-target', 'step-out-target', 'list-dragging', 'list-drop'));
    document.querySelectorAll('#wsBox.drag, #detail.drag, #miniDetailInner.drag').forEach((z) => z.classList.remove('drag'));
    renderTasks();
  });

  /* ---------- 窗口可见性 / 聚焦 ---------- */
  window.addEventListener('focus', () => { refreshTimeState(); checkReminders(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { refreshTimeState(); checkReminders(); }
  });
}

/* ============================ 启动 ============================ */
async function boot() {
  // 先挂载主进程回调，避免页面加载完成到 boot 等待数据返回之间的事件丢失。
  bindSystemCallbacks();
  let loaded = null;
  try { loaded = await API.load(); } catch (err) { loaded = { __ioError: true, error: (err && err.message) || String(err) }; }

  let corrupt = false;
  let ioError = '';
  if (loaded && typeof loaded === 'object' && !Array.isArray(loaded) && loaded.__ioError) {
    ioError = String(loaded.error || '文件读取失败');
    state = defaultState();
    savePaused = true;
  } else if (loaded && typeof loaded === 'object' && !Array.isArray(loaded) && loaded.__corrupt) {
    corrupt = true;
    corruptBackupPath = typeof loaded.backupPath === 'string' ? loaded.backupPath : '';
    state = defaultState();
    savePaused = true;
  } else if (loaded && typeof loaded === 'object' && !Array.isArray(loaded)) {
    const norm = normalize(loaded);
    if (norm) state = norm;
    else {
      corrupt = true; corruptBackupPath = ''; state = defaultState(); savePaused = true;
      try {
        if (typeof API.backupNow === 'function') {
          const bk = await API.backupNow('corrupt-shape');
          if (bk && bk.ok && bk.path) corruptBackupPath = bk.path;
        }
      } catch (_) { /* 忽略 */ }
    }
  } else if (loaded == null) {
    state = defaultState();
  } else {
    corrupt = true; corruptBackupPath = ''; state = defaultState(); savePaused = true;
  }

  applyTheme();
  syncCollapsed();
  miniMode = !!state.settings.miniMode;
  applyMiniMode();

  bindEvents();
  initCustomControls();

  // 响应式：窗口宽度 ≤ 900px 时自动切换为迷你面板（方向 A §6）
  const narrowMql = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 900px)') : null;
  if (narrowMql) {
    const onNarrowChange = (ev) => {
      if (ev.matches && !miniMode && state) setMiniMode(true, { silent: true, auto: true });
    };
    if (narrowMql.addEventListener) narrowMql.addEventListener('change', onNarrowChange);
    else if (narrowMql.addListener) narrowMql.addListener(onNarrowChange);
    if (narrowMql.matches && !miniMode) {
      setTimeout(() => { if (!miniMode && state) setMiniMode(true, { silent: true, auto: true }); }, 300);
    }
  }

  await loadWinConfig();
  await refreshAutoStart();
  try { appInfo = await API.info(); } catch (_) { appInfo = null; }

  animateListOnce = true;
  renderAll();
  renderSaveBanner();

  try { API.winMode(miniMode ? 'mini' : 'large'); } catch (_) { /* 忽略 */ }
  API.isMaximized().then((m) => {
    if (m) {
      const icon = $('maxIcon');
      if (icon) icon.innerHTML = '<use href="#i-restore"/>';
      const btn = $('btnMax'); if (btn) { btn.title = '向下还原'; btn.setAttribute('aria-label', '向下还原'); }
    }
  }).catch(() => {});

  setTimeout(async () => {
    try {
      const info = await API.info();
      if (!info) return;
      appInfo = info;
      const elevated = !!info.elevated;
      if (elevated !== appElevated) { appElevated = elevated; renderAll(); }
    } catch (_) { /* 忽略 */ }
  }, 1200);

  if (corrupt) {
    showModal({
      title: '数据文件损坏',
      body: `数据文件无法解析，为避免覆盖原始文件，已暂停自动保存，并以示例数据启动。<br><br>${corruptBackupPath ? `损坏文件已备份到：<br><div style="word-break:break-all">${esc(corruptBackupPath)}</div><br>` : ''}确认后恢复自动保存；也可以先到「设置 → 数据」查看备份位置后再操作。`,
      info: true,
      blocking: true,
      okText: '我知道了，继续使用',
      onOk: () => {
        savePaused = false;
        persist();
        renderSaveBanner();
        showToast('已恢复自动保存');
      },
    });
  } else if (ioError) {
    showModal({
      title: '无法读取数据文件',
      body: `读取数据文件时出错：<br><div style="word-break:break-all">${esc(ioError)}</div><br>文件可能正被其他程序占用或没有读取权限。为避免覆盖原始数据，已暂停自动保存；请处理该问题后重启应用。`,
      info: true,
      blocking: true,
      okText: '知道了',
    });
  } else if (!savePaused) {
    await doSave();
  }

  checkReminders();
  setInterval(checkReminders, 20000);
  lastDay = today();
  timeSigCache = timeSignature();
  setInterval(() => {
    if (!state) return;
    const d = today();
    if (d !== lastDay) {
      lastDay = d;
      renderAll();
      try { pushTray(); } catch (_) { /* 忽略 */ }
    } else {
      refreshTimeState();
    }
  }, 60000);

  if (!corrupt) {
    setTimeout(() => {
      if (miniMode) { const mi = $('miniAddInput'); if (mi) mi.focus(); }
      else { const ai = $('addInput'); if (ai) ai.focus(); }
    }, 120);
  }
}

boot();
