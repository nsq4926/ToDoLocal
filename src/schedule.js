(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else if (typeof window !== 'undefined') {
    window.TodoSchedule = factory();
  } else {
    root.TodoSchedule = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ============================ 常量 ============================ */
  const REPEATS = [
    { id: 'none', label: '不重复' },
    { id: 'daily', label: '每天' },
    { id: 'weekly', label: '每周' },
    { id: 'monthly', label: '每月' },
    { id: 'workdays', label: '工作日' },
    { id: 'yearly', label: '每年' },
    { id: 'custom', label: '自定义' },
  ];

  const RULE_UNITS = ['day', 'week', 'month', 'year'];
  const CUSTOM_UNIT_LABELS = { day: '天', week: '周', month: '月', year: '年' };
  const REMIND_UNIT_MS = { hour: 3600000, day: 86400000, week: 604800000 };

  /* ============================ 基础日期/时间工具 ============================ */
  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function dateStr(d) {
    const dt = d == null ? new Date() : (d instanceof Date ? d : new Date(d));
    if (!dt || !Number.isFinite(dt.getTime())) return '';
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }

  function todayStr(now) {
    if (now == null) return dateStr(new Date());
    if (now instanceof Date) return dateStr(now);
    if (typeof now === 'number') return dateStr(new Date(now));
    if (typeof now === 'string') {
      if (isValidDateStr(now)) return now;
      const t = new Date(now);
      return Number.isFinite(t.getTime()) ? dateStr(t) : '';
    }
    return dateStr(new Date(now));
  }

  /** 严格解析本地日期 YYYY-MM-DD，返回本地时间 00:00 的 Date；非法返回 null。 */
  function parseYMD(str) {
    if (typeof str !== 'string') return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const day = Number(m[3]);
    if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
    const d = new Date(0);
    d.setHours(0, 0, 0, 0);
    d.setFullYear(y, mo - 1, day);
    if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== day) return null;
    return d;
  }

  function isValidDateStr(s) {
    return parseYMD(s) !== null;
  }

  function isValidTimeStr(s) {
    return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  }

  /** 截止时间戳：日期 + 可选时间；无时间按当天 23:59:00（本地时间），无效返回 NaN。 */
  function dueStamp(task) {
    if (!task || typeof task !== 'object' || !task.dueDate) return NaN;
    const d = parseYMD(task.dueDate);
    if (!d) return NaN;
    let h = 23;
    let m = 59;
    if (task.dueTime) {
      if (!isValidTimeStr(task.dueTime)) return NaN;
      const parts = task.dueTime.split(':');
      h = Number(parts[0]);
      m = Number(parts[1]);
    }
    d.setHours(h, m, 0, 0);
    const ts = d.getTime();
    return Number.isFinite(ts) ? ts : NaN;
  }

  /* ============================ 内部日期运算辅助 ============================ */
  function makeLocalDate(y, m, day) {
    // 用本地中午做日期运算，避开夏令时切换落在零点附近的边界情况。
    const d = new Date(0);
    d.setHours(12, 0, 0, 0);
    d.setFullYear(y, m, day);
    return d;
  }

  function daysInMonth(y, m) {
    return makeLocalDate(y, m + 1, 0).getDate();
  }

  function addDays(d, n) {
    return makeLocalDate(d.getFullYear(), d.getMonth(), d.getDate() + n);
  }

  function addMonthsClamped(d, months, anchorDay) {
    const total = d.getFullYear() * 12 + d.getMonth() + months;
    const y = Math.floor(total / 12);
    const m = ((total % 12) + 12) % 12;
    const day = Math.min(anchorDay, daysInMonth(y, m));
    return makeLocalDate(y, m, day);
  }

  function addYearsClamped(d, years, anchorDay) {
    const y = d.getFullYear() + years;
    const m = d.getMonth();
    const day = Math.min(anchorDay, daysInMonth(y, m));
    return makeLocalDate(y, m, day);
  }

  function advanceOnce(d, repeat, rule, anchorDay) {
    if (repeat === 'daily') return addDays(d, 1);
    if (repeat === 'weekly') return addDays(d, 7);
    if (repeat === 'monthly') return addMonthsClamped(d, 1, anchorDay);
    if (repeat === 'yearly') return addYearsClamped(d, 1, anchorDay);
    if (repeat === 'workdays') {
      let x = addDays(d, 1);
      while (x.getDay() === 0 || x.getDay() === 6) x = addDays(x, 1);
      return x;
    }
    if (repeat === 'custom') {
      if (rule.unit === 'week') return addDays(d, rule.interval * 7);
      if (rule.unit === 'month') return addMonthsClamped(d, rule.interval, anchorDay);
      if (rule.unit === 'year') return addYearsClamped(d, rule.interval, anchorDay);
      return addDays(d, rule.interval);
    }
    return d;
  }

  function toFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function parseTimeMs(v) {
    if (v == null || v === '') return NaN;
    if (v instanceof Date) return v.getTime();
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    if (typeof v === 'string') {
      const t = new Date(v).getTime();
      return Number.isFinite(t) ? t : NaN;
    }
    return NaN;
  }

  function toMsOr(v, fallback) {
    if (v == null) return fallback;
    if (v instanceof Date) {
      const t = v.getTime();
      return Number.isFinite(t) ? t : fallback;
    }
    if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
    if (typeof v === 'string') {
      if (isValidDateStr(v)) {
        const d = parseYMD(v);
        d.setHours(23, 59, 59, 999);
        return d.getTime();
      }
      const t = new Date(v).getTime();
      return Number.isFinite(t) ? t : fallback;
    }
    return fallback;
  }

  function msToIso(ms) {
    if (!Number.isFinite(ms)) return null;
    const d = new Date(ms);
    if (!Number.isFinite(d.getTime())) return null;
    return d.toISOString();
  }

  /* ============================ 重复规则 ============================ */
  function normalizeRepeatValue(v) {
    for (let i = 0; i < REPEATS.length; i++) {
      if (REPEATS[i].id === v) return v;
    }
    return 'none';
  }

  function normalizeRepeatRule(rule) {
    const src = rule && typeof rule === 'object' ? rule : {};
    let interval = Number(src.interval);
    if (!Number.isFinite(interval)) interval = 1;
    interval = Math.floor(interval);
    if (interval < 1) interval = 1;
    if (interval > 999) interval = 999;
    const unit = RULE_UNITS.indexOf(src.unit) >= 0 ? src.unit : 'day';
    return { interval: interval, unit: unit };
  }

  function repeatLabel(repeat, rule) {
    const id = normalizeRepeatValue(repeat);
    if (id === 'custom') {
      const r = normalizeRepeatRule(rule);
      return `每 ${r.interval} ${CUSTOM_UNIT_LABELS[r.unit]}`;
    }
    for (let i = 0; i < REPEATS.length; i++) {
      if (REPEATS[i].id === id) return REPEATS[i].label;
    }
    return '不重复';
  }

  function anchorDayOf(task, due) {
    const raw = task && task.repeatAnchorDay;
    let n = NaN;
    if (typeof raw === 'number') n = raw;
    else if (typeof raw === 'string' && raw.trim() !== '') n = Number(raw);
    if (Number.isInteger(n) && n >= 1 && n <= 31) return n;
    return due.getDate();
  }

  /**
   * 计算下一次重复的截止日期。
   * - 无有效 dueDate 的重复任务下一期仍无截止（修 D7）。
   * - 保留 dueTime（修 D2）。
   * - 月/年重复按 repeatAnchorDay 钳制，下一期继续携带锚点日，避免月末二次漂移（修 D1）。
   * - 若算出的截止时间戳 <= completedAt，则继续按同一规则推进，避免新任务出生即逾期（修 D3）。
   */
  function nextDue(task, completedAt) {
    const rule = normalizeRepeatRule(task && task.repeatRule);
    const due = parseYMD(task && task.dueDate);
    if (!due) {
      return { dueDate: null, dueTime: null, repeatAnchorDay: null, repeatRule: rule };
    }

    const repeat = normalizeRepeatValue(task && task.repeat);
    const anchorDay = anchorDayOf(task, due);
    const dueTime = (task && task.dueTime) || null;

    if (repeat === 'none') {
      return { dueDate: task.dueDate, dueTime: dueTime, repeatAnchorDay: anchorDay, repeatRule: rule };
    }

    const completedMs = toMsOr(completedAt, Date.now());
    let current = due;
    let resultDate = task.dueDate;

    for (let i = 0; i < 10000; i++) {
      const next = advanceOnce(current, repeat, rule, anchorDay);
      if (!next || !Number.isFinite(next.getTime())) break;
      current = next;
      resultDate = dateStr(current);
      const stamp = dueStamp({ dueDate: resultDate, dueTime: dueTime });
      if (!(stamp <= completedMs)) break;
    }

    return {
      dueDate: resultDate,
      dueTime: dueTime,
      repeatAnchorDay: anchorDay,
      repeatRule: rule,
    };
  }

  /* ============================ 提醒 ============================ */
  /** 迁移旧数据：由 dueStamp 与 remindAt 反推相对截止的提前分钟数；无效返回 null。 */
  function deriveRemindOffset(task) {
    if (!task || typeof task !== 'object') return null;
    const due = dueStamp(task);
    if (!Number.isFinite(due)) return null;
    const remindMs = parseTimeMs(task.remindAt);
    if (!Number.isFinite(remindMs)) return null;
    return Math.max(0, Math.round((due - remindMs) / 60000));
  }

  /** 新模型优先用 remindOffsetMin；否则读旧字段 remindAt。返回毫秒或 null。 */
  function computeRemindAt(task) {
    if (!task || typeof task !== 'object') return null;
    const offset = task.remindOffsetMin;
    if (toFiniteNumber(offset) && offset >= 0) {
      const due = dueStamp(task);
      if (Number.isFinite(due)) return due - offset * 60000;
    }
    const legacy = parseTimeMs(task.remindAt);
    return Number.isFinite(legacy) ? legacy : null;
  }

  /** 由「截止日期/时间 + 提前分钟数」生成 ISO 提醒时间；无效返回 null。 */
  function remindAtFromOffset(dueDate, dueTime, offsetMin) {
    if (!toFiniteNumber(offsetMin) || offsetMin < 0) return null;
    const due = dueStamp({ dueDate: dueDate, dueTime: dueTime });
    if (!Number.isFinite(due)) return null;
    return msToIso(due - offsetMin * 60000);
  }

  /**
   * 默认提醒（截止前 N 小时/天/周）；若算出的时间已过去，退回截止前 1 小时；
   * 若仍在过去则返回 null。永不生成过去时刻。
   */
  function defaultRemindFor(dueDate, dueTime, defaultRemind, now) {
    const due = dueStamp({ dueDate: dueDate, dueTime: dueTime });
    if (!Number.isFinite(due)) return null;
    const cfg = defaultRemind && typeof defaultRemind === 'object' ? defaultRemind : {};
    let n = Number(cfg.n);
    if (!Number.isFinite(n) || n < 0) n = 1;
    const unit = Object.prototype.hasOwnProperty.call(REMIND_UNIT_MS, cfg.unit) ? cfg.unit : 'day';
    const nowMs = toMsOr(now, Date.now());
    let remindMs = due - n * REMIND_UNIT_MS[unit];
    if (remindMs <= nowMs) remindMs = due - 3600000;
    if (remindMs <= nowMs) return null;
    return msToIso(remindMs);
  }

  /**
   * 安全生成提醒：baseMs - offsetMin 分钟，若 <= now（已过去）返回 null，否则返回 ISO。
   * 供重复任务生成下一期、改截止日期时使用（修 D4）。
   */
  function safeRemindAt(baseMs, offsetMin, now) {
    if (!toFiniteNumber(baseMs) || !toFiniteNumber(offsetMin) || offsetMin < 0) return null;
    const nowMs = toMsOr(now, Date.now());
    const remindMs = baseMs - offsetMin * 60000;
    if (!Number.isFinite(remindMs) || remindMs <= nowMs) return null;
    return msToIso(remindMs);
  }

  return {
    pad2: pad2,
    dateStr: dateStr,
    todayStr: todayStr,
    parseYMD: parseYMD,
    isValidDateStr: isValidDateStr,
    isValidTimeStr: isValidTimeStr,
    dueStamp: dueStamp,
    REPEATS: REPEATS,
    normalizeRepeatValue: normalizeRepeatValue,
    normalizeRepeatRule: normalizeRepeatRule,
    repeatLabel: repeatLabel,
    nextDue: nextDue,
    deriveRemindOffset: deriveRemindOffset,
    computeRemindAt: computeRemindAt,
    defaultRemindFor: defaultRemindFor,
    remindAtFromOffset: remindAtFromOffset,
    safeRemindAt: safeRemindAt,
  };
});
