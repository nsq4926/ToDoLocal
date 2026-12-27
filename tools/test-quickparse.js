'use strict';
/* 快速添加解析器回归测试（Node assert，零第三方依赖）
 * 运行：node tools/test-quickparse.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const quick = require('../src/quickparse.js');
const parseQuickAdd = quick.parseQuickAdd;

// 固定基准时间：2026-12-27（周日）10:00 本地时间
const NOW = new Date(2026, 11, 27, 10, 0, 0, 0);
const NOW_LATE = new Date(2026, 11, 27, 16, 0, 0, 0);
const NOW_EARLY = new Date(2026, 11, 27, 8, 0, 0, 0);
const NOW_AT_15 = new Date(2026, 11, 27, 15, 0, 0, 0);
const MON = new Date(2026, 11, 28, 10, 0, 0, 0); // 周一

const LISTS = [
  { id: 'work', name: '工作' },
  { id: 'life', name: '生活' }
];

const AMBIGUOUS_LISTS = [
  { id: 'work', name: '工作' },
  { id: 'work2', name: '工作项目' },
  { id: 'life', name: '生活' }
];

const DEFAULT_EMPTY = {
  dueDate: null,
  dueTime: null,
  remindOffsetMin: null,
  remindAt: null,
  important: false,
  listId: null,
  listName: null,
  repeat: 'none'
};

function iso(y, mo, d, h, mi) {
  return new Date(y, mo - 1, d, h, mi, 0, 0).toISOString();
}

function q(text, options, now, lists) {
  return parseQuickAdd(text, lists || LISTS, now === undefined ? NOW : now, options);
}

function assertDefaults(r) {
  for (const key of Object.keys(DEFAULT_EMPTY)) {
    assert.deepStrictEqual(r[key], DEFAULT_EMPTY[key], key + ' 应保持默认值');
  }
  assert.deepStrictEqual(r.chips, []);
}

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok ' + passed + ' - ' + name);
  } catch (err) {
    failed++;
    console.error('FAIL - ' + name);
    console.error(err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

/* ============================ API 与基础 ============================ */

test('API：返回字段齐全且无提醒时为默认空值', () => {
  const r = q('交报告');
  assert.deepStrictEqual(
    Object.keys(r).sort(),
    ['chips', 'dueDate', 'dueTime', 'important', 'listId', 'listName', 'raw', 'remindAt', 'remindOffsetMin', 'repeat', 'title'].sort()
  );
  assert.strictEqual(r.raw, '交报告');
  assert.strictEqual(r.title, '交报告');
  assertDefaults(r);
});

test('API：module.exports 暴露 parseQuickAdd 函数', () => {
  assert.strictEqual(typeof quick.parseQuickAdd, 'function');
});

test('API：浏览器 classic script 暴露 window.TodoQuickParse', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'quickparse.js'), 'utf8');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  assert.ok(sandbox.window.TodoQuickParse);
  assert.strictEqual(typeof sandbox.window.TodoQuickParse.parseQuickAdd, 'function');
  const r = sandbox.window.TodoQuickParse.parseQuickAdd('明天15点 交报告', LISTS, NOW);
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '15:00');
});

/* ============================ 核心示例与首尾规则 ============================ */

test('交报告 明天15点 ! #工作：尾部多片段 + 芯片', () => {
  const r = q('交报告 明天15点 ! #工作');
  assert.strictEqual(r.raw, '交报告 明天15点 ! #工作');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '15:00');
  assert.strictEqual(r.important, true);
  assert.strictEqual(r.listId, 'work');
  assert.strictEqual(r.listName, '工作');
  assert.strictEqual(r.repeat, 'none');
  assert.strictEqual(r.remindOffsetMin, null);
  assert.strictEqual(r.remindAt, null);
  assert.deepStrictEqual(r.chips.map((c) => c.kind), ['due', 'important', 'list']);
  assert.strictEqual(r.chips[0].label, '截止 明天 15:00');
  assert.strictEqual(r.chips[1].label, '重要');
  assert.strictEqual(r.chips[2].label, '工作');
  assert.deepStrictEqual(r.chips[0].value, { dueDate: '2026-12-28', dueTime: '15:00' });
});

test('明天15点 交报告 ! #工作：开头多片段', () => {
  const r = q('明天15点 交报告 ! #工作');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '15:00');
  assert.strictEqual(r.important, true);
  assert.strictEqual(r.listId, 'work');
});

test('! #工作 明天15点 交报告：连续首片段', () => {
  const r = q('! #工作 明天15点 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '15:00');
  assert.strictEqual(r.important, true);
  assert.strictEqual(r.listId, 'work');
});

test('明天3点交报告：开头日期+时间无空格', () => {
  const r = q('明天3点交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '03:00');
  assert.strictEqual(r.chips[0].label, '截止 明天 03:00');
});

test('交报告 明天15点：尾部日期+时间', () => {
  const r = q('交报告 明天15点');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '15:00');
});

test('关于明天的安排：中间日期不识别', () => {
  const r = q('关于明天的安排');
  assert.strictEqual(r.title, '关于明天的安排');
  assertDefaults(r);
});

test('明天的安排：边界处的「的」不误判为截止', () => {
  const r = q('明天的安排');
  assert.strictEqual(r.title, '明天的安排');
  assertDefaults(r);
});

test('明天交报告：开头日期无空格仍识别', () => {
  const r = q('明天交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, null);
});

test('明天 交报告：开头日期带空格', () => {
  const r = q('明天 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-28');
});

test('关于明天15点的安排：中间片段不识别', () => {
  const r = q('关于明天15点的安排');
  assert.strictEqual(r.title, '关于明天15点的安排');
  assertDefaults(r);
});

/* ============================ 日期 ============================ */

test('今天 交报告', () => {
  const r = q('今天 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-27');
  assert.strictEqual(r.dueTime, null);
});

test('后天 交报告', () => {
  const r = q('后天 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-29');
});

test('大后天 交报告', () => {
  const r = q('大后天 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-30');
});

test('12月31日 交报告', () => {
  const r = q('12月31日 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-31');
  assert.strictEqual(r.dueTime, null);
});

test('12月31号 交报告', () => {
  const r = q('12月31号 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-31');
});

test('12/31 交报告', () => {
  const r = q('12/31 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-31');
});

test('交报告 12.31：点分日期在尾部', () => {
  const r = q('交报告 12.31');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-31');
});

test('12.31 交报告：点分日期在开头不识别', () => {
  const r = q('12.31 交报告');
  assert.strictEqual(r.title, '12.31 交报告');
  assertDefaults(r);
});

test('v1.2 发布：不当成日期', () => {
  const r = q('v1.2 发布');
  assert.strictEqual(r.title, 'v1.2 发布');
  assertDefaults(r);
});

test('版本 v1.2：即使 1.2 本身是合法日期也不误判', () => {
  const jan1 = new Date(2027, 0, 1, 10, 0, 0, 0);
  const r = q('版本 v1.2', undefined, jan1);
  assert.strictEqual(r.title, '版本 v1.2');
  assertDefaults(r);
});

test('3天后 复诊', () => {
  const r = q('3天后 复诊');
  assert.strictEqual(r.title, '复诊');
  assert.strictEqual(r.dueDate, '2026-12-30');
  assert.strictEqual(r.dueTime, null);
});

test('复诊 3天后：尾部相对日期', () => {
  const r = q('复诊 3天后');
  assert.strictEqual(r.title, '复诊');
  assert.strictEqual(r.dueDate, '2026-12-30');
});

test('2周后 体检', () => {
  const r = q('2周后 体检');
  assert.strictEqual(r.title, '体检');
  assert.strictEqual(r.dueDate, '2027-01-10');
});

test('周五 开会：取未来最近的周五', () => {
  const r = q('周五 开会');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.dueDate, '2027-01-01');
});

test('周一 例会：周日时是明天', () => {
  const r = q('周一 例会');
  assert.strictEqual(r.title, '例会');
  assert.strictEqual(r.dueDate, '2026-12-28');
});

test('周一 例会：当天恰好周一时取当天', () => {
  const r = q('周一 例会', undefined, MON);
  assert.strictEqual(r.title, '例会');
  assert.strictEqual(r.dueDate, '2026-12-28');
});

test('星期二 会议', () => {
  const r = q('星期二 会议');
  assert.strictEqual(r.title, '会议');
  assert.strictEqual(r.dueDate, '2026-12-29');
});

test('周天 休息：周日当天', () => {
  const r = q('周天 休息');
  assert.strictEqual(r.title, '休息');
  assert.strictEqual(r.dueDate, '2026-12-27');
});

test('星期天 休息：周日当天', () => {
  const r = q('星期天 休息');
  assert.strictEqual(r.title, '休息');
  assert.strictEqual(r.dueDate, '2026-12-27');
});

test('下周三 评审', () => {
  const r = q('下周三 评审');
  assert.strictEqual(r.title, '评审');
  assert.strictEqual(r.dueDate, '2026-12-30');
});

test('下周一 例会：周日时是明天', () => {
  const r = q('下周一 例会');
  assert.strictEqual(r.title, '例会');
  assert.strictEqual(r.dueDate, '2026-12-28');
});

test('本周日 休息：本周内的今天', () => {
  const r = q('本周日 休息');
  assert.strictEqual(r.title, '休息');
  assert.strictEqual(r.dueDate, '2026-12-27');
});

test('本周五 开会：本周已过去，不识别', () => {
  const r = q('本周五 开会');
  assert.strictEqual(r.title, '本周五 开会');
  assertDefaults(r);
});

test('月底 报销', () => {
  const r = q('月底 报销');
  assert.strictEqual(r.title, '报销');
  assert.strictEqual(r.dueDate, '2026-12-31');
  assert.strictEqual(r.dueTime, null);
});

test('本月底 报销', () => {
  const r = q('本月底 报销');
  assert.strictEqual(r.title, '报销');
  assert.strictEqual(r.dueDate, '2026-12-31');
});

test('12月31日15:00 交报告：日期时间连写', () => {
  const r = q('12月31日15:00 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-31');
  assert.strictEqual(r.dueTime, '15:00');
});

test('12/31 15:00 交报告：斜杠日期+时间', () => {
  const r = q('12/31 15:00 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-31');
  assert.strictEqual(r.dueTime, '15:00');
});

test('交报告 12月31日：尾部月日', () => {
  const r = q('交报告 12月31日');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.dueDate, '2026-12-31');
});

test('非法日期 13月40日 / 2/30 / 2月29日 不识别', () => {
  for (const text of ['13月40日 交报告', '2/30 交报告', '2月29日 交报告']) {
    const r = q(text);
    assert.strictEqual(r.title, text, text);
    assertDefaults(r);
  }
});

test('带年份或斜杠粘连的日期不识别', () => {
  for (const text of ['12/31/2026 交报告', '交报告 2026/12/31']) {
    const r = q(text);
    assert.strictEqual(r.title, text, text);
    assertDefaults(r);
  }
});

/* ============================ 过去日期 ============================ */

test('过去日期：昨天 / 前天 / 上周X 不识别', () => {
  for (const text of ['昨天 交报告', '前天 开会', '上周三 开会', '开会 上周五', '昨天']) {
    const r = q(text);
    assert.strictEqual(r.title, text, text);
    assertDefaults(r);
  }
});

test('过去月日：12月25日 / 12/25 / 12.25 不识别', () => {
  for (const text of ['12月25日 交报告', '12/25 交报告', '交报告 12.25']) {
    const r = q(text);
    assert.strictEqual(r.title, text, text);
    assertDefaults(r);
  }
});

/* ============================ 时间与顺延 ============================ */

test('15:00 站会：已过顺延到明天且芯片注明', () => {
  const r = q('15:00 站会', undefined, NOW_LATE);
  assert.strictEqual(r.title, '站会');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '15:00');
  assert.ok(r.chips[0].label.indexOf('明天 15:00') !== -1);
  assert.ok(r.chips[0].label.indexOf('顺延') !== -1);
  assert.deepStrictEqual(r.chips[0].value, { dueDate: '2026-12-28', dueTime: '15:00' });
});

test('15:00 站会：尚未到点保持今天', () => {
  const r = q('15:00 站会');
  assert.strictEqual(r.title, '站会');
  assert.strictEqual(r.dueDate, '2026-12-27');
  assert.strictEqual(r.dueTime, '15:00');
  assert.strictEqual(r.chips[0].label, '截止 今天 15:00');
});

test('15:00 站会：时刻恰好等于 now 不算已过', () => {
  const r = q('15:00 站会', undefined, NOW_AT_15);
  assert.strictEqual(r.dueDate, '2026-12-27');
  assert.strictEqual(r.dueTime, '15:00');
});

test('下午3点半 开会', () => {
  const r = q('下午3点半 开会');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.dueDate, '2026-12-27');
  assert.strictEqual(r.dueTime, '15:30');
});

test('下午3点半 开会：已过顺延', () => {
  const r = q('下午3点半 开会', undefined, NOW_LATE);
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '15:30');
});

test('3pm 同步', () => {
  const r = q('3pm 同步');
  assert.strictEqual(r.title, '同步');
  assert.strictEqual(r.dueDate, '2026-12-27');
  assert.strictEqual(r.dueTime, '15:00');
});

test('3:30pm 同步', () => {
  const r = q('3:30pm 同步');
  assert.strictEqual(r.title, '同步');
  assert.strictEqual(r.dueTime, '15:30');
});

test('12am / 12pm 合理处理', () => {
  const am = q('12am 睡觉');
  assert.strictEqual(am.title, '睡觉');
  assert.strictEqual(am.dueTime, '00:00');
  assert.strictEqual(am.dueDate, '2026-12-28'); // 今天 00:00 已过
  const pm = q('12pm 吃饭');
  assert.strictEqual(pm.title, '吃饭');
  assert.strictEqual(pm.dueTime, '12:00');
  assert.strictEqual(pm.dueDate, '2026-12-27');
});

test('15点 / 15点30 / 15点半 / 15点30分 / 15点整', () => {
  assert.strictEqual(q('15点 开会').dueTime, '15:00');
  assert.strictEqual(q('15点30 开会').dueTime, '15:30');
  assert.strictEqual(q('15点半 开会').dueTime, '15:30');
  assert.strictEqual(q('15点30分 开会').dueTime, '15:30');
  assert.strictEqual(q('15点整 开会').dueTime, '15:00');
});

test('下午3点 / 晚上8点 / 早上9点 / 上午9点', () => {
  assert.strictEqual(q('下午3点 开会').dueTime, '15:00');
  assert.strictEqual(q('晚上8点 跑步').dueTime, '20:00');
  assert.strictEqual(q('早上9点 晨跑', undefined, NOW_EARLY).dueTime, '09:00');
  assert.strictEqual(q('上午9点 晨跑', undefined, NOW_EARLY).dueTime, '09:00');
});

test('中午12点 / 下午12点 = 12:00', () => {
  assert.strictEqual(q('中午12点 吃饭').dueTime, '12:00');
  assert.strictEqual(q('下午12点 吃饭').dueTime, '12:00');
});

test('晚上12点 转 00:00', () => {
  const r = q('晚上12点 睡觉');
  assert.strictEqual(r.dueTime, '00:00');
  assert.strictEqual(r.dueDate, '2026-12-28');
});

test('显式日期 + 已过时间不顺延（今天9点）', () => {
  const r = q('今天9点 开会');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.dueDate, '2026-12-27');
  assert.strictEqual(r.dueTime, '09:00');
});

test('非法时间：25:00 / 13pm / 3pmx 不识别', () => {
  for (const text of ['25:00 开会', '13pm 开会', '3pmx 开会']) {
    const r = q(text);
    assert.strictEqual(r.title, text, text);
    assertDefaults(r);
  }
});

test('3pm同步：无空格中文后续可识别', () => {
  const r = q('3pm同步');
  assert.strictEqual(r.title, '同步');
  assert.strictEqual(r.dueTime, '15:00');
});

/* ============================ 提醒 ============================ */

test('提前30分钟提醒 开会 明天10点', () => {
  const r = q('提前30分钟提醒 开会 明天10点');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '10:00');
  assert.strictEqual(r.remindOffsetMin, 30);
  assert.strictEqual(r.remindAt, iso(2026, 12, 28, 9, 30));
  assert.deepStrictEqual(r.chips.map((c) => c.kind), ['due', 'remind']);
  assert.strictEqual(r.chips[1].label, '提前30分钟提醒');
  assert.deepStrictEqual(r.chips[1].value, {
    remindOffsetMin: 30,
    remindAt: iso(2026, 12, 28, 9, 30)
  });
});

test('提前1小时提醒 开会 明天10点', () => {
  const r = q('提前1小时提醒 开会 明天10点');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.remindOffsetMin, 60);
  assert.strictEqual(r.remindAt, iso(2026, 12, 28, 9, 0));
  assert.strictEqual(r.chips[1].label, '提前1小时提醒');
});

test('提前2天提醒 开会 12月31日', () => {
  const r = q('提前2天提醒 开会 12月31日');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.remindOffsetMin, 2880);
  // 只有日期时按 23:59 计算截止时刻
  assert.strictEqual(r.remindAt, iso(2026, 12, 29, 23, 59));
  assert.strictEqual(r.chips[1].label, '提前2天提醒');
});

test('提前1周提醒 开会 12月31日10点', () => {
  const r = q('提前1周提醒 开会 12月31日10点');
  assert.strictEqual(r.remindOffsetMin, 10080);
  assert.strictEqual(r.remindAt, iso(2026, 12, 24, 10, 0));
  assert.strictEqual(r.chips[1].label, '提前1周提醒');
});

test('开会 提前30分钟提醒：无截止时丢弃相对提醒并保留原文', () => {
  const r = q('开会 提前30分钟提醒');
  assert.strictEqual(r.title, '开会 提前30分钟提醒');
  assert.strictEqual(r.remindOffsetMin, null);
  assert.strictEqual(r.remindAt, null);
  assert.strictEqual(r.dueDate, null);
  assert.deepStrictEqual(r.chips, []);
});

test('9点提醒 吃药：今天9点已过，顺延明天9点', () => {
  const r = q('9点提醒 吃药');
  assert.strictEqual(r.title, '吃药');
  assert.strictEqual(r.dueDate, null);
  assert.strictEqual(r.dueTime, null);
  assert.strictEqual(r.remindOffsetMin, null);
  assert.strictEqual(r.remindAt, iso(2026, 12, 28, 9, 0));
  assert.ok(r.chips[0].label.indexOf('明天 09:00') !== -1);
  assert.ok(r.chips[0].label.indexOf('顺延') !== -1);
});

test('吃药 9点提醒：尾部绝对提醒', () => {
  const r = q('吃药 9点提醒');
  assert.strictEqual(r.title, '吃药');
  assert.strictEqual(r.remindAt, iso(2026, 12, 28, 9, 0));
});

test('下午3点提醒 开会：未来时刻保持今天', () => {
  const r = q('下午3点提醒 开会');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.remindAt, iso(2026, 12, 27, 15, 0));
  assert.strictEqual(r.chips[0].label, '提醒 今天 15:00');
});

test('下午3点提醒 开会：已过顺延明天', () => {
  const r = q('下午3点提醒 开会', undefined, NOW_LATE);
  assert.strictEqual(r.remindAt, iso(2026, 12, 28, 15, 0));
  assert.ok(r.chips[0].label.indexOf('明天 15:00') !== -1);
  assert.ok(r.chips[0].label.indexOf('顺延') !== -1);
});

test('9点提醒 开会 明天10点：同时有截止日期时用该日期', () => {
  const r = q('9点提醒 开会 明天10点');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '10:00');
  assert.strictEqual(r.remindAt, iso(2026, 12, 28, 9, 0));
  assert.deepStrictEqual(r.chips.map((c) => c.kind), ['due', 'remind']);
});

test('开会 9点提醒 明天10点：提醒在中间片段位置也能稳定解析', () => {
  const r = q('开会 9点提醒 明天10点');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '10:00');
  assert.strictEqual(r.remindAt, iso(2026, 12, 28, 9, 0));
});

test('明天10点 9点提醒 开会：不把下一个时间吞成分钟', () => {
  const r = q('明天10点 9点提醒 开会');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '10:00');
  assert.strictEqual(r.remindAt, iso(2026, 12, 28, 9, 0));
});

test('开会 明天10点 9点提醒：尾部日期时间+更早提醒', () => {
  const r = q('开会 明天10点 9点提醒');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '10:00');
  assert.strictEqual(r.remindAt, iso(2026, 12, 28, 9, 0));
});

test('明天9点提醒 开会：带日期的绝对提醒不产生截止日期', () => {
  const r = q('明天9点提醒 开会');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.dueDate, null);
  assert.strictEqual(r.remindAt, iso(2026, 12, 28, 9, 0));
  assert.strictEqual(r.chips[0].label, '提醒 明天 09:00');
});

test('明天10点 提前1小时提醒 开会', () => {
  const r = q('明天10点 提前1小时提醒 开会');
  assert.strictEqual(r.title, '开会');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '10:00');
  assert.strictEqual(r.remindOffsetMin, 60);
  assert.strictEqual(r.remindAt, iso(2026, 12, 28, 9, 0));
});

test('开会 昨天9点提醒：过去日期后的时间不误判为提醒', () => {
  const r = q('开会 昨天9点提醒');
  assert.strictEqual(r.title, '开会 昨天9点提醒');
  assertDefaults(r);
});

test('开会 12月25日9点提醒：过去月日后的时间不误判为提醒', () => {
  const r = q('开会 12月25日9点提醒');
  assert.strictEqual(r.title, '开会 12月25日9点提醒');
  assertDefaults(r);
});

/* ============================ 重复 ============================ */

test('~工作日 站会', () => {
  const r = q('~工作日 站会');
  assert.strictEqual(r.title, '站会');
  assert.strictEqual(r.repeat, 'workdays');
  assert.deepStrictEqual(r.chips.map((c) => c.kind), ['repeat']);
  assert.strictEqual(r.chips[0].label, '重复 工作日');
  assert.strictEqual(r.chips[0].value, 'workdays');
});

test('~每天 背单词', () => {
  const r = q('~每天 背单词');
  assert.strictEqual(r.title, '背单词');
  assert.strictEqual(r.repeat, 'daily');
});

test('~每周 / ~每月 / ~每年 及尾部写法', () => {
  const weekly = q('周报 ~每周');
  assert.strictEqual(weekly.title, '周报');
  assert.strictEqual(weekly.repeat, 'weekly');
  const monthly = q('~每月 交房租');
  assert.strictEqual(monthly.title, '交房租');
  assert.strictEqual(monthly.repeat, 'monthly');
  const yearly = q('~每年 体检');
  assert.strictEqual(yearly.title, '体检');
  assert.strictEqual(yearly.repeat, 'yearly');
});

/* ============================ 重要 ============================ */

test('!重要 交报告', () => {
  const r = q('!重要 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.important, true);
  assert.strictEqual(r.chips[0].label, '重要');
  assert.strictEqual(r.chips[0].value, true);
});

test('! 交报告 / 交报告 ! / 交报告 !重要 / 全角！', () => {
  for (const text of ['! 交报告', '交报告 !', '交报告 !重要', '交报告！']) {
    const r = q(text);
    assert.strictEqual(r.title, '交报告', text);
    assert.strictEqual(r.important, true, text);
  }
});

test('!重要的事：长片段后接「的」时只剥离 !，保留标题', () => {
  const r = q('!重要的事');
  assert.strictEqual(r.title, '重要的事');
  assert.strictEqual(r.important, true);
});

/* ============================ 列表 ============================ */

test('#工作 写周报：唯一匹配', () => {
  const r = q('#工作 写周报');
  assert.strictEqual(r.title, '写周报');
  assert.strictEqual(r.listId, 'work');
  assert.strictEqual(r.listName, '工作');
  assert.strictEqual(r.chips[0].label, '工作');
  assert.deepStrictEqual(r.chips[0].value, { id: 'work', name: '工作' });
});

test('写周报 #工作：尾部列表片段', () => {
  const r = q('写周报 #工作');
  assert.strictEqual(r.title, '写周报');
  assert.strictEqual(r.listId, 'work');
  assert.strictEqual(r.listName, '工作');
});

test('#工 写周报：前缀唯一匹配', () => {
  const r = q('#工 写周报');
  assert.strictEqual(r.title, '写周报');
  assert.strictEqual(r.listId, 'work');
});

test('#工作 写周报：多个列表前缀命中时不生效，原文保留', () => {
  const r = q('#工作 写周报', undefined, NOW, AMBIGUOUS_LISTS);
  assert.strictEqual(r.title, '#工作 写周报');
  assert.strictEqual(r.listId, null);
  assert.strictEqual(r.listName, null);
  assert.deepStrictEqual(r.chips, []);
});

test('#不存在 写周报：未匹配不生效，原文保留', () => {
  const r = q('#不存在 写周报');
  assert.strictEqual(r.title, '#不存在 写周报');
  assert.strictEqual(r.listId, null);
  assert.deepStrictEqual(r.chips, []);
});

test('#wo 写周报：列表前缀不区分大小写', () => {
  const r = q('#wo 写周报', undefined, NOW, [{ id: 'w', name: 'Work' }]);
  assert.strictEqual(r.title, '写周报');
  assert.strictEqual(r.listId, 'w');
  assert.strictEqual(r.listName, 'Work');
});

test('#工作! 交报告：列表与重要连写', () => {
  const r = q('#工作! 交报告');
  assert.strictEqual(r.title, '交报告');
  assert.strictEqual(r.listId, 'work');
  assert.strictEqual(r.important, true);
});

/* ============================ options.disabled ============================ */

test('disabled: due 禁用时日期时间不识别', () => {
  const r = q('明天15点 交报告', { disabled: ['due'] });
  assert.strictEqual(r.title, '明天15点 交报告');
  assertDefaults(r);
});

test('disabled: due 禁用时其它类别仍识别', () => {
  const r = q('明天15点 交报告 !', { disabled: ['due'] });
  assert.strictEqual(r.title, '明天15点 交报告');
  assert.strictEqual(r.dueDate, null);
  assert.strictEqual(r.dueTime, null);
  assert.strictEqual(r.important, true);
  assert.deepStrictEqual(r.chips.map((c) => c.kind), ['important']);
});

test('disabled: remind 禁用时 9点提醒 不会被拆成截止时间', () => {
  const r = q('9点提醒 吃药', { disabled: ['remind'] });
  assert.strictEqual(r.title, '9点提醒 吃药');
  assertDefaults(r);
});

test('disabled: remind 禁用时提前提醒文字保留，其它片段仍识别', () => {
  const r = q('提前30分钟提醒 开会 明天10点', { disabled: ['remind'] });
  assert.strictEqual(r.title, '提前30分钟提醒 开会');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '10:00');
  assert.strictEqual(r.remindOffsetMin, null);
  assert.strictEqual(r.remindAt, null);
  assert.deepStrictEqual(r.chips.map((c) => c.kind), ['due']);
});

test('disabled: repeat 禁用时文本保留', () => {
  const r = q('~每天 背单词', { disabled: ['repeat'] });
  assert.strictEqual(r.title, '~每天 背单词');
  assert.strictEqual(r.repeat, 'none');
  assert.deepStrictEqual(r.chips, []);
});

test('disabled: important 禁用时文本保留', () => {
  const r = q('!重要 交报告', { disabled: ['important'] });
  assert.strictEqual(r.title, '!重要 交报告');
  assert.strictEqual(r.important, false);
  assert.deepStrictEqual(r.chips, []);
});

test('disabled: list 禁用时文本保留', () => {
  const r = q('#工作 写周报', { disabled: ['list'] });
  assert.strictEqual(r.title, '#工作 写周报');
  assert.strictEqual(r.listId, null);
  assert.deepStrictEqual(r.chips, []);
});

test('disabled: 尾部重要标记禁用后仍解析同侧 due', () => {
  const r = q('交报告 明天15点 !', { disabled: ['important'] });
  assert.strictEqual(r.title, '交报告 !');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '15:00');
  assert.strictEqual(r.important, false);
  assert.deepStrictEqual(r.chips.map((c) => c.kind), ['due']);
});

test('disabled: 尾部列表禁用后仍解析同侧 due', () => {
  const r = q('交报告 明天15点 #工作', { disabled: ['list'] });
  assert.strictEqual(r.title, '交报告 #工作');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '15:00');
  assert.strictEqual(r.listId, null);
  assert.deepStrictEqual(r.chips.map((c) => c.kind), ['due']);
});

test('边界未知或歧义 # 不阻断前置相对日期时间', () => {
  for (const tail of ['#不存在', '#']) {
    const r = q('交报告 明天15点 ' + tail);
    assert.strictEqual(r.title, '交报告 ' + tail, tail);
    assert.strictEqual(r.dueDate, '2026-12-28', tail);
    assert.strictEqual(r.dueTime, '15:00', tail);
    assert.deepStrictEqual(r.chips.map((c) => c.kind), ['due'], tail);
  }
});

test('disabled: 头部禁用片段不阻断后续其它类别', () => {
  const r = q('!重要 #工作 明天15点 交报告', { disabled: ['important', 'list'] });
  assert.strictEqual(r.title, '!重要 #工作 交报告');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '15:00');
  assert.deepStrictEqual(r.chips.map((c) => c.kind), ['due']);
});

/* ============================ 标题清理与空标题回退 ============================ */

test('标题清理：压缩多余空格并去首尾空白，raw 保持原文', () => {
  const raw = '  明天15点   交报告  写总结  ';
  const r = q(raw);
  assert.strictEqual(r.raw, raw);
  assert.strictEqual(r.title, '交报告 写总结');
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '15:00');
});

test('标点分隔：明天15点，交报告 / 交报告。 明天15点', () => {
  const a = q('明天15点，交报告');
  assert.strictEqual(a.title, '交报告');
  assert.strictEqual(a.dueDate, '2026-12-28');
  const b = q('交报告。 明天15点');
  assert.strictEqual(b.title, '交报告');
  assert.strictEqual(b.dueDate, '2026-12-28');
});

test('清理后标题为空：放弃全部识别，按原文返回', () => {
  for (const text of ['明天15点', '!', '#工作', '~每天', '提前30分钟提醒', '9点提醒', '12月31日']) {
    const r = q(text);
    assert.strictEqual(r.raw, text, text);
    assert.strictEqual(r.title, text, text);
    assertDefaults(r);
  }
});

test('清理后标题为空（组合片段）同样回退', () => {
  const r = q('明天15点 !');
  assert.strictEqual(r.raw, '明天15点 !');
  assert.strictEqual(r.title, '明天15点 !');
  assertDefaults(r);
});

test('纯空白输入：无识别且不抛异常', () => {
  const r = q('   ');
  assert.strictEqual(r.raw, '   ');
  assert.strictEqual(r.title, '   ');
  assertDefaults(r);
});

/* ============================ 汇总 ============================ */

if (failed > 0) {
  console.error('\n' + failed + ' failed, ' + passed + ' passed');
} else {
  console.log('\nAll ' + passed + ' tests passed.');
}
