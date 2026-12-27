/* 搜索增强纯函数模块（v1.5，零依赖、不联网）
 *
 * 浏览器 classic script：window.TodoSearch
 * Node：module.exports（同一 API 对象）
 *
 * API:
 *   parseQuery(input, lists, now) -> { raw, freeTokens, filters, tokens }
 *   matchTask(task, query, lists, opts) -> { matched, score, fields }
 *   filterAndSort(tasks, query, lists, opts) -> [{ task, score, fields }]
 *   highlight(text, tokens) -> string（安全 HTML）
 *   escapeHtml(s) -> string
 *   listNameOf(task, lists) -> string
 *   tokensFromQuery(query, lists, now) -> string[]
 *
 * 查询语法（按空白分词，保留中文连续串；支持双引号包住含空格的片段）：
 *   list:名字 / list:"多词"   按列表名过滤（大小写不敏感；按 完全匹配 → 前缀 → 包含
 *                            逐级回退，同一级有多个匹配时全部加入 filters.listIds；
 *                            无匹配时 filters.listNameNoMatch = true，结果为空）。
 *   is:done | is:completed     仅已完成（status = 'done'）
 *   is:open | is:todo | is:!done  仅未完成（status = 'open'）
 *   is:important | is:starred  仅重要
 *   has:due                    有可解析的截止日期
 *   has:remind | has:reminder  有提醒（remindAt 非空）
 *   has:steps                  至少有一个步骤
 *   has:note                   备注非空白
 *   其他词均为自由关键词；未知前缀（如 http://、is:whatever）整词保留为关键词。
 *
 * 匹配与评分：
 *   先判定 filters；随后每个自由词必须至少命中 title / steps / note / 所属列表名之一
 *   （不区分大小写；列表名仅在提供 lists 时参与）。空自由词时过滤通过的任务返回
 *   matched=true, score=0。
 *   评分：每个自由词在 title 命中 +3、steps +2、note +1、列表名 +1；
 *   同一词多字段命中累加；fields 记录四个字段的合计分。
 *
 * 排序（filterAndSort）：
 *   有自由词时按 score 降序；同分按 dueStamp 升序（无截止 Infinity）；再按 order 升序。
 *   无自由词时保持传入顺序（不排序）。不修改传入数组与任务对象。
 *   dueStamp 语义与 src/schedule.js 一致：无时间按本地当天 23:59:00 计，非法返回 NaN。
 *
 * 高亮（highlight）：
 *   在原文上做不区分大小写的字面匹配（长词优先），合并重叠/相邻区间后逐段转义，
 *   再包上 <mark>...</mark>；原文中的 & < > " ' 始终被转义，不会跨已转义实体误替换。
 */

(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.TodoSearch = api;
  }
  if (typeof module !== 'object' && typeof window === 'undefined') {
    root.TodoSearch = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var HTML_ESCAPES = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return HTML_ESCAPES[c];
    });
  }

  /* ============================ 查询解析 ============================ */

  function emptyFilters() {
    return {
      listIds: [],
      listQuery: '',
      listNameNoMatch: false,
      status: 'all',
      important: false,
      hasDue: false,
      hasRemind: false,
      hasSteps: false,
      hasNote: false,
    };
  }

  /** 按空白分词；仅把双引号当作短语边界（单引号按普通字符处理，避免破坏 don't）。 */
  function tokenize(raw) {
    var out = [];
    var cur = '';
    var inQuote = false;
    var started = false;
    for (var i = 0; i < raw.length; i++) {
      var ch = raw.charAt(i);
      if (inQuote) {
        if (ch === '"') {
          inQuote = false;
        } else {
          cur += ch;
        }
        continue;
      }
      if (ch === '"') {
        inQuote = true;
        started = true;
        continue;
      }
      if (/\s/.test(ch)) {
        if (started || cur.length > 0) {
          out.push(cur);
          cur = '';
          started = false;
        }
        continue;
      }
      cur += ch;
      started = true;
    }
    if (started || cur.length > 0) out.push(cur);
    return out;
  }

  /**
   * 解析 list: 值对应的列表 id。
   * 规则：完全匹配（忽略大小写）优先；没有完全匹配则取所有前缀匹配；仍没有则取所有包含匹配。
   */
  function resolveListIds(value, lists) {
    var q = String(value == null ? '' : value).trim().toLowerCase();
    if (!q || !Array.isArray(lists)) return [];
    var entries = [];
    for (var i = 0; i < lists.length; i++) {
      var l = lists[i];
      if (!l || l.id == null) continue;
      entries.push({
        id: l.id,
        name: String(l.name == null ? '' : l.name).trim().toLowerCase(),
      });
    }
    var matches = entries.filter(function (e) { return e.name === q; });
    if (!matches.length) matches = entries.filter(function (e) { return e.name.indexOf(q) === 0; });
    if (!matches.length) matches = entries.filter(function (e) { return e.name.indexOf(q) !== -1; });
    var ids = [];
    for (var j = 0; j < matches.length; j++) {
      if (ids.indexOf(matches[j].id) === -1) ids.push(matches[j].id);
    }
    return ids;
  }

  function parseQuery(input, lists, now) {
    void now; // 预留给后续日期类语法；当前解析不依赖当前时间
    var raw = input == null ? '' : String(input);
    var words = tokenize(raw);
    var filters = emptyFilters();
    var freeTokens = [];

    function addFree(tok) {
      if (tok) freeTokens.push(tok);
    }

    for (var i = 0; i < words.length; i++) {
      var tok = words[i];
      var colon = tok.indexOf(':');
      var key = colon > 0 ? tok.slice(0, colon).toLowerCase() : '';
      var value = colon > 0 ? tok.slice(colon + 1) : '';

      if (key === 'list') {
        var listValue = value.trim();
        if (!listValue) continue; // list: 还没输入名字时忽略，不破坏实时搜索
        filters.listQuery = listValue;
        var ids = resolveListIds(listValue, lists);
        if (!ids.length) {
          filters.listNameNoMatch = true;
        } else {
          for (var k = 0; k < ids.length; k++) {
            if (filters.listIds.indexOf(ids[k]) === -1) filters.listIds.push(ids[k]);
          }
        }
        continue;
      }

      if (key === 'is') {
        var isVal = value.trim().toLowerCase();
        if (!isVal) continue;
        if (isVal === 'done' || isVal === 'completed') { filters.status = 'done'; continue; }
        if (isVal === 'open' || isVal === 'todo' || isVal === '!done') { filters.status = 'open'; continue; }
        if (isVal === 'important' || isVal === 'starred') { filters.important = true; continue; }
        addFree(tok); // 未知 is: 值保留为普通关键词
        continue;
      }

      if (key === 'has') {
        var hasVal = value.trim().toLowerCase();
        if (!hasVal) continue;
        if (hasVal === 'due') { filters.hasDue = true; continue; }
        if (hasVal === 'remind' || hasVal === 'reminder') { filters.hasRemind = true; continue; }
        if (hasVal === 'steps') { filters.hasSteps = true; continue; }
        if (hasVal === 'note') { filters.hasNote = true; continue; }
        addFree(tok); // 未知 has: 值保留为普通关键词
        continue;
      }

      addFree(tok);
    }

    return {
      raw: raw,
      freeTokens: freeTokens,
      filters: filters,
      tokens: freeTokens.map(function (t) { return t.toLowerCase(); }),
    };
  }

  /** 把字符串或已解析结果统一成内部 { tokens, filters }；不修改传入对象。 */
  function asQuery(query, lists, now) {
    if (query && typeof query === 'object' && !Array.isArray(query)) {
      var srcFilters = query.filters && typeof query.filters === 'object' ? query.filters : {};
      var filters = emptyFilters();
      filters.listQuery = srcFilters.listQuery == null ? '' : String(srcFilters.listQuery);
      if (Array.isArray(srcFilters.listIds)) {
        filters.listIds = srcFilters.listIds.slice();
      } else if (filters.listQuery) {
        filters.listIds = resolveListIds(filters.listQuery, lists);
        if (!filters.listIds.length) filters.listNameNoMatch = true;
      }
      filters.listNameNoMatch = !!srcFilters.listNameNoMatch || filters.listNameNoMatch;
      filters.status = srcFilters.status === 'done' || srcFilters.status === 'open' ? srcFilters.status : 'all';
      filters.important = !!srcFilters.important;
      filters.hasDue = !!srcFilters.hasDue;
      filters.hasRemind = !!srcFilters.hasRemind;
      filters.hasSteps = !!srcFilters.hasSteps;
      filters.hasNote = !!srcFilters.hasNote;

      var rawTokens = Array.isArray(query.tokens)
        ? query.tokens
        : (Array.isArray(query.freeTokens) ? query.freeTokens : []);
      var tokens = [];
      for (var i = 0; i < rawTokens.length; i++) {
        if (rawTokens[i] == null) continue;
        var t = String(rawTokens[i]).toLowerCase();
        if (t) tokens.push(t);
      }
      return { tokens: tokens, filters: filters };
    }

    var parsed = parseQuery(query == null ? '' : query, lists, now);
    return {
      tokens: parsed.tokens.slice(),
      filters: {
        listIds: parsed.filters.listIds.slice(),
        listQuery: parsed.filters.listQuery,
        listNameNoMatch: parsed.filters.listNameNoMatch,
        status: parsed.filters.status,
        important: parsed.filters.important,
        hasDue: parsed.filters.hasDue,
        hasRemind: parsed.filters.hasRemind,
        hasSteps: parsed.filters.hasSteps,
        hasNote: parsed.filters.hasNote,
      },
    };
  }

  function tokensFromQuery(query, lists, now) {
    return asQuery(query, lists, now).tokens.slice();
  }

  /* ============================ 列表与截止时间辅助 ============================ */

  function listNameOf(task, lists) {
    if (!task || task.listId == null || !Array.isArray(lists)) return '';
    for (var i = 0; i < lists.length; i++) {
      var l = lists[i];
      if (l && l.id === task.listId) return l.name == null ? '' : String(l.name);
    }
    return '';
  }

  function parseYMD(str) {
    if (typeof str !== 'string') return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
    if (!m) return null;
    var y = Number(m[1]);
    var mo = Number(m[2]);
    var day = Number(m[3]);
    if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
    var d = new Date(0);
    d.setHours(0, 0, 0, 0);
    d.setFullYear(y, mo - 1, day);
    if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== day) return null;
    return d;
  }

  function isValidTimeStr(s) {
    return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  }

  /** 与 src/schedule.js 的 dueStamp 保持同一语义；无截止或非法返回 NaN。 */
  function dueStamp(task) {
    if (!task || typeof task !== 'object' || !task.dueDate) return NaN;
    var d = parseYMD(task.dueDate);
    if (!d) return NaN;
    var h = 23;
    var mi = 59;
    if (task.dueTime) {
      if (!isValidTimeStr(task.dueTime)) return NaN;
      var parts = task.dueTime.split(':');
      h = Number(parts[0]);
      mi = Number(parts[1]);
    }
    d.setHours(h, mi, 0, 0);
    var ts = d.getTime();
    return Number.isFinite(ts) ? ts : NaN;
  }

  /* ============================ 匹配与排序 ============================ */

  function zeroFields() {
    return { title: 0, steps: 0, note: 0, list: 0 };
  }

  function missResult() {
    return { matched: false, score: 0, fields: zeroFields() };
  }

  function stepTitleOf(step) {
    if (step == null) return '';
    if (typeof step === 'string') return step;
    return step.title == null ? '' : String(step.title);
  }

  function matchNormalized(task, norm, lists) {
    if (!task || typeof task !== 'object') return missResult();
    var filters = norm.filters;

    if (filters.listNameNoMatch) return missResult();
    if (filters.status === 'done' && !task.completed) return missResult();
    if (filters.status === 'open' && task.completed) return missResult();
    if (filters.important && !task.important) return missResult();
    if (filters.hasDue && !Number.isFinite(dueStamp(task))) return missResult();
    if (filters.hasRemind && !task.remindAt) return missResult();
    if (filters.hasSteps && !(Array.isArray(task.steps) && task.steps.length > 0)) return missResult();
    if (filters.hasNote && !String(task.note == null ? '' : task.note).trim()) return missResult();
    if (filters.listIds.length && filters.listIds.indexOf(task.listId) === -1) return missResult();

    var tokens = norm.tokens;
    if (!tokens.length) return { matched: true, score: 0, fields: zeroFields() };

    var titleLower = String(task.title == null ? '' : task.title).toLowerCase();
    var stepTexts = Array.isArray(task.steps)
      ? task.steps.map(function (s) { return stepTitleOf(s).toLowerCase(); })
      : [];
    var noteLower = String(task.note == null ? '' : task.note).toLowerCase();
    var listLower = listNameOf(task, lists).toLowerCase();

    var fields = zeroFields();
    for (var i = 0; i < tokens.length; i++) {
      var token = tokens[i];
      var hit = false;
      if (titleLower.indexOf(token) !== -1) { fields.title += 3; hit = true; }
      for (var j = 0; j < stepTexts.length; j++) {
        if (stepTexts[j].indexOf(token) !== -1) { fields.steps += 2; hit = true; break; }
      }
      if (noteLower.indexOf(token) !== -1) { fields.note += 1; hit = true; }
      if (listLower && listLower.indexOf(token) !== -1) { fields.list += 1; hit = true; }
      if (!hit) return missResult();
    }
    var score = fields.title + fields.steps + fields.note + fields.list;
    return { matched: true, score: score, fields: fields };
  }

  function matchTask(task, query, lists, opts) {
    var norm = asQuery(query, lists, opts && opts.now);
    return matchNormalized(task, norm, lists);
  }

  function dueStampOrInfinity(task) {
    var ts = dueStamp(task);
    return Number.isFinite(ts) ? ts : Infinity;
  }

  function orderOf(task) {
    var n = Number(task && task.order);
    return Number.isFinite(n) ? n : 0;
  }

  function filterAndSort(tasks, query, lists, opts) {
    var norm = asQuery(query, lists, opts && opts.now);
    var input = Array.isArray(tasks) ? tasks : [];
    var out = [];
    for (var i = 0; i < input.length; i++) {
      var task = input[i];
      var m = matchNormalized(task, norm, lists);
      if (m.matched) out.push({ task: task, score: m.score, fields: m.fields });
    }
    if (norm.tokens.length > 0) {
      out.sort(function (a, b) {
        if (a.score !== b.score) return b.score - a.score;
        var da = dueStampOrInfinity(a.task);
        var db = dueStampOrInfinity(b.task);
        if (da !== db) {
          if (da === Infinity) return 1;
          if (db === Infinity) return -1;
          return da - db;
        }
        var oa = orderOf(a.task);
        var ob = orderOf(b.task);
        return oa - ob;
      });
    }
    return out;
  }

  /* ============================ 高亮 ============================ */

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function highlightTokens(tokens) {
    var list = [];
    if (typeof tokens === 'string') {
      if (tokens.trim()) list.push(tokens);
      return list;
    }
    if (!Array.isArray(tokens)) return list;
    var seen = {};
    for (var i = 0; i < tokens.length; i++) {
      if (tokens[i] == null) continue;
      var t = String(tokens[i]);
      if (!t || !t.trim()) continue;
      if (seen[t]) continue;
      seen[t] = true;
      list.push(t);
    }
    // 长词优先，避免短词抢先切分
    list.sort(function (a, b) { return b.length - a.length; });
    return list;
  }

  function highlight(text, tokens) {
    var src = text == null ? '' : String(text);
    if (!src) return '';
    var list = highlightTokens(tokens);
    if (!list.length) return escapeHtml(src);

    var ranges = [];
    for (var i = 0; i < list.length; i++) {
      var re = new RegExp(escapeRegExp(list[i]), 'gi');
      var m;
      while ((m = re.exec(src)) !== null) {
        if (!m[0].length) {
          re.lastIndex += 1;
          continue;
        }
        ranges.push({ start: m.index, end: m.index + m[0].length });
        re.lastIndex = m.index + 1; // 允许同一词的重叠出现
      }
    }
    if (!ranges.length) return escapeHtml(src);

    ranges.sort(function (a, b) {
      return a.start - b.start || b.end - a.end;
    });
    var merged = [];
    for (var r = 0; r < ranges.length; r++) {
      var cur = ranges[r];
      var last = merged[merged.length - 1];
      if (!last || cur.start > last.end) {
        merged.push({ start: cur.start, end: cur.end });
      } else if (cur.end > last.end) {
        last.end = cur.end; // 重叠或相邻都合并
      }
    }

    var out = '';
    var pos = 0;
    for (var k = 0; k < merged.length; k++) {
      var range = merged[k];
      if (range.start > pos) out += escapeHtml(src.slice(pos, range.start));
      out += '<mark>' + escapeHtml(src.slice(range.start, range.end)) + '</mark>';
      pos = range.end;
    }
    if (pos < src.length) out += escapeHtml(src.slice(pos));
    return out;
  }

  return {
    parseQuery: parseQuery,
    matchTask: matchTask,
    filterAndSort: filterAndSort,
    highlight: highlight,
    escapeHtml: escapeHtml,
    listNameOf: listNameOf,
    tokensFromQuery: tokensFromQuery,
  };
});
