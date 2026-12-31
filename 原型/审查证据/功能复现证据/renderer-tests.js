// 渲染层测试集：被 harness.js 以源码形式注入 (async () => { ... })() 内执行。
// 依赖页面既有全局：state/view/$/renderAll/mkTask/... （app.js 顶层词法声明）
const T0 = async (name, fn) => { try { return { name, ok: true, data: await fn() }; } catch (e) { return { name, ok: false, error: String((e && e.stack) || e) }; } };
const reset = (v = 'upcoming') => {
  $('modalMask').classList.add('hidden'); modalOkFn = null; closeSettings(); closeMenu(); closeListEditor(); closeAddOptions();
  if (miniMode) { miniMode = false; applyMiniMode(); }
  if ($('appShell').classList.contains('collapsed')) $('appShell').classList.remove('collapsed');
  state = defaultState(); view = v; searchText = ''; $('searchInput').value = ''; $('searchClear').classList.add('hidden');
  selectedId = null; detailEditor = null; expandedSteps = new Set(); completedOpen = false;
  addOpts = { due: null, dueTime: null, remind: null, remindN: 1, remindUnit: 'day', repeat: 'none' };
  state.settings.sort = 'manual'; renderAll();
};
window.resetAll = reset;
const ids = () => [...document.querySelectorAll('#taskList > .task-item')].map((e) => e.dataset.id);
const drag = (type, target, x, y) => {
  const e = new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: new DataTransfer() });
  target.dispatchEvent(e); return e;
};
const center = (el, ratio = 0.5) => { const r = el.getBoundingClientRect(); return [r.left + 80, r.top + r.height * ratio]; };
const at = (id) => document.querySelector(`#taskList > .task-item[data-id="${id}"]`);
const byTitle = (title) => [...document.querySelectorAll('#taskList > .task-item .task-title')].find((e) => e.textContent === title);

async function runAll() {
  const out = [];
  const T = async (name, fn) => out.push(await T0(name, fn));
  const past = (ms) => new Date(Date.now() - ms).toISOString();

  await T('01-boot-defaults', () => ({ view, pageTitle: $('pageTitle').textContent, pageSub: $('pageDate').textContent, tasks: state.tasks.length,
    cards: [...document.querySelectorAll('#taskList .task-title')].map((e) => e.textContent), settingsKeys: Object.keys(state.settings), sort: state.settings.sort, miniMode }));

  // ===== 日期 / 重复 =====
  await T('02a-repeat-monthly-end-of-month', () => {
    reset('list:inbox');
    const t = mkTask('月底月度', { dueDate: '2026-01-31', dueTime: '09:00', repeat: 'monthly', remindAt: '2026-01-31T01:00:00.000Z', order: 1 });
    state.tasks.push(t); renderAll(); toggleTask(t.id);
    const next = state.tasks.find((x) => x.id !== t.id && x.title === '月底月度');
    toggleTask(next.id);
    const third = state.tasks.find((x) => x.id !== t.id && x.id !== next.id && x.title === '月底月度');
    return { originalDue: '2026-01-31', nextDue: next.dueDate, thirdDue: third.dueDate, nextDueTime: next.dueTime, remindBefore: '2026-01-31 09:00(本地)', remindAfter: new Date(next.remindAt).toString().slice(0, 24) };
  });
  await T('02b-repeat-late-completion-dueTime-lost', () => {
    reset('list:inbox');
    const late = mkTask('迟到的每日', { dueDate: shiftDate(-5), dueTime: '09:00', repeat: 'daily', remindAt: '2026-01-20T01:00:00.000Z', order: 1 });
    state.tasks.push(late); renderAll(); toggleTask(late.id);
    const next = state.tasks.find((x) => x.id !== late.id && x.title === '迟到的每日');
    return { completedOn: today(), oldDue: late.dueDate, nextDue: next.dueDate, nextDueTime: next.dueTime, srcDueTime: late.dueTime, nextAlreadyOverdue: dueStamp(next) < Date.now(),
      daysPastDue: Math.round((Date.now() - dueStamp(next)) / 86400000), toast: $('toast').textContent };
  });
  await T('02c-repeat-no-due-date', () => {
    reset('list:inbox');
    const t = mkTask('无截止每日', { repeat: 'daily', order: 1 }); state.tasks.push(t); renderAll(); toggleTask(t.id);
    const next = state.tasks.find((x) => x.id !== t.id && x.title === '无截止每日');
    return { nextDue: next.dueDate, expected: shiftDate(1), match: next.dueDate === shiftDate(1), nextRemind: next.remindAt };
  });

  // ===== 步骤与完成联动 =====
  await T('03a-steps-all-done-not-complete', () => {
    reset('list:inbox');
    const two = mkTask('双步骤', { steps: [{ id: 'a', title: 'A', done: false }, { id: 'b', title: 'B', done: false }], order: 9 });
    state.tasks.push(two); renderAll(); toggleStep(two.id, 'a'); toggleStep(two.id, 'b');
    return { steps: two.steps.map((s) => s.done), taskCompleted: two.completed, chip: document.querySelector(`.task-item[data-id="${two.id}"] .steps-toggle`).textContent.trim() };
  });
  await T('03b-single-step-completes-task', () => {
    reset('list:inbox');
    const one = mkTask('单步骤', { steps: [{ id: 'c', title: 'C', done: false }], order: 9 });
    state.tasks.push(one); renderAll(); toggleStep(one.id, 'c');
    return { taskCompleted: one.completed, completedAtSet: !!one.completedAt };
  });
  await T('03c-uncomplete-loses-step-progress', () => {
    reset('list:inbox');
    const t = mkTask('部分完成', { steps: [{ id: 'a', title: 'A', done: false }, { id: 'b', title: 'B', done: false }], order: 9 });
    state.tasks.push(t); renderAll(); toggleStep(t.id, 'a');
    const before = t.steps.map((s) => s.done);
    toggleTask(t.id); const afterComplete = t.steps.map((s) => s.done);
    toggleTask(t.id);
    return { before, afterComplete, afterUncomplete: t.steps.map((s) => s.done), taskCompletedNow: t.completed };
  });
  await T('03d-single-step-complete-no-toast', () => {
    reset('list:inbox');
    const t = mkTask('单步静默', { steps: [{ id: 'c', title: 'C', done: false }], order: 9 }); state.tasks.push(t); renderAll();
    $('toast').classList.remove('show'); $('toast').textContent = '';
    toggleStep(t.id, 'c');
    return { completed: t.completed, toastText: $('toast').textContent, toastShown: $('toast').classList.contains('show') };
  });
  await T('03e-excel-completion-column', () => {
    reset('list:inbox');
    const two = mkTask('两步都勾但未完成', { steps: [{ id: 'a', title: 'A', done: true }, { id: 'b', title: 'B', done: true }], order: 9 });
    const half = mkTask('两步勾一', { steps: [{ id: 'a', title: 'A', done: true }, { id: 'b', title: 'B', done: false }], order: 10 });
    const done = mkTask('已完成', { completed: true, completedAt: Date.now(), order: 11 });
    state.tasks = [two, half, done]; renderAll();
    const rows = buildExcelPayload().rows;
    return { two: rows[0][0].v, half: rows[1][0].v, done: rows[2][0].v, uiChip: '步骤 2/2' };
  });

  // ===== 提醒 =====
  await T('04a-reminder-without-due-is-in-past', () => {
    reset('list:inbox');
    const t = mkTask('无截止提醒', { order: 9 }); state.tasks.push(t); renderAll();
    openRemindEditor(t.id, document.querySelector(`.task-item[data-id="${t.id}"] .ts-remind`));
    const nEl = document.querySelector('#popMenu [data-act="rem-n"]'), uEl = document.querySelector('#popMenu [data-act="rem-u"]');
    const editorDefault = { n: nEl.value, unit: uEl.value };
    uEl.value = 'day'; uEl.dispatchEvent(new Event('change', { bubbles: true })); closeMenu();
    return { editorDefault, remindAt: new Date(t.remindAt).toString().slice(0, 24), inPast: new Date(t.remindAt) < new Date(), hoursAgo: Math.round((Date.now() - new Date(t.remindAt)) / 3600000), label: document.querySelector(`.task-item[data-id="${t.id}"] .ts-remind`).textContent.trim() };
  });
  await T('04b-addbox-default-reminder-today-in-past', () => {
    reset('list:inbox');
    showAddOptions('due');
    document.querySelector('#addOptions [data-act="ao-caltoggle"]').click();
    const quickChips = document.querySelectorAll('#addOptions [data-act="ao-due"], #popMenu [data-act="due-quick"]').length;
    document.querySelector(`#addOptions [data-act="ao-day"][data-date="${today()}"]`).click();
    const rem = addOpts.remind;
    $('addInput').value = '今天到期的新任务'; addTask();
    const t = state.tasks.find((x) => x.title === '今天到期的新任务');
    const before = t.reminded; checkReminders();
    return { quickChips, dueDate: t.dueDate, dueTime: t.dueTime, remindAt: new Date(rem).toString().slice(0, 24), inPast: new Date(rem) < new Date(), remindedBeforeTick: before, remindedAfterTick: t.reminded };
  });
  await T('04c-reminder-burst-one-tick', () => {
    reset('list:inbox');
    [1, 5, 50].forEach((h, i) => state.tasks.push(mkTask('错过' + h + '小时', { remindAt: past(h * 3600000), order: 9 + i })));
    renderAll();
    const pendingBefore = state.tasks.filter((t) => !t.completed && t.remindAt && !t.reminded).length;
    checkReminders();
    const pendingAfter = state.tasks.filter((t) => !t.completed && t.remindAt && !t.reminded).length;
    return { pendingBefore, firedInSingleTick: pendingBefore - pendingAfter };
  });
  await T('04d-changing-due-does-not-move-reminder', () => {
    reset('list:inbox');
    const t = mkTask('改期', { dueDate: shiftDate(10), dueTime: '17:00', order: 9 }); state.tasks.push(t); renderAll();
    t.remindAt = defaultRemindFor(t.dueDate, t.dueTime); const r0 = t.remindAt;
    setDueDay(t.id, shiftDate(20));
    const days1 = Math.round((dueStamp(t) - new Date(t.remindAt)) / 86400000);
    handleCommand('task-due-today', { task: t.id });
    return { remindBefore: new Date(r0).toString().slice(0, 24), remindAfterCalendarMove: new Date(t.remindAt).toString().slice(0, 24), unchanged: r0 === t.remindAt, daysBeforeDueAfterMove: days1,
      dueAfterContextToday: t.dueDate, remindAfterContext: new Date(t.remindAt).toString().slice(0, 24), reminderNowBeforeDueByDays: Math.round((dueStamp(t) - new Date(t.remindAt)) / 86400000) };
  });
  await T('04f-no-way-to-clear-reminder', () => {
    reset('list:inbox');
    const t = mkTask('带提醒', { remindAt: new Date(Date.now() + 86400000).toISOString(), order: 9 }); state.tasks.push(t); renderAll();
    openRemindEditor(t.id, document.querySelector(`.task-item[data-id="${t.id}"] .ts-remind`));
    const pop = $('popMenu');
    const controls = [...pop.querySelectorAll('select, input, button')].map((e) => e.tagName + (e.dataset.act ? ':' + e.dataset.act : '') + (e.tagName === 'OPTION' ? '' : ''));
    const options = [...pop.querySelectorAll('option')].map((o) => o.textContent);
    const text = pop.textContent.replace(/\s+/g, ' ').trim();
    closeMenu();
    return { controls, options, textHasClear: /清除|关闭|无|不提醒/.test(text), clearActionElements: document.querySelectorAll('[data-act="remind-clear"]').length };
  });
  await T('04g-setting-time-sets-date-today', () => {
    reset('list:inbox');
    const t = mkTask('无日期', { order: 9 }); state.tasks.push(t); renderAll();
    openDueEditor(t.id, document.querySelector(`.task-item[data-id="${t.id}"] .ts-due`));
    const mEl = document.querySelector('#popMenu [data-act="due-m"]'); mEl.value = '30'; mEl.dispatchEvent(new Event('change', { bubbles: true }));
    closeMenu();
    return { dueDateBefore: null, dueDateAfter: t.dueDate, dueTime: t.dueTime };
  });

  // ===== 拖拽 =====
  await T('05a-reorder-drop-on-blank-not-committed', () => {
    reset('list:inbox');
    const before = ids();
    const items = [...document.querySelectorAll('#taskList > .task-item')];
    drag('dragstart', items[0], 200, 200);
    const [x, y] = center(items[2], 0.55);
    const ov = drag('dragover', items[2], x, y);
    const afterOver = ids();
    const dp = drag('drop', $('taskScroll'), 600, 760);
    document.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    const afterDrop = ids();
    const stateOrder = state.tasks.filter((t) => !t.completed).sort((a, b) => a.order - b.order).map((t) => t.id);
    renderTasks();
    return { before, afterOver, afterDrop, dragoverPrevented: ov.defaultPrevented, dropOnBlankPrevented: dp.defaultPrevented, stateOrder, afterNextRender: ids(), reverts: JSON.stringify(ids()) === JSON.stringify(before) && JSON.stringify(afterDrop) !== JSON.stringify(before) };
  });
  await T('05b-cannot-drop-task-on-sidebar-list', () => {
    reset('list:inbox');
    state.lists.push({ id: 'l_x', name: 'X列表', color: '#237a55', builtin: false }); renderAll();
    const item = document.querySelector('#taskList > .task-item');
    drag('dragstart', item, 200, 200);
    const li = document.querySelector('.list-item[data-list="l_x"]'); const r = li.getBoundingClientRect();
    const e1 = drag('dragover', li, r.left + 10, r.top + 10);
    const dp = drag('drop', li, r.left + 10, r.top + 10);
    document.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    return { dragoverPrevented: e1.defaultPrevented, dropPrevented: dp.defaultPrevented, taskListAfter: getTask(item.dataset.id).listId };
  });
  await T('05c-smart-view-drag-means-merge', () => {
    reset('important');
    const A = mkTask('甲任务', { important: true, dueDate: shiftDate(3), dueTime: '10:00', remindAt: new Date(Date.now() + 86400000).toISOString(), repeat: 'weekly', note: '甲的备注', order: 1 });
    const B = mkTask('乙任务', { important: true, order: 2 });
    state.tasks.push(A, B); renderAll();
    const a = at(A.id), b = at(B.id);
    drag('dragstart', a, 200, 200);
    const [x, y] = center(b, 0.5);
    drag('dragover', b, x, y);
    const targetClass = b.className;
    const tasksBefore = state.tasks.length;
    drag('drop', b, x, y);
    document.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    const modal = { visible: !$('modalMask').classList.contains('hidden'), title: $('modalTitle').textContent };
    $('modalOk').click();
    return { targetClass, tasksBefore, tasksAfter: state.tasks.length, modal, sourceStillExists: !!getTask(A.id),
      target: { steps: B.steps.map((s) => s.title), dueDate: B.dueDate, remindAt: B.remindAt, repeat: B.repeat, important: B.important, note: B.note },
      lostFromSource: { dueDate: A.dueDate, remindAt: A.remindAt, repeat: A.repeat } };
  });
  await T('05d-step-out-reindexes-order-in-sorted-view', () => {
    reset('list:inbox');
    state.settings.sort = 'due';
    const P = mkTask('P今天', { dueDate: today(), order: 5 }), Q = mkTask('Q明天', { dueDate: shiftDate(1), order: 1 }), R = mkTask('R五天后', { dueDate: shiftDate(5), order: 9 });
    P.steps = [{ id: 'ps', title: 'P的步骤', done: false }];
    state.tasks = [P, Q, R]; renderAll(); expandedSteps.add(P.id); renderTasks();
    const orderBefore = { P: P.order, Q: Q.order, R: R.order };
    const stepEl = document.querySelector(`.task-steps[data-id="${P.id}"] .task-step`);
    drag('dragstart', stepEl, 200, 200);
    const q = at(Q.id); const r = q.getBoundingClientRect();
    drag('dragover', q, r.left + 80, r.top + 2);
    drag('drop', q, r.left + 80, r.top + 2);
    document.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    const nt = state.tasks.find((t) => t.title === 'P的步骤');
    return { sort: state.settings.sort, orderBefore, orderAfter: { P: P.order, NEW: nt.order, Q: Q.order, R: R.order }, newTaskInherits: { repeat: nt.repeat, remindAt: !!nt.remindAt, dueDate: nt.dueDate } };
  });
  await T('05e-list-view-bottom-zone-is-merge', () => {
    reset('list:inbox');
    const items = [...document.querySelectorAll('#taskList > .task-item')];
    drag('dragstart', items[0], 200, 200);
    const [x, y] = center(items[1], 0.92);
    drag('dragover', items[1], x, y);
    return { targetClass: items[1].className, isMergeNotReorder: items[1].classList.contains('step-drop-target') && !items[1].classList.contains('drop-target') };
  });

  // ===== 搜索 / 快捷键 =====
  await T('06a-search-case-highlight', () => {
    reset('list:inbox');
    const t = mkTask('Report ABC', { note: '备注Zeta', steps: [{ id: 's', title: '步骤Gamma', done: false }] }); state.tasks.push(t); renderAll();
    const q = (v) => { $('searchInput').value = v; $('searchInput').dispatchEvent(new Event('input', { bubbles: true })); return currentTasks().map((x) => x.title); };
    const r1 = q('abc'), r2 = q('REPORT'), r3 = q('zeta'), r4 = q('gamma'), r5 = q('报告'), r6 = q('任务');
    const html = document.querySelector('#taskList .task-title') ? document.querySelector('#taskList .task-title').innerHTML : '';
    const listNameSearched = r6.length;
    return { abc: r1, REPORT: r2, noteMatch: r3, stepMatch: r4, pinyinOrSynonym: r5, listNameQuery: r6, highlight: /<mark|<b[ >]|hl/.test(html), emptyText: r5.length ? '' : $('emptyState').textContent.replace(/\s+/g, ' ').trim() };
  });
  await T('06b-add-while-searching-vanishes', () => {
    reset('important');
    $('searchInput').value = 'zzz'; $('searchInput').dispatchEvent(new Event('input', { bubbles: true }));
    $('addInput').value = '全新任务'; addTask();
    const t = state.tasks.find((x) => x.title === '全新任务');
    return { addedTo: getList(t.listId).name, important: t.important, visibleAfterAdd: currentTasks().some((x) => x.id === t.id), cardsNow: ids().length, toast: $('toast').textContent };
  });
  await T('06c-esc-order', () => {
    reset('list:inbox');
    $('searchInput').value = '任务'; $('searchInput').dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#taskList > .task-item .task-title').click();
    const s0 = { selected: !!selectedId, search: searchText };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const s1 = { selected: !!selectedId, search: searchText };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return { start: s0, afterFirstEsc: s1, afterSecondEsc: { selected: !!selectedId, search: searchText } };
  });
  await T('06d-ctrl-f-when-collapsed', async () => {
    reset();
    $('addInput').focus(); await wait(50);
    $('appShell').classList.add('collapsed'); await wait(80);
    const before = document.activeElement.id || document.activeElement.tagName;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true })); await wait(50);
    const a = document.activeElement;
    const r = { searchDisplayWhenCollapsed: getComputedStyle($('searchInput')).display, focusBefore: before, focusAfterCtrlF: a.id || a.tagName, sidebarStillCollapsed: $('appShell').classList.contains('collapsed') };
    $('appShell').classList.remove('collapsed'); return r;
  });
  await T('06e-search-does-not-match-list-name', () => {
    reset();
    state.lists.push({ id: 'l_fit', name: '健身计划', color: '#237a55', builtin: false });
    state.tasks = [mkTask('跑步', { listId: 'l_fit' })]; renderAll();
    $('searchInput').value = '健身'; $('searchInput').dispatchEvent(new Event('input', { bubbles: true }));
    const n = currentTasks().length; reset(); return { resultsForListNameQuery: n };
  });

  // ===== 数据 / 导入导出 =====
  await T('07a-export-json-contains-runtime-fields', async () => {
    reset();
    await openSettings(); closeSettings();
    const parsed = JSON.parse(JSON.stringify(state, null, 2));
    return { keys: Object.keys(parsed), hasAutoStart: '__autoStart' in parsed, hasAppInfo: '__appInfo' in parsed, appInfo: parsed.__appInfo ? Object.keys(parsed.__appInfo) : null };
  });
  await T('07e-unknown-repeat-crashes-render', () => {
    let err = null;
    try { state = normalize({ lists: [{ id: 'inbox', name: '任务' }], tasks: [{ title: '坏重复', repeat: 'workday' }] }); view = 'list:inbox'; renderAll(); } catch (e) { err = String(e); }
    const partial = { smartNav: $('smartNav').children.length, listsNav: $('listsNav').children.length, taskList: $('taskList').children.length, pageTitle: $('pageTitle').textContent };
    let err2 = null, err3 = null;
    try { view = 'important'; renderAll(); } catch (e) { err2 = String(e); }
    try { selectedId = state.tasks[0].id; renderDetail(); } catch (e) { err3 = String(e); }
    reset();
    return { normalizeAccepted: true, renderAllError: err, partialUI: partial, laterRenderError: err2, detailError: err3 };
  });
  await T('07f-unescaped-id-attribute-injection', () => {
    reset('list:inbox');
    state.tasks.push(mkTask('注入', { id: 'x" onmouseover="window.__pwned=1', order: 99 })); renderTasks();
    const el = document.querySelector('#taskList > .task-item:last-child');
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const r = { hasOnmouseoverAttr: el.hasAttribute('onmouseover'), handlerRan: window.__pwned === 1, outer: el.outerHTML.slice(0, 110) };
    reset();
    return r;
  });

  // ===== 清除已完成 / 视图语义 =====
  await T('08-clear-completed-is-global', () => {
    reset();
    state.lists.push({ id: 'l_a', name: 'A', color: '#c4314b', builtin: false }, { id: 'l_b', name: 'B', color: '#237a55', builtin: false });
    const a = mkTask('A已完成', { listId: 'l_a', completed: true, completedAt: Date.now() }), b = mkTask('B已完成', { listId: 'l_b', completed: true, completedAt: Date.now() });
    state.tasks = [a, b]; view = 'list:l_a'; renderAll();
    handleCommand('clear-completed', { value: '' });
    const modal = $('modalBody').textContent;
    $('modalOk').click();
    return { currentView: view, modalBody: modal, tasksLeft: state.tasks.map((t) => t.title), otherListTaskDeleted: !state.tasks.some((t) => t.id === b.id) };
  });
  await T('09-add-in-todaydone-vanishes', () => {
    reset('todaydone');
    $('addInput').value = '在今日完成视图里添加'; addTask();
    const t = state.tasks.find((x) => x.title === '在今日完成视图里添加');
    return { view, addedTo: getList(t.listId).name, visible: currentTasks().some((x) => x.id === t.id), completed: t.completed, emptyState: $('emptyState').textContent.replace(/\s+/g, ' ').trim() };
  });
  await T('10-upcoming-default-order-not-by-due', () => {
    reset('upcoming');
    state.tasks = [mkTask('后天才到期', { dueDate: shiftDate(2), order: 1 }), mkTask('今天到期', { dueDate: today(), order: 2 }), mkTask('五天后到期', { dueDate: shiftDate(5), order: 3 }), mkTask('已逾期十天', { dueDate: shiftDate(-10), order: 4 })];
    renderAll();
    return { sort: state.settings.sort, displayOrder: [...document.querySelectorAll('#taskList .task-title')].map((e) => e.textContent), pageSub: $('pageDate').textContent };
  });
  await T('11-upcoming-completed-task-disappears', () => {
    reset('upcoming');
    const t = mkTask('完成我', { dueDate: today(), order: 9 }); state.tasks.push(t); renderAll();
    toggleTask(t.id);
    return { stillInList: !!at(t.id), completedSectionHidden: $('completedSection').classList.contains('hidden'), footer: $('mainFooter').textContent.replace(/\s+/g, ' ').trim(), toast: $('toast').textContent };
  });
  await T('12-add-in-upcoming-due-today-17', () => {
    reset('upcoming');
    $('addInput').value = '即将到期视图新增'; addTask();
    const t = state.tasks.find((x) => x.title === '即将到期视图新增');
    const chip = document.querySelector(`.task-item[data-id="${t.id}"] .ts-due`);
    miniMode = true; applyMiniMode(); view = 'upcoming'; renderAll(); $('miniAddInput').value = '迷你新增'; addMiniTask();
    const m = state.tasks.find((x) => x.title === '迷你新增'); miniMode = false; applyMiniMode(); renderAll();
    return { now: new Date().toTimeString().slice(0, 5), big: { dueDate: t.dueDate, dueTime: t.dueTime, overdueClass: chip.classList.contains('ts-overdue'), remindAt: t.remindAt },
      mini: { dueDate: m.dueDate, dueTime: m.dueTime, effectiveDeadline: '23:59' } };
  });

  // ===== 键盘可达性 =====
  await T('13-keyboard-focusability', () => {
    reset('list:inbox');
    const item = document.querySelector('#taskList > .task-item'), nav = document.querySelector('.nav-item');
    showMenu(taskMenuHTML(state.tasks[0].id), 10, 10);
    const pm = document.querySelector('#popMenu .pm-item');
    const r = { taskItemTabIndex: item.tabIndex, navItemTabIndex: nav.tabIndex, contextMenuItemTabIndex: pm.tabIndex, titleHasTabindex: document.querySelectorAll('.task-title[tabindex]').length };
    closeMenu(); reset();
    return r;
  });
  await T('14-time-input-focus-loss', () => {
    reset('list:inbox');
    const t = mkTask('时间焦点', { dueDate: shiftDate(3), dueTime: '09:30', order: 9 }); state.tasks.push(t); renderAll();
    openDueEditor(t.id, document.querySelector(`.task-item[data-id="${t.id}"] .ts-due`));
    const h = document.querySelector('#popMenu [data-act="due-h"]'); h.focus(); h.value = '10'; h.dispatchEvent(new Event('change', { bubbles: true }));
    const a = document.activeElement;
    const r = { dueTime: getTask(t.id).dueTime, focusKept: a.dataset && a.dataset.act === 'due-h', activeAfterChange: a.id || String(a.className) || a.tagName, inputsRebuilt: !document.body.contains(h) };
    closeMenu(); reset(); return r;
  });
  await T('15-addbox-option-indicator-lost', () => {
    reset('list:inbox');
    showAddOptions('due');
    document.querySelector('#addOptions [data-act="ao-caltoggle"]').click();
    document.querySelector(`#addOptions [data-act="ao-day"][data-date="${shiftDate(1)}"]`).click();
    closeAddOptions();
    const dueSet = { due: addOpts.due, remind: addOpts.remind, toolsOn: document.querySelectorAll('.add-tool.on').length };
    showAddOptions('remind');
    const u = document.querySelector('#addOptions [data-ao="remind-unit"]'); u.value = 'hour'; u.dispatchEvent(new Event('change', { bubbles: true }));
    closeAddOptions();
    const remSet = { remind: addOpts.remind, remindN: addOpts.remindN, unit: addOpts.remindUnit, toolsOn: document.querySelectorAll('.add-tool.on').length };
    reset(); return { afterPickingDue: dueSet, afterTouchingRemind: remSet, indicatorText: $('addBox').textContent.replace(/\s+/g, ' ').trim() };
  });
  await T('16-empty-title-allowed-in-detail', () => {
    reset('list:inbox');
    const t = mkTask('有标题', { order: 9 }); state.tasks.push(t); renderAll();
    selectedId = t.id; renderDetail();
    const ta = $('dTitle'); ta.value = ''; ta.dispatchEvent(new Event('input', { bubbles: true }));
    renderTasks();
    const card = at(t.id);
    const r = { title: getTask(t.id).title, titleLength: getTask(t.id).title.length, cardHeight: Math.round(card.getBoundingClientRect().height), cardTitleText: card.querySelector('.task-title').textContent };
    // 内联编辑（双击）对空标题的处理
    document.querySelector(`.task-item[data-id="${t.id}"] .task-title`).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const inp = document.querySelector('.inline-edit'); inp.value = '   '; inp.dispatchEvent(new Event('blur'));
    const r2 = { inlineEmptyKeepsOld: getTask(t.id).title };
    reset(); return Object.assign(r, r2);
  });
  await T('18-copy-carries-repeat-and-reminder', () => {
    reset('list:inbox');
    const t = mkTask('原任务', { repeat: 'daily', remindAt: new Date(Date.now() + 3600000).toISOString(), dueDate: shiftDate(1), steps: [{ id: 's1', title: 'x', done: true }], order: 9 });
    state.tasks.push(t); renderAll();
    handleCommand('task-copy', { task: t.id, value: 'inbox' });
    const c = state.tasks.find((x) => x.title === '原任务' && x.id !== t.id);
    return { copies: state.tasks.filter((x) => x.title === '原任务').length, copy: { repeat: c.repeat, sameRemindAt: c.remindAt === t.remindAt, reminded: c.reminded, stepsDone: c.steps.map((s) => s.done) } };
  });
  await T('21-sub-row-noise', () => {
    reset('list:inbox');
    const t = mkTask('干净任务', { order: 9 }); state.tasks.push(t); renderAll();
    const sub = document.querySelector(`.task-item[data-id="${t.id}"] .task-sub`);
    const r = { parts: [...sub.querySelectorAll('.ts-part, .steps-toggle')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()), cardHeight: Math.round(at(t.id).getBoundingClientRect().height), view };
    reset(); return r;
  });
  await T('22-long-title-truncated-no-tooltip', () => {
    reset('list:inbox');
    const long = '这是一个非常非常长的任务标题'.repeat(9);
    const t = mkTask(long, { order: 9 }); state.tasks.push(t); renderAll();
    const el = byTitle(long);
    const r = { overflow: el.scrollWidth > el.clientWidth, tooltipAttr: el.getAttribute('title'), cardHeight: Math.round(at(t.id).getBoundingClientRect().height) };
    reset(); return r;
  });
  await T('23-excel-headers', () => {
    reset('list:inbox');
    const t = mkTask('带时间', { dueDate: '2026-12-30', dueTime: '21:15', remindAt: past(1000), completedAt: Date.now(), order: 9 }); state.tasks.push(t); renderAll();
    const p = buildExcelPayload();
    const row = p.rows.find((r) => r[2].v === '带时间');
    return { headers: p.headers.map((h) => h.title), dueCell: row[5].v, hasRemindColumn: p.headers.some((h) => /提醒/.test(h.title)), hasCompletedAtColumn: p.headers.some((h) => /完成时间|完成日期/.test(h.title)) };
  });
  await T('25-mini-capabilities', () => {
    reset('list:inbox');
    const t = mkTask('迷你', { order: 9 }); state.tasks.push(t); renderAll();
    setMiniMode(true); selectedId = t.id; miniDetail = true; renderAll();
    const d = $('miniDetailInner');
    const r = { repeatControl: !!d.querySelector('[data-act="de-repeat"]'), moveToOtherList: !!d.querySelector('[data-act="de-move"]'), listRowIsReadOnly: [...d.querySelectorAll('.mini-d-row')].some((e) => e.style.cursor === 'default' && e.textContent.includes('任务')),
      miniSearchBox: !!document.querySelector('#miniView .search-wrap, #miniView input[placeholder*="搜索"]'), miniSortMenu: !!document.querySelector('#miniView [data-cmd="sort"]'), miniClearCompleted: /清除已完成/.test($('miniView').textContent),
      contextMenuHasRepeat: /重复/.test(taskMenuHTML(t.id)), contextMenuItems: (taskMenuHTML(t.id).match(/data-cmd="[a-z-]+"/g) || []).length };
    setMiniMode(false); reset(); return r;
  });
  await T('26-sort-is-global', () => {
    reset();
    state.lists.push({ id: 'l_b', name: 'B', color: '#237a55', builtin: false }); renderAll();
    view = 'list:inbox'; handleCommand('sort', { value: 'due' });
    view = 'list:l_b'; renderAll();
    const r = { sortInOtherList: state.settings.sort, perListSortSupported: 'sort' in (getList('l_b')) };
    reset(); return r;
  });
  await T('30-tray-includes-all-overdue', () => {
    reset();
    state.tasks.push(mkTask('三个月前逾期', { dueDate: '2026-09-01', order: 1 })); renderAll();
    const tr = trayImportantTasks();
    const r = { smartCount: smartCount('upcoming'), trayTotal: tr.total, includesOld: tr.tasks.some((t) => t.title === '三个月前逾期'), trayTitles: tr.tasks.map((t) => t.title) };
    reset(); return r;
  });
  await T('31-step-delete-no-confirm-no-undo', () => {
    reset('list:inbox');
    const t = mkTask('带步骤', { steps: [{ id: 's1', title: '要删的步骤', done: false }], order: 9 }); state.tasks.push(t); renderAll(); expandedSteps.add(t.id); renderTasks();
    document.querySelector(`.task-steps[data-id="${t.id}"] .step-del`).click();
    return { stepsAfter: t.steps.length, modalShown: !$('modalMask').classList.contains('hidden'), toast: $('toast').textContent, undoInToast: /撤销/.test($('toast').textContent) };
  });
  await T('32-default-destination-after-inbox-deleted', () => {
    reset();
    state.lists = [{ id: 'l_shop', name: '购物', color: '#c4314b', builtin: false }, { id: 'l_work', name: '工作', color: '#237a55', builtin: false }]; renderAll();
    $('addInput').value = '从即将到期添加'; addTask();
    const t = state.tasks.find((x) => x.title === '从即将到期添加');
    return { destination: getList(t.listId).name, addBoxMentionsList: /购物|工作/.test($('addBox').textContent), placeholder: $('addInput').placeholder, visibleAfterAdd: !!at(t.id) };
  });
  await T('33-completed-task-steps-locked-silently', () => {
    reset('list:inbox');
    const t = mkTask('已完成带步骤', { steps: [{ id: 's1', title: '步骤', done: true }], completed: true, completedAt: Date.now(), order: 9 }); state.tasks.push(t); renderAll();
    expandedSteps.add(t.id); completedOpen = true; renderTasks();
    $('toast').textContent = '';
    document.querySelector(`#completedList .task-steps[data-id="${t.id}"] .checkbox`).click();
    return { stepDone: t.steps[0].done, toast: $('toast').textContent, toastShown: $('toast').classList.contains('show') };
  });
  await T('34-due-label-no-year', () => ({ lastYear: dueLabel('2025-12-30'), nextYear: dueLabel('2027-01-05'), overdueDaysShown: 'N/A' }));
  await T('36-clear-all-resets-settings', () => {
    reset();
    state.settings.theme = 'dark'; state.settings.upcoming.n = 7; state.settings.defaultDueTime = '09:00';
    handleCommand('clear-all', { value: '' }); $('modalOk').click();
    return { theme: state.settings.theme, upcomingN: state.settings.upcoming.n, defaultDueTime: state.settings.defaultDueTime, tasks: state.tasks.length, domTheme: document.documentElement.dataset.theme, modalBody: '将删除全部任务与自定义列表，恢复到初始状态。此操作无法撤销。' };
  });
  await T('37-view-not-persisted', () => ({ settingsKeys: Object.keys(state.settings), hasView: 'view' in state.settings, hasWindowBounds: /bounds|width|height/i.test(JSON.stringify(state.settings)) }));
  await T('38-delete-list-text-and-result', () => {
    reset();
    state.lists.push({ id: 'l_del', name: '待删', color: '#c4314b', builtin: false });
    const a = mkTask('开着的', { listId: 'l_del' }), b = mkTask('已完成的', { listId: 'l_del', completed: true, completedAt: Date.now() }); state.tasks = [a, b]; renderAll();
    deleteList('l_del');
    const body = $('modalBody').textContent; $('modalOk').click();
    return { modalBody: body, tasksAfter: state.tasks.map((t) => t.title), listsAfter: state.lists.map((l) => l.name), view };
  });
  await T('39-settings-scope', () => {
    reset();
    const html = settingsHTML();
    const r = { settingsOptions: (html.match(/<span>([^<]{2,12})<\/span>/g) || []).map((s) => s.replace(/<\/?span>/g, '')).slice(0, 20),
      hasCloseToTrayOption: /托盘.*(关闭|退出)|关闭.*托盘/.test(html) && /开机自启/.test(html), hasQuitButton: /退出/.test(html), hasFontSize: /字号|字体/.test(html), hasLanguage: /语言/.test(html), hasNotificationSetting: /通知|提示音|声音/.test(html), hasConfirmToggle: /确认/.test(html) };
    return r;
  });
  await T('40-sidebar-double-click-vs-title', () => {
    reset('list:inbox');
    const li = document.querySelector('.list-item');
    const r = { listRenamedOnDblclick: (() => { li.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); const open = !$('newListEditor').classList.contains('hidden') && $('newListName').value === '任务'; closeListEditor(); return open; })(), singleClickTitleEdits: false };
    return r;
  });
  await T('41-entry-points-more-menu-footer', () => {
    reset('list:inbox');
    const strip = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const more = strip(moreMenuHTML());
    return { moreMenu: more, footer: $('mainFooter').textContent.replace(/\s+/g, ' ').trim(), completedSectionHasClearButton: /清除/.test($('completedSection').textContent),
      themeInMoreMenu: /主题/.test(more), themeInSettings: /主题/.test(strip(settingsHTML())), exportJsonIn: /导出数据备份/.test(strip(settingsHTML())) ? '设置' : '', exportExcelIn: /导出到 Excel/.test(more) ? '更多菜单' : '' };
  });
  await T('42-mini-todaydone-view', () => {
    reset('todaydone'); miniMode = true; applyMiniMode(); renderAll();
    const r = { bigPanelTodaydoneCards: 0, miniListText: $('miniList').textContent.replace(/\s+/g, ' ').trim().slice(0, 60) };
    miniMode = false; applyMiniMode(); reset('todaydone');
    r.bigPanelTodaydoneCards = document.querySelectorAll('#taskList > .task-item').length; reset(); return r;
  });
  await T('43-step-to-other-task-no-confirm', () => {
    reset('list:inbox');
    const P = mkTask('源', { steps: [{ id: 's1', title: '要移走的步骤', done: false }], dueDate: shiftDate(3), order: 1 }), Q = mkTask('目标', { order: 2 });
    state.tasks = [P, Q]; renderAll(); expandedSteps.add(P.id); renderTasks();
    drag('dragstart', document.querySelector(`.task-steps[data-id="${P.id}"] .task-step`), 200, 200);
    const q = at(Q.id); const [x, y] = center(q, 0.5);
    drag('dragover', q, x, y); drag('drop', q, x, y);
    document.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    return { modalShown: !$('modalMask').classList.contains('hidden'), targetSteps: Q.steps.map((s) => s.title), toast: $('toast').textContent };
  });
  await T('44-order-collision-across-lists', () => {
    reset();
    state.lists = [{ id: 'l_a', name: 'A', color: '#2563c9', builtin: true }, { id: 'l_b', name: 'B', color: '#237a55', builtin: false }];
    const mk = (t, l, o) => mkTask(t, { listId: l, order: o, dueDate: today() });
    const A1 = mk('A1', 'l_a', 1), A2 = mk('A2', 'l_a', 2), B1 = mk('B1', 'l_b', 3), B2 = mk('B2', 'l_b', 4);
    state.tasks = [A1, A2, B1, B2]; renderAll();
    view = 'list:l_a'; renderAll(); reindexDragOrder([A2.id, A1.id]);
    view = 'list:l_b'; renderAll(); reindexDragOrder([B2.id, B1.id]);
    view = 'upcoming'; renderAll();
    return { orders: state.tasks.map((t) => t.title + ':' + t.order), smartViewOrderUnderManual: [...document.querySelectorAll('#taskList .task-title')].map((e) => e.textContent) };
  });
  await T('48-step-out-inherits-repeat-and-reminder', () => {
    reset('list:inbox');
    const P = mkTask('每日父任务', { repeat: 'daily', remindAt: new Date(Date.now() + 86400000).toISOString(), dueDate: shiftDate(1), order: 1 });
    P.steps = [{ id: 's1', title: '子步骤', done: false }];
    state.tasks = [P]; renderAll(); expandedSteps.add(P.id); renderTasks();
    drag('dragstart', document.querySelector(`.task-steps[data-id="${P.id}"] .task-step`), 200, 200);
    const list = $('taskList'); const r = list.getBoundingClientRect();
    drag('dragover', list, r.left + 80, r.bottom - 5); drag('drop', list, r.left + 80, r.bottom - 5);
    document.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    const nt = state.tasks.find((t) => t.title === '子步骤');
    return { tasks: state.tasks.length, newTask: { repeat: nt.repeat, hasRemindAt: !!nt.remindAt, dueDate: nt.dueDate }, toast: $('toast').textContent };
  });
  await T('53-completed-in-important-view-goes-to-section', () => {
    reset('important');
    const t = mkTask('重要任务', { important: true, order: 1 }); state.tasks.push(t); renderAll(); toggleTask(t.id);
    return { inCompletedSection: !!document.querySelector(`#completedList .task-item[data-id="${t.id}"]`), completedSectionVisible: !$('completedSection').classList.contains('hidden') };
  });
  await T('54-delete-task-always-asks', () => {
    reset('list:inbox');
    const t = mkTask('', { order: 9 }); state.tasks.push(t); renderAll();
    deleteTask(t.id);
    return { modalShown: !$('modalMask').classList.contains('hidden'), title: $('modalTitle').textContent, hasDontAskAgain: /不再|记住/.test($('modalMask').textContent) };
  });
  return out;
}
