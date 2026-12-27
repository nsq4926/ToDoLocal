'use strict';
/* 搜索增强模块回归测试（Node assert，零第三方依赖）
 * 运行：node tools/test-search.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const search = require('../src/search.js');
const parseQuery = search.parseQuery;
const matchTask = search.matchTask;
const filterAndSort = search.filterAndSort;
const highlight = search.highlight;
const escapeHtml = search.escapeHtml;
const listNameOf = search.listNameOf;
const tokensFromQuery = search.tokensFromQuery;

const NOW = new Date(2026, 11, 27, 10, 0, 0, 0);

const LISTS = [
  { id: 'work', name: '工作' },
  { id: 'work2', name: '工作项目' },
  { id: 'life', name: '生活' },
];

const LISTS_EN = [
  { id: 'e1', name: 'Work' },
  { id: 'e2', name: 'Workout' },
  { id: 'e3', name: 'worklog' },
];

const LISTS_QUOTED = [
  { id: 'r1', name: '年度 报告' },
  { id: 'r2', name: '年度报告' },
  { id: 'w1', name: '工作' },
];

function defaultFilters() {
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

function mk(extra) {
  return Object.assign({
    id: 'task', title: '', note: '', steps: [], completed: false, important: false,
    dueDate: null, dueTime: null, remindAt: null, listId: 'inbox', order: 0,
  }, extra || {});
}

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok ' + passed + ' - ' + name);
  } catch (err) {
    failures.push({ name: name, err: err });
    console.error('FAIL - ' + name);
    console.error(err && err.stack ? err.stack : String(err));
  }
}

/* ============================ parseQuery ============================ */

test('parseQuery 空查询返回默认结构', () => {
  const q = parseQuery('', LISTS, NOW);
  assert.strictEqual(q.raw, '');
  assert.deepStrictEqual(q.freeTokens, []);
  assert.deepStrictEqual(q.tokens, []);
  assert.deepStrictEqual(q.filters, defaultFilters());
});

test('parseQuery null/undefined/纯空白均视为空查询', () => {
  for (const input of [null, undefined, '   \t\n  ', '\u3000']) {
    const q = parseQuery(input, LISTS);
    assert.strictEqual(q.raw, input == null ? '' : String(input));
    assert.deepStrictEqual(q.freeTokens, []);
    assert.deepStrictEqual(q.tokens, []);
    assert.deepStrictEqual(q.filters, defaultFilters());
  }
});

test('parseQuery 按空白切分并保留中文连续串', () => {
  const q = parseQuery('  报告   季度\t总结  ', LISTS);
  assert.strictEqual(q.raw, '  报告   季度\t总结  ');
  assert.deepStrictEqual(q.freeTokens, ['报告', '季度', '总结']);
  assert.deepStrictEqual(q.tokens, ['报告', '季度', '总结']);
  assert.deepStrictEqual(q.filters, defaultFilters());
});

test('parseQuery 自由词保留原大小写，tokens 为小写', () => {
  const q = parseQuery('Report QUARTER 报告', LISTS);
  assert.deepStrictEqual(q.freeTokens, ['Report', 'QUARTER', '报告']);
  assert.deepStrictEqual(q.tokens, ['report', 'quarter', '报告']);
});

test('parseQuery is:done 与 is:completed 映射为 done', () => {
  for (const word of ['is:done', 'is:completed', 'IS:DONE', 'Is:Completed']) {
    const q = parseQuery(word, LISTS);
    assert.strictEqual(q.filters.status, 'done', word);
    assert.deepStrictEqual(q.tokens, [], word);
    assert.deepStrictEqual(q.freeTokens, [], word);
  }
});

test('parseQuery is:open/is:todo/is:!done 映射为 open', () => {
  for (const word of ['is:open', 'is:todo', 'is:!done', 'IS:OPEN']) {
    const q = parseQuery(word, LISTS);
    assert.strictEqual(q.filters.status, 'open', word);
    assert.deepStrictEqual(q.tokens, [], word);
  }
});

test('parseQuery is:important 与 is:starred 设置 important', () => {
  for (const word of ['is:important', 'is:starred']) {
    const q = parseQuery(word, LISTS);
    assert.deepStrictEqual(q.filters, Object.assign(defaultFilters(), { important: true }), word);
    assert.deepStrictEqual(q.tokens, [], word);
  }
});

test('parseQuery has:* 逐项识别布尔过滤', () => {
  const cases = [
    ['has:due', 'hasDue'],
    ['has:remind', 'hasRemind'],
    ['has:reminder', 'hasRemind'],
    ['has:steps', 'hasSteps'],
    ['has:note', 'hasNote'],
  ];
  for (const [word, flag] of cases) {
    const q = parseQuery(word, LISTS);
    const expected = defaultFilters();
    expected[flag] = true;
    assert.deepStrictEqual(q.filters, expected, word);
    assert.deepStrictEqual(q.tokens, [], word);
    assert.deepStrictEqual(q.freeTokens, [], word);
  }
});

test('parseQuery 多个 has:* 与 is:* 可组合', () => {
  const q = parseQuery('has:due has:remind has:steps has:note is:important is:open', LISTS);
  assert.deepStrictEqual(q.filters, {
    listIds: [], listQuery: '', listNameNoMatch: false, status: 'open',
    important: true, hasDue: true, hasRemind: true, hasSteps: true, hasNote: true,
  });
});

test('parseQuery 未知前缀保留为普通关键词', () => {
  const raw = 'http://example.com is:unknown has:whatever :leading 12:30 foo:bar';
  const q = parseQuery(raw, LISTS);
  const expected = ['http://example.com', 'is:unknown', 'has:whatever', ':leading', '12:30', 'foo:bar'];
  assert.deepStrictEqual(q.freeTokens, expected);
  assert.deepStrictEqual(q.tokens, expected);
  assert.deepStrictEqual(q.filters, defaultFilters());
});

test('parseQuery list: 完全匹配优先且大小写不敏感', () => {
  for (const word of ['list:work', 'LIST:WORK', 'List:Work']) {
    const q = parseQuery(word, LISTS_EN);
    assert.deepStrictEqual(q.filters.listIds, ['e1'], word);
    assert.strictEqual(q.filters.listQuery, word.slice(5), word);
    assert.strictEqual(q.filters.listNameNoMatch, false, word);
    assert.deepStrictEqual(q.tokens, [], word);
  }
});

test('parseQuery list: 有完全匹配时不混入同前缀列表', () => {
  const q = parseQuery('list:工作', LISTS);
  assert.deepStrictEqual(q.filters.listIds, ['work']);
  assert.strictEqual(q.filters.listNameNoMatch, false);
});

test('parseQuery list: 无完全匹配时取全部前缀匹配', () => {
  const lists = [
    { id: 'p1', name: '项目甲' },
    { id: 'p2', name: '项目乙' },
    { id: 'x', name: '生活' },
  ];
  const q = parseQuery('list:项目', lists);
  assert.deepStrictEqual(q.filters.listIds, ['p1', 'p2']);
  assert.strictEqual(q.filters.listQuery, '项目');
  assert.strictEqual(q.filters.listNameNoMatch, false);
});

test('parseQuery list: 唯一前缀匹配（如 工作项 → 工作项目）', () => {
  const q = parseQuery('list:工作项', LISTS);
  assert.deepStrictEqual(q.filters.listIds, ['work2']);
  assert.strictEqual(q.filters.listNameNoMatch, false);
});

test('parseQuery list: 无前缀匹配时回退到包含匹配并返回全部', () => {
  const lists = [
    { id: 'f1', name: '我的健身计划' },
    { id: 'f2', name: '每日健身记录' },
    { id: 'x', name: '工作' },
  ];
  const q = parseQuery('list:健身', lists);
  assert.deepStrictEqual(q.filters.listIds, ['f1', 'f2']);
  assert.strictEqual(q.filters.listNameNoMatch, false);
});

test('parseQuery list: 包含匹配（list:项目 → 工作项目）', () => {
  const q = parseQuery('list:项目', LISTS);
  assert.deepStrictEqual(q.filters.listIds, ['work2']);
  assert.strictEqual(q.filters.listNameNoMatch, false);
});

test('parseQuery list:"多词" 支持引号内空格并保留其他关键词', () => {
  const q = parseQuery('list:"年度 报告" 总结', LISTS_QUOTED);
  assert.deepStrictEqual(q.filters.listIds, ['r1']);
  assert.strictEqual(q.filters.listQuery, '年度 报告');
  assert.strictEqual(q.filters.listNameNoMatch, false);
  assert.deepStrictEqual(q.freeTokens, ['总结']);
  assert.deepStrictEqual(q.tokens, ['总结']);
});

test('parseQuery list: 无匹配设置 listNameNoMatch 且 listIds 为空', () => {
  const q = parseQuery('list:不存在 报告', LISTS);
  assert.deepStrictEqual(q.filters.listIds, []);
  assert.strictEqual(q.filters.listQuery, '不存在');
  assert.strictEqual(q.filters.listNameNoMatch, true);
  assert.deepStrictEqual(q.tokens, ['报告']);
});

test('parseQuery list: 在 lists 缺失时标记无匹配而不抛异常', () => {
  for (const lists of [null, undefined, []]) {
    const q = parseQuery('list:工作', lists);
    assert.deepStrictEqual(q.filters.listIds, []);
    assert.strictEqual(q.filters.listNameNoMatch, true);
  }
});

test('parseQuery 多个 list: 过滤合并 listIds，listQuery 记录最后一个', () => {
  const q = parseQuery('list:工作 list:生活', LISTS);
  assert.deepStrictEqual(q.filters.listIds, ['work', 'life']);
  assert.strictEqual(q.filters.listQuery, '生活');
  assert.strictEqual(q.filters.listNameNoMatch, false);
});

test('parseQuery list: 空值忽略，不产生过滤也不留下自由词', () => {
  const q = parseQuery('list: 报告', LISTS);
  assert.deepStrictEqual(q.filters, defaultFilters());
  assert.deepStrictEqual(q.freeTokens, ['报告']);
  const only = parseQuery('list:', LISTS);
  assert.deepStrictEqual(only.filters, defaultFilters());
  assert.deepStrictEqual(only.freeTokens, []);
});

test('parseQuery 双引号短语可作为自由关键词，单引号按普通字符处理', () => {
  const q = parseQuery('"季度 报告" 总结', LISTS);
  assert.deepStrictEqual(q.freeTokens, ['季度 报告', '总结']);
  assert.deepStrictEqual(q.tokens, ['季度 报告', '总结']);
  const apostrophe = parseQuery("don't stop", LISTS);
  assert.deepStrictEqual(apostrophe.freeTokens, ["don't", 'stop']);
  assert.deepStrictEqual(apostrophe.tokens, ["don't", 'stop']);
});

test('parseQuery 组合过滤与关键词', () => {
  const q = parseQuery('list:工作 is:open has:due 报告 QUARTER', LISTS);
  assert.deepStrictEqual(q.filters.listIds, ['work']);
  assert.strictEqual(q.filters.listQuery, '工作');
  assert.strictEqual(q.filters.listNameNoMatch, false);
  assert.strictEqual(q.filters.status, 'open');
  assert.strictEqual(q.filters.hasDue, true);
  assert.strictEqual(q.filters.important, false);
  assert.strictEqual(q.filters.hasRemind, false);
  assert.strictEqual(q.filters.hasSteps, false);
  assert.strictEqual(q.filters.hasNote, false);
  assert.deepStrictEqual(q.freeTokens, ['报告', 'QUARTER']);
  assert.deepStrictEqual(q.tokens, ['报告', 'quarter']);
});

test('parseQuery 返回独立 filters 与数组，不共享状态', () => {
  const a = parseQuery('list:工作', LISTS);
  a.filters.listIds.push('hacked');
  a.freeTokens.push('x');
  a.tokens.push('x');
  const b = parseQuery('list:工作', LISTS);
  assert.deepStrictEqual(b.filters.listIds, ['work']);
  assert.deepStrictEqual(b.freeTokens, []);
  assert.deepStrictEqual(b.tokens, []);
});

/* ============================ matchTask ============================ */

test('matchTask 多关键词都命中才匹配且顺序无关', () => {
  const t = mk({ title: '提交季度报告' });
  const a = matchTask(t, parseQuery('报告 季度', LISTS, NOW), LISTS);
  const b = matchTask(t, parseQuery('季度 报告', LISTS, NOW), LISTS);
  const expected = { matched: true, score: 6, fields: { title: 6, steps: 0, note: 0, list: 0 } };
  assert.deepStrictEqual(a, expected);
  assert.deepStrictEqual(b, expected);
});

test('matchTask 部分关键词不命中则整体不匹配', () => {
  const t = mk({ title: '提交季度报告' });
  const r = matchTask(t, parseQuery('报告 年度', LISTS), LISTS);
  assert.deepStrictEqual(r, { matched: false, score: 0, fields: { title: 0, steps: 0, note: 0, list: 0 } });
});

test('matchTask 大小写不敏感', () => {
  const t = mk({ title: 'Submit Quarterly REPORT' });
  const r1 = matchTask(t, 'report quarterly', LISTS);
  const r2 = matchTask(t, 'REPORT', LISTS);
  assert.strictEqual(r1.matched, true);
  assert.strictEqual(r1.score, 6);
  assert.strictEqual(r2.matched, true);
  assert.strictEqual(r2.score, 3);
});

test('matchTask 标题命中权重 +3', () => {
  const t = mk({ title: '季度报告' });
  const r = matchTask(t, '报告', LISTS);
  assert.deepStrictEqual(r, { matched: true, score: 3, fields: { title: 3, steps: 0, note: 0, list: 0 } });
});

test('matchTask 步骤命中权重 +2', () => {
  const t = mk({ title: '任务', steps: [{ id: 's1', title: '写季度报告', done: false }] });
  const r = matchTask(t, '报告', LISTS);
  assert.deepStrictEqual(r, { matched: true, score: 2, fields: { title: 0, steps: 2, note: 0, list: 0 } });
});

test('matchTask 备注命中权重 +1', () => {
  const t = mk({ title: '任务', note: '记得写季度报告' });
  const r = matchTask(t, '季度', LISTS);
  assert.deepStrictEqual(r, { matched: true, score: 1, fields: { title: 0, steps: 0, note: 1, list: 0 } });
});

test('matchTask 列表名命中权重 +1（需提供 lists）', () => {
  const t = mk({ title: '任务', listId: 'work' });
  const withLists = matchTask(t, '工作', LISTS);
  assert.deepStrictEqual(withLists, { matched: true, score: 1, fields: { title: 0, steps: 0, note: 0, list: 1 } });
  const withoutLists = matchTask(t, '工作', null);
  assert.deepStrictEqual(withoutLists, { matched: false, score: 0, fields: { title: 0, steps: 0, note: 0, list: 0 } });
});

test('matchTask 同一词多字段命中累加', () => {
  const t = mk({
    title: '季度报告',
    steps: [{ id: 's1', title: '撰写报告', done: false }],
    note: '报告要点',
    listId: 'report',
  });
  const lists = [{ id: 'report', name: '报告归档' }];
  const r = matchTask(t, '报告', lists);
  assert.deepStrictEqual(r, { matched: true, score: 7, fields: { title: 3, steps: 2, note: 1, list: 1 } });
});

test('matchTask 多个关键词分别在不同字段累加', () => {
  const t = mk({
    title: '提交报告',
    steps: [{ id: 's1', title: '核对数据', done: false }],
    note: '季度总结',
  });
  const r = matchTask(t, '报告 数据 季度', LISTS);
  assert.deepStrictEqual(r, { matched: true, score: 6, fields: { title: 3, steps: 2, note: 1, list: 0 } });
});

test('matchTask 同一词命中多个步骤只计一次步骤分', () => {
  const t = mk({
    steps: [
      { id: 's1', title: '报告一', done: false },
      { id: 's2', title: '报告二', done: false },
      { id: 's3', title: '报告三', done: false },
    ],
  });
  const r = matchTask(t, '报告', LISTS);
  assert.deepStrictEqual(r, { matched: true, score: 2, fields: { title: 0, steps: 2, note: 0, list: 0 } });
});

test('matchTask 空查询所有任务通过且 score 0', () => {
  const t = mk({ title: '任意任务' });
  const expected = { matched: true, score: 0, fields: { title: 0, steps: 0, note: 0, list: 0 } };
  assert.deepStrictEqual(matchTask(t, parseQuery('', LISTS), LISTS), expected);
  assert.deepStrictEqual(matchTask(t, '', LISTS), expected);
});

test('matchTask 仅有过滤词无自由词时通过过滤得 score 0', () => {
  const t = mk({ title: '报告', completed: false, dueDate: '2026-12-31' });
  const r = matchTask(t, parseQuery('is:open has:due', LISTS), LISTS);
  assert.deepStrictEqual(r, { matched: true, score: 0, fields: { title: 0, steps: 0, note: 0, list: 0 } });
});

test('matchTask 过滤：is:done / is:open / 无状态', () => {
  const done = mk({ title: '报告', completed: true });
  const open = mk({ title: '报告', completed: false });
  assert.strictEqual(matchTask(done, 'is:done', LISTS).matched, true);
  assert.strictEqual(matchTask(open, 'is:done', LISTS).matched, false);
  assert.strictEqual(matchTask(done, 'is:completed', LISTS).matched, true);
  assert.strictEqual(matchTask(open, 'is:open', LISTS).matched, true);
  assert.strictEqual(matchTask(done, 'is:open', LISTS).matched, false);
  assert.strictEqual(matchTask(open, 'is:todo', LISTS).matched, true);
  assert.strictEqual(matchTask(done, '', LISTS).matched, true);
  assert.strictEqual(matchTask(open, '', LISTS).matched, true);
});

test('matchTask 过滤：is:important / is:starred', () => {
  const imp = mk({ title: '报告', important: true });
  const normal = mk({ title: '报告', important: false });
  assert.strictEqual(matchTask(imp, 'is:important', LISTS).matched, true);
  assert.strictEqual(matchTask(normal, 'is:important', LISTS).matched, false);
  assert.strictEqual(matchTask(imp, 'is:starred', LISTS).matched, true);
  assert.strictEqual(matchTask(normal, 'is:starred', LISTS).matched, false);
});

test('matchTask 过滤：has:due（按 dueStamp 可解析判定）', () => {
  const valid = mk({ title: 'a', dueDate: '2026-12-31' });
  const noDue = mk({ title: 'b' });
  const badDate = mk({ title: 'c', dueDate: 'not-a-date' });
  const badTime = mk({ title: 'd', dueDate: '2026-12-31', dueTime: '25:00' });
  const q = parseQuery('has:due', LISTS);
  assert.strictEqual(matchTask(valid, q, LISTS).matched, true);
  assert.strictEqual(matchTask(noDue, q, LISTS).matched, false);
  assert.strictEqual(matchTask(badDate, q, LISTS).matched, false);
  assert.strictEqual(matchTask(badTime, q, LISTS).matched, false);
});

test('matchTask 过滤：has:remind / has:reminder', () => {
  const withRemind = mk({ title: 'a', remindAt: new Date(2026, 11, 30, 9, 0).toISOString() });
  const nullRemind = mk({ title: 'b', remindAt: null });
  const emptyRemind = mk({ title: 'c', remindAt: '' });
  assert.strictEqual(matchTask(withRemind, 'has:remind', LISTS).matched, true);
  assert.strictEqual(matchTask(withRemind, 'has:reminder', LISTS).matched, true);
  assert.strictEqual(matchTask(nullRemind, 'has:remind', LISTS).matched, false);
  assert.strictEqual(matchTask(emptyRemind, 'has:remind', LISTS).matched, false);
});

test('matchTask 过滤：has:steps', () => {
  const one = mk({ title: 'a', steps: [{ id: 's1', title: '步骤', done: false }] });
  const strStep = mk({ title: 'b', steps: ['文本步骤'] });
  const empty = mk({ title: 'c', steps: [] });
  const nullSteps = mk({ title: 'd', steps: null });
  assert.strictEqual(matchTask(one, 'has:steps', LISTS).matched, true);
  assert.strictEqual(matchTask(strStep, 'has:steps', LISTS).matched, true);
  assert.strictEqual(matchTask(empty, 'has:steps', LISTS).matched, false);
  assert.strictEqual(matchTask(nullSteps, 'has:steps', LISTS).matched, false);
});

test('matchTask 过滤：has:note', () => {
  const withNote = mk({ title: 'a', note: '备注内容' });
  const blank = mk({ title: 'b', note: '   ' });
  const empty = mk({ title: 'c', note: '' });
  const nullNote = mk({ title: 'd', note: null });
  assert.strictEqual(matchTask(withNote, 'has:note', LISTS).matched, true);
  assert.strictEqual(matchTask(blank, 'has:note', LISTS).matched, false);
  assert.strictEqual(matchTask(empty, 'has:note', LISTS).matched, false);
  assert.strictEqual(matchTask(nullNote, 'has:note', LISTS).matched, false);
});

test('matchTask 过滤：listIds（完全/前缀/包含解析结果）', () => {
  const tWork = mk({ id: 'a', title: '任务', listId: 'work' });
  const tWork2 = mk({ id: 'b', title: '任务', listId: 'work2' });
  const tLife = mk({ id: 'c', title: '任务', listId: 'life' });
  const qExact = parseQuery('list:工作', LISTS); // 完全匹配 → work
  assert.strictEqual(matchTask(tWork, qExact, LISTS).matched, true);
  assert.strictEqual(matchTask(tWork2, qExact, LISTS).matched, false);
  assert.strictEqual(matchTask(tLife, qExact, LISTS).matched, false);
  const qPrefix = parseQuery('list:工作项', LISTS); // 前缀 → work2
  assert.strictEqual(matchTask(tWork2, qPrefix, LISTS).matched, true);
  assert.strictEqual(matchTask(tWork, qPrefix, LISTS).matched, false);
  const qContains = parseQuery('list:项目', LISTS); // 包含 → work2
  assert.strictEqual(matchTask(tWork2, qContains, LISTS).matched, true);
  assert.strictEqual(matchTask(tWork, qContains, LISTS).matched, false);
  const qLife = parseQuery('list:生活', LISTS);
  assert.strictEqual(matchTask(tLife, qLife, LISTS).matched, true);
  assert.strictEqual(matchTask(tWork, qLife, LISTS).matched, false);
});

test('matchTask listNameNoMatch 时结果为空', () => {
  const t = mk({ title: '报告', listId: 'work' });
  const q = parseQuery('list:不存在 报告', LISTS);
  const r = matchTask(t, q, LISTS);
  assert.deepStrictEqual(r, { matched: false, score: 0, fields: { title: 0, steps: 0, note: 0, list: 0 } });
});

test('matchTask 组合过滤 list + status + hasDue + 自由词', () => {
  const q = parseQuery('list:工作 is:open has:due 报告', LISTS);
  const ok = mk({ title: '提交报告', listId: 'work', completed: false, dueDate: '2026-12-31' });
  const wrongStatus = mk({ title: '提交报告', listId: 'work', completed: true, dueDate: '2026-12-31' });
  const wrongList = mk({ title: '提交报告', listId: 'life', completed: false, dueDate: '2026-12-31' });
  const wrongDue = mk({ title: '提交报告', listId: 'work', completed: false, dueDate: null });
  const wrongWord = mk({ title: '提交总结', listId: 'work', completed: false, dueDate: '2026-12-31' });
  assert.strictEqual(matchTask(ok, q, LISTS).matched, true);
  assert.strictEqual(matchTask(ok, q, LISTS).score, 3);
  for (const t of [wrongStatus, wrongList, wrongDue, wrongWord]) {
    assert.strictEqual(matchTask(t, q, LISTS).matched, false);
  }
});

test('matchTask 缺失字段/空任务不抛异常', () => {
  const empty = matchTask({}, '', LISTS);
  assert.deepStrictEqual(empty, { matched: true, score: 0, fields: { title: 0, steps: 0, note: 0, list: 0 } });
  assert.strictEqual(matchTask({}, 'x', LISTS).matched, false);
  assert.strictEqual(matchTask(null, '', LISTS).matched, false);
  assert.strictEqual(matchTask({ title: 'x' }, 'x', null).matched, true);
});

test('matchTask 接受原始字符串查询', () => {
  const t = mk({ title: '提交季度报告', steps: [{ id: 's1', title: '检查报告', done: false }] });
  const fromString = matchTask(t, '报告 季度', LISTS);
  const fromObject = matchTask(t, parseQuery('报告 季度', LISTS), LISTS);
  assert.deepStrictEqual(fromString, fromObject);
  assert.strictEqual(fromString.matched, true);
});

test('matchTask 不修改任务与查询对象', () => {
  const t = mk({
    title: '提交季度报告',
    note: '季度备注',
    steps: [{ id: 's1', title: '报告步骤', done: false }],
    order: 7,
  });
  const tSnap = JSON.parse(JSON.stringify(t));
  const q = parseQuery('报告 季度 list:工作 is:open', LISTS);
  const qSnap = JSON.parse(JSON.stringify(q));
  matchTask(t, q, LISTS);
  assert.deepStrictEqual(t, tSnap);
  assert.deepStrictEqual(q, qSnap);
});

/* ============================ filterAndSort ============================ */

test('filterAndSort 空查询保持传入顺序且每项 score 为 0', () => {
  const a = mk({ id: 'a', title: '甲', dueDate: '2026-12-31', order: 0 });
  const b = mk({ id: 'b', title: '乙', dueDate: '2026-12-01', order: 1 });
  const c = mk({ id: 'c', title: '丙', dueDate: null, order: 2 });
  const res = filterAndSort([a, b, c], parseQuery(''), LISTS);
  assert.deepStrictEqual(res.map((r) => r.task.id), ['a', 'b', 'c']);
  for (const r of res) {
    assert.strictEqual(r.score, 0);
    assert.deepStrictEqual(r.fields, { title: 0, steps: 0, note: 0, list: 0 });
    assert.deepStrictEqual(Object.keys(r).sort(), ['fields', 'score', 'task']);
  }
});

test('filterAndSort 仅有过滤词时保持传入顺序（不按截止排序）', () => {
  const a = mk({ id: 'a', title: '甲', dueDate: '2026-12-31', order: 0 });
  const b = mk({ id: 'b', title: '乙', dueDate: '2026-12-01', order: 1 });
  const c = mk({ id: 'c', title: '丙', dueDate: null, order: 2 });
  const res = filterAndSort([a, b, c], 'is:open', LISTS);
  assert.deepStrictEqual(res.map((r) => r.task.id), ['a', 'b', 'c']);
  assert.ok(res.every((r) => r.score === 0));
});

test('filterAndSort 有自由词时按 score 降序', () => {
  const high = mk({ id: 'high', title: '报告' });
  const mid = mk({ id: 'mid', title: '其他', steps: [{ id: 's1', title: '报告', done: false }] });
  const low = mk({ id: 'low', title: '其他2', note: '报告' });
  const res = filterAndSort([low, high, mid], '报告', LISTS);
  assert.deepStrictEqual(res.map((r) => r.task.id), ['high', 'mid', 'low']);
  assert.deepStrictEqual(res.map((r) => r.score), [3, 2, 1]);
});

test('filterAndSort 同分按 dueStamp 升序，无截止排最后', () => {
  const a = mk({ id: 'a', title: '报告', dueDate: '2026-12-30', order: 0 });
  const b = mk({ id: 'b', title: '报告', dueDate: '2026-12-28', order: 5 });
  const c = mk({ id: 'c', title: '报告', dueDate: null, order: 1 });
  const d = mk({ id: 'd', title: '报告', dueDate: '2026-12-28', order: 2 });
  const res = filterAndSort([a, b, c, d], '报告', LISTS);
  assert.deepStrictEqual(res.map((r) => r.task.id), ['d', 'b', 'a', 'c']);
});

test('filterAndSort 同分且 dueStamp 相同按 order 升序', () => {
  const c = mk({ id: 'c', title: '报告', dueDate: '2026-12-28', order: 10 });
  const a = mk({ id: 'a', title: '报告', dueDate: '2026-12-28', order: 2 });
  const b = mk({ id: 'b', title: '报告', dueDate: '2026-12-28', order: 5 });
  const res = filterAndSort([c, a, b], '报告', LISTS);
  assert.deepStrictEqual(res.map((r) => r.task.id), ['a', 'b', 'c']);
});

test('filterAndSort 同分同截止同 order 保持传入顺序（稳定排序）', () => {
  const x = mk({ id: 'x', title: '报告', order: 1 });
  const y = mk({ id: 'y', title: '报告', order: 1 });
  const z = mk({ id: 'z', title: '报告', order: 1 });
  assert.deepStrictEqual(filterAndSort([z, x, y], '报告', LISTS).map((r) => r.task.id), ['z', 'x', 'y']);
});

test('filterAndSort dueStamp 语义：当天有时间的早于无时间（23:59）', () => {
  const allDay = mk({ id: 'allDay', title: '报告', dueDate: '2026-12-31', dueTime: null });
  const timed = mk({ id: 'timed', title: '报告', dueDate: '2026-12-31', dueTime: '18:00' });
  const nextDay = mk({ id: 'nextDay', title: '报告', dueDate: '2027-01-01' });
  const res = filterAndSort([allDay, nextDay, timed], '报告', LISTS);
  assert.deepStrictEqual(res.map((r) => r.task.id), ['timed', 'allDay', 'nextDay']);
});

test('filterAndSort 排除不匹配任务且不修改输入数组/任务', () => {
  const a = mk({ id: 'a', title: '报告', order: 0 });
  const u = mk({ id: 'u', title: '无关', order: 1 });
  const b = mk({ id: 'b', title: '季度报告', note: '报告', order: 2 });
  const input = [a, u, b];
  const snap = JSON.parse(JSON.stringify(input));
  const res = filterAndSort(input, '报告', LISTS);
  assert.deepStrictEqual(input, snap);
  assert.notStrictEqual(res, input);
  assert.deepStrictEqual(res.map((r) => r.task.id), ['b', 'a']);
  assert.strictEqual(res[0].task, b);
  assert.strictEqual(res[1].task, a);
  assert.deepStrictEqual(res[0].fields, { title: 3, steps: 0, note: 1, list: 0 });
});

test('filterAndSort 无结果与非法输入返回空数组', () => {
  assert.deepStrictEqual(filterAndSort([mk({ title: 'abc' })], 'zzz', LISTS), []);
  assert.deepStrictEqual(filterAndSort(null, '', LISTS), []);
  assert.deepStrictEqual(filterAndSort(undefined, '报告', LISTS), []);
});

test('filterAndSort 接受字符串查询与解析结果一致', () => {
  const tasks = [
    mk({ id: '1', title: '提交季度报告', dueDate: '2026-12-30' }),
    mk({ id: '2', title: '季度总结', note: '报告', dueDate: '2026-12-28' }),
    mk({ id: '3', title: '无关' }),
  ];
  const a = filterAndSort(tasks, '报告 季度', LISTS);
  const b = filterAndSort(tasks, parseQuery('报告 季度', LISTS), LISTS);
  assert.deepStrictEqual(a, b);
  assert.deepStrictEqual(a.map((r) => r.task.id), ['1', '2']);
});

/* ============================ highlight ============================ */

test('highlight 空文本与空 tokens', () => {
  assert.strictEqual(highlight('', ['a']), '');
  assert.strictEqual(highlight(null, ['a']), '');
  assert.strictEqual(highlight(undefined, ['a']), '');
  assert.strictEqual(highlight('a & b', []), 'a &amp; b');
  assert.strictEqual(highlight('a & b', null), 'a &amp; b');
  assert.strictEqual(highlight('<b>', undefined), '&lt;b&gt;');
});

test('highlight 基本命中并保留原大小写', () => {
  assert.strictEqual(highlight('Submit Report today', ['report']), 'Submit <mark>Report</mark> today');
  assert.strictEqual(highlight('报告和报告', ['报告']), '<mark>报告</mark>和<mark>报告</mark>');
});

test('highlight 多关键词相邻合并', () => {
  assert.strictEqual(highlight('提交季度报告', ['报告', '季度']), '提交<mark>季度报告</mark>');
  assert.strictEqual(highlight('提交季度报告', ['季度', '报告']), '提交<mark>季度报告</mark>');
});

test('highlight 非相邻关键词分别标记', () => {
  assert.strictEqual(highlight('报告与季度总结', ['报告', '季度']), '<mark>报告</mark>与<mark>季度</mark>总结');
});

test('highlight 重叠 token 合并', () => {
  assert.strictEqual(highlight('abcdef', ['abc', 'bcde']), '<mark>abcde</mark>f');
  assert.strictEqual(highlight('abcd', ['abc', 'bcd']), '<mark>abcd</mark>');
  assert.strictEqual(highlight('季度报告', ['季', '季度']), '<mark>季度</mark>报告');
  assert.strictEqual(highlight('aaa', ['aa']), '<mark>aaa</mark>');
});

test('highlight 转义 & < > 双引号 单引号', () => {
  assert.strictEqual(
    highlight('a & b < c > d "e" \'f\'', []),
    'a &amp; b &lt; c &gt; d &quot;e&quot; &#39;f&#39;'
  );
});

test('highlight 高亮片段内部同样转义，不产生可注入标签', () => {
  const out = highlight('<script>alert("x")</script>', ['script']);
  assert.strictEqual(out, '&lt;<mark>script</mark>&gt;alert(&quot;x&quot;)&lt;/<mark>script</mark>&gt;');
  assert.ok(out.indexOf('<script>') === -1);
  assert.ok(out.indexOf('</script>') === -1);
  assert.strictEqual(highlight('<img src=x onerror=alert(1)>', ['img', 'onerror']),
    '&lt;<mark>img</mark> src=x <mark>onerror</mark>=alert(1)&gt;');
});

test('highlight 不跨已转义实体误匹配（amp/lt/gt）', () => {
  assert.strictEqual(highlight('a & b < c', ['amp', 'lt', 'gt']), 'a &amp; b &lt; c');
  assert.strictEqual(highlight('a & b', ['&']), 'a <mark>&amp;</mark> b');
});

test('highlight 正则特殊字符按字面匹配', () => {
  assert.strictEqual(highlight('a.b axb', ['a.b']), '<mark>a.b</mark> axb');
  const text = 'a.b axb (x) [y] a+b a*b a?b a\\b';
  const tokens = ['a.b', '(x)', '[y]', 'a+b', 'a*b', 'a?b', 'a\\b'];
  assert.strictEqual(
    highlight(text, tokens),
    '<mark>a.b</mark> axb <mark>(x)</mark> <mark>[y]</mark> <mark>a+b</mark> <mark>a*b</mark> <mark>a?b</mark> <mark>a\\b</mark>'
  );
});

test('highlight 含 HTML 特殊字符的 token 命中', () => {
  assert.strictEqual(highlight('x<y & z', ['<y']), 'x<mark>&lt;y</mark> &amp; z');
});

test('highlight 忽略空/空白/空值 token', () => {
  assert.strictEqual(highlight('abc', ['', '  ', null, undefined, 'b']), 'a<mark>b</mark>c');
});

test('highlight 重复 token 不重复包裹且不修改 tokens 数组', () => {
  assert.strictEqual(highlight('ab', ['a', 'a']), '<mark>a</mark>b');
  const tokens = ['b', 'a'];
  highlight('ab', tokens);
  assert.deepStrictEqual(tokens, ['b', 'a']);
});

test('highlight 数字/中文混合', () => {
  assert.strictEqual(highlight('2026年季度报告', ['2026', '季度']), '<mark>2026</mark>年<mark>季度</mark>报告');
});

test('highlight 未命中时返回转义文本', () => {
  assert.strictEqual(highlight('a < b', ['zzz']), 'a &lt; b');
});

/* ============================ 辅助函数与导出 ============================ */

test('escapeHtml 转义五种字符并处理空值', () => {
  assert.strictEqual(escapeHtml('&<>"\''), '&amp;&lt;&gt;&quot;&#39;');
  assert.strictEqual(escapeHtml(null), '');
  assert.strictEqual(escapeHtml(undefined), '');
  assert.strictEqual(escapeHtml(0), '0');
  assert.strictEqual(escapeHtml(123), '123');
});

test('listNameOf 按 listId 查找列表名', () => {
  assert.strictEqual(listNameOf({ listId: 'work' }, LISTS), '工作');
  assert.strictEqual(listNameOf({ listId: 'work2' }, LISTS), '工作项目');
  assert.strictEqual(listNameOf({ listId: 'missing' }, LISTS), '');
  assert.strictEqual(listNameOf({ listId: 'work' }, null), '');
  assert.strictEqual(listNameOf(null, LISTS), '');
  assert.strictEqual(listNameOf({}, LISTS), '');
});

test('tokensFromQuery 支持字符串与解析结果', () => {
  assert.deepStrictEqual(tokensFromQuery('Report LIST:工作 is:done 2026', LISTS), ['report', '2026']);
  assert.deepStrictEqual(tokensFromQuery(parseQuery('A b')), ['a', 'b']);
  assert.deepStrictEqual(tokensFromQuery(null), []);
  assert.deepStrictEqual(tokensFromQuery(''), []);
});

test('模块导出完整 API 函数', () => {
  for (const name of ['parseQuery', 'matchTask', 'filterAndSort', 'highlight', 'escapeHtml', 'listNameOf', 'tokensFromQuery']) {
    assert.strictEqual(typeof search[name], 'function', name);
  }
});

test('浏览器 classic script 暴露 window.TodoSearch，且与 module.exports 同一对象', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'search.js'), 'utf8');

  const sandbox = {};
  sandbox.window = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'search.js' });
  const browserApi = sandbox.window.TodoSearch;
  assert.ok(browserApi && typeof browserApi === 'object');
  assert.strictEqual(typeof browserApi.parseQuery, 'function');
  assert.deepStrictEqual(Array.from(browserApi.parseQuery('报告 季度').tokens), ['报告', '季度']);
  assert.strictEqual(browserApi.highlight('提交季度报告', ['报告']), '提交季度<mark>报告</mark>');
  assert.deepStrictEqual(Object.keys(browserApi).sort(), Object.keys(search).sort());

  const mod = { exports: {} };
  const sandbox2 = { window: null, module: mod };
  sandbox2.window = sandbox2;
  vm.runInNewContext(code, sandbox2, { filename: 'search.js' });
  assert.strictEqual(sandbox2.window.TodoSearch, mod.exports);
  assert.strictEqual(typeof mod.exports.filterAndSort, 'function');
});

/* ============================ 汇总 ============================ */

if (failures.length) {
  console.error('\n' + failures.length + ' failed, ' + passed + ' passed');
  process.exit(1);
} else {
  console.log('\nAll ' + passed + ' tests passed.');
}
