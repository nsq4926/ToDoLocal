'use strict';
/* 快速添加中文离线解析器（纯函数、零依赖、不联网）
 *
 * 浏览器 classic script：window.TodoQuickParse
 * Node：module.exports
 *
 * API:
 *   parseQuickAdd(text, lists, now, options) -> {
 *     raw, title, dueDate, dueTime, remindOffsetMin, remindAt,
 *     important, listId, listName, repeat, chips
 *   }
 *
 * 识别规则摘要（与 原型/功能改进方案.md 2.1 一致）：
 *   - 日期 / 时间 / 提醒 / 重复 / 重要 / 列表片段只在标题开头或结尾出现时识别；
 *     中文可不带空格。解析后标题为空则放弃所有识别，按原文返回。
 *   - 过去的日期（昨天、前天、上周X、已过去的月日/斜杠日期）不识别。
 *   - `12.31` 这类点分日期仅在最尾部且为合法未来日期时识别，`v1.2` 不会被误判。
 *   - 只写时间不写日期 = 今天；该时刻已过则顺延到明天，芯片文案注明顺延。
 *   - 不写提醒则 remindOffsetMin / remindAt 均为 null。
 *   - `options.disabled = ['due'|'remind'|'repeat'|'important'|'list']`
 *     中的类别不参与识别，原文保留在标题里。
 *
 * chips 元素：{ kind, label, value }
 *   kind: 'due' | 'remind' | 'repeat' | 'important' | 'list'
 *   value: due -> { dueDate, dueTime }；remind -> { remindOffsetMin, remindAt }；
 *          repeat -> 'daily' 等；important -> true；list -> { id, name }
 */

(function (root) {
  var DAY_MS = 86400000;

  var REPEAT_VALUES = {
    '每天': 'daily',
    '每日': 'daily',
    '每周': 'weekly',
    '每星期': 'weekly',
    '每月': 'monthly',
    '每年': 'yearly',
    '工作日': 'workdays'
  };

  var REPEAT_LABELS = {
    daily: '每天',
    weekly: '每周',
    monthly: '每月',
    workdays: '工作日',
    yearly: '每年'
  };

  var WEEKDAY_VALUES = {
    '一': 1,
    '二': 2,
    '三': 3,
    '四': 4,
    '五': 5,
    '六': 6,
    '日': 0,
    '天': 0
  };

  /* ============================ 基础工具 ============================ */

  function isValidDate(d) {
    return d instanceof Date && !isNaN(d.getTime());
  }

  function normalizeNow(now) {
    var d;
    if (now instanceof Date) d = new Date(now.getTime());
    else if (now === undefined || now === null) d = new Date();
    else d = new Date(now);
    if (!isValidDate(d)) d = new Date();
    return d;
  }

  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function addDays(d, n) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function formatDate(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function formatTime(h, m) {
    return pad2(h) + ':' + pad2(m);
  }

  function daysInMonth(year, monthZeroBased) {
    return new Date(year, monthZeroBased + 1, 0).getDate();
  }

  function dayNumber(d) {
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
  }

  function dayDiff(from, to) {
    return dayNumber(to) - dayNumber(from);
  }

  function parseMonthDay(year, month, day, today) {
    if (!(month >= 1 && month <= 12)) return null;
    if (!(day >= 1 && day <= daysInMonth(year, month - 1))) return null;
    var d = new Date(year, month - 1, day);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
    // 已过去的月日不识别（不滚动到下一年）
    if (dayDiff(today, d) < 0) return null;
    return d;
  }

  function dateBoundaryBefore(str, idx) {
    if (idx <= 0) return true;
    return !/[0-9A-Za-z._\/-]/.test(str.charAt(idx - 1));
  }

  function timeBoundaryBefore(str, idx) {
    if (idx <= 0) return true;
    return !/[0-9A-Za-z:._\/-]/.test(str.charAt(idx - 1));
  }

  function timeBoundaryAfter(str, idx) {
    if (idx >= str.length) return true;
    return !/[0-9A-Za-z:]/.test(str.charAt(idx));
  }

  function trimStartSeparators(s) {
    return s.replace(/^[\s,，、;；。]+/, '');
  }

  function trimEndSeparators(s) {
    return s.replace(/[\s,，、;；。]+$/, '');
  }

  /* ============================ 日期片段 ============================ */

  /**
   * 在字符串开头或结尾匹配一个日期片段。
   * 返回 { len, date, token } 或 null。
   * 形状命中但非法/已过去时直接返回 null，不再尝试更短的模式。
   */
  function matchDateToken(str, side, ctx) {
    if (!str) return null;
    var isStart = side === 'start';

    function rx(source) {
      return new RegExp(isStart ? '^(?:' + source + ')' : '(?:' + source + ')$');
    }

    function finish(m, date, checkSlashAfter) {
      if (!date) return null;
      var len = m[0].length;
      if (len <= 0) return null;
      if (isStart) {
        if (str.length > len && str.charAt(len) === '的') return null;
        if (checkSlashAfter) {
          if (len < str.length && /[0-9A-Za-z.\/_-]/.test(str.charAt(len))) return null;
        }
      } else {
        var idx = str.length - len;
        // 形如 112月31日 / 2026/12/31 / v1.2 的粘连写法不识别
        if (!dateBoundaryBefore(str, idx)) return null;
        if (idx > 0 && str.charAt(idx - 1) === '的') return null;
      }
      return { len: len, date: date, token: m[0] };
    }

    var m;

    // 今天 / 明天 / 后天 / 大后天
    m = rx('大后天|后天|明天|今天').exec(str);
    if (m) {
      var offsets = { '今天': 0, '明天': 1, '后天': 2, '大后天': 3 };
      return finish(m, addDays(ctx.today, offsets[m[0]]), false);
    }

    // 本周X / 这周X / 下周X / 上周X（上周为过去，不识别）
    m = rx('(本周|这周|下周|上周)\\s*([一二三四五六日天])').exec(str);
    if (m) {
      var which = m[1];
      if (which === '上周') return null;
      var wd = WEEKDAY_VALUES[m[2]];
      var targetMon = wd === 0 ? 7 : wd;
      var todayMon = ctx.dow === 0 ? 7 : ctx.dow;
      var diff = which === '下周' ? (targetMon - todayMon + 7) : (targetMon - todayMon);
      if (diff < 0) return null; // 本周已过去的那天
      return finish(m, addDays(ctx.today, diff), false);
    }

    // 周一…周日 / 星期一…星期日 / 周天 / 星期天
    m = rx('(?:星期|周)\\s*([一二三四五六日天])').exec(str);
    if (m) {
      var wd2 = WEEKDAY_VALUES[m[1]];
      var target2 = wd2 === 0 ? 7 : wd2;
      var today2 = ctx.dow === 0 ? 7 : ctx.dow;
      // 当天恰好是周X时为当天，否则取未来最近的一天
      var d2 = (target2 - today2 + 7) % 7;
      return finish(m, addDays(ctx.today, d2), false);
    }

    // 月底 / 本月底 / 这个月底
    m = rx('(?:本|这个)?月底').exec(str);
    if (m) {
      var endOfMonth = new Date(ctx.year, ctx.month + 1, 0);
      return finish(m, endOfMonth, false);
    }

    // 12月31日 / 12月31号
    m = rx('(\\d{1,2})\\s*月\\s*(\\d{1,2})\\s*[日号]').exec(str);
    if (m) {
      var md = parseMonthDay(ctx.year, parseInt(m[1], 10), parseInt(m[2], 10), ctx.today);
      if (!md) return null;
      return finish(m, md, false);
    }

    // 3天后 / 2周后 / 2星期后
    m = rx('(\\d+)\\s*(天|日|周|星期)\\s*后').exec(str);
    if (m) {
      var n = parseInt(m[1], 10);
      if (!(n >= 1 && n <= 3650)) return null;
      var unit = m[2];
      var add = (unit === '周' || unit === '星期') ? n * 7 : n;
      return finish(m, addDays(ctx.today, add), false);
    }

    // 12/31（首尾均可）
    m = rx('(\\d{1,2})\\/(\\d{1,2})').exec(str);
    if (m) {
      var sd = parseMonthDay(ctx.year, parseInt(m[1], 10), parseInt(m[2], 10), ctx.today);
      if (!sd) return null;
      return finish(m, sd, true);
    }

    // 12.31（仅尾部；v1.2 因前置字母被边界检查拒绝）
    if (!isStart) {
      m = rx('(\\d{1,2})\\.(\\d{1,2})').exec(str);
      if (m) {
        var dd = parseMonthDay(ctx.year, parseInt(m[1], 10), parseInt(m[2], 10), ctx.today);
        if (!dd) return null;
        return finish(m, dd, false);
      }
    }

    return null;
  }

  /* ============================ 时间片段 ============================ */

  function applyPeriod(hour, period) {
    if (!period) return hour;
    if (period === '下午' || period === '傍晚') {
      return (hour >= 1 && hour <= 11) ? hour + 12 : hour;
    }
    if (period === '晚上') {
      if (hour >= 1 && hour <= 11) return hour + 12;
      if (hour === 12) return 0;
      return hour;
    }
    if (period === '中午') {
      if (hour >= 1 && hour <= 5) return hour + 12;
      return hour;
    }
    if (period === '凌晨') {
      return hour === 12 ? 0 : hour;
    }
    // 早上 / 上午保持原值
    return hour;
  }

  /**
   * 在字符串开头或结尾匹配一个时间片段。
   * 返回 { len, hour, minute } 或 null。
   */
  function matchTimeToken(str, side) {
    if (!str) return null;
    var isStart = side === 'start';

    function rx(source, flags) {
      return new RegExp(isStart ? '^(?:' + source + ')' : '(?:' + source + ')$', flags || '');
    }

    function finish(m, hour, minute) {
      if (m[0].length <= 0) return null;
      var len = m[0].length;
      if (isStart) {
        if (str.length > len && str.charAt(len) === '的') return null;
        if (!timeBoundaryAfter(str, len)) return null;
      } else {
        var idx = str.length - len;
        if (idx > 0 && str.charAt(idx - 1) === '的') return null;
        if (!timeBoundaryBefore(str, idx)) return null;
      }
      return { len: len, hour: hour, minute: minute };
    }

    var PERIOD = '(凌晨|早上|上午|中午|下午|傍晚|晚上)';
    var m;

    // 下午3:30 / 中午12:00
    m = rx(PERIOD + '\\s*(\\d{1,2})\\s*:\\s*(\\d{2})').exec(str);
    if (m) {
      var ph = applyPeriod(parseInt(m[2], 10), m[1]);
      var pm = parseInt(m[3], 10);
      if (!(ph >= 0 && ph <= 23 && pm >= 0 && pm <= 59)) return null;
      return finish(m, ph, pm);
    }

    // 下午3点 / 下午3点半 / 下午3点30 / 晚上8点
    // 点与分钟之间不允许空白，避免把「10点 9点提醒」吞成 10:09
    m = rx(PERIOD + '\\s*(\\d{1,2})\\s*点(?:(\\d{1,2})\\s*分?|(半)|(整))?').exec(str);
    if (m) {
      var h1 = applyPeriod(parseInt(m[2], 10), m[1]);
      var min1 = 0;
      if (m[3] !== undefined) min1 = parseInt(m[3], 10);
      else if (m[4] !== undefined) min1 = 30;
      if (!(h1 >= 0 && h1 <= 23 && min1 >= 0 && min1 <= 59)) return null;
      return finish(m, h1, min1);
    }

    // 3pm / 3:30pm / 12am / 12pm
    m = rx('(\\d{1,2})(?:\\s*:\\s*(\\d{2}))?\\s*(am|pm)(?![A-Za-z])', 'i').exec(str);
    if (m) {
      var rawH = parseInt(m[1], 10);
      var amp = parseInt(m[2] === undefined ? '0' : m[2], 10);
      var suffix = m[3].toLowerCase();
      if (!(rawH >= 1 && rawH <= 12 && amp >= 0 && amp <= 59)) return null;
      var h2;
      if (suffix === 'am') h2 = rawH === 12 ? 0 : rawH;
      else h2 = rawH === 12 ? 12 : rawH + 12;
      return finish(m, h2, amp);
    }

    // 15:00 / 9:30
    m = rx('(\\d{1,2})\\s*:\\s*(\\d{2})').exec(str);
    if (m) {
      var h3 = parseInt(m[1], 10);
      var min3 = parseInt(m[2], 10);
      if (!(h3 >= 0 && h3 <= 23 && min3 >= 0 && min3 <= 59)) return null;
      return finish(m, h3, min3);
    }

    // 15点 / 15点30 / 15点半 / 15点整
    m = rx('(\\d{1,2})\\s*点(?:(\\d{1,2})\\s*分?|(半)|(整))?').exec(str);
    if (m) {
      var h4 = parseInt(m[1], 10);
      var min4 = 0;
      if (m[2] !== undefined) min4 = parseInt(m[2], 10);
      else if (m[3] !== undefined) min4 = 30;
      if (!(h4 >= 0 && h4 <= 23 && min4 >= 0 && min4 <= 59)) return null;
      return finish(m, h4, min4);
    }

    return null;
  }

  /* ============================ 提醒片段 ============================ */

  function unitToMinutes(unit) {
    if (unit === '分钟' || unit === '分') return 1;
    if (unit === '小时' || unit === '时') return 60;
    if (unit === '天' || unit === '日') return 1440;
    if (unit === '周' || unit === '星期') return 10080;
    return 0;
  }

  function formatOffsetLabel(minutes) {
    if (minutes > 0 && minutes % 10080 === 0) return (minutes / 10080) + '周';
    if (minutes > 0 && minutes % 1440 === 0) return (minutes / 1440) + '天';
    if (minutes > 0 && minutes % 60 === 0) return (minutes / 60) + '小时';
    if (minutes > 60) {
      var h = Math.floor(minutes / 60);
      var m = minutes % 60;
      return h + '小时' + m + '分钟';
    }
    return minutes + '分钟';
  }

  /** 提前30分钟提醒 / 提前1小时提醒 / 提前2天提醒 / 提前1周提醒 */
  function matchRelativeReminder(str, side) {
    var core = '提前\\s*(\\d+)\\s*(分钟|分|小时|时|天|日|周|星期)\\s*提醒';
    var re = new RegExp(side === 'start' ? '^' + core : core + '$');
    var m = re.exec(str);
    if (!m) return null;
    var len = m[0].length;
    if (side === 'start') {
      if (str.length > len && str.charAt(len) === '的') return null;
    } else {
      var idx = str.length - len;
      if (idx > 0 && /[0-9A-Za-z]/.test(str.charAt(idx - 1))) return null;
    }
    var n = parseInt(m[1], 10);
    var per = unitToMinutes(m[2]);
    if (!(n >= 0 && n <= 1000000) || !per) return null;
    return { type: 'offset', offsetMin: n * per, len: len, raw: m[0], side: side };
  }

  /** 9点提醒 / 下午3点提醒 / 明天9点提醒（绝对时刻提醒） */
  function matchAbsoluteReminder(str, side, ctx) {
    if (side === 'start') {
      // 先尝试日期 + 时间 + 提醒
      var dm = matchDateToken(str, 'start', ctx);
      if (dm) {
        var pos = dm.len;
        while (pos < str.length && /\s/.test(str.charAt(pos))) pos++;
        var tm = matchTimeToken(str.slice(pos), 'start');
        if (tm) {
          var p2 = pos + tm.len;
          while (p2 < str.length && /\s/.test(str.charAt(p2))) p2++;
          if (str.slice(p2, p2 + 2) === '提醒') {
            return { type: 'absolute', date: dm.date, time: { hour: tm.hour, minute: tm.minute }, len: p2 + 2 };
          }
        }
        // 日期本身不是提醒；让后续的日期/时间规则处理
        return null;
      }
      var tm2 = matchTimeToken(str, 'start');
      if (!tm2) return null;
      var p = tm2.len;
      while (p < str.length && /\s/.test(str.charAt(p))) p++;
      if (str.slice(p, p + 2) === '提醒') {
        return { type: 'absolute', date: null, time: { hour: tm2.hour, minute: tm2.minute }, len: p + 2 };
      }
      return null;
    }

    // 尾部：……<日期?><时间>提醒
    var remindRe = /提醒\s*$/;
    var rm = remindRe.exec(str);
    if (!rm) return null;
    var head = str.slice(0, rm.index).replace(/\s+$/, '');
    if (!head) return null;
    var tmEnd = matchTimeToken(head, 'end');
    if (!tmEnd) return null;
    var timeStart = head.length - tmEnd.len;
    var beforeTime = head.slice(0, timeStart);
    var beforeTrim = beforeTime.replace(/\s+$/, '');
    var dateMatch = beforeTrim ? matchDateToken(beforeTrim, 'end', ctx) : null;

    if (dateMatch) {
      var dateStart = beforeTrim.length - dateMatch.len;
      if (dateStart > 0 && !dateBoundaryBefore(str, dateStart)) return null;
      if (dateStart > 0 && str.charAt(dateStart - 1) === '的') return null;
      return {
        type: 'absolute',
        date: dateMatch.date,
        time: { hour: tmEnd.hour, minute: tmEnd.minute },
        len: str.length - dateStart
      };
    }

    // 尾部是过去日期/不完整日期（昨天、上周X、已过去的月日等）时，不把后面的时间误识别成提醒
    if (looksLikeDateSuffix(beforeTrim)) return null;

    if (timeStart > 0 && !timeBoundaryBefore(str, timeStart)) return null;
    if (timeStart > 0 && str.charAt(timeStart - 1) === '的') return null;
    return {
      type: 'absolute',
      date: null,
      time: { hour: tmEnd.hour, minute: tmEnd.minute },
      len: str.length - timeStart
    };
  }

  function looksLikeDateSuffix(s) {
    if (!s) return false;
    return /(?:昨天|前天|上周[一二三四五六日天]?|上个?月|去年|今天|明天|后天|大后天|(?:本周|这周|下周|上周)\s*[一二三四五六日天]|(?:星期|周)\s*[一二三四五六日天]|月底|本月底|\d{1,2}\s*月\s*\d{1,2}\s*[日号]|\d+\s*(?:天|日|周|星期)\s*后|\d{1,2}\/\d{1,2}|\d{1,2}\.\d{1,2})$/.test(s);
  }

  function matchReminder(str, side, ctx) {
    var r = matchRelativeReminder(str, side);
    if (!r) r = matchAbsoluteReminder(str, side, ctx);
    return r;
  }

  /* ============================ 重复片段 ============================ */

  function matchRepeat(str, side) {
    var core = '[~～]\\s*(每天|每日|每周|每星期|每月|每年|工作日)';
    var re = new RegExp(side === 'start' ? '^' + core : core + '$');
    var m = re.exec(str);
    if (!m) return null;
    var len = m[0].length;
    if (side === 'start') {
      if (str.length > len && str.charAt(len) === '的') return null;
    } else {
      var idx = str.length - len;
      if (idx > 0 && /[0-9A-Za-z]/.test(str.charAt(idx - 1))) return null;
    }
    var value = REPEAT_VALUES[m[1]];
    if (!value) return null;
    return { len: len, value: value, token: m[1] };
  }

  /* ============================ 重要片段 ============================ */

  function matchImportant(str, side) {
    var isStart = side === 'start';
    var reLong = new RegExp(isStart ? '^[!！]\\s*重要' : '[!！]\\s*重要$');
    var m = reLong.exec(str);
    if (m) {
      var lenLong = m[0].length;
      if (!(isStart && str.length > lenLong && str.charAt(lenLong) === '的')) {
        return { len: lenLong, token: m[0] };
      }
    }
    var reShort = new RegExp(isStart ? '^[!！]' : '[!！]$');
    m = reShort.exec(str);
    if (!m) return null;
    var lenShort = m[0].length;
    if (isStart && str.length > lenShort && str.charAt(lenShort) === '的') return null;
    return { len: lenShort, token: m[0] };
  }

  /* ============================ 列表片段 ============================ */

  function matchList(str, side, ctx) {
    var tokenRe = side === 'start'
      ? /^#([^\s#，,。；;、!！~～]+)/
      : /#([^\s#，,。；;、!！~～]+)$/;
    var m = tokenRe.exec(str);
    if (!m) return null;
    var len = m[0].length;
    if (side === 'start') {
      if (str.length > len && str.charAt(len) === '的') return null;
    } else {
      var idx = str.length - len;
      if (idx > 0 && /[0-9A-Za-z]/.test(str.charAt(idx - 1))) return null;
    }
    var query = m[1];
    if (!query) return null;
    var q = query.toLowerCase();
    var matches = [];
    for (var i = 0; i < ctx.lists.length; i++) {
      var item = ctx.lists[i];
      if (!item || typeof item.name !== 'string' || !item.name) continue;
      if (item.name.toLowerCase().indexOf(q) === 0) matches.push(item);
    }
    if (matches.length !== 1) return null;
    return {
      len: len,
      query: query,
      id: matches[0].id,
      name: matches[0].name
    };
  }

  /* ============================ 边界匹配 ============================ */

  function matchStart(s, ctx) {
    var r;

    r = matchReminder(s, 'start', ctx);
    if (r) {
      if (ctx.disabled.has('remind') || ctx.state.remind) return { blocked: true, len: r.len, fragment: r };
      return { len: r.len, kind: 'remind', fragment: r };
    }

    r = matchRepeat(s, 'start');
    if (r) {
      if (ctx.disabled.has('repeat')) return { blocked: true, len: r.len, fragment: r };
      if (ctx.state.repeat) return null;
      return { len: r.len, kind: 'repeat', fragment: r };
    }

    r = matchImportant(s, 'start');
    if (r) {
      if (ctx.disabled.has('important')) return { blocked: true, len: r.len, fragment: r };
      return { len: r.len, kind: 'important', fragment: r };
    }

    r = matchList(s, 'start', ctx);
    if (r) {
      if (ctx.disabled.has('list')) return { blocked: true, len: r.len, fragment: r };
      if (ctx.state.list) return null;
      return { len: r.len, kind: 'list', fragment: r };
    }

    if (!ctx.state.dueDateExplicit) {
      r = matchDateToken(s, 'start', ctx);
      if (r) {
        if (ctx.disabled.has('due')) return { blocked: true, len: r.len, fragment: r };
        return { len: r.len, kind: 'due-date', fragment: r };
      }
    }

    if (!ctx.state.dueTime) {
      r = matchTimeToken(s, 'start');
      if (r) {
        if (ctx.disabled.has('due')) return { blocked: true, len: r.len, fragment: r };
        return { len: r.len, kind: 'due-time', fragment: r };
      }
    }

    return null;
  }

  function matchEnd(s, ctx) {
    var r;

    r = matchReminder(s, 'end', ctx);
    if (r) {
      if (ctx.disabled.has('remind') || ctx.state.remind) return { blocked: true, len: r.len, fragment: r };
      return { len: r.len, kind: 'remind', fragment: r };
    }

    r = matchRepeat(s, 'end');
    if (r) {
      if (ctx.disabled.has('repeat')) return { blocked: true, len: r.len, fragment: r };
      if (ctx.state.repeat) return null;
      return { len: r.len, kind: 'repeat', fragment: r };
    }

    r = matchImportant(s, 'end');
    if (r) {
      if (ctx.disabled.has('important')) return { blocked: true, len: r.len, fragment: r };
      return { len: r.len, kind: 'important', fragment: r };
    }

    r = matchList(s, 'end', ctx);
    if (r) {
      if (ctx.disabled.has('list')) return { blocked: true, len: r.len, fragment: r };
      if (ctx.state.list) return null;
      return { len: r.len, kind: 'list', fragment: r };
    }

    if (!ctx.state.dueDateExplicit) {
      r = matchDateToken(s, 'end', ctx);
      if (r) {
        if (ctx.disabled.has('due')) return { blocked: true, len: r.len, fragment: r };
        return { len: r.len, kind: 'due-date', fragment: r };
      }
    }

    if (!ctx.state.dueTime) {
      r = matchTimeToken(s, 'end');
      if (r) {
        if (ctx.disabled.has('due')) return { blocked: true, len: r.len, fragment: r };
        return { len: r.len, kind: 'due-time', fragment: r };
      }
    }

    return null;
  }

  /* ============================ 结果装配 ============================ */

  function applyFragment(res, state) {
    var f = res.fragment;
    switch (res.kind) {
      case 'due-date':
        state.dueDateExplicit = f.date;
        break;
      case 'due-time':
        state.dueTime = { hour: f.hour, minute: f.minute };
        break;
      case 'remind':
        state.remind = f;
        break;
      case 'repeat':
        state.repeat = f.value;
        break;
      case 'important':
        state.important = true;
        break;
      case 'list':
        state.list = { id: f.id, name: f.name };
        break;
      default:
        break;
    }
  }

  function relativeDateLabel(d, today) {
    var diff = dayDiff(today, d);
    if (diff === 0) return '今天';
    if (diff === 1) return '明天';
    if (diff === 2) return '后天';
    if (diff === 3) return '大后天';
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function emptyResult(raw) {
    return {
      raw: raw,
      title: raw,
      dueDate: null,
      dueTime: null,
      remindOffsetMin: null,
      remindAt: null,
      important: false,
      listId: null,
      listName: null,
      repeat: 'none',
      chips: []
    };
  }

  /* ============================ 主入口 ============================ */

  /**
   * 解析一句话快速添加。
   * @param {string} text 用户输入原文
   * @param {Array<{id:*, name:string}>} lists 列表
   * @param {Date|number} [now] 基准时间，默认当前时间
   * @param {{disabled?: string[]}} [options] 被禁用的识别类别
   * @returns {object}
   */
  function parseQuickAdd(text, lists, now, options) {
    var raw = typeof text === 'string' ? text : (text === null || text === undefined ? '' : String(text));

    var nowDate = normalizeNow(now);
    var today = startOfDay(nowDate);
    var ctx = {
      now: nowDate,
      today: today,
      year: today.getFullYear(),
      month: today.getMonth(),
      dow: today.getDay(),
      lists: Array.isArray(lists) ? lists : [],
      disabled: new Set(Array.isArray(options && options.disabled) ? options.disabled : []),
      state: {
        dueDateExplicit: null,
        dueTime: null,
        remind: null,
        repeat: null,
        important: false,
        list: null
      }
    };

    var s = raw.trim();
    var prefixKept = '';
    var suffixKept = '';
    var guard = 0;

    function peelStart(str, len) {
      var rest = str.slice(len);
      var sep = (rest.match(/^[\s,，、;；。]+/) || [''])[0];
      return { rest: trimStartSeparators(rest), piece: str.slice(0, len) + sep };
    }
    function peelEnd(str, len) {
      var idx = str.length - len;
      var before = str.slice(0, idx);
      var sepm = before.match(/[\s,，、;；。]+$/);
      var sep = sepm ? sepm[0] : '';
      return { rest: trimEndSeparators(before), piece: sep + str.slice(idx) };
    }
    function bareHashAtStart(str) {
      var m = /^#[^\s#，,。；;、!！~～]*/.exec(str);
      return m && m[0].length ? m[0].length : 0;
    }
    function bareHashAtEnd(str) {
      var m = /(^|[\s,，、;；。])#[^\s#，,。；;、!！~～]*$/.exec(str);
      if (!m) return 0;
      return m[0].length - m[1].length;
    }

    while (s && guard++ < 128) {
      var startRes = matchStart(s, ctx);
      if (startRes) {
        var sp = peelStart(s, startRes.len);
        if (startRes.blocked) {
          prefixKept += sp.piece;
          s = sp.rest;
        } else {
          applyFragment(startRes, ctx.state);
          s = sp.rest;
        }
        continue;
      }
      var bareStart = bareHashAtStart(s);
      if (bareStart) {
        var bs = peelStart(s, bareStart);
        prefixKept += bs.piece;
        s = bs.rest;
        continue;
      }

      var endRes = matchEnd(s, ctx);
      if (endRes) {
        var ep = peelEnd(s, endRes.len);
        if (endRes.blocked) {
          suffixKept = ep.piece + suffixKept;
          s = ep.rest;
        } else {
          applyFragment(endRes, ctx.state);
          s = ep.rest;
        }
        continue;
      }
      var bareEnd = bareHashAtEnd(s);
      if (bareEnd) {
        var be = peelEnd(s, bareEnd);
        suffixKept = be.piece + suffixKept;
        s = be.rest;
        continue;
      }

      break;
    }

    if (!s.replace(/\s+/g, ' ').trim()) return emptyResult(raw);

    var state = ctx.state;
    // 相对提醒必须有截止日期；没有截止时放弃该提醒并把原文还给标题。
    if (state.remind && state.remind.type === 'offset' && !state.dueDateExplicit && !state.dueTime) {
      var keptRem = state.remind.raw || '';
      if (state.remind.side === 'start') prefixKept += keptRem + ' ';
      else suffixKept = ' ' + keptRem + suffixKept;
      state.remind = null;
    }

    var title = (prefixKept + s + suffixKept).replace(/\s+/g, ' ').trim();
    if (!title) return emptyResult(raw);

    // ---- 计算截止日期/时间 ----
    var dueDateObj = null;
    var dueDate = null;
    var dueTime = null;
    var dueRolled = false;

    if (state.dueDateExplicit) {
      dueDateObj = state.dueDateExplicit;
      dueDate = formatDate(dueDateObj);
      if (state.dueTime) dueTime = formatTime(state.dueTime.hour, state.dueTime.minute);
    } else if (state.dueTime) {
      dueTime = formatTime(state.dueTime.hour, state.dueTime.minute);
      var candidateDue = new Date(
        today.getFullYear(), today.getMonth(), today.getDate(),
        state.dueTime.hour, state.dueTime.minute, 0, 0
      );
      if (candidateDue.getTime() < nowDate.getTime()) {
        dueDateObj = addDays(today, 1);
        dueRolled = true;
      } else {
        dueDateObj = today;
      }
      dueDate = formatDate(dueDateObj);
    }

    // ---- 计算提醒 ----
    var remindOffsetMin = null;
    var remindAt = null;
    var remindDateObj = null;
    var remindRolled = false;

    if (state.remind) {
      if (state.remind.type === 'offset') {
        remindOffsetMin = state.remind.offsetMin;
        if (dueDateObj) {
          var baseH = state.dueTime ? state.dueTime.hour : 23;
          var baseM = state.dueTime ? state.dueTime.minute : 59;
          var base = new Date(
            dueDateObj.getFullYear(), dueDateObj.getMonth(), dueDateObj.getDate(),
            baseH, baseM, 0, 0
          );
          remindAt = new Date(base.getTime() - remindOffsetMin * 60000).toISOString();
        }
      } else {
        var rTime = state.remind.time;
        var baseDay;
        if (state.remind.date) baseDay = state.remind.date;
        else if (dueDateObj) baseDay = dueDateObj;
        else baseDay = today;

        var candidateRemind = new Date(
          baseDay.getFullYear(), baseDay.getMonth(), baseDay.getDate(),
          rTime.hour, rTime.minute, 0, 0
        );
        if (candidateRemind.getTime() > nowDate.getTime()) {
          remindDateObj = candidateRemind;
        } else {
          remindDateObj = new Date(
            today.getFullYear(), today.getMonth(), today.getDate() + 1,
            rTime.hour, rTime.minute, 0, 0
          );
          remindRolled = true;
        }
        remindAt = remindDateObj.toISOString();
      }
    }

    // ---- 生成预览芯片 ----
    var chips = [];

    if (dueDate) {
      var dueLabel = '截止 ' + relativeDateLabel(dueDateObj, today);
      if (dueTime) dueLabel += ' ' + dueTime;
      if (dueRolled) dueLabel += '（已过，顺延）';
      chips.push({
        kind: 'due',
        label: dueLabel,
        value: { dueDate: dueDate, dueTime: dueTime }
      });
    }

    if (state.remind) {
      var remindLabel;
      if (state.remind.type === 'offset') {
        remindLabel = '提前' + formatOffsetLabel(remindOffsetMin) + '提醒';
      } else {
        remindLabel = '提醒 ' + relativeDateLabel(remindDateObj, today) + ' ' + formatTime(state.remind.time.hour, state.remind.time.minute);
        if (remindRolled) remindLabel += '（已过，顺延）';
      }
      chips.push({
        kind: 'remind',
        label: remindLabel,
        value: { remindOffsetMin: remindOffsetMin, remindAt: remindAt }
      });
    }

    if (state.repeat) {
      chips.push({
        kind: 'repeat',
        label: '重复 ' + (REPEAT_LABELS[state.repeat] || state.repeat),
        value: state.repeat
      });
    }

    if (state.important) {
      chips.push({
        kind: 'important',
        label: '重要',
        value: true
      });
    }

    if (state.list) {
      chips.push({
        kind: 'list',
        label: state.list.name,
        value: { id: state.list.id, name: state.list.name }
      });
    }

    return {
      raw: raw,
      title: title,
      dueDate: dueDate,
      dueTime: dueTime,
      remindOffsetMin: remindOffsetMin,
      remindAt: remindAt,
      important: !!state.important,
      listId: state.list ? state.list.id : null,
      listName: state.list ? state.list.name : null,
      repeat: state.repeat || 'none',
      chips: chips
    };
  }

  var api = { parseQuickAdd: parseQuickAdd };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.TodoQuickParse = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
