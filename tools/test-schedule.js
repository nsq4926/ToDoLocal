'use strict';

/* 零依赖单元测试：node tools/test-schedule.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const S = require('../src/schedule.js');

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`ok ${passed} - ${name}`);
  } catch (err) {
    failures.push({ name: name, err: err });
    console.error(`FAIL - ${name}`);
    console.error(err && err.stack ? err.stack : String(err));
  }
}

/** 本地时间戳：月份按自然月 1..12 传入。 */
function localMs(y, mo, d, h, mi, s) {
  return new Date(y, mo - 1, d, h == null ? 12 : h, mi || 0, s || 0, 0).getTime();
}

function isoMs(iso) {
  return new Date(iso).getTime();
}

/* ============================ 基础工具 ============================ */

test('pad2 补零', () => {
  assert.strictEqual(S.pad2(0), '00');
  assert.strictEqual(S.pad2(5), '05');
  assert.strictEqual(S.pad2(12), '12');
  assert.strictEqual(S.pad2(31), '31');
});

test('dateStr 输出本地 YYYY-MM-DD', () => {
  assert.strictEqual(S.dateStr(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
  assert.strictEqual(S.dateStr(new Date(2026, 11, 27, 0, 0)), '2026-12-27');
});

test('todayStr 支持 Date、时间戳与默认当前时间', () => {
  assert.strictEqual(S.todayStr(new Date(2026, 11, 27, 1, 2)), '2026-12-27');
  assert.strictEqual(S.todayStr(new Date(2026, 11, 27, 1, 2).getTime()), '2026-12-27');
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(S.todayStr()));
});

test('parseYMD 解析合法日期为本地零点', () => {
  const d = S.parseYMD('2026-02-28');
  assert.ok(d instanceof Date);
  assert.strictEqual(d.getFullYear(), 2026);
  assert.strictEqual(d.getMonth(), 1);
  assert.strictEqual(d.getDate(), 28);
  assert.strictEqual(d.getHours(), 0);
  assert.strictEqual(d.getMinutes(), 0);
  assert.strictEqual(d.getTime(), localMs(2026, 2, 28, 0, 0, 0));
});

test('parseYMD 拒绝非法格式与不存在的日期', () => {
  for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '2026-01-32', '2026-2-3', '2026/01/01', '', 'abc', '20260101', null, undefined, 20260101]) {
    assert.strictEqual(S.parseYMD(bad), null, `应该拒绝: ${String(bad)}`);
  }
});

test('parseYMD 正确处理闰年 2 月 29 日', () => {
  const leap = S.parseYMD('2024-02-29');
  assert.ok(leap instanceof Date);
  assert.strictEqual(S.dateStr(leap), '2024-02-29');
  assert.strictEqual(S.parseYMD('2025-02-29'), null);
});

test('isValidDateStr 校验日期', () => {
  assert.strictEqual(S.isValidDateStr('2026-12-31'), true);
  assert.strictEqual(S.isValidDateStr('2024-02-29'), true);
  assert.strictEqual(S.isValidDateStr('2026-02-29'), false);
  assert.strictEqual(S.isValidDateStr('2026-1-1'), false);
  assert.strictEqual(S.isValidDateStr(null), false);
});

test('isValidTimeStr 校验 HH:MM', () => {
  assert.strictEqual(S.isValidTimeStr('00:00'), true);
  assert.strictEqual(S.isValidTimeStr('09:05'), true);
  assert.strictEqual(S.isValidTimeStr('23:59'), true);
  assert.strictEqual(S.isValidTimeStr('24:00'), false);
  assert.strictEqual(S.isValidTimeStr('9:05'), false);
  assert.strictEqual(S.isValidTimeStr('23:60'), false);
  assert.strictEqual(S.isValidTimeStr('12:00:00'), false);
  assert.strictEqual(S.isValidTimeStr(''), false);
  assert.strictEqual(S.isValidTimeStr(null), false);
});

test('dueStamp 使用日期与 dueTime（本地时间）', () => {
  assert.strictEqual(S.dueStamp({ dueDate: '2026-01-31', dueTime: '18:00' }), localMs(2026, 1, 31, 18, 0, 0));
  assert.strictEqual(S.dueStamp({ dueDate: '2026-01-31', dueTime: '00:00' }), localMs(2026, 1, 31, 0, 0, 0));
});

test('dueStamp 无时间按当天 23:59:00', () => {
  assert.strictEqual(S.dueStamp({ dueDate: '2026-01-31' }), localMs(2026, 1, 31, 23, 59, 0));
  assert.strictEqual(S.dueStamp({ dueDate: '2026-01-31', dueTime: null }), localMs(2026, 1, 31, 23, 59, 0));
  assert.strictEqual(S.dueStamp({ dueDate: '2026-01-31', dueTime: '' }), localMs(2026, 1, 31, 23, 59, 0));
});

test('dueStamp 无效输入返回 NaN', () => {
  assert.ok(Number.isNaN(S.dueStamp(null)));
  assert.ok(Number.isNaN(S.dueStamp({})));
  assert.ok(Number.isNaN(S.dueStamp({ dueDate: '2026-02-30' })));
  assert.ok(Number.isNaN(S.dueStamp({ dueDate: '2026-01-31', dueTime: '25:00' })));
  assert.ok(Number.isNaN(S.dueStamp({ dueDate: '2026-01-31', dueTime: '9:05' })));
});

/* ============================ 重复规则枚举与归一 ============================ */

test('REPEATS 枚举顺序与文案', () => {
  assert.deepStrictEqual(S.REPEATS, [
    { id: 'none', label: '不重复' },
    { id: 'daily', label: '每天' },
    { id: 'weekly', label: '每周' },
    { id: 'monthly', label: '每月' },
    { id: 'workdays', label: '工作日' },
    { id: 'yearly', label: '每年' },
    { id: 'custom', label: '自定义' },
  ]);
});

test('normalizeRepeatValue 非法值归一为 none', () => {
  assert.strictEqual(S.normalizeRepeatValue('monthly'), 'monthly');
  assert.strictEqual(S.normalizeRepeatValue('none'), 'none');
  assert.strictEqual(S.normalizeRepeatValue('yearlyy'), 'none');
  assert.strictEqual(S.normalizeRepeatValue(''), 'none');
  assert.strictEqual(S.normalizeRepeatValue(undefined), 'none');
  assert.strictEqual(S.normalizeRepeatValue(null), 'none');
});

test('normalizeRepeatRule 默认、钳制与单位归一', () => {
  assert.deepStrictEqual(S.normalizeRepeatRule(null), { interval: 1, unit: 'day' });
  assert.deepStrictEqual(S.normalizeRepeatRule(undefined), { interval: 1, unit: 'day' });
  assert.deepStrictEqual(S.normalizeRepeatRule({ interval: 0, unit: 'week' }), { interval: 1, unit: 'week' });
  assert.deepStrictEqual(S.normalizeRepeatRule({ interval: -5, unit: 'month' }), { interval: 1, unit: 'month' });
  assert.deepStrictEqual(S.normalizeRepeatRule({ interval: 1000, unit: 'year' }), { interval: 999, unit: 'year' });
  assert.deepStrictEqual(S.normalizeRepeatRule({ interval: '3', unit: 'year' }), { interval: 3, unit: 'year' });
  assert.deepStrictEqual(S.normalizeRepeatRule({ interval: 'abc', unit: 'day' }), { interval: 1, unit: 'day' });
  assert.deepStrictEqual(S.normalizeRepeatRule({ interval: 2, unit: 'weeks' }), { interval: 2, unit: 'day' });
  assert.deepStrictEqual(S.normalizeRepeatRule({ interval: 2 }), { interval: 2, unit: 'day' });
});

test('repeatLabel 输出中文标签', () => {
  assert.strictEqual(S.repeatLabel('none'), '不重复');
  assert.strictEqual(S.repeatLabel('daily'), '每天');
  assert.strictEqual(S.repeatLabel('weekly'), '每周');
  assert.strictEqual(S.repeatLabel('monthly'), '每月');
  assert.strictEqual(S.repeatLabel('workdays'), '工作日');
  assert.strictEqual(S.repeatLabel('yearly'), '每年');
  assert.strictEqual(S.repeatLabel('custom', { interval: 3, unit: 'day' }), '每 3 天');
  assert.strictEqual(S.repeatLabel('custom', { interval: 2, unit: 'week' }), '每 2 周');
  assert.strictEqual(S.repeatLabel('custom', { interval: 6, unit: 'month' }), '每 6 月');
  assert.strictEqual(S.repeatLabel('custom', { interval: 2, unit: 'year' }), '每 2 年');
  assert.strictEqual(S.repeatLabel('custom', null), '每 1 天');
  assert.strictEqual(S.repeatLabel('bogus'), '不重复');
});

/* ============================ nextDue ============================ */

test('nextDue 无有效 dueDate 返回无截止结构（D7）', () => {
  const t = { repeat: 'daily', dueTime: '18:00', repeatRule: { interval: 5, unit: 'week' } };
  assert.deepStrictEqual(S.nextDue(t, localMs(2026, 1, 31)), {
    dueDate: null,
    dueTime: null,
    repeatAnchorDay: null,
    repeatRule: { interval: 5, unit: 'week' },
  });
});

test('nextDue 非法 dueDate 返回无截止结构', () => {
  const t = { dueDate: '2026-02-30', repeat: 'monthly' };
  assert.deepStrictEqual(S.nextDue(t, localMs(2026, 1, 31)), {
    dueDate: null,
    dueTime: null,
    repeatAnchorDay: null,
    repeatRule: { interval: 1, unit: 'day' },
  });
});

test('nextDue 每月 1/31 → 2/28（平年），保留 anchor 31 与 dueTime（D1/D2）', () => {
  const r = S.nextDue(
    { dueDate: '2026-01-31', dueTime: '18:00', repeat: 'monthly' },
    localMs(2026, 1, 31, 12, 0)
  );
  assert.deepStrictEqual(r, {
    dueDate: '2026-02-28',
    dueTime: '18:00',
    repeatAnchorDay: 31,
    repeatRule: { interval: 1, unit: 'day' },
  });
});

test('nextDue 每月 2/28（anchor 31）→ 3/31，不二次漂移', () => {
  const r = S.nextDue(
    { dueDate: '2026-02-28', dueTime: '18:00', repeat: 'monthly', repeatAnchorDay: 31 },
    localMs(2026, 2, 28, 12, 0)
  );
  assert.strictEqual(r.dueDate, '2026-03-31');
  assert.strictEqual(r.dueTime, '18:00');
  assert.strictEqual(r.repeatAnchorDay, 31);
});

test('nextDue 每月 1/30 → 2/28（anchor 30）→ 3/30', () => {
  const r1 = S.nextDue(
    { dueDate: '2026-01-30', repeat: 'monthly' },
    localMs(2026, 1, 30, 12, 0)
  );
  assert.strictEqual(r1.dueDate, '2026-02-28');
  assert.strictEqual(r1.repeatAnchorDay, 30);
  const r2 = S.nextDue(
    { dueDate: r1.dueDate, repeat: 'monthly', repeatAnchorDay: r1.repeatAnchorDay },
    localMs(2026, 2, 28, 12, 0)
  );
  assert.strictEqual(r2.dueDate, '2026-03-30');
  assert.strictEqual(r2.repeatAnchorDay, 30);
});

test('nextDue 每月 3/31 → 4/30', () => {
  const r = S.nextDue(
    { dueDate: '2026-03-31', repeat: 'monthly' },
    localMs(2026, 3, 31, 12, 0)
  );
  assert.strictEqual(r.dueDate, '2026-04-30');
  assert.strictEqual(r.repeatAnchorDay, 31);
});

test('nextDue 每年 闰年 2/29 → 次年 2/28，后续按 anchor 29 钳制', () => {
  const r1 = S.nextDue(
    { dueDate: '2024-02-29', repeat: 'yearly' },
    localMs(2024, 2, 29, 12, 0)
  );
  assert.strictEqual(r1.dueDate, '2025-02-28');
  assert.strictEqual(r1.repeatAnchorDay, 29);

  const r2 = S.nextDue(
    { dueDate: '2025-02-28', repeat: 'yearly', repeatAnchorDay: 29 },
    localMs(2025, 2, 28, 12, 0)
  );
  assert.strictEqual(r2.dueDate, '2026-02-28');
  assert.strictEqual(r2.repeatAnchorDay, 29);

  const r3 = S.nextDue(
    { dueDate: '2027-02-28', repeat: 'yearly', repeatAnchorDay: 29 },
    localMs(2027, 2, 28, 12, 0)
  );
  assert.strictEqual(r3.dueDate, '2028-02-29');
});

test('nextDue 每日逾期 5 天完成后下一期不早于今天（D3）', () => {
  const completedAt = localMs(2026, 12, 27, 19, 19, 0);
  const r = S.nextDue(
    { dueDate: '2026-12-22', repeat: 'daily' },
    completedAt
  );
  assert.strictEqual(r.dueDate, '2026-12-27');
  assert.ok(r.dueDate >= S.todayStr(completedAt));
});

test('nextDue 每日带 dueTime 逾期完成跳到未来时刻（D3）', () => {
  const completedAt = localMs(2026, 12, 27, 19, 19, 0);
  const r = S.nextDue(
    { dueDate: '2026-12-22', dueTime: '09:00', repeat: 'daily' },
    completedAt
  );
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '09:00');
  assert.ok(S.dueStamp(r) > completedAt);
});

test('nextDue 每日正常 +1 天', () => {
  const r = S.nextDue(
    { dueDate: '2026-12-27', dueTime: '09:00', repeat: 'daily' },
    localMs(2026, 12, 27, 8, 0)
  );
  assert.strictEqual(r.dueDate, '2026-12-28');
  assert.strictEqual(r.dueTime, '09:00');
});

test('nextDue 每周 +7 天并保留时间', () => {
  const r = S.nextDue(
    { dueDate: '2026-01-01', dueTime: '18:00', repeat: 'weekly' },
    localMs(2026, 1, 1, 12, 0)
  );
  assert.strictEqual(r.dueDate, '2026-01-08');
  assert.strictEqual(r.dueTime, '18:00');
});

test('nextDue 工作日：周五 → 下周一', () => {
  const r = S.nextDue(
    { dueDate: '2026-01-02', repeat: 'workdays' },
    localMs(2026, 1, 2, 12, 0)
  );
  assert.strictEqual(S.parseYMD('2026-01-02').getDay(), 5); // 周五
  assert.strictEqual(r.dueDate, '2026-01-05');
});

test('nextDue 工作日：周末 → 下周一', () => {
  const r = S.nextDue(
    { dueDate: '2026-01-03', repeat: 'workdays' },
    localMs(2026, 1, 3, 12, 0)
  );
  assert.strictEqual(S.parseYMD('2026-01-03').getDay(), 6); // 周六
  assert.strictEqual(r.dueDate, '2026-01-05');
});

test('nextDue 工作日逾期完成后继续推进到未来工作日', () => {
  const r = S.nextDue(
    { dueDate: '2026-01-02', dueTime: '09:00', repeat: 'workdays' },
    localMs(2026, 1, 5, 12, 0)
  );
  assert.strictEqual(r.dueDate, '2026-01-06'); // 周二
  assert.ok(S.dueStamp(r) > localMs(2026, 1, 5, 12, 0));
});

test('nextDue 自定义每 3 天 → +3 天', () => {
  const r = S.nextDue(
    { dueDate: '2026-01-31', repeat: 'custom', repeatRule: { interval: 3, unit: 'day' } },
    localMs(2026, 1, 31, 12, 0)
  );
  assert.strictEqual(r.dueDate, '2026-02-03');
  assert.deepStrictEqual(r.repeatRule, { interval: 3, unit: 'day' });
});

test('nextDue 自定义每 2 周 → +14 天', () => {
  const r = S.nextDue(
    { dueDate: '2026-01-01', repeat: 'custom', repeatRule: { interval: 2, unit: 'week' } },
    localMs(2026, 1, 1, 12, 0)
  );
  assert.strictEqual(r.dueDate, '2026-01-15');
});

test('nextDue 自定义每 2 月月末钳制', () => {
  const r1 = S.nextDue(
    { dueDate: '2026-01-31', repeat: 'custom', repeatRule: { interval: 2, unit: 'month' } },
    localMs(2026, 1, 31, 12, 0)
  );
  assert.strictEqual(r1.dueDate, '2026-03-31');
  assert.strictEqual(r1.repeatAnchorDay, 31);

  const r2 = S.nextDue(
    { dueDate: '2026-12-31', repeat: 'custom', repeatRule: { interval: 2, unit: 'month' } },
    localMs(2026, 12, 31, 12, 0)
  );
  assert.strictEqual(r2.dueDate, '2027-02-28');
  assert.strictEqual(r2.repeatAnchorDay, 31);
});

test('nextDue 自定义每 2 年闰日按 anchor 钳制', () => {
  const r = S.nextDue(
    { dueDate: '2024-02-29', repeat: 'custom', repeatRule: { interval: 2, unit: 'year' } },
    localMs(2024, 2, 29, 12, 0)
  );
  assert.strictEqual(r.dueDate, '2026-02-28');
  assert.strictEqual(r.repeatAnchorDay, 29);
});

test('nextDue none 与非法 repeat 不崩溃且归一为 none', () => {
  const completedAt = localMs(2030, 1, 1);
  const none = S.nextDue(
    { dueDate: '2026-01-31', dueTime: '18:00', repeat: 'none' },
    completedAt
  );
  assert.strictEqual(none.dueDate, '2026-01-31');
  assert.strictEqual(none.dueTime, '18:00');
  assert.strictEqual(none.repeatAnchorDay, 31);
  assert.deepStrictEqual(none.repeatRule, { interval: 1, unit: 'day' });

  const invalid = S.nextDue(
    { dueDate: '2026-01-31', dueTime: '18:00', repeat: 'yearlyy' },
    completedAt
  );
  assert.strictEqual(invalid.dueDate, '2026-01-31');
  assert.strictEqual(invalid.dueTime, '18:00');
});

test('nextDue 支持 completedAt 为 Date 对象', () => {
  const r = S.nextDue(
    { dueDate: '2026-01-31', repeat: 'daily' },
    new Date(2026, 0, 31, 12, 0, 0)
  );
  assert.strictEqual(r.dueDate, '2026-02-01');
});

test('nextDue 自定义非法规则按默认每 1 天推进', () => {
  const r = S.nextDue(
    { dueDate: '2026-01-31', repeat: 'custom', repeatRule: { interval: 0, unit: 'weird' } },
    localMs(2026, 1, 31, 12, 0)
  );
  assert.strictEqual(r.dueDate, '2026-02-01');
  assert.deepStrictEqual(r.repeatRule, { interval: 1, unit: 'day' });
});

/* ============================ 提醒 ============================ */

test('deriveRemindOffset 提前 1 天返回 1440 分钟', () => {
  const due = localMs(2026, 1, 31, 18, 0);
  const remindAt = new Date(localMs(2026, 1, 30, 18, 0)).toISOString();
  assert.strictEqual(S.deriveRemindOffset({ dueDate: '2026-01-31', dueTime: '18:00', remindAt: remindAt }), 1440);
  assert.strictEqual(S.deriveRemindOffset({ dueDate: '2026-01-31', dueTime: '18:00', remindAt: new Date(due - 90 * 1000).toISOString() }), 2);
});

test('deriveRemindOffset 提醒晚于截止（负偏移）钳为 0', () => {
  const due = localMs(2026, 1, 31, 18, 0);
  assert.strictEqual(
    S.deriveRemindOffset({ dueDate: '2026-01-31', dueTime: '18:00', remindAt: new Date(due + 3600000).toISOString() }),
    0
  );
  assert.strictEqual(
    S.deriveRemindOffset({ dueDate: '2026-01-31', dueTime: '18:00', remindAt: new Date(due).toISOString() }),
    0
  );
});

test('deriveRemindOffset 无截止或无效输入返回 null', () => {
  const remindAt = new Date(localMs(2026, 1, 30, 18, 0)).toISOString();
  assert.strictEqual(S.deriveRemindOffset({ remindAt: remindAt }), null);
  assert.strictEqual(S.deriveRemindOffset({ dueDate: '2026-02-30', remindAt: remindAt }), null);
  assert.strictEqual(S.deriveRemindOffset({ dueDate: '2026-01-31', remindAt: 'not-a-date' }), null);
  assert.strictEqual(S.deriveRemindOffset({ dueDate: '2026-01-31' }), null);
  assert.strictEqual(S.deriveRemindOffset(null), null);
});

test('computeRemindAt 优先用 remindOffsetMin 计算', () => {
  const task = {
    dueDate: '2026-01-31',
    dueTime: '18:00',
    remindOffsetMin: 30,
    remindAt: new Date(localMs(2020, 1, 1, 0, 0)).toISOString(),
  };
  assert.strictEqual(S.computeRemindAt(task), localMs(2026, 1, 31, 17, 30));
  assert.strictEqual(S.computeRemindAt(Object.assign({}, task, { remindOffsetMin: 0 })), localMs(2026, 1, 31, 18, 0));
});

test('computeRemindAt 无偏移时回退 legacy remindAt', () => {
  const legacy = new Date(localMs(2026, 1, 30, 17, 0)).toISOString();
  assert.strictEqual(S.computeRemindAt({ dueDate: '2026-01-31', dueTime: '18:00', remindAt: legacy }), isoMs(legacy));
  assert.strictEqual(S.computeRemindAt({ dueDate: '2026-01-31', dueTime: '18:00', remindOffsetMin: null, remindAt: legacy }), isoMs(legacy));
  assert.strictEqual(S.computeRemindAt({ dueDate: '2026-01-31', dueTime: '18:00', remindOffsetMin: '30', remindAt: legacy }), isoMs(legacy));
});

test('computeRemindAt 无截止日期时偏移不可用，回退 legacy 或 null', () => {
  const legacy = new Date(localMs(2026, 1, 30, 17, 0)).toISOString();
  assert.strictEqual(S.computeRemindAt({ remindOffsetMin: 30, remindAt: legacy }), isoMs(legacy));
  assert.strictEqual(S.computeRemindAt({ remindOffsetMin: 30 }), null);
});

test('computeRemindAt 无效输入返回 null', () => {
  assert.strictEqual(S.computeRemindAt(null), null);
  assert.strictEqual(S.computeRemindAt({ dueDate: '2026-01-31', dueTime: '18:00', remindOffsetMin: -5, remindAt: 'bad' }), null);
  assert.strictEqual(S.computeRemindAt({ dueDate: '2026-01-31', dueTime: '25:00', remindOffsetMin: 30 }), null);
});

test('remindAtFromOffset 返回 ISO 字符串', () => {
  const iso = S.remindAtFromOffset('2026-01-31', '18:00', 90);
  assert.strictEqual(typeof iso, 'string');
  assert.strictEqual(isoMs(iso), localMs(2026, 1, 31, 16, 30));
  const zero = S.remindAtFromOffset('2026-01-31', '18:00', 0);
  assert.strictEqual(isoMs(zero), localMs(2026, 1, 31, 18, 0));
});

test('remindAtFromOffset 无效输入返回 null', () => {
  assert.strictEqual(S.remindAtFromOffset('2026-02-30', '18:00', 30), null);
  assert.strictEqual(S.remindAtFromOffset('2026-01-31', '25:00', 30), null);
  assert.strictEqual(S.remindAtFromOffset('2026-01-31', '18:00', -1), null);
  assert.strictEqual(S.remindAtFromOffset('2026-01-31', '18:00', undefined), null);
});

test('defaultRemindFor 在未来时直接返回截止前提醒', () => {
  const iso = S.defaultRemindFor('2026-12-30', '17:00', { n: 1, unit: 'day' }, localMs(2026, 12, 27, 10, 0));
  assert.strictEqual(typeof iso, 'string');
  assert.strictEqual(isoMs(iso), localMs(2026, 12, 29, 17, 0));
});

test('defaultRemindFor 今天截止且默认提前量已过 → 回退到截止前 1 小时', () => {
  const now = localMs(2026, 12, 27, 10, 0);
  const iso = S.defaultRemindFor('2026-12-27', '17:00', { n: 1, unit: 'day' }, now);
  assert.strictEqual(typeof iso, 'string');
  assert.strictEqual(isoMs(iso), localMs(2026, 12, 27, 16, 0));
  assert.ok(isoMs(iso) > now);
});

test('defaultRemindFor 今天截止且已过截止前 1 小时 → null（R3）', () => {
  const now = localMs(2026, 12, 27, 19, 0);
  assert.strictEqual(S.defaultRemindFor('2026-12-27', '17:00', { n: 1, unit: 'day' }, now), null);
});

test('defaultRemindFor 截止前 1 小时也已过去 → null', () => {
  const now = localMs(2026, 12, 27, 10, 0);
  assert.strictEqual(S.defaultRemindFor('2026-12-27', '10:30', { n: 1, unit: 'day' }, now), null);
});

test('defaultRemindFor 无有效截止日期返回 null（R4）', () => {
  const now = localMs(2026, 12, 27, 10, 0);
  assert.strictEqual(S.defaultRemindFor(null, '17:00', { n: 1, unit: 'day' }, now), null);
  assert.strictEqual(S.defaultRemindFor('2026-02-30', '17:00', { n: 1, unit: 'day' }, now), null);
  assert.strictEqual(S.defaultRemindFor('2026-12-30', '25:00', { n: 1, unit: 'day' }, now), null);
});

test('defaultRemindFor 支持小时与周作为提前单位', () => {
  const now = localMs(2026, 12, 27, 10, 0);
  const hourIso = S.defaultRemindFor('2026-12-28', '10:00', { n: 2, unit: 'hour' }, now);
  assert.strictEqual(isoMs(hourIso), localMs(2026, 12, 28, 8, 0));

  const weekIso = S.defaultRemindFor('2027-01-05', '17:00', { n: 1, unit: 'week' }, now);
  assert.strictEqual(isoMs(weekIso), localMs(2026, 12, 29, 17, 0));
});

test('defaultRemindFor 永不返回过去时间', () => {
  const cases = [
    ['2026-12-27', '17:00', { n: 1, unit: 'day' }, localMs(2026, 12, 27, 10, 0)],
    ['2026-12-27', '17:00', { n: 1, unit: 'day' }, localMs(2026, 12, 27, 19, 0)],
    ['2026-12-27', '23:00', { n: 3, unit: 'hour' }, localMs(2026, 12, 27, 21, 30)],
    ['2026-12-28', '17:00', { n: 1, unit: 'day' }, localMs(2026, 12, 27, 19, 0)],
  ];
  for (const c of cases) {
    const iso = S.defaultRemindFor(c[0], c[1], c[2], c[3]);
    if (iso !== null) {
      assert.ok(isoMs(iso) > c[3], `提醒不应在过去: ${iso}`);
    }
  }
});

test('safeRemindAt 未来返回 ISO', () => {
  const base = localMs(2026, 1, 31, 18, 0);
  const now = localMs(2026, 1, 31, 16, 0);
  const iso = S.safeRemindAt(base, 30, now);
  assert.strictEqual(typeof iso, 'string');
  assert.strictEqual(isoMs(iso), localMs(2026, 1, 31, 17, 30));
});

test('safeRemindAt 过去或等于当前时间返回 null', () => {
  const base = localMs(2026, 1, 31, 18, 0);
  assert.strictEqual(S.safeRemindAt(base, 30, localMs(2026, 1, 31, 17, 45)), null);
  assert.strictEqual(S.safeRemindAt(base, 60, base - 3600000), null);
  assert.strictEqual(S.safeRemindAt(base, 0, base), null);
});

test('safeRemindAt 修复重复任务完成后的过期提醒（D4）', () => {
  const base = localMs(2026, 12, 28, 17, 0);
  const now = localMs(2026, 12, 27, 19, 0);
  assert.strictEqual(S.safeRemindAt(base, 1440, now), null);
});

test('safeRemindAt 无效输入返回 null', () => {
  assert.strictEqual(S.safeRemindAt(NaN, 30, 0), null);
  assert.strictEqual(S.safeRemindAt('abc', 30, 0), null);
  assert.strictEqual(S.safeRemindAt(localMs(2026, 1, 31, 18, 0), -1, 0), null);
  assert.strictEqual(S.safeRemindAt(localMs(2026, 1, 31, 18, 0), Infinity, 0), null);
});

/* ============================ 模块加载形态 ============================ */

test('Node 导出包含全部约定 API', () => {
  const fns = [
    'pad2', 'dateStr', 'todayStr', 'parseYMD', 'isValidDateStr', 'isValidTimeStr', 'dueStamp',
    'normalizeRepeatValue', 'normalizeRepeatRule', 'repeatLabel', 'nextDue',
    'deriveRemindOffset', 'computeRemindAt', 'defaultRemindFor', 'remindAtFromOffset', 'safeRemindAt',
  ];
  for (const key of fns) assert.strictEqual(typeof S[key], 'function', `${key} 应为函数`);
  assert.ok(Array.isArray(S.REPEATS));
});

test('浏览器 classic script 暴露 window.TodoSchedule', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'schedule.js'), 'utf8');
  const sandbox = {};
  sandbox.window = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'schedule.js' });
  assert.ok(sandbox.window.TodoSchedule && typeof sandbox.window.TodoSchedule === 'object');
  assert.strictEqual(sandbox.window.TodoSchedule.pad2(3), '03');
  assert.strictEqual(typeof sandbox.window.TodoSchedule.nextDue, 'function');
  assert.strictEqual(sandbox.window.TodoSchedule.REPEATS.length, 7);
});

/* ============================ 汇总 ============================ */
if (failures.length) {
  console.error(`\n${passed} passed, ${failures.length} failed`);
  process.exit(1);
} else {
  console.log(`\n全部通过：${passed} 个用例`);
}
