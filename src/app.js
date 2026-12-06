'use strict';

/* ============================ 运行宿主适配 ============================
   Electron 下使用 preload 暴露的本地文件 API；
   直接用浏览器打开 index.html 时降级到 localStorage，便于离线预览。 */
const API = window.todoAPI || {
  isElectron: false,
  load: async () => {
    try { return JSON.parse(localStorage.getItem('todo-local-v1') || 'null'); } catch (_) { return null; }
  },
  save: async (data) => localStorage.setItem('todo-local-v1', JSON.stringify(data)),
  saveSync: (data) => localStorage.setItem('todo-local-v1', JSON.stringify(data)),
  exportData: async (json) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = 'ToDoLocal-backup.json'; a.click();
    return { ok: true };
  },
  importData: async () => ({ ok: false }),
  notify: async (title, body) => console.log('[提醒]', title, body),
  info: async () => ({ version: '1.3.0', dataFile: '浏览器预览模式（localStorage）', portable: false, autoStart: false }),
  win: () => {}, winMode: () => {}, isMaximized: async () => false, onMaximizedChange: () => {},
  onFlush: () => {}, onTrayAction: () => {},
  getAutoStart: async () => false, setAutoStart: async (v) => !!v,
  pickFolder: async () => null, openFolder: async () => ({ ok: false }),
  pickWorkspace: async () => [],
  statPaths: async (targets) => (Array.isArray(targets) ? targets : []).map((p) => ({
    path: p, kind: 'file', name: String(p).split(/[\\/]/).filter(Boolean).pop() || String(p), exists: true,
  })),
  pathForFile: () => '',
  openPath: async () => ({ ok: false }),
  setPin: async () => false,
  log: () => {},
  openExternal: async () => false,
  exportExcel: async () => ({ ok: false, error: '浏览器预览模式不支持导出 Excel' }),
  updateTray: () => {},
  onTrayTask: () => {},
};

/* ============================ 工具函数 ============================ */
const $ = (id) => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad2 = (n) => String(n).padStart(2, '0');
const dateStr = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const today = () => dateStr();
const shiftDate = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return dateStr(d); };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ico = (name, cls = 'ic ic-16') => `<svg class="${cls}"><use href="#i-${name}"/></svg>`;
const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const longToday = () => { const d = new Date(); return `${d.getMonth() + 1}月${d.getDate()}日，${WEEK[d.getDay()]}`; };
const shortDate = (s) => { const [, m, d] = String(s).split('-'); return `${Number(m)}月${Number(d)}日`; };
const dueLabel = (s) => s === today() ? '今天' : s === shiftDate(1) ? '明天' : s === shiftDate(-1) ? '昨天' : shortDate(s);
const dueTimeStr = (t) => (t && t.dueTime ? ' ' + t.dueTime : '');
/** 截止时间戳：日期 + 可选时间（无时间按当天 23:59 计，便于“按时未到期”判断）。 */
const dueStamp = (t) => {
  if (!t || !t.dueDate) return NaN;
  const d = new Date(`${t.dueDate}T${t.dueTime || '23:59'}:00`);
  const ts = d.getTime();
  return Number.isFinite(ts) ? ts : NaN;
};
const dueText = (t) => (t && t.dueDate ? dueLabel(t.dueDate) + dueTimeStr(t) : '');
const sameDay = (ts, dayStr) => Number.isFinite(ts) && dateStr(new Date(ts)) === (dayStr || today());
/** 即将到期：未完成且截止时间落在“未来 N 小时/天/周”窗口内（含已逾期）。 */
const upcomingWindowMs = () => {
  const u = (state && state.settings.upcoming) || { n: 3, unit: 'day' };
  return Math.max(1, Number(u.n) || 1) * unitMs(u.unit);
};
const isUpcoming = (t) => {
  if (!t || t.completed) return false;
  const ts = dueStamp(t);
  if (Number.isFinite(ts)) return ts <= Date.now() + upcomingWindowMs();
  if (t.remindAt) {
    const r = new Date(t.remindAt).getTime();
    return Number.isFinite(r) && r <= Date.now() + upcomingWindowMs();
  }
  return false;
};
const dtLabel = (iso) => {
  const d = new Date(iso);
  return `${shortDate(dateStr(d))} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const toLocalInput = (iso) => {
  const d = new Date(iso);
  return `${dateStr(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const basename = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';
const dirnameOf = (p) => {
  const s = String(p || '').replace(/[\\/]+$/, '');
  const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  return i > 0 ? s.slice(0, i) : '';
};
/** 本地路径 → Excel 超链接。与 Excel 自身写法保持一致：`file:///` + 反斜杠路径，
    只转义空格等 URL 保留字符；中文保持原样，否则 Excel 会按 ANSI 解码百分号编码，链接变成乱码打不开。 */
const fileUrl = (p) => {
  const raw = String(p || '').trim();
  if (!raw) return '';
  const encode = (s) => s.replace(/[ #?%&]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  if (/^[\\/]{2}/.test(raw)) return 'file:' + encode(raw.replace(/\\/g, '/')); // UNC：\\server\share
  return 'file:///' + encode(raw.replace(/\//g, '\\').replace(/^\\+/, ''));
};

const COLORS = ['#2563c9', '#6a4fc0', '#b8467e', '#c4314b', '#c1622a', '#237a55', '#00838f', '#5c6470'];
const THEMES = [
  { id: 'blue', name: '经典蓝', color: '#dbe7f8' },
  { id: 'purple', name: '薰衣草', color: '#e5d9f6' },
  { id: 'green', name: '薄荷绿', color: '#d7eddf' },
  { id: 'peach', name: '暖阳橙', color: '#f8ddc4' },
  { id: 'pink', name: '樱花粉', color: '#f4d8e7' },
  { id: 'dark', name: '深色', color: '#272b33' },
];
const SMART = [
  { id: 'upcoming', label: '即将到期', icon: 'clock' },
  { id: 'important', label: '重要', icon: 'star' },
  { id: 'planned', label: '已计划', icon: 'calendar' },
  { id: 'todaydone', label: '今日完成', icon: 'check-circle' },
];
// 即将到期 / 提醒 的时间单位
const UPCOMING_UNITS = [
  { id: 'hour', label: '小时', ms: 3600000 },
  { id: 'day', label: '天', ms: 86400000 },
  { id: 'week', label: '周', ms: 604800000 },
];
const REMIND_UNITS = UPCOMING_UNITS;
const unitMs = (id) => (UPCOMING_UNITS.find((u) => u.id === id) || UPCOMING_UNITS[1]).ms;
const unitLabel = (id) => (UPCOMING_UNITS.find((u) => u.id === id) || UPCOMING_UNITS[1]).label;
const TRAY_SOURCES = [
  { id: 'upcoming', label: '即将到期' },
  { id: 'important', label: '重要' },
  { id: 'planned', label: '已计划' },
  { id: 'todaydone', label: '今日完成' },
];
const REPEATS = [
  { id: 'none', label: '不重复' }, { id: 'daily', label: '每天' },
  { id: 'weekly', label: '每周' }, { id: 'monthly', label: '每月' },
];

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
let suggestOpen = false;
let addOpts = { due: null, dueTime: null, remind: null, remindN: 1, remindUnit: 'day', repeat: 'none' };
let listEditor = null;           // { id?: string, color: string }
let saveTimer = null;
let toastTimer = null;
let modalOkFn = null;
let dragId = null;
let dragStep = null;      // { taskId, sid, scope: 'card' | 'detail' }
let listDragId = null;
let expandedSteps = new Set();
let miniMode = false;
let miniDetail = false;
let miniStepsCollapsed = new Set();
let miniListStepsOpen = new Set();   // 迷你列表里展开步骤的任务 id
let miniCompletedOpen = false;       // 迷你列表“已完成”折叠区是否展开
let miniAddOpts = { due: null, dueTime: null };
let animateListOnce = false;   // 仅在切换页面/清单时播放一次列表进入动画
let pinned = false;
let appElevated = false;
let ctxTaskId = null;
let ctxSub = null;
let ctxXY = { x: 0, y: 0 };

const DEFAULT_SETTINGS = {
  theme: 'blue', collapsed: false, sort: 'manual', showCompleted: true, miniMode: false,
  upcoming: { n: 3, unit: 'day' }, trayList: 'upcoming',
  defaultDueTime: '17:00', defaultRemind: { n: 1, unit: 'day' },
};

function defaultState() {
  const now = Date.now();
  return {
    version: 1,
    settings: Object.assign({}, DEFAULT_SETTINGS, { upcoming: Object.assign({}, DEFAULT_SETTINGS.upcoming), defaultRemind: Object.assign({}, DEFAULT_SETTINGS.defaultRemind) }),
    lists: [{ id: 'inbox', name: '任务', color: '#2563c9', builtin: true }],
    tasks: [
      mkTask('欢迎使用 To Do 本地版', { note: '这是一个完全离线的单机版任务管理器。所有数据只保存在本机，不会连接网络、邮箱或任何外部服务。', dueDate: shiftDate(1), order: 0, createdAt: now }),
      mkTask('点击左侧圆圈即可完成任务', { dueDate: shiftDate(2), order: 1, createdAt: now + 1 }),
      mkTask('点击任务可添加步骤、提醒、截止日期和备注', { order: 2, createdAt: now + 2 }),
      mkTask('今天已完成的示例任务', { completed: true, completedAt: now - 3600000, order: 3, createdAt: now - 7200000 }),
    ],
  };
}

function mkTask(title, extra = {}) {
  return Object.assign({
    id: uid(), title, listId: 'inbox', completed: false, completedAt: null,
    important: false, myDay: null, dueDate: null, dueTime: null, remindAt: null, reminded: false,
    repeat: 'none', note: '', steps: [], workspace: [], createdAt: Date.now(), updatedAt: Date.now(), order: Date.now(),
  }, extra);
}

/** 工作区条目统一为 { path, kind: 'dir' | 'file' }，并兼容旧版单目录字段 folder。 */
function normalizeWorkspace(t) {
  const raw = Array.isArray(t.workspace) ? t.workspace.slice() : [];
  if (t.folder) raw.push({ path: t.folder, kind: 'dir' });
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const p = typeof item === 'string' ? item : (item && item.path);
    if (!p) continue;
    const key = String(p).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path: String(p), kind: item && item.kind === 'dir' ? 'dir' : 'file' });
  }
  return out;
}

const wsItems = (t) => (t && Array.isArray(t.workspace) ? t.workspace : []).filter((w) => w && w.path);
const wsKind = (w) => (w && w.kind === 'dir' ? 'dir' : 'file');

function normalize(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tasks)) return null;
  const s = {
    version: 1,
    settings: Object.assign({}, DEFAULT_SETTINGS, raw.settings || {}),
    lists: Array.isArray(raw.lists) ? raw.lists : [],
    tasks: raw.tasks,
  };
  // 即将到期阈值 / 托盘来源 做结构兜底（旧数据没有这些字段）
  const up = Object.assign({ n: 3, unit: 'day' }, s.settings.upcoming || {});
  up.n = Number(up.n) > 0 ? Number(up.n) : 3;
  if (!UPCOMING_UNITS.some((u) => u.id === up.unit)) up.unit = 'day';
  s.settings.upcoming = up;
  if (!TRAY_SOURCES.some((x) => x.id === s.settings.trayList)) s.settings.trayList = 'upcoming';
  // 默认截止时间 / 默认提醒提前量 结构兜底
  if (!/^\d{2}:\d{2}$/.test(String(s.settings.defaultDueTime || ''))) s.settings.defaultDueTime = '17:00';
  const dr = Object.assign({ n: 1, unit: 'day' }, s.settings.defaultRemind || {});
  dr.n = Number(dr.n) > 0 ? Number(dr.n) : 1;
  if (!UPCOMING_UNITS.some((u) => u.id === dr.unit)) dr.unit = 'day';
  s.settings.defaultRemind = dr;
  // 至少保留一个列表（用户可删除默认列表，但不能没有列表）
  if (!s.lists.length) {
    s.lists.push({ id: 'inbox', name: '任务', color: '#2563c9', builtin: true });
  }
  const listIds = new Set(s.lists.map((l) => l.id));
  const fallbackListId = s.lists[0].id;
  s.tasks = s.tasks.map((t) => {
    const base = mkTask('');
    const o = Object.assign({}, base, t);
    o.steps = Array.isArray(t.steps) ? t.steps.map((st) => Object.assign({ id: uid(), title: '', done: false }, st)) : [];
    o.workspace = normalizeWorkspace(t);
    if (!listIds.has(o.listId)) o.listId = fallbackListId;
    delete o.folder;
    o.order = Number.isFinite(t.order) ? t.order : 0;
    return o;
  });
  return s;
}

/** 默认列表 id：优先内置 inbox，否则取当前第一个列表；都没有时回落 'inbox'。 */
function defaultListId() {
  const inbox = state && Array.isArray(state.lists) && state.lists.find((l) => l.id === 'inbox');
  if (inbox) return inbox.id;
  if (state && Array.isArray(state.lists) && state.lists.length) return state.lists[0].id;
  return 'inbox';
}

/** 写盘前剔除仅运行期使用的字段（如开机自启状态），避免污染 data.json。 */
function stateForSave() {
  const data = Object.assign({}, state);
  delete data.__autoStart;
  return data;
}
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { API.save(stateForSave()); } catch (e) { console.error(e); }
    try { pushTray(); } catch (_) { /* 托盘同步失败不影响保存 */ }
  }, 140);
}

/* ============================ 数据访问 ============================ */
const getList = (id) => state.lists.find((l) => l.id === id);
const getTask = (id) => state.tasks.find((t) => t.id === id);
const isSearching = () => searchText.trim().length > 0;
const listIdOfView = () => (view.startsWith('list:') ? view.slice(5) : null);

function matchTask(t, q) {
  const text = [t.title, t.note, ...(t.steps || []).map((s) => s.title)].join(' ').toLowerCase();
  return text.includes(q);
}

function currentTasks() {
  let arr;
  if (isSearching()) arr = state.tasks.filter((t) => matchTask(t, searchText.trim().toLowerCase()));
  else if (view === 'upcoming') arr = state.tasks.filter(isUpcoming);
  else if (view === 'important') arr = state.tasks.filter((t) => t.important);
  else if (view === 'planned') arr = state.tasks.filter((t) => t.dueDate || t.remindAt);
  else if (view === 'todaydone') arr = state.tasks.filter((t) => t.completed && sameDay(t.completedAt));
  else arr = state.tasks.filter((t) => t.listId === listIdOfView());
  return arr;
}

/** 托盘展示：从设置里选定的智能清单中按截止日期取前 5 项（未完成）。 */
function trayImportantTasks() {
  const src = state.settings.trayList || 'upcoming';
  let arr;
  if (src === 'planned') arr = state.tasks.filter((t) => !t.completed && (t.dueDate || t.remindAt));
  else if (src === 'todaydone') arr = state.tasks.filter((t) => t.completed && sameDay(t.completedAt));
  else if (src === 'important') arr = state.tasks.filter((t) => !t.completed && t.important);
  else arr = state.tasks.filter(isUpcoming);
  const key = (t) => (Number.isFinite(dueStamp(t)) ? dueStamp(t) : (t.completedAt || t.createdAt || 0));
  arr = arr.slice().sort((a, b) => key(a) - key(b));
  const label = (TRAY_SOURCES.find((x) => x.id === src) || TRAY_SOURCES[0]).label;
  return { view: src, label, total: arr.length, tasks: arr.slice(0, 5).map((t) => ({ id: t.id, title: t.title })) };
}

function sortTasks(arr) {
  const mode = state.settings.sort;
  const cmp = {
    manual: (a, b) => a.order - b.order,
    created: (a, b) => b.createdAt - a.createdAt,
    alpha: (a, b) => a.title.localeCompare(b.title, 'zh-CN'),
    importance: (a, b) => (b.important ? 1 : 0) - (a.important ? 1 : 0) || a.order - b.order,
    due: (a, b) => {
      const ka = Number.isFinite(dueStamp(a)) ? dueStamp(a) : Infinity;
      const kb = Number.isFinite(dueStamp(b)) ? dueStamp(b) : Infinity;
      return ka - kb || a.order - b.order;
    },
  }[mode] || ((a, b) => a.order - b.order);
  return arr.slice().sort(cmp);
}

/* ============================ 渲染 ============================ */
function pageMeta() {
  if (isSearching()) return { title: '搜索结果', sub: `“${searchText.trim()}” · 共 ${currentTasks().length} 项`, icon: 'search', color: 'var(--accent)' };
  if (view === 'upcoming') {
    const u = state.settings.upcoming || { n: 3, unit: 'day' };
    return { title: '即将到期', sub: `未来 ${u.n} ${unitLabel(u.unit)}内到期（可在设置中调整）`, icon: 'clock', color: 'var(--accent)' };
  }
  if (view === 'important') return { title: '重要', sub: '标记为重要的任务', icon: 'star', color: 'var(--star)' };
  if (view === 'planned') return { title: '已计划', sub: '设置了截止日期或提醒的任务', icon: 'calendar', color: 'var(--accent)' };
  if (view === 'todaydone') return { title: '今日完成', sub: '今天完成的任务 · 隔日自动刷新', icon: 'check-circle', color: 'var(--accent)' };
  const l = getList(listIdOfView());
  return { title: l ? l.name : '任务', sub: `${currentTasks().filter((t) => !t.completed).length} 项待办`, icon: null, color: l ? l.color : 'var(--accent)' };
}

function smartCount(id) {
  if (id === 'upcoming') return state.tasks.filter(isUpcoming).length;
  if (id === 'important') return state.tasks.filter((t) => !t.completed && t.important).length;
  if (id === 'planned') return state.tasks.filter((t) => !t.completed && (t.dueDate || t.remindAt)).length;
  if (id === 'todaydone') return state.tasks.filter((t) => t.completed && sameDay(t.completedAt)).length;
  return 0;
}

function renderSidebar() {
  const active = isSearching() ? '' : view;
  $('smartNav').innerHTML = SMART.map((s) => {
    const n = smartCount(s.id);
    return `<div class="nav-item ${active === s.id ? 'active' : ''}" data-act="view" data-view="${s.id}" title="${s.label}">
      <span class="nav-icon">${ico(s.icon, 'ic ic-18')}</span>
      <span class="nav-label">${s.label}</span><span class="nav-count">${n || ''}</span></div>`;
  }).join('');

  $('listsNav').innerHTML = state.lists.map((l) => {
    const n = state.tasks.filter((t) => !t.completed && t.listId === l.id).length;
    return `<div class="list-item ${active === 'list:' + l.id ? 'active' : ''}" data-act="view" data-view="list:${l.id}" data-list="${l.id}" draggable="true" title="${esc(l.name)}（双击编辑，可拖动排序）">
      <span class="list-dot" style="background:${esc(l.color)}"></span>
      <span class="nav-label list-name">${esc(l.name)}</span><span class="list-count">${n || ''}</span></div>`;
  }).join('');
}

function renderHeader() {
  const m = pageMeta();
  $('pageTitle').textContent = m.title;
  $('pageDate').textContent = m.sub;
  $('pageIcon').innerHTML = m.icon
    ? ico(m.icon, 'ic ic-26')
    : `<span class="list-dot" style="background:${esc(m.color)};width:15px;height:15px;margin:0"></span>`;
  $('pageIcon').style.color = m.color;
  // “建议（加入我的一天）”随“我的一天→即将到期”改造一并移除，按钮常隐藏。
  $('btnSuggest').classList.add('hidden');
}

function taskSubHTML(t) {
  const parts = [];
  // 1) 所属列表（带颜色）
  const l = getList(t.listId);
  if (l) parts.push(`<span class="ts-part ts-list"><span class="list-dot" style="background:${esc(l.color)}"></span>${esc(l.name)}</span>`);
  // 2) 步骤
  const st = t.steps || [];
  parts.push(`<button class="steps-toggle ${st.length ? '' : 'empty'}" data-act="expand-steps" data-id="${t.id}" title="${st.length ? '展开或收起步骤' : '添加步骤'}">${ico(expandedSteps.has(t.id) ? 'down' : 'right', 'ic ic-12')} 步骤 ${st.filter((s) => s.done).length}/${st.length}</button>`);
  // 3) 截止日期（未设置显示“未设”）
  const overdue = !t.completed && t.dueDate && Number.isFinite(dueStamp(t)) && dueStamp(t) < Date.now();
  parts.push(`<button class="ts-part ts-due ${overdue ? 'ts-overdue' : ''}" data-act="edit-due-inline" data-id="${t.id}" title="点击修改截止日期">${ico('calendar', 'ic ic-12')} 截止 ${t.dueDate ? esc(dueText(t)) : '未设'}</button>`);
  // 4) 提醒日期（未设置显示“未设”）
  parts.push(`<button class="ts-part ts-remind" data-act="edit-remind-inline" data-id="${t.id}" title="点击修改提醒">${ico('bell', 'ic ic-12')} 提醒 ${t.remindAt ? esc(dtLabel(t.remindAt)) : '未设'}</button>`);
  // 5) 重复（未设置不显示）
  if (t.repeat && t.repeat !== 'none') parts.push(`<span class="ts-part">${ico('repeat', 'ic ic-12')} ${REPEATS.find((r) => r.id === t.repeat).label}</span>`);
  // 6) 工作区（未设置不显示）
  const ws = wsItems(t);
  if (ws.length) {
    const first = ws[0];
    parts.push(`<button class="ts-part ts-ws" data-act="ws-open-inline" data-id="${t.id}" title="点击打开工作区文件">${ico(wsKind(first) === 'dir' ? 'folder' : 'file', 'ic ic-12')} ${esc(basename(first.path))}${ws.length > 1 ? ` +${ws.length - 1}` : ''}</button>`);
  }
  return `<div class="task-sub">${parts.join('<span class="ts-dot">·</span>')}</div>`;
}

function taskHTML(t) {
  return `<div class="task-item ${t.completed ? 'done' : ''} ${selectedId === t.id ? 'selected' : ''}" data-id="${t.id}" data-act="select" draggable="true">
    <button class="checkbox" data-act="toggle" data-id="${t.id}" title="${t.completed ? '标记为未完成' : '标记为已完成'}">${ico('check', 'ic')}</button>
    <div class="task-body">
      <div class="task-title" data-act="select">${esc(t.title)}</div>
      ${taskSubHTML(t)}
    </div>
    <button class="task-star ${t.important ? 'on' : ''}" data-act="star" data-id="${t.id}" title="${t.important ? '取消重要' : '标记为重要'}">${ico(t.important ? 'star-fill' : 'star', 'ic ic-18')}</button>
    <span class="task-drag">${ico('grip', 'ic ic-16')}</span>
    ${stepsBlockHTML(t)}
  </div>`;
}

function renderTasks() {
  const all = currentTasks();
  const tl = $('taskList');
  if (animateListOnce && tl) { tl.classList.add('anim-in'); setTimeout(() => tl && tl.classList.remove('anim-in'), 240); animateListOnce = false; }
  const todayDoneView = !isSearching() && view === 'todaydone';
  const open = todayDoneView ? [] : sortTasks(all.filter((t) => !t.completed));
  const done = all.filter((t) => t.completed).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));

  if (todayDoneView) {
    // 今日完成：所有条目都是已完成的，直接放进主列表，隐藏下方“已完成”折叠区。
    $('taskList').innerHTML = done.map(taskHTML).join('');
    $('completedSection').classList.add('hidden');
    $('completedList').innerHTML = '';
  } else {
    $('taskList').innerHTML = open.map(taskHTML).join('');
    const showDone = state.settings.showCompleted;
    $('completedSection').classList.toggle('hidden', !showDone || done.length === 0);
    $('completedCount').textContent = done.length ? `(${done.length})` : '';
    $('completedChevron').innerHTML = `<use href="#i-${completedOpen ? 'down' : 'right'}"/>`;
    $('completedList').innerHTML = completedOpen ? done.map(taskHTML).join('') : '';
    $('completedList').classList.toggle('hidden', !completedOpen);
  }

  const empty = $('emptyState');
  if (all.length === 0) {
    const meta = isSearching()
      ? { icon: 'search', title: '没有找到匹配的任务', desc: '尝试使用其他关键词，或检查任务标题、步骤和备注。' }
      : view === 'upcoming'
        ? { icon: 'clock', title: '近期没有到期任务', desc: '给任务加上截止日期后，会按设置的时间窗口自动出现在这里。' }
        : view === 'important'
          ? { icon: 'star', title: '没有重要的任务', desc: '点击任务右侧的星标，即可将它标记为重要。' }
          : view === 'planned'
            ? { icon: 'calendar', title: '暂无计划', desc: '为任务设置截止日期或提醒后，会显示在这里。' }
            : view === 'todaydone'
              ? { icon: 'check-circle', title: '今天还没有完成的任务', desc: '勾选完成的任务会在当天出现在这里，隔日自动清空。' }
              : { icon: 'check-circle', title: '这里还没有任务', desc: '在上方输入框中添加第一项任务。' };
    empty.innerHTML = `<div class="empty-art">${ico(meta.icon, 'ic')}</div><div class="empty-title">${meta.title}</div><div class="empty-desc">${meta.desc}</div>`;
    empty.classList.remove('hidden');
  } else empty.classList.add('hidden');

  renderSuggest();
  renderFooter(todayDoneView ? 0 : open.length, done.length);
}

function renderSuggest() {
  // “建议”随“我的一天”改为“即将到期”后不再使用，面板始终隐藏。
  const panel = $('suggestPanel');
  if (panel) panel.classList.add('hidden');
}

function renderFooter(openCount, doneCount) {
  const isList = !isSearching() && view.startsWith('list:');
  const l = isList ? getList(listIdOfView()) : null;
  const left = `${openCount} 项待办${doneCount ? ` · ${doneCount} 项已完成` : ''}`;
  $('mainFooter').innerHTML = `<span>${left}</span><div style="display:flex;gap:2px;align-items:center">
    <button class="footer-link" data-act="toggle-completed">${ico('eye', 'ic ic-14')} ${state.settings.showCompleted ? '隐藏已完成' : '显示已完成'}</button>
    ${isList ? `<button class="footer-link" data-act="list-menu" data-list="${l ? l.id : ''}">${ico('dots', 'ic ic-14')} 列表选项</button>` : ''}
  </div>`;
}

function renderDetail() {
  const d = $('detail');
  const t = selectedId ? getTask(selectedId) : null;
  d.classList.toggle('open', !!t);
  $('appShell').classList.toggle('detail-open', !!t);
  if (!t) { $('detailInner').innerHTML = ''; return; }
  const l = getList(t.listId);
  const steps = t.steps || [];

  const row = (field, iconName, label, value, active) => `<div class="d-row ${active ? 'active' : ''}" data-act="d-edit" data-field="${field}">
    <span class="dr-icon">${ico(iconName, 'ic ic-18')}</span><span class="dr-label">${label}</span>
    ${value ? `<span class="dr-value">${value}</span>` : ''}</div>`;

  let editorHTML = '';
  if (detailEditor === 'repeat') {
    editorHTML = `<div class="d-editor"><select data-act="de-repeat">
      ${REPEATS.map((r) => `<option value="${r.id}" ${t.repeat === r.id ? 'selected' : ''}>${r.label}</option>`).join('')}
    </select></div>`;
  } else if (detailEditor === 'move') {
    editorHTML = `<div class="d-editor"><select data-act="de-move">
      ${state.lists.map((x) => `<option value="${x.id}" ${t.listId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
    </select></div>`;
  } else if (detailEditor === 'due') {
    editorHTML = `<div class="d-editor de-panel" data-due-editor>${dueEditorInner(t, true)}</div>`;
  } else if (detailEditor === 'remind') {
    editorHTML = `<div class="d-editor de-panel" data-remind-editor>${remindEditorInner(t)}</div>`;
  }

  $('detailInner').innerHTML = `
    <div class="detail-top"><span class="dt-label">任务详情</span>
      <button class="icon-btn" data-act="d-close" title="关闭">${ico('close', 'ic ic-16')}</button></div>
    <div class="detail-scroll">
      <div class="d-card">
        <div class="d-main">
          <button class="checkbox ${t.completed ? 'done' : ''}" data-act="d-toggle">${ico('check', 'ic')}</button>
          <textarea class="d-title-input" id="dTitle" rows="1" spellcheck="false">${esc(t.title)}</textarea>
          <button class="task-star ${t.important ? 'on' : ''}" data-act="d-star" title="重要">${ico(t.important ? 'star-fill' : 'star', 'ic ic-18')}</button>
        </div>
        <div class="d-row ${t.dueDate ? 'active' : ''}" data-act="d-edit" data-field="due">
          <span class="dr-icon">${ico('calendar', 'ic ic-18')}</span>
          <span class="dr-label">${t.dueDate ? '截止日期' : '添加截止日期'}</span>
          ${t.dueDate ? `<span class="dr-value">${esc(dueText(t))}</span>` : ''}</div>
        ${editorHTML && detailEditor === 'due' ? `<div id="editorSlot"></div>` : ''}
        <div class="d-row ${t.remindAt ? 'active' : ''}" data-act="d-edit" data-field="remind">
          <span class="dr-icon">${ico('bell', 'ic ic-18')}</span>
          <span class="dr-label">${t.remindAt ? '提醒' : '提醒我'}</span>
          ${t.remindAt ? `<span class="dr-value">${esc(dtLabel(t.remindAt))}</span>` : ''}</div>
        ${editorHTML && detailEditor === 'remind' ? `<div id="editorSlot"></div>` : ''}
        ${row('repeat', 'repeat', '重复', t.repeat !== 'none' ? REPEATS.find((r) => r.id === t.repeat).label : '', t.repeat !== 'none')}
        <div class="d-row" data-act="d-edit" data-field="move">
          <span class="dr-icon">${ico('move', 'ic ic-18')}</span><span class="dr-label">所属列表</span>
          <span class="dr-value">${l ? `<span class="list-dot" style="background:${esc(l.color)};margin-right:5px"></span>${esc(l.name)}` : ''}</span></div>
        ${editorHTML && ['repeat', 'move'].includes(detailEditor) ? `<div id="editorSlot"></div>` : ''}
      </div>

      <div class="d-card">
        <div class="d-section-title" style="padding:10px 12px 0">步骤${steps.length ? ` · ${steps.filter((s) => s.done).length}/${steps.length}` : ''}</div>
        ${steps.map((s) => `<div class="step-item ${s.done ? 'done' : ''}" draggable="true" data-sid="${s.id}" data-id="${t.id}">
          <span class="step-grip">${ico('grip', 'ic ic-12')}</span>
          <button class="checkbox" data-act="d-step-toggle" data-sid="${s.id}">${ico('check', 'ic')}</button>
          <span class="step-text">${esc(s.title)}</span>
          <button class="step-del" data-act="d-step-del" data-sid="${s.id}" title="删除步骤">${ico('close', 'ic ic-12')}</button>
        </div>`).join('')}
        <div class="step-add">${ico('plus', 'ic ic-16')}<input id="dStepInput" type="text" placeholder="添加步骤" maxlength="200"></div>
      </div>

      <div class="d-card">
        <div class="d-section-title" style="padding:10px 12px 0">备注</div>
        <textarea class="d-note" id="dNote" placeholder="添加备注…" spellcheck="false">${esc(t.note)}</textarea>
      </div>

      <div class="d-card">
        <div class="d-section-title" style="padding:10px 12px 0">${wsItems(t).length ? `工作区 · ${wsItems(t).length} 项` : '设置工作区'}</div>
        ${workspaceSectionHTML(t)}
      </div>
    </div>
    <div class="detail-bottom"><span>创建于 ${new Date(t.createdAt).toLocaleDateString('zh-CN')}</span>
      <button class="d-delete" data-act="d-delete" title="删除任务">${ico('trash', 'ic ic-18')}</button></div>`;

  // 编辑器插入到对应行的下方（仅重复 / 所属列表）
  if (editorHTML) {
    const slot = $('editorSlot');
    if (slot) {
      const map = { repeat: 'repeat', move: 'move', due: 'due', remind: 'remind' };
      const rows = $('detailInner').querySelectorAll('.d-row');
      let anchor = null;
      for (const r of rows) if (r.dataset.field === map[detailEditor]) anchor = r;
      slot.remove();
      const wrap = document.createElement('div');
      wrap.innerHTML = editorHTML;
      const node = wrap.firstElementChild;
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(node, anchor.nextSibling);
      else $('detailInner').querySelector('.d-card').appendChild(node);
    }
  }
  const ta = $('dTitle');
  if (ta) { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }
}

function renderAll() {
  renderSidebar(); renderHeader(); renderTasks(); renderDetail(); renderMini();
}

/* ============================ 任务操作 ============================ */
function newOrder() {
  return state.tasks.reduce((m, t) => Math.max(m, Number(t.order) || 0), 0) + 1;
}

function addTask() {
  const input = $('addInput');
  const title = input.value.trim();
  if (!title) { input.focus(); return; }
  const extra = { title, order: newOrder(), dueDate: addOpts.due, dueTime: addOpts.dueTime || null, remindAt: addOpts.remind, repeat: addOpts.repeat, listId: listIdOfView() || defaultListId() };
  const explicitDue = addOpts.due;
  if (view === 'upcoming' && !isSearching()) extra.dueDate = extra.dueDate || today();
  if (view === 'important' && !isSearching()) extra.important = true;
  if (view === 'planned' && !isSearching()) extra.dueDate = extra.dueDate || today();
  // 截止时间默认预填（设置项），默认提醒按设置的提前量生成。
  if (extra.dueDate && !extra.dueTime) extra.dueTime = defDueTime();
  if (!extra.remindAt && explicitDue && extra.dueDate) extra.remindAt = defaultRemindFor(extra.dueDate, extra.dueTime);
  const t = mkTask(title, extra);
  state.tasks.push(t);
  input.value = '';
  $('addSubmit').classList.add('hidden');
  addOpts = { due: null, dueTime: null, remind: null, remindN: 1, remindUnit: 'day', repeat: 'none' };
  $('addOptions').classList.add('hidden');
  document.querySelectorAll('.add-tool').forEach((b) => b.classList.remove('on'));
  persist(); renderAll();
  $('addInput').focus();
}

function toggleTask(id) {
  const t = getTask(id); if (!t) return;
  t.completed = !t.completed;
  t.completedAt = t.completed ? Date.now() : null;
  t.updatedAt = Date.now();
  if (t.completed) {
    (t.steps || []).forEach((s) => { s.done = true; }); // 主任务完成 → 步骤全部完成
  } else if ((t.steps || []).length === 1) {
    t.steps[0].done = false;                            // 单步骤任务取消完成 → 步骤同步取消
  }
  if (t.completed && t.repeat !== 'none') spawnRepeat(t);
  persist(); renderAll();
  showToast(t.completed ? '已完成' : '已恢复为待办');
}

/** 切换步骤完成。任务已完成时步骤锁定为完成、不可取消；单步骤任务勾选该步骤即视为整任务完成。 */
function toggleStep(taskId, sid) {
  const t = getTask(taskId); if (!t) return;
  if (t.completed) return; // 任务完成时步骤不可取消完成
  const s = (t.steps || []).find((x) => x.id === sid); if (!s) return;
  s.done = !s.done;
  if (s.done && (t.steps || []).length === 1) {
    t.completed = true; t.completedAt = Date.now();
    if (t.repeat !== 'none') spawnRepeat(t);
  }
  t.updatedAt = Date.now();
  persist(); renderAll();
}

function spawnRepeat(t) {
  const base = t.dueDate ? new Date(t.dueDate + 'T12:00:00') : new Date();
  if (t.repeat === 'daily') base.setDate(base.getDate() + 1);
  else if (t.repeat === 'weekly') base.setDate(base.getDate() + 7);
  else base.setMonth(base.getMonth() + 1);
  const next = mkTask(t.title, {
    listId: t.listId, important: t.important, dueDate: dateStr(base), repeat: t.repeat,
    note: t.note, steps: (t.steps || []).map((s) => ({ id: uid(), title: s.title, done: false })),
    workspace: wsItems(t).map((w) => ({ path: w.path, kind: w.kind })),
    order: newOrder(),
  });
  if (t.remindAt) {
    const r = new Date(t.remindAt);
    r.setDate(r.getDate() + (t.repeat === 'daily' ? 1 : t.repeat === 'weekly' ? 7 : 0));
    if (t.repeat === 'monthly') r.setMonth(r.getMonth() + 1);
    next.remindAt = r.toISOString();
  }
  state.tasks.push(next);
  showToast(`已完成，下一次「${REPEATS.find((x) => x.id === t.repeat).label}」任务已创建`);
}

function starTask(id) {
  const t = getTask(id); if (!t) return;
  t.important = !t.important; t.updatedAt = Date.now();
  persist(); renderAll();
}

function deleteTask(id) {
  const t = getTask(id); if (!t) return;
  showModal({
    title: '删除任务', body: `确定要删除「${esc(t.title)}」吗？此操作无法撤销。`, okText: '删除',
    onOk: () => {
      state.tasks = state.tasks.filter((x) => x.id !== id);
      if (selectedId === id) selectedId = null;
      persist(); renderAll(); showToast('任务已删除');
    },
  });
}

function updateTask(id, patch) {
  const t = getTask(id); if (!t) return;
  Object.assign(t, patch, { updatedAt: Date.now() });
  persist();
}

function reindexDragOrder(orderedIds) {
  orderedIds.forEach((id, i) => { const t = getTask(id); if (t) t.order = i; });
}

/* ============================ 拖拽排序（实时 + 滑动动画）与“拖入为步骤” ============================ */
/** FLIP：先记录位置，DOM 变更后按位移做一次过渡动画。 */
function flipAnimate(container, selector, mutate) {
  const first = new Map();
  container.querySelectorAll(selector).forEach((el) => first.set(el, el.getBoundingClientRect()));
  mutate();
  container.querySelectorAll(selector).forEach((el) => {
    const a = first.get(el); if (!a) return;
    const b = el.getBoundingClientRect();
    const dy = a.top - b.top;
    if (Math.abs(dy) > 1) {
      el.style.transition = 'none';
      el.style.transform = `translateY(${dy}px)`;
      requestAnimationFrame(() => { el.style.transition = 'transform .15s cubic-bezier(.2,.8,.2,1)'; el.style.transform = ''; });
    }
  });
}
function liveReorderTask(targetEl, before) {
  if (state.settings.sort !== 'manual' || isSearching() || !view.startsWith('list:')) return;
  const dragged = document.querySelector('.task-item.dragging');
  if (!dragged || dragged === targetEl || dragged.parentElement !== targetEl.parentElement) return;
  const container = targetEl.parentElement;
  flipAnimate(container, '.task-item', () => {
    if (before) container.insertBefore(dragged, targetEl);
    else container.insertBefore(dragged, targetEl.nextSibling);
  });
}
function liveReorderStep(targetEl) {
  const dragged = document.querySelector('.step-dragging');
  if (!dragged || dragged === targetEl || dragged.parentElement !== targetEl.parentElement) return;
  const container = targetEl.parentElement;
  const rect = targetEl.getBoundingClientRect();
  // 记录最近一次指针方向
  const before = (liveReorderStep._y || 0) < rect.top + rect.height / 2;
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
  if (state.settings.sort !== 'manual' || isSearching() || !view.startsWith('list:')) return;
  const ids = Array.from(document.querySelectorAll('#taskList > .task-item')).map((el) => el.dataset.id);
  if (ids.length) { reindexDragOrder(ids); persist(); }
}
// 支持显式传入快照（taskId/scope），不再依赖全局 dragStep；避免 drop 时先置空 dragStep
// 导致步骤顺序永远无法提交（B1 / W-01）。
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
  if (ordered.length === state.lists.length) { state.lists = ordered; persist(); renderSidebar(); }
}

/** 把一个任务并入另一个任务，成为其步骤。主任务（顶层任务）需确认；
    合并：备注 / 工作区 / 步骤并入新主任务，日期设置采用新主任务。 */
function makeStep(draggedId, targetId) {
  if (!draggedId || !targetId || draggedId === targetId) return;
  const src = getTask(draggedId); const dst = getTask(targetId);
  if (!src || !dst) return;
  // 防御：已完成的任务不得作为合并的源或目标，避免把活动任务并入已完成任务后“消失”（W-02）。
  if (src.completed || dst.completed) return;
  const doMerge = () => {
    dst.steps = (dst.steps || []).concat((src.steps || []).map((s) => ({ id: uid(), title: s.title, done: s.done })));
    dst.steps.push({ id: uid(), title: src.title, done: false });
    // 备注合并
    if (src.note) dst.note = dst.note ? `${dst.note}\n${src.note}` : src.note;
    // 工作区合并（去重）
    const ws = wsItems(dst).slice();
    const seen = new Set(ws.map((w) => String(w.path).toLowerCase()));
    for (const w of wsItems(src)) { const k = String(w.path).toLowerCase(); if (seen.has(k)) continue; seen.add(k); ws.push({ path: w.path, kind: w.kind }); }
    dst.workspace = ws;
    // 原任务的重要标记一并带上
    if (src.important) dst.important = true;
    dst.updatedAt = Date.now();
    // 删除原任务
    state.tasks = state.tasks.filter((t) => t.id !== draggedId);
    if (selectedId === draggedId) selectedId = dst.id;
    expandedSteps.add(dst.id);
    persist(); renderAll();
    showToast('已并入为步骤');
  };
  // 顶层任务（主任务）变步骤时需要确认
  showModal({
    title: '并入为步骤',
    body: `确定把「${esc(src.title)}」作为「${esc(dst.title)}」的步骤吗？<br><br>· 原任务的日期设置将随新主任务<br>· 备注、工作区和步骤（如有）会合并到新任务`,
    okText: '并入',
    onOk: doMerge,
  });
}

/* ============================ 列表操作 ============================ */
function openListEditor(id) {
  const editing = id ? getList(id) : null;
  listEditor = { id: id || null, color: editing ? editing.color : COLORS[Math.floor(Math.random() * COLORS.length)] };
  $('newListEditor').classList.remove('hidden');
  $('newListEditor').querySelector('.nle-title').textContent = editing ? '编辑列表' : '新建列表';
  $('newListName').value = editing ? editing.name : '';
  $('nleCreate').textContent = editing ? '保存' : '创建列表';
  $('nleDelete').classList.toggle('hidden', !editing);
  $('nleColors').innerHTML = COLORS.map((c) => `<span class="nle-color ${c === listEditor.color ? 'sel' : ''}" data-act="pick-color" data-color="${c}" style="background:${c}"></span>`).join('');
  setTimeout(() => { $('newListName').focus(); $('newListName').select(); }, 30);
}

function closeListEditor() { listEditor = null; $('newListEditor').classList.add('hidden'); }

/** 展开侧边栏（若已折叠）。右键菜单“重命名列表”等需要在侧栏内操作时调用。 */
function expandSidebar() {
  if (!$('appShell').classList.contains('collapsed')) return;
  $('appShell').classList.remove('collapsed');
  $('btnSidebar').title = '折叠侧边栏';
  state.settings.collapsed = false; persist();
}

function commitListEditor() {
  const name = $('newListName').value.trim();
  if (!name) { $('newListName').focus(); return; }
  if (listEditor.id) {
    const l = getList(listEditor.id);
    if (l) { l.name = name; l.color = listEditor.color; }
  } else {
    const id = 'l_' + uid();
    state.lists.push({ id, name, color: listEditor.color, builtin: false });
    view = 'list:' + id;
  }
  closeListEditor(); persist(); renderAll();
}

function deleteList(id) {
  const l = getList(id); if (!l) return;
  const count = state.tasks.filter((t) => t.listId === id).length;
  showModal({
    title: '删除列表', body: `确定删除列表「${esc(l.name)}」吗？其中的 ${count} 项任务也会一并删除。`, okText: '删除列表',
    onOk: () => {
      state.tasks = state.tasks.filter((t) => t.listId !== id);
      state.lists = state.lists.filter((x) => x.id !== id);
      // 至少保留一个列表，否则新任务无处安放。
      if (!state.lists.length) state.lists.push({ id: 'inbox', name: '任务', color: '#2563c9', builtin: true });
      if (view === 'list:' + id) view = 'upcoming';
      selectedId = null; persist(); renderAll(); showToast('列表已删除');
    },
  });
}

/* ============================ 菜单 / 弹层 ============================ */
let menuDesired = { x: 0, y: 0, anchor: null };
function showMenu(html, x, y, anchor = null) {
  const m = $('popMenu');
  m.style.maxHeight = ''; m.style.overflowY = '';
  m.innerHTML = html;
  m.classList.remove('hidden');
  menuDesired = { x, y, anchor };
  positionMenu();
}
function menuAt(anchor, html) { const r = anchor.getBoundingClientRect(); showMenu(html, r.left, r.bottom + 4, anchor); }
/**
 * 依据弹层当前实际高度重新贴合窗口：优先在锚点下方展开，下方放不下且上方更宽裕时翻到上方；
 * 任何情况下都保证完整落在窗口内，内容高于窗口时才启用内部滚动。
 */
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
function closeMenu() { $('popMenu').classList.add('hidden'); }
/** 收起添加任务右侧的设置小窗（截止/提醒/重复），并清掉对应工具的选中态。 */
function closeAddOptions() {
  const box = $('addOptions');
  if (box && !box.classList.contains('hidden')) box.classList.add('hidden');
  document.querySelectorAll('.add-tool').forEach((b) => b.classList.remove('on'));
}
const pmItem = (cmd, iconName, label, value = '', extra = '') =>
  `<div class="pm-item ${extra}" data-cmd="${cmd}" data-value="${esc(value)}"><span class="pm-icon">${ico(iconName, 'ic ic-16')}</span><span class="pm-label">${label}</span></div>`;

function themeMenuHTML() {
  return `<div class="pm-head">更改主题</div><div class="theme-grid">${THEMES.map((t) =>
    `<span class="theme-swatch ${state.settings.theme === t.id ? 'sel' : ''}" title="${t.name}" data-cmd="theme" data-value="${t.id}" style="background:${t.color}"></span>`).join('')}</div>`;
}

function moreMenuHTML() {
  const sorts = [
    ['manual', '我的顺序'], ['importance', '重要性'], ['due', '截止日期'],
    ['alpha', '按字母顺序'], ['created', '创建日期'],
  ];
  return `<div class="pm-head">排序方式</div>${sorts.map(([v, n]) =>
    `<div class="pm-item" data-cmd="sort" data-value="${v}"><span class="pm-icon">${ico('sort', 'ic ic-16')}</span><span class="pm-label">${n}</span>${state.settings.sort === v ? `<span class="pm-check">${ico('check', 'ic ic-14')}</span>` : ''}</div>`).join('')}
    <div class="pm-sep"></div>
    ${pmItem('toggle-completed', 'eye', state.settings.showCompleted ? '隐藏已完成任务' : '显示已完成任务')}
    ${pmItem('clear-completed', 'check-circle', '清除已完成任务')}
    <div class="pm-sep"></div>
    ${pmItem('export-excel', 'excel', '导出到 Excel')}`;
}

function listMenuHTML(id) {
  const l = getList(id); if (!l) return '';
  return `${pmItem('rename-list', 'note', '重命名列表', id)}
    <div class="pm-head">列表颜色</div><div class="theme-grid">${COLORS.map((c) =>
      `<span class="theme-swatch ${l.color === c ? 'sel' : ''}" data-cmd="list-color" data-value="${c}" data-list="${id}" style="background:${c}"></span>`).join('')}</div>
    <div class="pm-sep"></div>${pmItem('delete-list', 'trash', '删除此列表', id, 'danger')}`;
}

function settingsHTML() {
  const s = state.settings;
  const up = s.upcoming || { n: 3, unit: 'day' };
  const auto = Boolean(state.__autoStart);
  const themeSw = THEMES.map((t) => `<span class="theme-swatch ${s.theme === t.id ? 'sel' : ''}" data-act="set-theme" data-value="${t.id}" title="${t.name}" style="background:${t.color}"></span>`).join('');
  const unitOpts = UPCOMING_UNITS.map((u) => `<option value="${u.id}" ${up.unit === u.id ? 'selected' : ''}>${u.label}</option>`).join('');
  const trayOpts = TRAY_SOURCES.map((x) => `<option value="${x.id}" ${s.trayList === x.id ? 'selected' : ''}>${x.label}</option>`).join('');
  return `
    <div class="st-group">
      <div class="st-title">主题</div>
      <div class="theme-grid">${themeSw}</div>
    </div>
    <div class="st-group">
      <div class="st-row"><span>开机自启</span><button class="st-toggle ${auto ? 'on' : ''}" data-act="settings-autostart" title="开机自启"><span class="st-knob"></span></button></div>
    </div>
    <div class="st-group">
      <div class="st-title">即将到期</div>
      <div class="st-row"><span>将未来</span>
        <input class="st-num" type="number" min="1" max="999" value="${up.n}" data-set="up-n">
        <select class="st-select" data-set="up-unit">${unitOpts}</select>
        <span>内到期的任务自动列入</span></div>
    </div>
    <div class="st-group">
      <div class="st-title">托盘</div>
      <div class="st-row"><span>菜单顶部显示</span>
        <select class="st-select" data-set="tray-list">${trayOpts}</select></div>
      <div class="st-hint">托盘右键菜单顶部会列出该清单中按截止日期排序的前 5 项，点击可打开对应任务详情。</div>
    </div>
    <div class="st-group">
      <div class="st-title">默认时间</div>
      <div class="st-row"><span>截止时间</span>
        <span class="de-time"><input class="de-tnum de-h" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-set="def-due-time-h" data-min="0" data-max="23" value="${pad2(parseInt(String(s.defaultDueTime || '17:00').split(':')[0], 10) || 0)}"><span class="de-colon">:</span><input class="de-tnum de-m" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-set="def-due-time-m" data-min="0" data-max="59" value="${pad2(parseInt(String(s.defaultDueTime || '17:00').split(':')[1], 10) || 0)}"></span></div>
      <div class="st-row"><span>默认提醒</span><span>提前</span>
        <input class="st-num" type="number" min="1" max="999" value="${(s.defaultRemind && s.defaultRemind.n) || 1}" data-set="def-rem-n">
        <select class="st-select" data-set="def-rem-unit">${REMIND_UNITS.map((u) => `<option value="${u.id}" ${((s.defaultRemind && s.defaultRemind.unit) || 'day') === u.id ? 'selected' : ''}>${u.label}</option>`).join('')}</select>
        <span>提醒</span></div>
      <div class="st-hint">设置截止日期时时间默认填 17:00；添加任务时按此提前量生成默认提醒。</div>
    </div>
    <div class="st-group">
      <div class="st-title">数据</div>
      <div class="st-actions">
        <button class="btn ghost" data-act="settings-export">导出数据备份</button>
        <button class="btn ghost" data-act="settings-import">导入数据备份</button>
      </div>
    </div>
    <div class="st-group">
      <div class="st-title">关于</div>
      <div class="st-about">
        <div class="st-ver">版本 v${esc((state.__appInfo && state.__appInfo.version) || '—')}</div>
        类 Microsoft To Do 的纯本地离线任务清单，无需联网、数据仅保存在本机。<br>
        作者：<b>nsq4926</b> · GitHub：<a href="#" data-act="open-github">github.com/nsq4926/ToDoLocal</a>
        ${state.__appInfo && state.__appInfo.dataFile ? `<div class="st-hint" style="word-break:break-all;margin-top:6px">数据文件：${esc(state.__appInfo.dataFile)}</div>` : ''}
      </div>
    </div>
    <div class="st-group">
      <div class="st-actions"><button class="btn danger" data-act="settings-clear">清空所有数据</button></div>
    </div>`;
}

async function openSettings() {
  try { state.__autoStart = await API.getAutoStart(); } catch (_) { state.__autoStart = false; }
  try { state.__appInfo = await API.info(); } catch (_) { state.__appInfo = null; }
  $('settingsBody').innerHTML = settingsHTML();
  $('settingsMask').classList.remove('hidden');
}
function closeSettings() { $('settingsMask').classList.add('hidden'); }
function renderSettings() {
  if (!$('settingsMask') || $('settingsMask').classList.contains('hidden')) return;
  $('settingsBody').innerHTML = settingsHTML();
}

/** 把托盘要展示的重要任务推给主进程（顶栏菜单用）。 */
function pushTray() {
  try { if (API.updateTray) API.updateTray(trayImportantTasks()); } catch (_) { /* 忽略 */ }
}

function showToast(text) {
  if (!text) return;
  const el = $('toast'); el.textContent = text; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 1900);
}

/** 窗口置顶开关（大面板与迷你面板共用同一个状态）。 */
async function togglePin() {
  pinned = !pinned;
  try { pinned = Boolean(await API.setPin(pinned)); } catch (_) { /* 保留本地状态 */ }
  for (const id of ['btnPin', 'miniPin']) {
    const btn = $(id);
    if (!btn) continue;
    btn.classList.toggle('on', pinned);
    btn.title = pinned ? '取消窗口置顶' : '窗口置顶';
  }
  showToast(pinned ? '窗口已置顶' : '已取消置顶');
}

function showModal({ title, body, okText = '确定', onOk = null, info = false }) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = body;
  $('modalOk').textContent = okText;
  $('modalOk').className = info ? 'btn ghost' : 'btn danger';
  $('modalCancel').classList.toggle('hidden', info);
  modalOkFn = onOk;
  $('modalMask').classList.remove('hidden');
}
function closeModal() { $('modalMask').classList.add('hidden'); modalOkFn = null; }

/* ============================ 步骤拖入 / 拖出 ============================ */
/** 把某任务的一个步骤移动到另一个任务，成为它的步骤（设置跟随新主任务，无需确认）。 */
function moveStepToTask(fromId, sid, toId) {
  if (!fromId || !toId || fromId === toId) return;
  const from = getTask(fromId), to = getTask(toId);
  if (!from || !to || to.completed) return;
  const idx = (from.steps || []).findIndex((x) => x.id === sid);
  if (idx < 0) return;
  const s = from.steps.splice(idx, 1)[0];
  to.steps = to.steps || [];
  to.steps.push({ id: uid(), title: s.title, done: s.done });
  to.updatedAt = Date.now();
  persist(); renderAll();
  showToast('步骤已移动到其他任务');
}
/** 把步骤取出并生成独立主任务（不持久化/渲染），返回新任务。设置随原任务。 */
function createTaskFromStep(fromId, sid) {
  const from = getTask(fromId); if (!from) return null;
  const idx = (from.steps || []).findIndex((x) => x.id === sid);
  if (idx < 0) return null;
  const s = from.steps.splice(idx, 1)[0];
  const nt = mkTask(s.title, {
    listId: from.listId, dueDate: from.dueDate, dueTime: from.dueTime,
    remindAt: from.remindAt, reminded: false, repeat: from.repeat, important: from.important,
    order: newOrder(),
  });
  nt.completed = false; nt.completedAt = null;
  state.tasks.push(nt);
  return nt;
}
/** 拖出为主任务（追加到末尾，无定位）。 */
function stepToMainTask(fromId, sid) {
  const nt = createTaskFromStep(fromId, sid);
  if (!nt) return;
  persist(); renderAll();
  showToast('步骤已拖出为新任务');
}

/* 步骤拖出到任务列表时用占位块实时预览插入位置（替代整块大蓝框）。 */
let stepPlaceholder = null;
function clearStepPlaceholder() { if (stepPlaceholder && stepPlaceholder.parentNode) stepPlaceholder.parentNode.removeChild(stepPlaceholder); stepPlaceholder = null; }
function ensureStepPlaceholder() { if (!stepPlaceholder) { stepPlaceholder = document.createElement('div'); stepPlaceholder.className = 'task-placeholder'; } return stepPlaceholder; }
function moveStepPlaceholder(clientY) {
  const list = $('taskList'); if (!list) return;
  const ph = ensureStepPlaceholder();
  const items = Array.from(list.children).filter((el) => el.classList && el.classList.contains('task-item'));
  let ref = null;
  for (const it of items) { const r = it.getBoundingClientRect(); if (clientY < r.top + r.height / 2) { ref = it; break; } }
  if (ph.parentNode === list && ph.nextElementSibling === ref) return;
  flipAnimate(list, '.task-item', () => { if (ref) list.insertBefore(ph, ref); else list.appendChild(ph); });
}
/** 依据占位块位置把步骤生成主任务并插入对应次序。 */
function createTaskFromStepAtPlaceholder(fromId, sid) {
  const list = $('taskList');
  let insertAt = null; const ids = [];
  if (list) {
    for (const child of Array.from(list.children)) {
      if (child === stepPlaceholder) { insertAt = ids.length; continue; }
      if (child.classList && child.classList.contains('task-item')) ids.push(child.dataset.id);
    }
  }
  const nt = createTaskFromStep(fromId, sid);
  if (nt && insertAt !== null) { ids.splice(insertAt, 0, nt.id); reindexDragOrder(ids); }
  return nt;
}

/* ============================ 截止日期 / 提醒（小框编辑） ============================ */
function monthDayOf(s) {
  if (s && /^\d{4}-\d{2}-\d{2}$/.test(s)) return Number(s.slice(8, 10));
  return new Date().getDate();
}
/** 任务行内 / 详情行点击“截止日期”后弹出的小框：明天 / 本月N号 / 不限 + 时间。 */
/** 统一的截止日期编辑器：今天/明天/下周 快选 + 自绘月历 + 时/分下拉。无原生弹层。 */
function ensureDueView(t) {
  if (dueView) return;
  if (t && /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate || '')) dueView = { y: +t.dueDate.slice(0, 4), m: +t.dueDate.slice(5, 7) - 1 };
  else { const d = new Date(); dueView = { y: d.getFullYear(), m: d.getMonth() }; }
}
function dueTimePartsOf(t) {
  const s = (t && t.dueTime) || defDueTime();
  const a = String(s).split(':');
  return { h: Number(a[0]) || 0, m: Number(a[1]) || 0 };
}
/* 时/分文本步进输入（可手输 + 右侧自绘上下箭头，非下拉） */
function tnumHTML(act, val, min, max, id, extraCls) {
  return `<input class="de-tnum ${extraCls || ''}" type="text" inputmode="numeric" maxlength="2" data-pad="2" data-act="${act}" data-id="${id || ''}" data-min="${min}" data-max="${max}" value="${pad2(val)}">`;
}
/* 通用自绘月历：navAct/dayAct/clearAct 决定事件名，id 透传给处理函数 */
function calendarHTML(view, selDate, navAct, dayAct, clearAct, id) {
  const y = view.y, m = view.m, sel = selDate || '', todayStr = today();
  const start = (new Date(y, m, 1).getDay() + 6) % 7; const dim = new Date(y, m + 1, 0).getDate();
  let cells = '';
  for (let i = 0; i < start; i++) cells += '<span class="de-cal-day other"></span>';
  for (let d = 1; d <= dim; d++) {
    const ds = `${y}-${pad2(m + 1)}-${pad2(d)}`; const cls = ['de-cal-day'];
    if (ds === sel) cls.push('sel'); if (ds === todayStr) cls.push('today');
    cells += `<button type="button" class="${cls.join(' ')}" data-act="${dayAct}" data-id="${id || ''}" data-date="${ds}">${d}</button>`;
  }
  const wd = ['一', '二', '三', '四', '五', '六', '日'].map((w) => `<span>${w}</span>`).join('');
  return `<div class="de-cal">
    <div class="de-cal-head"><button type="button" class="de-cal-nav" data-act="${navAct}" data-id="${id || ''}" data-delta="-1">‹</button><span>${y}年 ${m + 1}月</span><button type="button" class="de-cal-nav" data-act="${navAct}" data-id="${id || ''}" data-delta="1">›</button></div>
    <div class="de-cal-week">${wd}</div>
    <div class="de-cal-days">${cells}</div>
    ${sel && clearAct ? `<div class="de-cal-foot"><button type="button" class="de-clear" data-act="${clearAct}" data-id="${id || ''}">清除日期</button></div>` : ''}</div>`;
}
function dueCalHTML(t) {
  ensureDueView(t);
  return calendarHTML(dueView, t.dueDate, 'due-nav', 'due-day', 'due-clear', t.id);
}
function dueEditorInner(t, compact) {
  const { h, m } = dueTimePartsOf(t);
  const dateLabel = t.dueDate ? shortDate(t.dueDate) : '选择日期';
  return `<div class="de-line">
      <button type="button" class="de-datebtn${t.dueDate ? ' on' : ''}" data-act="due-caltoggle" data-id="${t.id}">${ico('calendar', 'ic ic-14')} ${dateLabel} <span class="de-caret">▾</span></button>
      <span class="de-lbl">时间</span>${tnumHTML('due-h', h, 0, 23, t.id, 'de-h')}<span class="de-colon">:</span>${tnumHTML('due-m', m, 0, 59, t.id, 'de-m')}
    </div>
    ${dueCalOpen ? dueCalHTML(t) : ''}`;
}
function openDueEditor(taskId, anchorEl) {
  const t = getTask(taskId); if (!t) return;
  dueView = null; dueCalOpen = false; ensureDueView(t);
  menuAt(anchorEl, `<div class="ed-pop ed-due" data-due-editor data-ed-id="${taskId}"><div class="ed-head">截止日期</div>${dueEditorInner(t)}</div>`);
}
function refreshDueEditor(taskId) {
  const t = getTask(taskId); if (!t) return;
  renderAll();
  if (!(detailEditor === 'due' && selectedId === taskId)) {
    const box = document.querySelector('.ed-pop[data-due-editor]');
    if (box) { box.innerHTML = `<div class="ed-head">截止日期</div>` + dueEditorInner(t); positionMenu(); }
  }
}
function applyDueEditorTime(el) {
  const box = el.closest('[data-due-editor]'); if (!box) return;
  const t = getTask(el.dataset.id); if (!t) return;
  const hEl = box.querySelector('[data-act="due-h"]'), mEl = box.querySelector('[data-act="due-m"]');
  const h = pad2(Math.min(23, Math.max(0, parseInt(hEl && hEl.value, 10) || 0)));
  const mm = pad2(Math.min(59, Math.max(0, parseInt(mEl && mEl.value, 10) || 0)));
  updateTask(t.id, { dueDate: t.dueDate || today(), dueTime: `${h}:${mm}` });
  refreshDueEditor(t.id);
}
function setDueQuick(id, value) {
  const t = getTask(id); if (!t) return;
  updateTask(id, { dueDate: value, dueTime: t.dueTime || defDueTime() });
  refreshDueEditor(id);
}
function clearDue(id) {
  updateTask(id, { dueDate: null, dueTime: null });
  refreshDueEditor(id);
}
function navDueCal(id, delta) {
  const t = getTask(id); ensureDueView(t);
  let m = dueView.m + delta, y = dueView.y;
  if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; }
  dueView = { y, m };
  refreshDueEditor(id);
}
function setDueDay(id, date) {
  const t = getTask(id); if (!t) return;
  updateTask(id, { dueDate: date, dueTime: t.dueTime || defDueTime() });
  refreshDueEditor(id);
}
function applyDueTime() {
  const pop = $('popMenu').querySelector('.ed-pop'); if (!pop) return;
  const id = pop.dataset.edId; const t = getTask(id); if (!t) return;
  const el = pop.querySelector('[data-act="due-time"]'); const v = (el && el.value) || null;
  if (v) updateTask(id, { dueDate: t.dueDate || today(), dueTime: v });
  else updateTask(id, { dueTime: null });
  renderAll();
}
function applyDueDate() {
  const pop = $('popMenu').querySelector('.ed-pop'); if (!pop) return;
  const id = pop.dataset.edId; const t = getTask(id); if (!t) return;
  const dEl = pop.querySelector('[data-act="due-date"]');
  const tEl = pop.querySelector('[data-act="due-time"]');
  const dueDate = (dEl && dEl.value) || null;
  const dueTime = dueDate ? ((tEl && tEl.value) || defDueTime()) : null;
  updateTask(id, { dueDate, dueTime });
  renderAll();
}
function applyDueMonthday(el) {
  const id = el.dataset.id;
  const t = getTask(id); if (!t) return;
  const n = Math.max(1, Math.min(31, parseInt(el.value, 10) || 1)); el.value = n;
  // 以任务当前截止日期所在月份为基准，避免跨月任务一改“本月N号”就被拉回当前月（M4）。
  let y, m;
  if (t.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate)) { y = Number(t.dueDate.slice(0, 4)); m = Number(t.dueDate.slice(5, 7)) - 1; }
  else { const now = new Date(); y = now.getFullYear(); m = now.getMonth(); }
  const dim = new Date(y, m + 1, 0).getDate(); const day = Math.min(n, dim);
  const ds = `${y}-${pad2(m + 1)}-${pad2(day)}`;
  updateTask(id, { dueDate: ds, dueTime: t.dueTime || defDueTime() });
  const dEl = $('popMenu').querySelector('[data-act="due-date"]'); if (dEl) dEl.value = ds;
  renderAll();
}
/** 迷你面板添加任务时的截止日期小框（与大面板同款：自绘日历 + 时分步进）。 */
function ensureMiniView() {
  if (miniView) return;
  const s = miniAddOpts.due;
  if (s && /^\d{4}-\d{2}-\d{2}$/.test(s)) miniView = { y: +s.slice(0, 4), m: +s.slice(5, 7) - 1 };
  else { const d = new Date(); miniView = { y: d.getFullYear(), m: d.getMonth() }; }
}
function miniDuePanelHTML() {
  ensureMiniView();
  const s = miniAddOpts.dueTime || defDueTime(); const a = String(s).split(':');
  const h = Number(a[0]) || 0, m = Number(a[1]) || 0;
  const dateLabel = miniAddOpts.due ? shortDate(miniAddOpts.due) : '选择日期';
  return `<div class="ed-head">截止日期</div>
    <div class="de-line">
      <button type="button" class="de-datebtn${miniAddOpts.due ? ' on' : ''}" data-act="mini-caltoggle">${ico('calendar', 'ic ic-14')} ${dateLabel} <span class="de-caret">▾</span></button>
      <span class="de-lbl">时间</span>${tnumHTML('mini-due-h', h, 0, 23, '', 'de-h')}<span class="de-colon">:</span>${tnumHTML('mini-due-m', m, 0, 59, '', 'de-m')}
    </div>
    ${miniCalOpen ? calendarHTML(miniView, miniAddOpts.due, 'mini-nav', 'mini-day', 'mini-clear', '') : ''}`;
}
function openMiniAddDue(anchor) {
  miniView = null; miniCalOpen = false;
  menuAt(anchor, `<div class="ed-pop ed-mini-due" data-add-ed="1">${miniDuePanelHTML()}</div>`);
}
function refreshMiniAddDue() {
  const box = document.querySelector('.ed-pop[data-add-ed]');
  if (box) { box.innerHTML = miniDuePanelHTML(); positionMenu(); }
}

/** 任务行内 / 详情行点击“提醒”后弹出的小框：截止前 N 小时 / 天 / 周（− / ＋ / 可手输）。 */
function remindEditorInner(t) {
  let n = 1, unit = 'hour';
  if (t.remindAt && Number.isFinite(dueStamp(t))) {
    const diff = dueStamp(t) - new Date(t.remindAt).getTime();
    if (diff > 0) {
      if (diff % 604800000 === 0) { n = diff / 604800000; unit = 'week'; }
      else if (diff % 86400000 === 0) { n = diff / 86400000; unit = 'day'; }
      else { n = Math.max(1, Math.round(diff / 3600000)); unit = 'hour'; }
    }
  }
  const unitOpts = REMIND_UNITS.map((u) => `<option value="${u.id}" ${u.id === unit ? 'selected' : ''}>${u.label}</option>`).join('');
  return `<div class="de-time">
      <span class="de-lbl">提前</span>
      <input class="de-num" type="number" min="1" max="999" value="${n}" data-act="rem-n" data-id="${t.id}">
      <select class="de-sel" data-act="rem-u" data-id="${t.id}">${unitOpts}</select>
    </div>
    <div class="de-hint">相对截止日期计算；无截止日期时相对当前时间。</div>`;
}
function openRemindEditor(taskId, anchorEl) {
  const t = getTask(taskId); if (!t) return;
  menuAt(anchorEl, `<div class="ed-pop ed-remind" data-remind-editor data-ed-id="${taskId}"><div class="ed-head">提醒（截止前）</div>${remindEditorInner(t)}</div>`);
}
function refreshRemindEditor(taskId) {
  const t = getTask(taskId); if (!t) return;
  renderAll();
  if (!(detailEditor === 'remind' && selectedId === taskId)) {
    const box = document.querySelector('.ed-pop[data-remind-editor]');
    if (box) { box.innerHTML = `<div class="ed-head">提醒（截止前）</div>` + remindEditorInner(t); positionMenu(); }
  }
}
function applyRemindEditor(el) {
  const box = el.closest('[data-remind-editor]'); if (!box) return;
  const t = getTask(el.dataset.id); if (!t) return;
  const nEl = box.querySelector('[data-act="rem-n"]'), uEl = box.querySelector('[data-act="rem-u"]');
  const n = Math.max(1, Math.min(999, parseInt(nEl && nEl.value, 10) || 1));
  const unit = (uEl && uEl.value) || 'hour';
  const base = Number.isFinite(dueStamp(t)) ? dueStamp(t) : Date.now();
  updateTask(t.id, { remindAt: new Date(base - n * unitMs(unit)).toISOString(), reminded: false });
  refreshRemindEditor(t.id);
}
function applyRemindPop() {
  const pop = $('popMenu').querySelector('.ed-pop'); if (!pop) return;
  const id = pop.dataset.edId; const t = getTask(id); if (!t) return;
  const nEl = pop.querySelector('[data-act="remind-num"]');
  const uEl = pop.querySelector('[data-act="remind-unit"]');
  const n = Math.max(1, Math.min(999, parseInt(nEl.value, 10) || 1)); nEl.value = n;
  const unit = uEl.value;
  const base = Number.isFinite(dueStamp(t)) ? dueStamp(t) : Date.now();
  updateTask(id, { remindAt: new Date(base - n * unitMs(unit)).toISOString(), reminded: false });
  renderAll();
}

/* ============================ 导出到 Excel ============================ */
const EXCEL_BASE_HEADERS = [
  { title: '完成情况', width: 10 },
  { title: '是否星标（重要）', width: 15 },
  { title: '待办标题', width: 38 },
  { title: '步骤', width: 42 },
  { title: '添加日期', width: 18 },
  { title: '截至日期', width: 13 },
  { title: '重复状态', width: 11 },
  { title: '所属列表', width: 14 },
  { title: '备注', width: 42 },
];

/** 工作区（超链接）固定放在最后一列；一个任务有多个条目时向右追加列。 */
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

/** 导出全部任务：一行一个任务；工作区条目按列展开，保证每条路径都是可点击超链接。 */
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
    const steps = (t.steps || []).map((s, i) => `${i + 1}. ${s.title}${s.done ? ' ✔' : ''}`).join('\n');
    const stepArr = t.steps || [];
    // 完成情况：仅有主任务或仅一个步骤 → 1/0（未完成）、1/1（完成）；
    // 有 N 个步骤完成 M 个 → N/M（总数/已完成数）。
    const completion = stepArr.length <= 1
      ? (t.completed ? '1/1' : '1/0')
      : `${stepArr.length}/${stepArr.filter((s) => s.done).length}`;
    const row = [
      { v: completion },
      { v: t.important ? '是' : '否' },
      { v: t.title || '' },
      { v: steps },
      { v: excelDate(t.createdAt) },
      { v: t.dueDate || '' },
      { v: (REPEATS.find((r) => r.id === t.repeat) || REPEATS[0]).label },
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
  const headers = EXCEL_BASE_HEADERS.concat(
    Array.from({ length: maxWorkspace }, (_, i) => excelWorkspaceHeader(i))
  );
  return { sheetName: '任务清单', headers, rows };
}

/* ============================ 命令 ============================ */
async function handleCommand(cmd, ds) {
  const v = ds.value;
  switch (cmd) {
    case 'toggle-mini': setMiniMode(!miniMode); break;
    case 'toggle-autostart': {
      const cur = await API.getAutoStart();
      const next = await API.setAutoStart(!cur);
      showToast(next ? '已开启开机自启' : '已关闭开机自启');
      break;
    }
    case 'task-myday': {
      const t = getTask(ds.task); if (!t) break;
      updateTask(t.id, { myDay: t.myDay === today() ? null : today() });
      renderAll();
      break;
    }
    case 'task-important': starTask(ds.task); break;
    case 'task-complete': toggleTask(ds.task); break;
    case 'task-due-today': updateTask(ds.task, { dueDate: today() }); renderAll(); break;
    case 'task-due-tomorrow': updateTask(ds.task, { dueDate: shiftDate(1) }); renderAll(); break;
    case 'task-new-list': {
      const t = getTask(ds.task); if (!t) break;
      let name = (t.title || '新列表').slice(0, 40);
      if (state.lists.some((l) => l.name === name)) name = `${name} ${state.lists.length + 1}`;
      const lid = 'l_' + uid();
      state.lists.push({ id: lid, name, color: COLORS[state.lists.length % COLORS.length], builtin: false });
      updateTask(t.id, { listId: lid });
      view = 'list:' + lid;
      persist(); renderAll(); showToast(`已创建列表「${name}」`);
      break;
    }
    case 'task-move-sub':
      ctxTaskId = ds.task; ctxSub = 'move';
      showMenu(taskSubMenuHTML(ctxTaskId, 'move'), ctxXY.x, ctxXY.y);
      break;
    case 'task-copy-sub':
      ctxTaskId = ds.task; ctxSub = 'copy';
      showMenu(taskSubMenuHTML(ctxTaskId, 'copy'), ctxXY.x, ctxXY.y);
      break;
    case 'task-sub-back':
      showMenu(taskMenuHTML(ctxTaskId), ctxXY.x, ctxXY.y);
      break;
    case 'task-move':
      updateTask(ds.task, { listId: v }); persist(); renderAll(); showToast('任务已移动');
      break;
    case 'task-copy': {
      const src = getTask(ds.task); if (!src) break;
      const copy = mkTask(src.title, {
        listId: v, important: src.important, dueDate: src.dueDate, dueTime: src.dueTime, remindAt: src.remindAt,
        repeat: src.repeat, note: src.note, workspace: wsItems(src).map((w) => ({ path: w.path, kind: w.kind })), order: newOrder(),
        steps: (src.steps || []).map((s) => ({ id: uid(), title: s.title, done: false })),
      });
      state.tasks.push(copy);
      persist(); renderAll();
      const target = getList(v);
      showToast(`已复制到「${target ? target.name : '列表'}」`);
      break;
    }
    case 'task-delete': deleteTask(ds.task); break;
    case 'mini-view':
      view = v; selectedId = null; miniDetail = false; detailEditor = null;
      if (isSearching()) { searchText = ''; $('searchInput').value = ''; }
      animateListOnce = true;
      renderAll();
      break;
    case 'sort':
      state.settings.sort = v; persist(); renderTasks(); showToast('排序已更新'); break;
    case 'toggle-completed':
      state.settings.showCompleted = !state.settings.showCompleted; persist(); renderTasks(); renderMini(); break;
    case 'clear-completed': {
      const n = state.tasks.filter((t) => t.completed).length;
      if (!n) { showToast('没有已完成的任务'); break; }
      showModal({ title: '清除已完成任务', body: `将永久删除 ${n} 项已完成的任务，无法撤销。`, okText: '清除', onOk: () => {
        const ids = state.tasks.filter((t) => t.completed).map((t) => t.id);
        state.tasks = state.tasks.filter((t) => !t.completed);
        if (ids.includes(selectedId)) selectedId = null;
        persist(); renderAll(); showToast(`已清除 ${n} 项任务`);
      } });
      break;
    }
    case 'theme':
      state.settings.theme = v; document.documentElement.dataset.theme = v; persist(); showToast('主题已更换'); break;
    case 'theme-menu':
      menuAt($('btnMore'), themeMenuHTML()); break;
    case 'settings':
      await openSettings(); break;
    case 'rename-list': expandSidebar(); openListEditor(v); break;
    case 'list-color': {
      const l = getList(ds.list); if (l) { l.color = v; persist(); renderAll(); }
      break;
    }
    case 'delete-list': deleteList(v); break;
    case 'export': {
      const r = await API.exportData(JSON.stringify(state, null, 2));
      showToast(r && r.ok ? `备份已导出${r.path ? '：' + r.path : ''}` : '导出已取消');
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
      const r = await API.importData();
      if (!r || !r.ok) break;
      let parsed;
      try { parsed = normalize(JSON.parse(r.content)); } catch (_) { parsed = null; }
      if (!parsed) { showToast('导入失败：文件格式不正确'); break; }
      showModal({ title: '导入数据', body: '导入会覆盖当前所有任务与列表，确定继续吗？', okText: '导入并覆盖', onOk: () => {
        state = parsed; selectedId = null; searchText = ''; $('searchInput').value = '';
        document.documentElement.dataset.theme = state.settings.theme;
        $('appShell').classList.toggle('collapsed', !!state.settings.collapsed);
        persist(); renderAll(); showToast('数据已导入');
      } });
      break;
    }
    case 'about': {
      const info = await API.info();
      showModal({
        title: '关于 To Do · 本地版', info: true, okText: '关闭',
        body: `类 Microsoft To Do 的离线版任务清单，无需联网。<br>
          版本：<b>v${esc(info.version || '—')}</b><br>
          作者：<b>nsq4926</b><br>
          GitHub：<a href="#" data-act="open-github" style="color:var(--accent)">github.com/nsq4926/ToDoLocal</a><br>
          数据文件：<span style="word-break:break-all">${esc(info.dataFile)}</span>`,
      });
      break;
    }
    case 'open-github':
      API.openExternal('https://github.com/nsq4926/ToDoLocal').then((ok) => {
        if (!ok) showToast('无法打开浏览器，请手动访问 github.com/nsq4926/ToDoLocal');
      });
      break;
    case 'clear-all':
      showModal({ title: '清空所有数据', body: '将删除全部任务与自定义列表，恢复到初始状态。此操作无法撤销。', okText: '清空', onOk: () => {
        state = defaultState(); state.tasks = []; state.lists = [{ id: 'inbox', name: '任务', color: '#2563c9', builtin: true }];
        selectedId = null; view = 'upcoming'; persist(); renderAll(); showToast('数据已清空');
      } });
      break;
  }
}

/* ============================ 交互事件 ============================ */
async function handleAction(el, ev) {
  const act = el.dataset.act;
  const id = el.dataset.id;
  switch (act) {
    case 'edit-due-inline': openDueEditor(el.dataset.id, el, el.dataset.mode || 'row'); break;
    case 'edit-remind-inline': openRemindEditor(el.dataset.id, el); break;
    case 'due-chip': {
      const t = getTask(el.dataset.id); if (!t) break;
      const val = el.dataset.value;
      if (val === 'clear') updateTask(t.id, { dueDate: null, dueTime: null });
      else if (val === 'today') updateTask(t.id, { dueDate: today() });
      else if (val === 'tomorrow') updateTask(t.id, { dueDate: shiftDate(1) });
      persist(); renderAll(); closeMenu(); break;
    }
    case 'remind-dec': case 'remind-inc': {
      const pop = $('popMenu').querySelector('.ed-pop'); if (!pop) break;
      const nEl = pop.querySelector('[data-act="remind-num"]');
      let n = parseInt(nEl.value, 10) || 1;
      n = act === 'remind-inc' ? Math.min(999, n + 1) : Math.max(1, n - 1);
      nEl.value = n; applyRemindPop(); break;
    }
    case 'remind-clear': updateTask(el.dataset.id, { remindAt: null, reminded: false }); persist(); renderAll(); closeMenu(); break;
    case 'ws-open-inline': {
      const t = getTask(el.dataset.id); if (!t) break;
      const items = wsItems(t);
      if (!items.length) break;
      if (items.length === 1) { API.openPath(items[0].path).then((r) => { if (!r || !r.ok) showToast('无法打开：文件或目录不存在'); }); break; }
      const r = el.getBoundingClientRect();
      showMenu('<div class="pm-head">打开工作区文件</div>' + items.map((w) => `<div class="pm-item" data-act="ws-open-path" data-ws="${esc(w.path)}"><span class="pm-icon">${ico(wsKind(w) === 'dir' ? 'folder' : 'file', 'ic ic-16')}</span><span class="pm-label">${esc(basename(w.path))}</span></div>`).join(''), r.left, r.bottom + 4);
      break;
    }
    case 'ws-open-path':
      API.openPath(el.dataset.ws).then((r) => { if (!r || !r.ok) showToast('无法打开：文件或目录不存在'); });
      closeMenu(); break;
    case 'step-del': {
      const t = getTask(el.dataset.id); if (!t) break;
      t.steps = (t.steps || []).filter((x) => x.id !== el.dataset.sid); persist(); renderAll(); break;
    }
    case 'step-edit': inlineEditStep(el); break;
    case 'settings-close': closeSettings(); break;
    case 'open-github':
      if (ev) ev.preventDefault();
      API.openExternal('https://github.com/nsq4926/ToDoLocal').then((ok) => { if (!ok) showToast('无法打开浏览器，请手动访问 github.com/nsq4926/ToDoLocal'); });
      break;
    case 'set-theme':
      state.settings.theme = el.dataset.value; document.documentElement.dataset.theme = el.dataset.value;
      persist(); renderSettings(); showToast('主题已更换'); break;
    case 'settings-autostart': {
      const next = await API.setAutoStart(!state.__autoStart);
      state.__autoStart = next; renderSettings(); showToast(next ? '已开启开机自启' : '已关闭开机自启'); break;
    }
    case 'settings-export': await handleCommand('export', { value: '' }); break;
    case 'settings-import': closeSettings(); await handleCommand('import', { value: '' }); break;
    case 'settings-about': await handleCommand('about', { value: '' }); break;
    case 'settings-clear': closeSettings(); await handleCommand('clear-all', { value: '' }); break;
    case 'expand-steps':
      if (expandedSteps.has(id)) expandedSteps.delete(id); else expandedSteps.add(id);
      renderTasks();
      break;
    case 'step-toggle':
      toggleStep(el.dataset.id, el.dataset.sid);
      break;
    case 'ws-pick-file': pickWorkspaceInto('file'); break;
    case 'ws-pick-dir': pickWorkspaceInto('dir'); break;
    case 'ws-open': {
      const p = el.dataset.ws || '';
      if (!p) break;
      API.openPath(p).then((r) => { if (!r || !r.ok) showToast('无法打开：文件或目录不存在'); });
      break;
    }
    case 'ws-remove': {
      const t = getTask(selectedId);
      if (!t) break;
      const p = el.dataset.ws || '';
      updateTask(t.id, { workspace: wsItems(t).filter((w) => w.path !== p) });
      renderAll();
      showToast('已从工作区移除');
      break;
    }
    case 'ws-clear': {
      const t = getTask(selectedId);
      if (!t) break;
      updateTask(t.id, { workspace: [] });
      renderAll();
      showToast('工作区已清空');
      break;
    }
    case 'mini-select': selectedId = id; miniDetail = true; detailEditor = null; renderAll(); break;
    case 'mini-back': miniDetail = false; renderAll(); break;
    case 'mini-steps-toggle': {
      const tid = el.dataset.id;
      if (miniStepsCollapsed.has(tid)) miniStepsCollapsed.delete(tid); else miniStepsCollapsed.add(tid);
      renderMini(); break;
    }
    case 'mini-list-steps': {
      const tid = el.dataset.id;
      if (miniListStepsOpen.has(tid)) miniListStepsOpen.delete(tid); else miniListStepsOpen.add(tid);
      renderMini(); break;
    }
    case 'mini-completed-toggle':
      miniCompletedOpen = !miniCompletedOpen; renderMini(); break;
    case 'mini-toggle': toggleTask(selectedId); break;
    case 'mini-star': starTask(selectedId); break;
    case 'mini-step-toggle':
      toggleStep(selectedId, el.dataset.sid);
      break;
    case 'mini-myday': {
      const t = getTask(selectedId); if (!t) break;
      updateTask(t.id, { myDay: t.myDay === today() ? null : today() }); renderAll();
      break;
    }
    case 'mini-ws-open': {
      const t = getTask(selectedId);
      if (!t) break;
      const items = wsItems(t);
      const target = el.dataset.ws || (items[0] && items[0].path) || '';
      if (!target) { showToast('请先添加工作区文件或目录'); break; }
      API.openPath(target).then((r) => { if (!r || !r.ok) showToast('无法打开：文件或目录不存在'); });
      break;
    }
    case 'mini-ws-add-file': pickWorkspaceInto('file'); break;
    case 'mini-ws-add-dir': pickWorkspaceInto('dir'); break;
    case 'mini-ws-remove': {
      const t = getTask(selectedId);
      if (!t) break;
      const p = el.dataset.ws || '';
      updateTask(t.id, { workspace: wsItems(t).filter((w) => w.path !== p) });
      renderAll();
      showToast('已从工作区移除');
      break;
    }
    case 'mini-delete': deleteTask(selectedId); break;
    case 'to-mini': setMiniMode(true); break;
    case 'to-large': setMiniMode(false); break;
    case 'view':
      view = el.dataset.view; selectedId = null; detailEditor = null; suggestOpen = false;
      if (isSearching()) { searchText = ''; $('searchInput').value = ''; $('searchClear').classList.add('hidden'); }
      animateListOnce = true;
      renderAll(); break;
    case 'select': {
      // 点击步骤区域（展开的步骤行 / 添加步骤输入）不展开任务详情
      if (ev && ev.target.closest && ev.target.closest('.task-steps')) break;
      const item = el.closest('.task-item');
      if (!item) break;
      selectedId = item.dataset.id; detailEditor = null;
      // 只更新选中态与详情面板，避免重建 DOM 导致双击事件丢失
      document.querySelectorAll('.task-item.selected').forEach((x) => x.classList.remove('selected'));
      item.classList.add('selected');
      renderDetail();
      break;
    }
    case 'toggle': toggleTask(id); break;
    case 'star': starTask(id); break;
    case 'add-task': addTask(); break;
    case 'suggest-add': {
      const t = getTask(id); if (t) { t.myDay = today(); persist(); renderAll(); showToast('已添加到我的一天'); }
      break;
    }
    case 'toggle-completed':
      state.settings.showCompleted = !state.settings.showCompleted; persist(); renderTasks(); renderMini(); break;
    case 'completed-toggle':
      completedOpen = !completedOpen; renderTasks(); break;
    case 'list-menu': menuAt(el, listMenuHTML(el.dataset.list)); break;
    case 'pick-color':
      if (listEditor) {
        listEditor.color = el.dataset.color;
        $('nleColors').querySelectorAll('.nle-color').forEach((c) => c.classList.toggle('sel', c.dataset.color === listEditor.color));
      }
      break;
    case 'd-close': selectedId = null; detailEditor = null; renderAll(); break;
    case 'd-toggle': toggleTask(selectedId); break;
    case 'd-star': starTask(selectedId); break;
    case 'd-delete': deleteTask(selectedId); break;
    case 'd-edit': {
      const field = el.dataset.field;
      if (field === 'myday') {
        const t = getTask(selectedId);
        updateTask(selectedId, { myDay: t.myDay === today() ? null : today() });
        renderAll(); break;
      }
      detailEditor = detailEditor === field ? null : field;
      if (detailEditor === 'due') { dueView = null; dueCalOpen = false; ensureDueView(getTask(selectedId)); }
      renderDetail(); break;
    }
    case 'd-step-toggle':
      toggleStep(selectedId, el.dataset.sid);
      break;
    case 'd-step-del': {
      const t = getTask(selectedId); if (!t) break;
      t.steps = t.steps.filter((x) => x.id !== el.dataset.sid); persist(); renderAll(); break;
    }
    case 'de-due': updateTask(selectedId, { dueDate: el.dataset.value || null }); detailEditor = null; renderAll(); break;
    case 'de-remind-preset': {
      let val = null;
      if (el.dataset.value === '1') val = new Date(Date.now() + 3600000).toISOString();
      else if (el.dataset.value === 'tomorrow') {
        const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); val = d.toISOString();
      }
      updateTask(selectedId, { remindAt: val, reminded: false }); detailEditor = null; renderAll(); break;
    }
    case 'de-remove': updateTask(selectedId, { [el.dataset.field]: null }); detailEditor = null; renderAll(); break;
    case 'due-caltoggle': dueCalOpen = !dueCalOpen; refreshDueEditor(el.dataset.id); break;
    case 'due-quick': setDueQuick(el.dataset.id, el.dataset.value); break;
    case 'due-clear': clearDue(el.dataset.id); break;
    case 'due-nav': navDueCal(el.dataset.id, Number(el.dataset.delta) || 0); break;
    case 'due-day': setDueDay(el.dataset.id, el.dataset.date); break;
    case 'ao-caltoggle': addOptsCalOpen = !addOptsCalOpen; renderAddDuePanel(); break;
    case 'ao-nav': {
      ensureAddOptsView(); let m = addOptsView.m + (Number(el.dataset.delta) || 0), y = addOptsView.y;
      if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; }
      addOptsView = { y, m }; renderAddDuePanel(); break;
    }
    case 'ao-day': addOpts.due = el.dataset.date; addOptsCalOpen = false; if (!addOpts.dueTime) addOpts.dueTime = defDueTime(); recomputeAddRemind(); renderAddDuePanel(); showToast('已设置截止日期'); break;
    case 'ao-clear': addOpts.due = null; addOpts.dueTime = null; addOptsCalOpen = false; recomputeAddRemind(); renderAddDuePanel(); break;
    case 'mini-caltoggle': miniCalOpen = !miniCalOpen; refreshMiniAddDue(); break;
    case 'mini-nav': {
      ensureMiniView(); let m = miniView.m + (Number(el.dataset.delta) || 0), y = miniView.y;
      if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; }
      miniView = { y, m }; refreshMiniAddDue(); break;
    }
    case 'mini-day': miniAddOpts.due = el.dataset.date; if (!miniAddOpts.dueTime) miniAddOpts.dueTime = defDueTime(); miniCalOpen = false; refreshMiniAddDue(); { const b = $('miniAddDue'); if (b) b.classList.add('on'); } break;
    case 'mini-clear': miniAddOpts.due = null; miniAddOpts.dueTime = null; miniCalOpen = false; refreshMiniAddDue(); { const b = $('miniAddDue'); if (b) b.classList.remove('on'); } break;
    case 'add-tool': showAddOptions(el.dataset.add); break;
    case 'ao-due': setAddOption('due', el.dataset.value); break;
    case 'ao-remind': setAddOption('remind', el.dataset.value); break;
    case 'ao-repeat': setAddOption('repeat', el.dataset.value); break;
  }
}

function ensureAddOptsView() {
  if (addOptsView) return;
  const s = addOpts.due;
  if (s && /^\d{4}-\d{2}-\d{2}$/.test(s)) addOptsView = { y: +s.slice(0, 4), m: +s.slice(5, 7) - 1 };
  else { const d = new Date(); addOptsView = { y: d.getFullYear(), m: d.getMonth() }; }
}
function addDuePanelHTML() {
  ensureAddOptsView();
  const s = addOpts.dueTime || defDueTime(); const a = String(s).split(':');
  const h = Number(a[0]) || 0, m = Number(a[1]) || 0;
  const dateLabel = addOpts.due ? shortDate(addOpts.due) : '选择日期';
  return `<div class="ao-title">截止日期</div>
    <div class="de-line">
      <button type="button" class="de-datebtn${addOpts.due ? ' on' : ''}" data-act="ao-caltoggle">${ico('calendar', 'ic ic-14')} ${dateLabel} <span class="de-caret">▾</span></button>
      <span class="de-lbl">时间</span>${tnumHTML('ao-due-h', h, 0, 23, '', 'de-h')}<span class="de-colon">:</span>${tnumHTML('ao-due-m', m, 0, 59, '', 'de-m')}
    </div>
    ${addOptsCalOpen ? calendarHTML(addOptsView, addOpts.due, 'ao-nav', 'ao-day', 'ao-clear', '') : ''}`;
}
function renderAddDuePanel() {
  const box = $('addOptions');
  if (!box || box.classList.contains('hidden')) return;
  box.dataset.kind = 'due';
  box.innerHTML = addDuePanelHTML();
}
function showAddOptions(kind) {
  const box = $('addOptions');
  const open = !box.classList.contains('hidden') && box.dataset.kind === kind;
  document.querySelectorAll('.add-tool').forEach((b) => b.classList.toggle('on', !open && b.dataset.add === kind));
  if (open) { box.classList.add('hidden'); return; }
  box.dataset.kind = kind;
  if (kind === 'due') {
    addOptsCalOpen = false; addOptsView = null;
    ensureAddOptsView();
    box.innerHTML = addDuePanelHTML();
  } else if (kind === 'remind') {
    const rn = addOpts.remindN || 1, ru = addOpts.remindUnit || 'hour';
    const unitOpts = REMIND_UNITS.map((u) => `<option value="${u.id}" ${u.id === ru ? 'selected' : ''}>${u.label}</option>`).join('');
    box.innerHTML = `<div class="ao-title">提醒（截止前）</div>
      <div class="ao-row"><span class="ao-lbl">截止前</span>
        <input class="ao-num" type="number" min="1" max="999" value="${rn}" data-ao="remind-n">
        <select class="ao-time" data-ao="remind-unit">${unitOpts}</select></div>
      <div class="ao-hint">相对截止日期计算；无截止日期时相对当前时间。</div>`;
  } else {
    box.innerHTML = `<div class="ao-title">重复规则</div><div class="ao-row">
      ${REPEATS.map((r) => `<button class="ao-chip ${addOpts.repeat === r.id ? 'sel' : ''}" data-act="ao-repeat" data-value="${r.id}">${r.label}</button>`).join('')}</div>`;
  }
  box.classList.remove('hidden');
}

function setAddOption(kind, value) {
  if (kind === 'due') addOpts.due = value || null;
  if (kind === 'remind') {
    if (value === 'none') addOpts.remind = null;
    else {
      const base = addOpts.due ? new Date(`${addOpts.due}T${addOpts.dueTime || '23:59'}:00`).getTime() : Date.now();
      const off = value === 'h1' ? 3600000 : value === 'd1' ? 86400000 : value === 'w1' ? 604800000 : 0;
      addOpts.remind = off ? new Date(base - off).toISOString() : null;
    }
  }
  if (kind === 'repeat') addOpts.repeat = value;
  $('addOptions').classList.add('hidden');
  document.querySelectorAll('.add-tool').forEach((b) => b.classList.remove('on'));
  showToast('已设置，添加任务时生效');
}

/** 根据「截止前 N 单位」与当前截止日期/时间，重算添加任务的提醒时间。 */
function recomputeAddRemind() {
  const n = Math.max(1, Number(addOpts.remindN) || 1);
  const base = addOpts.due ? new Date(`${addOpts.due}T${addOpts.dueTime || '23:59'}:00`).getTime() : Date.now();
  addOpts.remind = new Date(base - n * unitMs(addOpts.remindUnit || 'hour')).toISOString();
}
/** 默认截止时间（可在设置中调整，默认 17:00）。 */
const defDueTime = () => (state && state.settings && state.settings.defaultDueTime) || '17:00';
/** 默认提醒：按设置里的「提前 N 单位」相对截止时间计算（无截止日期返回 null）。 */
function defaultRemindFor(due, time) {
  if (!due) return null;
  const r = (state && state.settings && state.settings.defaultRemind) || { n: 1, unit: 'day' };
  const base = new Date(`${due}T${time || defDueTime()}:00`).getTime();
  if (!Number.isFinite(base)) return null;
  return new Date(base - Math.max(1, Number(r.n) || 1) * unitMs(r.unit || 'day')).toISOString();
}

/* ============================ 统一控件：自定义下拉菜单 / 数字步进 ============================ */
/* 保留原生 <select>（值 / change 语义不变），只拦截其原生弹层，改用自绘菜单；
   数字输入在右侧自绘上下箭头，点击上/下半区步进。 */
let neuMenuEl = null;
let neuMenuSel = null;
function ensureNeuMenu() {
  if (neuMenuEl && document.body.contains(neuMenuEl)) return neuMenuEl;
  neuMenuEl = document.createElement('div');
  neuMenuEl.className = 'neu-menu hidden';
  document.body.appendChild(neuMenuEl);
  neuMenuEl.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
  neuMenuEl.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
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
    `<div class="neu-menu-item${o.selected ? ' sel' : ''}" data-value="${esc(o.value)}">${esc(o.textContent)}</div>`).join('');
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
  const sel = neuMenuSel; closeNeuMenu();
  if (!sel) return;
  sel.value = val;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}
function initCustomControls() {
  ensureNeuMenu();
  // 下拉：拦截原生弹层，改用自定义菜单（事件委托，兼容动态重渲染）
  document.addEventListener('mousedown', (e) => {
    if (e.target.closest('.neu-menu')) return;
    const sel = e.target.closest('select');
    if (sel) {
      e.preventDefault(); e.stopPropagation();
      if (neuMenuSel === sel && neuMenuEl && !neuMenuEl.classList.contains('hidden')) closeNeuMenu();
      else openNeuMenu(sel);
      return;
    }
    closeNeuMenu();
  }, true);
  // 阻止对 select 的点击触发全局动作（值通过自定义 change 生效）
  document.addEventListener('click', (e) => {
    if (e.target.closest('select')) e.stopPropagation();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeNeuMenu(); });
  window.addEventListener('resize', closeNeuMenu);
  // 数字输入：点击右侧上/下半区步进
  document.addEventListener('mousedown', (e) => {
    const num = e.target.closest('input[type="number"], input.de-tnum');
    if (!num) return;
    const isTnum = num.classList.contains('de-tnum');
    const r = num.getBoundingClientRect();
    if ((e.clientX - r.left) < r.width - (isTnum ? 16 : 20)) return;
    e.preventDefault(); e.stopPropagation();
    const dir = (e.clientY - r.top) < r.height / 2 ? 1 : -1;
    const step = Number(num.step) || 1;
    let v = Number(num.value); if (!Number.isFinite(v)) v = 0;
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

function bindEvents() {
  // 统一的点击委托
  document.addEventListener('click', async (e) => {
    const menuItem = e.target.closest('#popMenu [data-cmd]');
    if (menuItem) {
      const cmd = menuItem.dataset.cmd;
      await handleCommand(cmd, menuItem.dataset);
      const keepOpen = ['theme-menu', 'settings', 'task-move-sub', 'task-copy-sub', 'task-sub-back'];
      if (!keepOpen.includes(cmd)) closeMenu();
      return;
    }
    if (!e.target.closest('#popMenu')) closeMenu();
    if (e.target.id === 'settingsMask') { closeSettings(); return; }
    if (e.target.closest('#modalMask')) return;
    const el = e.target.closest('[data-act]');
    if (el) { handleAction(el, e); return; }
    // 点击空白处：收起添加任务右侧的设置小窗
    if (!e.target.closest('#addBox')) closeAddOptions();
    // 点击空白处：取消已选中的待办项次（不误伤详情面板、添加栏与菜单）
    if (!miniMode && selectedId && !e.target.closest('#detail') && !e.target.closest('#addBox') && !e.target.closest('#popMenu') && !e.target.closest('.task-item')) {
      selectedId = null; detailEditor = null;
      document.querySelectorAll('.task-item.selected').forEach((x) => x.classList.remove('selected'));
      renderDetail();
    }
  });

  // 右键任务：完整任务菜单；右键列表：列表选项
  document.addEventListener('contextmenu', (e) => {
    const ti = e.target.closest('.task-item, .mini-task');
    if (ti && ti.dataset.id) {
      e.preventDefault();
      ctxTaskId = ti.dataset.id; ctxSub = null;
      ctxXY = { x: e.clientX, y: e.clientY };
      showMenu(taskMenuHTML(ctxTaskId), e.clientX, e.clientY);
      return;
    }
    const li = e.target.closest('.list-item');
    if (!li) return;
    e.preventDefault();
    showMenu(listMenuHTML(li.dataset.list), e.clientX, e.clientY);
  });

  // 工作区：文件 / 文件夹拖到工作区框（或整个详情面板）即可添加。
  let dragSeen = false;
  const dropZone = (node) => (node && node.closest ? node.closest('#detail, #miniDetailInner') : null);
  const nodeName = (node) => (node ? (node.id || node.tagName || '') : '');
  const dragTypes = (dt) => { try { return Array.from((dt && dt.types) || []).join(','); } catch (_) { return ''; } };
  const isInternalDrag = () => Boolean(dragId || dragStep || listDragId);
  const clearWsDrag = () => { document.querySelectorAll('#wsBox.drag, #detail.drag, #miniDetailInner.drag').forEach((z) => z.classList.remove('drag')); dragSeen = false; };

  window.addEventListener('dragover', (e) => { if (!isInternalDrag()) e.preventDefault(); });
  window.addEventListener('drop', (e) => { if (!isInternalDrag()) e.preventDefault(); });
  document.addEventListener('dragover', (e) => {
    if (isInternalDrag()) return;
    const types = dragTypes(e.dataTransfer);
    if (!/Files/i.test(types) && !/uri-list/i.test(types)) return; // 只接管从资源管理器拖入的文件
    const zone = dropZone(e.target);
    if (!zone) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    document.querySelectorAll('#wsBox.drag, #detail.drag, #miniDetailInner.drag').forEach((z) => { if (z !== zone) z.classList.remove('drag'); });
    zone.classList.add('drag');
    if (!dragSeen) {
      dragSeen = true;
      try { API.log(`dragover zone=${nodeName(zone)} types=${types}`); } catch (_) { /* 诊断日志失败不影响拖放 */ }
    }
  });
  document.addEventListener('dragleave', (e) => {
    const zone = dropZone(e.target);
    if (zone && !zone.contains(e.relatedTarget)) { zone.classList.remove('drag'); dragSeen = false; }
    // 指针离开窗口（Esc 取消 / 拖出边界）时兜底清理虚线框，避免 .drag 残留（L2/L9）。
    if (!e.relatedTarget) clearWsDrag();
  });
  document.addEventListener('drop', async (e) => {
    if (isInternalDrag()) return;
    const zone = dropZone(e.target);
    clearWsDrag(); // 无论是否命中，先清掉残留的虚线框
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

  $('searchInput').addEventListener('input', (e) => {
    searchText = e.target.value;
    $('searchClear').classList.toggle('hidden', !searchText);
    selectedId = null; renderAll();
  });
  $('searchClear').addEventListener('click', () => {
    searchText = ''; $('searchInput').value = ''; $('searchClear').classList.add('hidden'); renderAll(); $('searchInput').focus();
  });

  $('addInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTask(); } });
  $('addPlus').addEventListener('click', addTask);
  $('addSubmit').addEventListener('click', addTask);
  $('addInput').addEventListener('input', (e) => $('addSubmit').classList.toggle('hidden', !e.target.value.trim()));

  $('btnMore').addEventListener('click', (e) => { e.stopPropagation(); menuAt($('btnMore'), moreMenuHTML()); });
  $('btnPin').addEventListener('click', togglePin);
  $('miniPin').addEventListener('click', togglePin);
  $('btnSettings').addEventListener('click', async (e) => { e.stopPropagation(); await openSettings(); });
  $('btnSuggest').addEventListener('click', () => { suggestOpen = !suggestOpen; renderHeader(); renderSuggest(); });
  $('btnCompletedToggle').addEventListener('click', () => { completedOpen = !completedOpen; renderTasks(); });

  $('btnNewList').addEventListener('click', () => openListEditor(null));
  $('btnNewListFoot').addEventListener('click', () => openListEditor(null));
  $('nleCancel').addEventListener('click', closeListEditor);
  $('nleDelete').addEventListener('click', () => { if (listEditor && listEditor.id) { const lid = listEditor.id; closeListEditor(); deleteList(lid); } });
  $('nleCreate').addEventListener('click', commitListEditor);
  $('newListName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') commitListEditor();
    if (e.key === 'Escape') closeListEditor();
  });

  $('modalCancel').addEventListener('click', closeModal);
  $('modalOk').addEventListener('click', () => { const fn = modalOkFn; closeModal(); if (fn) fn(); });

  // 详情面板输入
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.id === 'dTitle' && selectedId) {
      el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px';
      updateTask(selectedId, { title: el.value });
      const card = document.querySelector(`.task-item[data-id="${selectedId}"] .task-title`);
      if (card) card.textContent = el.value;
      const h = $('pageDate'); if (h) { /* 副标题不变，避免频繁重绘 */ }
    }
    if (el.id === 'dNote' && selectedId) {
      updateTask(selectedId, { note: el.value });
    }
    if (el.id === 'miniTitleInput' && selectedId) updateTask(selectedId, { title: el.value });
    if (el.id === 'miniNote' && selectedId) updateTask(selectedId, { note: el.value });
    if (el.dataset && el.dataset.ao === 'due') {
      addOpts.due = el.value || null; recomputeAddRemind(); showToast('已设置截止日期');
    }
    if (el.dataset && el.dataset.ao === 'due-time') {
      addOpts.dueTime = el.value || null; recomputeAddRemind();
    }
    if (el.dataset && el.dataset.ao === 'remind-n') {
      addOpts.remindN = Math.max(1, Math.min(999, parseInt(el.value, 10) || 1)); recomputeAddRemind();
    }
    if (el.dataset && el.dataset.ao === 'remind-unit') {
      addOpts.remindUnit = el.value; recomputeAddRemind();
    }
  });
  document.addEventListener('change', (e) => {
    const el = e.target;
    const a = el.dataset.act;
    const set = el.dataset.set;
    if (a === 'due-h' || a === 'due-m') { applyDueEditorTime(el); return; }
    if (a === 'rem-n' || a === 'rem-u') { applyRemindEditor(el); return; }
    if (a === 'ao-due-h' || a === 'ao-due-m') {
      const ab = el.closest('#addOptions');
      const hEl = ab.querySelector('[data-act="ao-due-h"]'), mEl = ab.querySelector('[data-act="ao-due-m"]');
      const h = pad2(Math.min(23, Math.max(0, parseInt(hEl && hEl.value, 10) || 0)));
      const mm = pad2(Math.min(59, Math.max(0, parseInt(mEl && mEl.value, 10) || 0)));
      hEl.value = h; mEl.value = mm;
      addOpts.dueTime = `${h}:${mm}`;
      let setDate = false;
      if (!addOpts.due) { addOpts.due = today(); ensureAddOptsView(); setDate = true; }
      recomputeAddRemind();
      if (setDate) renderAddDuePanel();
      return;
    }
    if (a === 'mini-due-h' || a === 'mini-due-m') {
      const mb = document.querySelector('.ed-pop[data-add-ed]'); if (!mb) return;
      const hEl = mb.querySelector('[data-act="mini-due-h"]'), mEl = mb.querySelector('[data-act="mini-due-m"]');
      const h = pad2(Math.min(23, Math.max(0, parseInt(hEl && hEl.value, 10) || 0)));
      const mm = pad2(Math.min(59, Math.max(0, parseInt(mEl && mEl.value, 10) || 0)));
      hEl.value = h; mEl.value = mm;
      miniAddOpts.dueTime = `${h}:${mm}`;
      if (!miniAddOpts.due) { miniAddOpts.due = today(); const b = $('miniAddDue'); if (b) b.classList.add('on'); }
      return;
    }
    if (a === 'mini-add-date') {
      miniAddOpts.due = el.value || null;
      if (!el.value) miniAddOpts.dueTime = null;
      const btn = $('miniAddDue'); if (btn) btn.classList.toggle('on', !!miniAddOpts.due);
      return;
    }
    if (a === 'mini-add-time') {
      miniAddOpts.dueTime = el.value || null;
      if (!miniAddOpts.due) miniAddOpts.due = today();
      const btn = $('miniAddDue'); if (btn) btn.classList.add('on');
      return;
    }
    if (a === 'due-monthday') { applyDueMonthday(el); return; }
    if (a === 'due-time') { applyDueTime(); return; }
    if (a === 'due-date') { applyDueDate(); return; }
    if (a === 'remind-num' || a === 'remind-unit') { applyRemindPop(); return; }
    if (el.dataset && el.dataset.ao === 'remind-n') { addOpts.remindN = Math.max(1, Math.min(999, parseInt(el.value, 10) || 1)); recomputeAddRemind(); return; }
    if (el.dataset && el.dataset.ao === 'remind-unit') { addOpts.remindUnit = el.value; recomputeAddRemind(); return; }
    if (a === 'ao-due-monthday') {
      const n = Math.max(1, Math.min(31, parseInt(el.value, 10) || 1)); el.value = n;
      const now = new Date(); const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      addOpts.due = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(Math.min(n, dim))}`;
      showToast('已设置截止日期'); return;
    }
    if (a === 'ao-remind-unit') return;
    if (set === 'up-n' || set === 'up-unit') {
      const u = state.settings.upcoming;
      if (set === 'up-n') u.n = Math.max(1, Math.min(999, parseInt(el.value, 10) || 1));
      else u.unit = el.value;
      persist(); renderHeader(); renderAll(); pushTray(); return;
    }
    if (set === 'tray-list') { state.settings.trayList = el.value; persist(); pushTray(); return; }
    if (set === 'def-due-time-h' || set === 'def-due-time-m') {
      const row = el.closest('.st-row');
      const hEl = row.querySelector('[data-set="def-due-time-h"]');
      const mEl = row.querySelector('[data-set="def-due-time-m"]');
      const hh = pad2(Math.min(23, Math.max(0, parseInt(hEl.value, 10) || 0)));
      const mm = pad2(Math.min(59, Math.max(0, parseInt(mEl.value, 10) || 0)));
      hEl.value = hh; mEl.value = mm;
      state.settings.defaultDueTime = `${hh}:${mm}`;
      persist(); return;
    }
    if (set === 'def-due-time') { state.settings.defaultDueTime = el.value || '17:00'; persist(); return; }
    if (set === 'def-rem-n' || set === 'def-rem-unit') {
      const r = state.settings.defaultRemind || { n: 1, unit: 'day' };
      if (set === 'def-rem-n') r.n = Math.max(1, Math.min(999, parseInt(el.value, 10) || 1));
      else r.unit = el.value;
      state.settings.defaultRemind = r;
      addOpts.remindN = r.n; addOpts.remindUnit = r.unit;
      persist(); return;
    }
    if (a === 'de-repeat') { updateTask(selectedId, { repeat: el.value }); detailEditor = null; renderAll(); return; }
    if (a === 'de-move') { updateTask(selectedId, { listId: el.value }); detailEditor = null; renderAll(); return; }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.id === 'dStepInput') {
      e.preventDefault();
      const val = e.target.value.trim();
      if (!val || !selectedId) return;
      const t = getTask(selectedId);
      t.steps.push({ id: uid(), title: val, done: false });
      persist(); renderAll();
      setTimeout(() => { const i = $('dStepInput'); if (i) i.focus(); }, 20);
    }
    if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('task-step-input')) {
      e.preventDefault();
      const val = e.target.value.trim(); const tid = e.target.dataset.id;
      if (!val || !tid) return;
      const t = getTask(tid); if (!t) return;
      t.steps = t.steps || []; t.steps.push({ id: uid(), title: val, done: false });
      expandedSteps.add(tid);
      persist(); renderTasks();
      setTimeout(() => { const i = document.querySelector(`.task-step-input[data-id="${tid}"]`); if (i) i.focus(); }, 20);
    }
    if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('mini-step-input')) {
      e.preventDefault();
      const val = e.target.value.trim(); const tid = e.target.dataset.id;
      if (!val || !tid) return;
      const t = getTask(tid); if (!t) return;
      t.steps = t.steps || []; t.steps.push({ id: uid(), title: val, done: false });
      persist(); renderMini();
      setTimeout(() => { const i = document.querySelector(`.mini-step-input[data-id="${tid}"]`); if (i) i.focus(); }, 20);
    }
    if (e.key === 'Escape') {
      if (!$('modalMask').classList.contains('hidden')) { closeModal(); return; }
      if (!$('settingsMask').classList.contains('hidden')) { closeSettings(); return; }
      if (!$('popMenu').classList.contains('hidden')) { closeMenu(); return; }
      if (!$('newListEditor').classList.contains('hidden')) { closeListEditor(); return; }
      if (selectedId) { selectedId = null; detailEditor = null; renderAll(); return; }
      if (searchText) { $('searchClear').click(); }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); $('addInput').focus(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); $('searchInput').focus(); }
    if (e.key === 'Delete' && selectedId && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
      deleteTask(selectedId);
    }
  });

  // 双击任务标题内联编辑
  document.addEventListener('dblclick', (e) => {
    const li = e.target.closest('.list-item');
    if (li && li.dataset.list) { e.preventDefault(); openListEditor(li.dataset.list); return; }
    const title = e.target.closest('.task-title');
    if (!title) return;
    const item = title.closest('.task-item');
    const t = getTask(item.dataset.id); if (!t) return;
    const input = document.createElement('input');
    input.className = 'inline-edit'; input.value = t.title; input.maxLength = 300;
    title.replaceWith(input); input.focus(); input.select();
    let done = false;
    const commit = () => {
      if (done) return; done = true;
      const v = input.value.trim();
      if (v) { updateTask(t.id, { title: v }); }
      renderAll();
    };
    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') input.blur();
      if (ev.key === 'Escape') { input.value = t.title; input.blur(); }
    });
  });

  // 拖拽：任务 / 步骤 / 列表 的实时排序 + 把任务拖入另一个任务成为步骤
  document.addEventListener('dragstart', (e) => {
    const stepEl = e.target.closest('.task-step, .step-item');
    if (stepEl && stepEl.dataset.sid) {
      dragStep = { taskId: stepEl.dataset.id, sid: stepEl.dataset.sid, scope: stepEl.classList.contains('step-item') ? 'detail' : 'card' };
      stepEl.classList.add('step-dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', 'step:' + dragStep.sid); } catch (_) {}
      return;
    }
    const listEl = e.target.closest('.list-item');
    if (listEl && listEl.dataset.list) {
      listDragId = listEl.dataset.list; listEl.classList.add('list-dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', 'list:' + listDragId); } catch (_) {}
      return;
    }
    const item = e.target.closest('.task-item');
    if (!item) return;
    dragId = item.dataset.id; item.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', 'task:' + dragId); } catch (_) {}
  });
  document.addEventListener('dragover', (e) => {
    if (listDragId) {
      const nav = e.target.closest('#listsNav');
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
        nav.appendChild(dragged); // 拖到列表空白处 / 最底部 → 放到最后一行
      }
      return;
    }
    if (dragStep) {
      const stepEl = e.target.closest('.task-step, .step-item');
      if (stepEl && stepEl.dataset.id === dragStep.taskId) {
        e.preventDefault();
        clearStepPlaceholder();
        liveReorderStep._y = e.clientY;
        document.querySelectorAll('.step-drop, .step-into-target, .step-out-target').forEach((x) => x.classList.remove('step-drop', 'step-into-target', 'step-out-target'));
        if (stepEl.dataset.sid !== dragStep.sid) stepEl.classList.add('step-drop');
        liveReorderStep(stepEl);
        return;
      }
      // 同任务步骤区底部：追加到末尾（扩大命中范围，拖到底也能排序）
      const cardBox = e.target.closest(`.task-steps[data-id="${dragStep.taskId}"]`);
      const detailCard = dragStep.scope === 'detail' ? e.target.closest('.d-card') : null;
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
      const overItem = e.target.closest('.task-item');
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
      if (overItem) { clearStepPlaceholder(); return; } // 本任务非步骤区
      if (e.target.closest('#taskList')) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        document.querySelectorAll('.step-drop, .step-into-target, .step-out-target').forEach((x) => x.classList.remove('step-drop', 'step-into-target', 'step-out-target'));
        moveStepPlaceholder(e.clientY);
        return;
      }
      return;
    }
    if (!dragId) return;
    const item = e.target.closest('.task-item');
    if (!item) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const draggedEl = document.querySelector('.task-item.dragging');
    const rect = item.getBoundingClientRect();
    const ratio = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
    const targetTask = getTask(item.dataset.id);
    const srcTask = getTask(dragId);
    const sameContainer = Boolean(draggedEl) && item.parentElement === draggedEl.parentElement;
    const inTaskList = Boolean(item.closest('#taskList'));
    const canReorder = state.settings.sort === 'manual' && !isSearching() && view.startsWith('list:');
    const onStepChip = Boolean(e.target.closest && e.target.closest('.steps-toggle, .task-steps'));
    // 并入为步骤：源/目标均未完成且目标在未完成列表内；可重排时落在「步骤」区域或最底部才并入（避免与向下重排冲突），不可重排的视图下任意位置并入。
    const asStep = item.dataset.id !== dragId && inTaskList && targetTask && !targetTask.completed && srcTask && !srcTask.completed && (canReorder ? (onStepChip || ratio > 0.85) : true);
    const reorderOk = item.dataset.id !== dragId && sameContainer && inTaskList && canReorder;
    document.querySelectorAll('.drop-target, .step-drop-target').forEach((x) => x.classList.remove('drop-target', 'step-drop-target'));
    if (asStep) { item.classList.add('step-drop-target'); }
    else if (reorderOk) { item.classList.add('drop-target'); liveReorderTask(item, ratio < 0.5); }
  });
  document.addEventListener('drop', (e) => {
    if (listDragId) { e.preventDefault(); commitListOrder(); listDragId = null; document.querySelectorAll('.list-dragging, .list-drop').forEach((x) => x.classList.remove('list-dragging', 'list-drop')); return; }
    if (dragStep) {
      e.preventDefault();
      const d = dragStep;
      dragStep = null;
      document.querySelectorAll('.step-dragging, .step-drop, .step-into-target, .step-out-target').forEach((x) => x.classList.remove('step-dragging', 'step-drop', 'step-into-target', 'step-out-target'));
      const stepEl = e.target.closest('.task-step, .step-item');
      const overItem = e.target.closest('.task-item');
      const cardBox = e.target.closest(`.task-steps[data-id="${d.taskId}"]`);
      const detailCard = d.scope === 'detail' ? e.target.closest('.d-card') : null;
      const sameBox = cardBox || (detailCard && detailCard.querySelector('.step-item, .step-add') ? detailCard : null);
      const onPlaceholder = stepPlaceholder && stepPlaceholder.parentNode === $('taskList');
      if (stepEl && stepEl.dataset.id === d.taskId) {
        commitStepOrder(d.taskId, d.scope); // 组内按落点排序
        expandedSteps.add(d.taskId); clearStepPlaceholder(); renderTasks(); renderDetail();
      } else if (sameBox) {
        commitStepOrder(d.taskId, d.scope); // 同任务步骤区底部：按已追加顺序提交
        expandedSteps.add(d.taskId); clearStepPlaceholder(); renderTasks(); renderDetail();
      } else if (onPlaceholder) {
        const nt = createTaskFromStepAtPlaceholder(d.taskId, d.sid);
        clearStepPlaceholder(); persist(); renderAll();
        if (nt) showToast('步骤已拖出为新任务');
      } else if (overItem && overItem.dataset.id !== d.taskId) {
        clearStepPlaceholder(); moveStepToTask(d.taskId, d.sid, overItem.dataset.id); // 移入其他主任务
      } else {
        clearStepPlaceholder(); renderTasks(); renderDetail();
      }
      return;
    }
    if (!dragId) return;
    const item = e.target.closest('.task-item');
    if (!item) return;
    e.preventDefault();
    const draggedEl = document.querySelector('.task-item.dragging');
    const rect = item.getBoundingClientRect();
    const ratio = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
    const dragged = dragId, target = item.dataset.id;
    const targetTask = getTask(target);
    const srcTask = getTask(dragged);
    const sameContainer = Boolean(draggedEl) && item.parentElement === draggedEl.parentElement;
    const inTaskList = Boolean(item.closest('#taskList'));
    dragId = null;
    document.querySelectorAll('.dragging, .drop-target, .step-drop-target').forEach((x) => x.classList.remove('dragging', 'drop-target', 'step-drop-target'));
    // 源/目标均未完成且目标在 #taskList 内才允许并入为步骤；可重排时需落在底部 40% 或步骤芯片上（W-02 / Req8）。
    const canReorder2 = state.settings.sort === 'manual' && !isSearching() && view.startsWith('list:');
    const onStepChip2 = Boolean(e.target.closest && e.target.closest('.steps-toggle, .task-steps'));
    if (target !== dragged && inTaskList && targetTask && !targetTask.completed && srcTask && !srcTask.completed && (canReorder2 ? (onStepChip2 || ratio > 0.85) : true)) { makeStep(dragged, target); return; }
    commitTaskOrder();
    renderTasks();
  });
  document.addEventListener('dragend', () => {
    dragId = null; dragStep = null; listDragId = null;
    clearStepPlaceholder();
    document.querySelectorAll('.dragging, .drop-target, .step-drop-target, .step-dragging, .step-drop, .step-into-target, .step-out-target, .list-dragging, .list-drop')
      .forEach((x) => x.classList.remove('dragging', 'drop-target', 'step-drop-target', 'step-dragging', 'step-drop', 'step-into-target', 'step-out-target', 'list-dragging', 'list-drop'));
    document.querySelectorAll('#wsBox.drag, #detail.drag, #miniDetailInner.drag').forEach((z) => z.classList.remove('drag'));
  });

  // 窗口控制
  $('btnSidebar').addEventListener('click', () => {
    const collapsed = $('appShell').classList.toggle('collapsed');
    $('btnSidebar').title = collapsed ? '展开侧边栏' : '折叠侧边栏';
    state.settings.collapsed = collapsed; persist();
  });
  // 侧栏折叠态下，点击搜索区域先展开侧栏并聚焦搜索框
  const searchWrapEl = document.querySelector('.search-wrap');
  if (searchWrapEl) searchWrapEl.addEventListener('click', () => {
    if (!$('appShell').classList.contains('collapsed')) return;
    $('appShell').classList.remove('collapsed');
    $('btnSidebar').title = '折叠侧边栏';
    state.settings.collapsed = false; persist();
    setTimeout(() => $('searchInput').focus(), 60);
  });
  $('btnMini').addEventListener('click', () => setMiniMode(true));
  $('btnMin').addEventListener('click', () => API.win('min'));
  $('btnMax').addEventListener('click', () => API.win('max'));
  $('btnClose').addEventListener('click', () => API.win('close'));
  $('miniToLarge').addEventListener('click', () => setMiniMode(false));
  $('miniBack').addEventListener('click', () => { miniDetail = false; renderAll(); });
  $('miniMin').addEventListener('click', () => API.win('min'));
  $('miniClose').addEventListener('click', () => API.win('close'));
  $('miniViewMenu').addEventListener('click', (e) => { e.stopPropagation(); menuAt($('miniViewMenu'), miniViewMenuHTML()); });
  $('miniAddBtn').addEventListener('click', addMiniTask);
  $('miniAddInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addMiniTask(); } });
  $('miniAddDue').addEventListener('click', (e) => { e.stopPropagation(); openMiniAddDue(e.currentTarget); });
  API.onMaximizedChange((max) => {
    $('maxIcon').innerHTML = `<use href="#i-${max ? 'restore' : 'max'}"/>`;
    $('btnMax').title = max ? '向下还原' : '最大化';
  });
  API.onFlush(() => {
    clearTimeout(saveTimer);
    try { API.saveSync(stateForSave()); } catch (_) { /* 退出时尽力保存 */ }
  });
  API.onTrayAction((action) => { if (action === 'toggle-mini') setMiniMode(!miniMode); });

  window.addEventListener('beforeunload', () => {
    clearTimeout(saveTimer);
    try { API.saveSync(stateForSave()); } catch (_) { /* 退出时尽力保存 */ }
  });
}

/* ============================ 卡片步骤 / 工作区 / 任务右键菜单 ============================ */
function stepsBlockHTML(t) {
  const st = t.steps || [];
  if (!expandedSteps.has(t.id)) return '';
  const rows = st.map((s) => `<div class="task-step ${s.done ? 'done' : ''}" draggable="true" data-act="step-edit" data-id="${t.id}" data-sid="${s.id}">
    <span class="step-grip">${ico('grip', 'ic ic-12')}</span>
    <button class="checkbox" data-act="step-toggle" data-id="${t.id}" data-sid="${s.id}" title="完成步骤">${ico('check', 'ic')}</button>
    <span class="task-step-text">${esc(s.title)}</span>
    <button class="step-del" data-act="step-del" data-id="${t.id}" data-sid="${s.id}" title="删除步骤">${ico('close', 'ic ic-12')}</button>
  </div>`).join('');
  return `<div class="task-steps" data-id="${t.id}">${rows}
    <div class="task-step-add" data-act="step-add" data-id="${t.id}">${ico('plus', 'ic ic-14')}<input class="task-step-input" data-id="${t.id}" type="text" placeholder="添加步骤，回车继续" maxlength="200"></div></div>`;
}

/** 点击步骤行 → 就地编辑该步骤文本（不展开任务详情）。 */
function inlineEditStep(el) {
  const row = el.closest('.task-step, .step-item, .mini-d-step');
  if (!row) return;
  const t = getTask(row.dataset.id); if (!t) return;
  const s = (t.steps || []).find((x) => x.id === row.dataset.sid); if (!s) return;
  const span = row.querySelector('.task-step-text') || row.querySelector('.step-text') || row.querySelector('.mini-d-step-text');
  if (!span) return;
  const input = document.createElement('input');
  input.className = 'inline-edit step-inline'; input.value = s.title; input.maxLength = 200;
  span.replaceWith(input); input.focus(); input.select();
  let done = false;
  const commit = () => { if (done) return; done = true; const v = input.value.trim(); if (v) { s.title = v; persist(); } renderTasks(); renderDetail(); renderMini(); };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); }
    if (ev.key === 'Escape') { input.value = s.title; input.blur(); }
  });
}

/** 工作区区块：常驻展开（与备注一致），点击空白处选择文件，支持多选与拖入。 */
function workspaceSectionHTML(t) {
  const items = wsItems(t);
  const body = items.length
    ? items.map((w) => `<div class="ws-item" data-act="ws-open" data-ws="${esc(w.path)}" title="${esc(w.path)}">
        <span class="ws-ico">${ico(wsKind(w) === 'dir' ? 'folder' : 'file', 'ic ic-14')}</span>
        <span class="ws-name">${esc(basename(w.path))}</span>
        <span class="ws-dir">${esc(dirnameOf(w.path))}</span>
        <button class="ws-del" data-act="ws-remove" data-ws="${esc(w.path)}" title="从工作区移除">${ico('close', 'ic ic-12')}</button>
      </div>`).join('')
    : `<div class="ws-empty">点击选择文件目录或文件，可选择多项，可拖入添加</div>`;
  return `<div class="ws-section">
    <div class="ws-box ${items.length ? 'has-items' : ''}" id="wsBox" data-act="ws-pick-file" title="点击选择文件，或把文件 / 文件夹拖到这里">
      ${body}
    </div>
    <div class="ws-actions">
      <button class="ao-chip" data-act="ws-pick-file">添加文件…</button>
      <button class="ao-chip" data-act="ws-pick-dir">添加目录…</button>
      ${items.length ? `<button class="ao-chip" data-act="ws-clear">清空</button>` : ''}
    </div>
    <div class="ws-tip">${appElevated
      ? '当前以管理员身份运行：Windows 会拦截从资源管理器拖入，请用「添加文件…」或改用普通权限启动'
      : '支持多选与拖入；点击条目打开对应文件或目录'}</div>
  </div>`;
}

/** 追加工作区条目（去重），并保持编辑区展开；taskId 用于对话框 / 拖入异步返回后仍写回原任务。 */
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
    list.push({ path: p, kind: wsKind(item) });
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

/** 从拖放数据里取本地路径：优先 File.path / webUtils，最后回退到 text/uri-list（资源管理器一定会给）。 */
function dropPaths(dt) {
  const out = [];
  const push = (p) => {
    const s = String(p || '').trim();
    if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
  };
  if (!dt) return out;

  for (const f of Array.from(dt.files || [])) {
    if (f.path) { push(f.path); continue; }
    try { const p = API.pathForFile(f); if (p) push(p); } catch (_) { /* 继续尝试其他来源 */ }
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
          try { p = decodeURIComponent(p); } catch (_) { /* 保留原样 */ }
          push(p.replace(/\//g, '\\'));
        } else if (/^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('\\\\')) {
          push(s);
        }
      }
    }
  }
  return out;
}

function taskMenuHTML(id) {
  const t = getTask(id);
  if (!t) return '';
  const item = (cmd, icon, label, extra = '') => `<div class="pm-item ${extra}" data-cmd="${cmd}" data-task="${id}"><span class="pm-icon">${ico(icon, 'ic ic-16')}</span><span class="pm-label">${label}</span></div>`;
  const parent = (cmd, icon, label) => `<div class="pm-item" data-cmd="${cmd}" data-task="${id}"><span class="pm-icon">${ico(icon, 'ic ic-16')}</span><span class="pm-label">${label}</span><span class="pm-arrow">${ico('right', 'ic ic-14')}</span></div>`;
  return [
    item('task-important', 'star', t.important ? '取消重要标记' : '标记为重要'),
    item('task-complete', 'check-circle', t.completed ? '标记为未完成' : '标记为已完成'),
    '<div class="pm-sep"></div>',
    item('task-due-today', 'today', '今天到期'),
    item('task-due-tomorrow', 'calendar', '明天到期'),
    '<div class="pm-sep"></div>',
    item('task-new-list', 'plus', '根据此任务创建新列表'),
    parent('task-move-sub', 'move', '将任务移动到…'),
    parent('task-copy-sub', 'copy', '将任务复制到…'),
    '<div class="pm-sep"></div>',
    item('task-delete', 'trash', '删除任务', 'danger'),
  ].join('');
}

function taskSubMenuHTML(id, kind) {
  const t = getTask(id);
  if (!t) return '';
  return `<div class="pm-item pm-back" data-cmd="task-sub-back"><span class="pm-icon">${ico('back', 'ic ic-16')}</span><span class="pm-label">返回</span></div>
    <div class="pm-head">${kind === 'move' ? '将任务移动到…' : '将任务复制到…'}</div>` +
    state.lists.map((l) => `<div class="pm-item" data-cmd="task-${kind}" data-task="${id}" data-value="${l.id}">
      <span class="pm-icon"><span class="list-dot" style="background:${esc(l.color)};margin:0"></span></span>
      <span class="pm-label">${esc(l.name)}</span>
      ${t.listId === l.id ? `<span class="pm-check">${ico('check', 'ic ic-14')}</span>` : ''}</div>`).join('');
}

/* ============================ 迷你小面板 ============================ */
function miniViewMenuHTML() {
  const row = (val, label, icon, color) => `<div class="pm-item" data-cmd="mini-view" data-value="${val}">
    <span class="pm-icon">${icon === 'dot'
      ? `<span class="list-dot" style="background:${esc(color)};margin:0"></span>`
      : ico(icon, 'ic ic-16')}</span>
    <span class="pm-label">${esc(label)}</span>
    ${view === val ? `<span class="pm-check">${ico('check', 'ic ic-14')}</span>` : ''}</div>`;
  return `<div class="pm-head">切换视图</div>` +
    SMART.map((s) => row(s.id, s.label, s.icon, '')).join('') +
    `<div class="pm-sep"></div>` +
    state.lists.map((l) => row('list:' + l.id, l.name, 'dot', l.color)).join('');
}

function miniTaskHTML(t) {
  const l = getList(t.listId);
  const st = t.steps || [];
  const openSt = miniListStepsOpen.has(t.id);
  const overdue = !t.completed && t.dueDate && Number.isFinite(dueStamp(t)) && dueStamp(t) < Date.now();
  const listPart = (l && !view.startsWith('list:')) ? `<span class="mini-ts-list"><span class="list-dot" style="background:${esc(l.color)}"></span>${esc(l.name)}</span>` : '';
  return `<div class="mini-task ${t.completed ? 'done' : ''}" data-id="${t.id}" data-act="mini-select">
    <button class="checkbox ${t.completed ? 'done' : ''}" data-act="toggle" data-id="${t.id}" title="完成">${ico('check', 'ic')}</button>
    <div class="mini-task-body">
      <div class="mini-task-title">${esc(t.title)}</div>
      <div class="mini-task-sub">
        ${listPart}
        <button class="mini-ts-due ${overdue ? 'ts-overdue' : ''}" data-act="edit-due-inline" data-id="${t.id}" title="修改截止日期">${ico('calendar', 'ic ic-12')} ${t.dueDate ? esc(dueText(t)) : '未设'}</button>
        <button class="mini-ts-remind" data-act="edit-remind-inline" data-id="${t.id}" title="修改提醒">${ico('bell', 'ic ic-12')} ${t.remindAt ? esc(dtLabel(t.remindAt)) : '未设'}</button>
        <button class="mini-ts-steps" data-act="mini-list-steps" data-id="${t.id}" title="展开步骤">${ico(openSt ? 'down' : 'right', 'ic ic-12')} 步骤 ${st.filter((s) => s.done).length}/${st.length}</button>
      </div>
    </div>
    <button class="task-star ${t.important ? 'on' : ''}" data-act="star" data-id="${t.id}" title="重要">${ico(t.important ? 'star-fill' : 'star', 'ic ic-16')}</button>
    ${openSt && st.length ? `<div class="mini-task-steps">${st.map((s) => `<div class="mini-task-step ${s.done ? 'done' : ''}"><button class="checkbox" data-act="step-toggle" data-id="${t.id}" data-sid="${s.id}" title="完成步骤">${ico('check', 'ic')}</button><span>${esc(s.title)}</span></div>`).join('')}</div>` : ''}
  </div>`;
}

function renderMiniDetail() {
  const t = selectedId ? getTask(selectedId) : null;
  if (!t) return '<div class="mini-empty">任务已不存在</div>';
  const l = getList(t.listId);
  const steps = t.steps || [];
  const ws = wsItems(t);
  const meta = [];
  if (t.dueDate) meta.push(dueText(t) + '到期');
  if (t.remindAt) meta.push(dtLabel(t.remindAt));
  const stepsOpen = !miniStepsCollapsed.has(t.id);
  return `
    <div class="mini-d-card">
      <div class="mini-d-main">
        <button class="checkbox ${t.completed ? 'done' : ''}" data-act="mini-toggle" title="完成">${ico('check', 'ic')}</button>
        <input class="mini-d-title" id="miniTitleInput" value="${esc(t.title)}" spellcheck="false">
        <button class="task-star ${t.important ? 'on' : ''}" data-act="mini-star" title="重要">${ico(t.important ? 'star-fill' : 'star', 'ic ic-18')}</button>
      </div>
      <div class="mini-d-row" data-act="edit-due-inline" data-id="${t.id}" data-mode="detail"><span class="dr-icon">${ico('calendar', 'ic ic-16')}</span><span class="dr-label">${t.dueDate ? dueText(t) + '到期' : '添加截止日期'}</span></div>
      <div class="mini-d-row" data-act="edit-remind-inline" data-id="${t.id}"><span class="dr-icon">${ico('bell', 'ic ic-16')}</span><span class="dr-label">${t.remindAt ? dtLabel(t.remindAt) : '提醒我'}</span></div>
      <div class="mini-d-row" style="cursor:default"><span class="dr-icon">${ico('move', 'ic ic-16')}</span><span class="dr-label">${l ? `<span class="list-dot" style="background:${esc(l.color)};margin-right:5px"></span>${esc(l.name)}` : '任务'}</span></div>
    </div>
    <div class="mini-d-card">
      <div class="mini-d-label">工作区 · ${ws.length} 项</div>
      ${ws.length
        ? ws.map((w) => `<div class="mini-d-row" data-act="mini-ws-open" data-ws="${esc(w.path)}" title="${esc(w.path)}">
            <span class="dr-icon">${ico(wsKind(w) === 'dir' ? 'folder' : 'file', 'ic ic-16')}</span>
            <span class="dr-label">${esc(basename(w.path))}</span>
            <button class="ws-del" data-act="mini-ws-remove" data-ws="${esc(w.path)}" title="从工作区移除">${ico('close', 'ic ic-12')}</button>
          </div>`).join('')
        : '<div class="mini-d-row" style="cursor:default"><span class="dr-label">未设置工作区</span></div>'}
      <div class="mini-ws-actions">
        <button class="ao-chip" data-act="mini-ws-add-file">添加文件…</button>
        <button class="ao-chip" data-act="mini-ws-add-dir">添加目录…</button>
      </div>
    </div>
    <div class="mini-d-card">
      <button class="mini-d-label mini-d-label-btn" data-act="mini-steps-toggle" data-id="${t.id}">
        ${ico(stepsOpen ? 'down' : 'right', 'ic ic-12')} 步骤 · ${steps.filter((s) => s.done).length}/${steps.length}
      </button>
      ${stepsOpen ? `
        ${steps.map((s) => `<div class="mini-d-step ${s.done ? 'done' : ''}" data-act="step-edit" data-id="${t.id}" data-sid="${s.id}"><button class="checkbox" data-act="mini-step-toggle" data-sid="${s.id}">${ico('check', 'ic')}</button><span class="mini-d-step-text">${esc(s.title)}</span><button class="step-del" data-act="step-del" data-id="${t.id}" data-sid="${s.id}" title="删除步骤">${ico('close', 'ic ic-12')}</button></div>`).join('')}
        <div class="mini-step-add">${ico('plus', 'ic ic-14')}<input class="mini-step-input" data-id="${t.id}" type="text" placeholder="添加步骤，回车继续" maxlength="200"></div>` : ''}
    </div>
    <div class="mini-d-card">
      <div class="mini-d-label">备注 · ${esc(meta.join(' · ') || '无附加信息')}</div>
      <textarea class="mini-d-note" id="miniNote" placeholder="添加备注…" spellcheck="false">${esc(t.note)}</textarea>
    </div>
    <div class="mini-d-bottom"><span>创建于 ${new Date(t.createdAt).toLocaleDateString('zh-CN')}</span>
      <button class="mini-d-delete" data-act="mini-delete">删除任务</button></div>`;
}

function renderMini() {
  if (!miniMode) return;
  const m = pageMeta();
  $('miniCaption').textContent = miniDetail ? '任务详情' : 'To Do · 本地版';
  $('miniBack').classList.toggle('hidden', !miniDetail);
  $('miniListTitle').textContent = m.title;
  $('miniListSub').textContent = m.sub;
  const all = currentTasks();
  const open = sortTasks(all.filter((t) => !t.completed));
  const done = all.filter((t) => t.completed).sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  const showDone = state.settings.showCompleted && done.length > 0;
  let listHTML = open.map(miniTaskHTML).join('');
  if (showDone) {
    const chev = miniCompletedOpen ? 'down' : 'right';
    listHTML += `<div class="mini-completed">
      <button class="mini-completed-head" data-act="mini-completed-toggle">
        <svg class="ic ic-12"><use href="#i-${chev}"/></svg>
        <span>已完成</span><span class="mini-completed-count">${done.length}</span>
      </button>
      <div class="mini-completed-list${miniCompletedOpen ? ' open' : ''}">${miniCompletedOpen ? done.map(miniTaskHTML).join('') : ''}</div>
    </div>`;
  }
  if (!listHTML) listHTML = '<div class="mini-empty">这里还没有任务<br>在上方输入框添加一项吧</div>';
  $('miniList').innerHTML = listHTML;
  $('miniFoot').innerHTML = `<span>${open.length} 项待办 · ${done.length} 项已完成</span>` +
    `<button class="footer-link mini-eye" data-act="toggle-completed" title="${state.settings.showCompleted ? '隐藏已完成' : '显示已完成'}">${ico('eye', 'ic ic-12')} ${state.settings.showCompleted ? '隐藏已完成' : '显示已完成'}</button>`;
  $('miniDetailInner').innerHTML = miniDetail ? renderMiniDetail() : '';
  $('miniPages').classList.toggle('show-detail', miniDetail);
}

function applyMiniMode() {
  document.body.classList.toggle('mini-mode', miniMode);
  $('appShell').classList.toggle('hidden', miniMode);
  $('miniView').classList.toggle('hidden', !miniMode);
}

function setMiniMode(flag) {
  miniMode = Boolean(flag);
  state.settings.miniMode = miniMode;
  miniDetail = false;
  applyMiniMode();
  API.winMode(miniMode ? 'mini' : 'large');
  persist(); renderAll();
  showToast(miniMode ? '已切换到小面板' : '已切换到大面板');
}

function addMiniTask() {
  const inp = $('miniAddInput');
  const title = inp.value.trim();
  if (!title) { inp.focus(); return; }
  const extra = { title, order: newOrder(), listId: listIdOfView() || defaultListId() };
  if (view === 'upcoming' && !isSearching()) extra.dueDate = today();
  if (view === 'important' && !isSearching()) extra.important = true;
  if (view === 'planned' && !isSearching()) extra.dueDate = today();
  if (miniAddOpts.due) { extra.dueDate = miniAddOpts.due; extra.dueTime = miniAddOpts.dueTime || defDueTime(); }
  // 默认提醒：手动设置了截止日期时，按设置的提前量生成。
  if (!extra.remindAt && extra.dueDate && miniAddOpts.due) extra.remindAt = defaultRemindFor(extra.dueDate, extra.dueTime);
  state.tasks.push(mkTask(title, extra));
  inp.value = '';
  miniAddOpts = { due: null, dueTime: null };
  const btn = $('miniAddDue'); if (btn) btn.classList.remove('on');
  persist(); renderAll();
  $('miniAddInput').focus();
}

/* ============================ 提醒 ============================ */
function checkReminders() {
  const now = Date.now();
  let changed = false;
  for (const t of state.tasks) {
    if (t.completed || !t.remindAt || t.reminded) continue;
    const ts = new Date(t.remindAt).getTime();
    if (Number.isFinite(ts) && ts <= now) {
      t.reminded = true; changed = true;
      try { API.notify('To Do · 任务提醒', t.title); } catch (_) { /* 系统通知不可用时静默 */ }
    }
  }
  if (changed) { persist(); renderTasks(); }
}

/* ============================ 启动 ============================ */
async function boot() {
  const loaded = await API.load();
  state = normalize(loaded) || defaultState();
  addOpts.remindN = state.settings.defaultRemind.n;
  addOpts.remindUnit = state.settings.defaultRemind.unit;
  document.documentElement.dataset.theme = state.settings.theme || 'blue';
  $('appShell').classList.toggle('collapsed', !!state.settings.collapsed);
  if (state.settings.collapsed) $('btnSidebar').title = '展开侧边栏';
  miniMode = !!state.settings.miniMode;
  applyMiniMode();
  bindEvents();
  initCustomControls();
  animateListOnce = true;
  renderAll();
  // 提权检测会起一个同步子进程，放到界面显示之后再探测，避免拖慢冷启动。
  setTimeout(async () => {
    try {
      const info = await API.info();
      const elevated = !!(info && info.elevated);
      if (elevated !== appElevated) { appElevated = elevated; renderAll(); }
    } catch (_) { /* 探测失败按非提权处理 */ }
  }, 1200);
  API.winMode(miniMode ? 'mini' : 'large');
  try { await API.save(stateForSave()); } catch (_) { /* 只读环境下忽略 */ }
  API.isMaximized().then((m) => {
    if (m) { $('maxIcon').innerHTML = '<use href="#i-restore"/>'; $('btnMax').title = '向下还原'; }
  }).catch(() => {});
  API.onTrayTask(async (payload) => {
    if (!payload || !payload.id) return;
    if (payload.view && !isSearching()) view = payload.view;
    selectedId = payload.id; detailEditor = null;
    if (miniMode) miniDetail = true;
    renderAll();
  });
  checkReminders();
  setInterval(checkReminders, 20000);
  try { pushTray(); } catch (_) { /* 忽略 */ }
  // 跨零点时刷新“即将到期 / 今日完成”与托盘
  let lastDay = today();
  setInterval(() => { if (today() !== lastDay) { lastDay = today(); renderAll(); try { pushTray(); } catch (_) {} } }, 60000);
  setTimeout(() => $('addInput').focus(), 120);
}

boot();
