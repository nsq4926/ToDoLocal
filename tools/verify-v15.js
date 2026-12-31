'use strict';
/* v1.5 验收用例（键盘/多选/拖拽/快速识别/分组/排序/搜索/保存反馈/设置/迷你/全局快捷键）
   由 tools/verify.js 调用，复用其 step/check/evalPage 与页面 __V 辅助。 */

module.exports = async function runV15(ctx) {
  const { wc, step, check, evalPage, wait, fs, dataDir, dataFile } = ctx;

  const blurExpr = 'if (document.activeElement && document.activeElement.blur) document.activeElement.blur();';
  const listsTwo = `
    const lists = [
      { id: 'inbox', name: '任务', color: '#2563c9', builtin: true },
      { id: 'work', name: '工作', color: '#6a4fc0', builtin: false },
    ];
  `;

  /* ============================ 1. 键盘·上下与空格 ============================ */
  await step(wc, 'v1.5 键盘·上下移动（含分组可见顺序）', `
    const tasks = [
      mkTask('键盘一', { order: 1, dueDate: shiftDate(1) }),
      mkTask('键盘二', { order: 2, dueDate: shiftDate(1) }),
      mkTask('键盘三', { order: 3, dueDate: shiftDate(1) }),
    ];
    __V.reset({ tasks, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(120);
    ${blurExpr}
    const ids = __V.visibleTaskIds('#taskList > .task-item');
    __V.keyOn(document.body, 'ArrowDown');
    await wait(60);
    const firstSel = selectedId;
    __V.keyOn(document.body, 'ArrowDown');
    await wait(60);
    const secondSel = selectedId;
    const nextOk = ids.length === 3 && firstSel === ids[0] && secondSel === ids[1];

    const groupedTasks = [
      mkTask('组一', { order: 1, dueDate: today() }),
      mkTask('组二', { order: 2, dueDate: shiftDate(1) }),
      mkTask('组三', { order: 3, dueDate: today() }),
      mkTask('组四', { order: 4, dueDate: shiftDate(-2) }),
    ];
    __V.reset({ tasks: groupedTasks, view: 'planned' });
    await wait(120);
    const groupedIds = __V.visibleTaskIds('#taskList > .task-item');
    const secCount = document.querySelectorAll('#taskList .sec-head').length;
    ${blurExpr}
    __V.keyOn(document.body, 'ArrowDown');
    await wait(60);
    const gFirst = selectedId;
    __V.keyOn(document.body, 'ArrowDown');
    await wait(60);
    const gSecond = selectedId;
    const groupedOk = secCount >= 2 && groupedIds.length === 4
      && gFirst === groupedIds[0] && gSecond === groupedIds[1];
    return {
      ok: nextOk && groupedOk,
      nextOk, groupedOk, ids, groupedIds, firstSel, secondSel, gFirst, gSecond, secCount
    };`);

  await step(wc, 'v1.5 键盘·空格完成与 Ctrl+Z 恢复', `
    __V.reset({
      tasks: [
        mkTask('空格任务一', { order: 1 }),
        mkTask('空格任务二', { order: 2, steps: [{ id: 'sp1', title: '步骤', done: false }] }),
      ],
      view: 'list:inbox', settings: { sort: 'manual' },
    });
    await wait(100);
    const first = document.querySelector('#taskList .task-item .task-title');
    if (!first) return { ok: false, error: '缺少任务卡片' };
    first.click();
    await wait(80);
    const spaceTarget = selectedId;
    ${blurExpr}
    __V.keyOn(document.body, ' ');
    await wait(240);
    const spaceTask = getTask(spaceTarget);
    const doneNow = !!spaceTask && spaceTask.completed === true;
    const goneFromList = !document.querySelector('#taskList .task-item[data-id="' + spaceTarget + '"]');
    const toastText = document.getElementById('toastText').textContent;
    const toastAction = document.getElementById('toastAction');
    const toastOk = toastText.includes('已完成') && !toastAction.classList.contains('hidden') && toastAction.textContent === '撤销';
    ${blurExpr}
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(220);
    const restoredTask = getTask(spaceTarget);
    const restored = !!restoredTask && restoredTask.completed === false && restoredTask.completedAt === null;
    return { ok: doneNow && goneFromList && toastOk && restored, doneNow, goneFromList, toastOk, restored, spaceTarget, toastText };`);

  await step(wc, 'v1.5 键盘·Esc 一处只关一层', `
    const t = mkTask('Esc 层级任务', { order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    selectTask(t.id);
    await wait(60);
    openCommandPalette();
    await wait(60);
    const twoLayers = document.getElementById('detail').classList.contains('open')
      && !document.getElementById('cmdPalette').classList.contains('hidden');
    __V.keyOn(document.body, 'Escape');
    await wait(60);
    const oneClosed = document.getElementById('cmdPalette').classList.contains('hidden')
      && document.getElementById('detail').classList.contains('open') && selectedId === t.id;
    __V.keyOn(document.body, 'Escape');
    await wait(60);
    const twoClosed = !document.getElementById('detail').classList.contains('open') && selectedId === null;
    return { ok: twoLayers && oneClosed && twoClosed, twoLayers, oneClosed, twoClosed };`);

  /* ============================ 2. 键盘·X 删除可撤销 ============================ */
  await step(wc, 'v1.5 键盘·X 删除可撤销连同步骤备注工作区', `
    const steps = [{ id: 'xs1', title: '步骤甲', done: true }, { id: 'xs2', title: '步骤乙', done: false }];
    const ws = [{ path: 'C:/verify/x-1.txt', kind: 'file' }, { path: 'C:/verify/dir', kind: 'dir' }];
    const t = mkTask('待X删除任务', { order: 1, steps, workspace: ws, note: '删除备注内容', dueDate: shiftDate(2) });
    const other = mkTask('保留任务', { order: 2 });
    __V.reset({ tasks: [t, other], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    selectTask(t.id);
    await wait(50);
    ${blurExpr}
    __V.keyOn(document.body, 'x');
    await wait(180);
    const gone = !getTask(t.id) && !document.querySelector('#taskList .task-item[data-id="' + t.id + '"]');
    const noModal = document.getElementById('modalMask').classList.contains('hidden');
    const action = document.getElementById('toastAction');
    const toastOk = noModal && document.getElementById('toast').classList.contains('show')
      && !action.classList.contains('hidden') && action.textContent.includes('撤销');
    ${blurExpr}
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(220);
    const back1 = getTask(t.id);
    const restored1 = !!back1
      && JSON.stringify(back1.steps) === JSON.stringify(steps)
      && back1.note === '删除备注内容'
      && JSON.stringify(back1.workspace) === JSON.stringify(ws)
      && back1.listId === 'inbox'
      && !!document.querySelector('#taskList .task-item[data-id="' + t.id + '"]');

    ${blurExpr}
    selectTask(t.id);
    __V.keyOn(document.body, 'x');
    await wait(160);
    const gone2 = !getTask(t.id);
    const action2 = document.getElementById('toastAction');
    if (!action2.classList.contains('hidden')) action2.click();
    await wait(200);
    const back2 = getTask(t.id);
    const restored2 = !!back2 && JSON.stringify(back2.steps) === JSON.stringify(steps)
      && back2.note === '删除备注内容' && back2.workspace.length === 2;
    return { ok: gone && toastOk && restored1 && gone2 && restored2, gone, toastOk, restored1, gone2, restored2 };`);

  /* ============================ 3. 键盘·Ctrl+K 命令面板 ============================ */
  await step(wc, 'v1.5 键盘·Ctrl+K 搜索命令与任务', `
    ${listsTwo}
    const t1 = mkTask('季度汇报', { order: 1 });
    const t2 = mkTask('采购清单', { order: 2 });
    __V.reset({ tasks: [t1, t2], lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    selectTask(t1.id);
    await wait(40);
    ${blurExpr}
    __V.keyOn(document.body, 'k', { ctrlKey: true });
    await wait(100);
    const palette = document.getElementById('cmdPalette');
    const opened = !palette.classList.contains('hidden') && cmdOpen === true;
    const input = document.getElementById('cmdInput');
    input.value = '移动';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(80);
    const cmdLabels = Array.from(document.querySelectorAll('#cmdList .cmd-item')).map((x) => x.textContent.replace(/\\s+/g, ' ').trim());
    const hasMove = cmdLabels.some((x) => x.includes('移动'));
    __V.keyOn(input, 'Enter');
    await wait(120);
    const menu = document.getElementById('popMenu');
    const moveMenuVisible = !menu.classList.contains('hidden') && menu.textContent.includes('将任务移动到');
    const menuLists = state.lists.every((l) => menu.textContent.includes(l.name));
    const target = menu.querySelector('[data-cmd="task-move"][data-value="work"]');
    if (target) target.click();
    await wait(160);
    const movedOk = getTask(t1.id).listId === 'work';

    __V.reset({ tasks: [mkTask('搜索目标标题', { order: 1 })], lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    ${blurExpr}
    __V.keyOn(document.body, 'k', { ctrlKey: true });
    await wait(100);
    const input2 = document.getElementById('cmdInput');
    input2.value = '搜索目标标题';
    input2.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(80);
    const taskHit = Array.from(document.querySelectorAll('#cmdList .cmd-item')).some((x) => x.textContent.includes('搜索目标标题'));
    __V.keyOn(input2, 'Enter');
    await wait(120);
    const targetTask = state.tasks.find((x) => x.title === '搜索目标标题');
    const detailOpened = !!targetTask && selectedId === targetTask.id
      && document.getElementById('detail').classList.contains('open')
      && document.getElementById('cmdPalette').classList.contains('hidden');
    __V.keyOn(document.body, 'Escape');
    await wait(80);
    const closedByEsc = !document.getElementById('detail').classList.contains('open') && selectedId === null;
    return {
      ok: opened && hasMove && moveMenuVisible && menuLists && movedOk && taskHit && detailOpened && closedByEsc,
      opened, hasMove, moveMenuVisible, menuLists, movedOk, taskHit, detailOpened, closedByEsc,
      cmdLabels: cmdLabels.slice(0, 6)
    };`);

  /* ============================ 4. 键盘·其他快捷键 ============================ */
  await step(wc, 'v1.5 键盘·F2/Enter 重命名', `
    const t1 = mkTask('旧标题任务', { order: 1 });
    const t2 = mkTask('回车改名任务', { order: 2 });
    __V.reset({ tasks: [t1, t2], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    selectTask(t1.id);
    ${blurExpr}
    __V.keyOn(document.body, 'F2');
    await wait(80);
    const inp1 = document.querySelector('#taskList .inline-edit');
    const f2InputOk = !!inp1 && document.activeElement === inp1;
    if (inp1) {
      inp1.value = 'F2 新标题';
      inp1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
    await wait(120);
    const renameF2Ok = getTask(t1.id).title === 'F2 新标题' && !document.querySelector('#taskList .inline-edit');

    selectTask(t2.id);
    ${blurExpr}
    __V.keyOn(document.body, 'Enter');
    await wait(80);
    const inp2 = document.querySelector('#taskList .inline-edit');
    const enterInputOk = !!inp2 && document.activeElement === inp2;
    if (inp2) {
      inp2.value = '回车新标题';
      inp2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
    await wait(120);
    const renameEnterOk = getTask(t2.id).title === '回车新标题' && !document.querySelector('#taskList .inline-edit');
    return {
      ok: f2InputOk && renameF2Ok && enterInputOk && renameEnterOk,
      f2InputOk, renameF2Ok, enterInputOk, renameEnterOk, title1: getTask(t1.id).title, title2: getTask(t2.id).title
    };`);

  await step(wc, 'v1.5 键盘·Ctrl+D 创建副本', `
    const t2 = mkTask('复制源任务', { order: 1, repeat: 'weekly', repeatAnchorDay: 27, steps: [{ id: 'cps', title: '副本步骤', done: true }] });
    __V.reset({ tasks: [t2], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    selectTask(t2.id);
    ${blurExpr}
    __V.keyOn(document.body, 'd', { ctrlKey: true });
    await wait(140);
    const copies = state.tasks.filter((x) => x.id !== t2.id && x.title === getTask(t2.id).title);
    const copy = copies[0];
    const copyOk = !!copy && copies.length === 1 && copy.listId === getTask(t2.id).listId
      && copy.repeat === 'none' && copy.repeatRule === null && copy.repeatAnchorDay === null && copy.repeatFrom === null
      && copy.steps.length === 1 && copy.steps[0].done === false;
    return { ok: copyOk, copyOk, copyId: copy && copy.id, count: state.tasks.length };`);

  await step(wc, 'v1.5 键盘·Ctrl+M/Ctrl+1..4/Ctrl+A', `
    ${listsTwo}
    const t = mkTask('移动快捷键任务', { order: 1 });
    __V.reset({ tasks: [t], lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(80);
    selectTask(t.id);
    ${blurExpr}
    __V.keyOn(document.body, 'm', { ctrlKey: true });
    await wait(100);
    const menu = document.getElementById('popMenu');
    const ctrlMmenu = !menu.classList.contains('hidden') && menu.textContent.includes('将任务移动到')
      && menu.textContent.includes('工作');
    const item = menu.querySelector('[data-cmd="task-move"][data-value="work"]');
    if (item) item.click();
    await wait(140);
    const movedOk = getTask(t.id).listId === 'work';

    __V.reset({ tasks: [mkTask('视图任务', { order: 1 })], lists, view: 'list:inbox' });
    await wait(80);
    const seq = [];
    for (const k of ['1', '2', '3', '4']) {
      ${blurExpr}
      __V.keyOn(document.body, k, { ctrlKey: true });
      await wait(90);
      seq.push({ key: k, view, title: document.getElementById('pageTitle').textContent });
    }
    const viewsOk = seq.map((x) => x.view).join(',') === 'upcoming,important,planned,todaydone'
      && seq.map((x) => x.title).join(',') === '即将到期,重要,已计划,今日完成';

    const three = [
      mkTask('全选一', { order: 1 }),
      mkTask('全选二', { order: 2 }),
      mkTask('全选三', { order: 3 }),
      mkTask('全选已完成', { order: 4, completed: true, completedAt: Date.now() }),
    ];
    __V.reset({ tasks: three, lists, view: 'list:inbox', settings: { sort: 'manual', showCompleted: true } });
    await wait(100);
    ${blurExpr}
    __V.keyOn(document.body, 'a', { ctrlKey: true });
    await wait(120);
    const bulkBar = document.getElementById('bulkBar');
    const openIds = state.tasks.filter((x) => !x.completed).map((x) => x.id).sort();
    const selIds = Array.from(selectedIds).sort();
    const selectAllOk = !bulkBar.classList.contains('hidden')
      && bulkBar.textContent.includes('已选 3 项')
      && JSON.stringify(selIds) === JSON.stringify(openIds)
      && document.querySelectorAll('#taskList .task-item.is-selected').length === 3;
    return { ok: ctrlMmenu && movedOk && viewsOk && selectAllOk, ctrlMmenu, movedOk, viewsOk, selectAllOk, seq };`);

  await step(wc, 'v1.5 键盘·侧栏折叠 Ctrl+F 与迷你 Ctrl+N/Ctrl+F', `
    const t = mkTask('快捷键聚焦任务', { order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { collapsed: true, sort: 'manual' } });
    await wait(100);
    const collapsedBefore = document.getElementById('appShell').classList.contains('collapsed');
    ${blurExpr}
    __V.keyOn(document.body, 'f', { ctrlKey: true });
    await wait(120);
    const expandedOk = !document.getElementById('appShell').classList.contains('collapsed')
      && document.activeElement && document.activeElement.id === 'searchInput';

    __V.reset({ tasks: [t], view: 'list:inbox', miniMode: true, settings: { miniMode: true, sort: 'manual' } });
    await wait(120);
    ${blurExpr}
    __V.keyOn(document.body, 'n', { ctrlKey: true });
    await wait(100);
    const miniN1 = document.activeElement && document.activeElement.id === 'miniAddInput';
    selectedId = t.id; miniDetail = true; renderMini();
    await wait(60);
    ${blurExpr}
    __V.keyOn(document.body, 'n', { ctrlKey: true });
    await wait(120);
    const miniN2 = miniDetail === false && document.activeElement && document.activeElement.id === 'miniAddInput';
    ${blurExpr}
    __V.keyOn(document.body, 'f', { ctrlKey: true });
    await wait(180);
    const miniF = miniMode === false && document.activeElement && document.activeElement.id === 'searchInput';
    return {
      ok: collapsedBefore && expandedOk && miniN1 && miniN2 && miniF,
      collapsedBefore, expandedOk, miniN1, miniN2, miniF,
      active: document.activeElement && document.activeElement.id
    };`);

  /* ============================ 5. 多选·批量操作 ============================ */
  await step(wc, 'v1.5 多选·批量完成与撤销', `
    ${listsTwo}
    const tasks = [
      mkTask('批量一', { order: 1 }),
      mkTask('批量二', { order: 2 }),
      mkTask('批量三', { order: 3 }),
      mkTask('批量四', { order: 4 }),
    ];
    __V.reset({ tasks, lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    const [a, b, c, d] = tasks;
    document.querySelector('.task-item[data-id="' + a.id + '"] .task-title').click();
    await wait(80);
    __V.ctrlClick(document.querySelector('.task-item[data-id="' + c.id + '"] .task-title'));
    await wait(100);
    const bar = document.getElementById('bulkBar');
    const barVisible = !bar.classList.contains('hidden') && bar.textContent.includes('已选 2 项');
    const selOk = selectedIds.has(a.id) && selectedIds.has(c.id) && !selectedIds.has(b.id) && !selectedIds.has(d.id);
    const completeBtn = bar.querySelector('[data-act="bulk-complete"]');
    if (completeBtn) completeBtn.click();
    await wait(240);
    const completedOk = getTask(a.id).completed === true && getTask(c.id).completed === true
      && getTask(b.id).completed === false && getTask(d.id).completed === false;
    const toastAction = document.getElementById('toastAction');
    const toastUndo = !toastAction.classList.contains('hidden') && toastAction.textContent.includes('撤销');
    ${blurExpr}
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(220);
    const undoOk = getTask(a.id).completed === false && getTask(c.id).completed === false
      && getTask(a.id).completedAt === null && getTask(c.id).completedAt === null;
    return { ok: barVisible && selOk && completedOk && toastUndo && undoOk, barVisible, selOk, completedOk, toastUndo, undoOk };`);

  await step(wc, 'v1.5 多选·批量删除/移动/星标/设置截止与撤销', `
    ${listsTwo}
    const mkPairs = () => [mkTask('批删一', { order: 1 }), mkTask('批删二', { order: 2 }), mkTask('批删三', { order: 3 })];
    const selectTwo = async (tasks) => {
      document.querySelector('.task-item[data-id="' + tasks[0].id + '"] .task-title').click();
      await wait(70);
      __V.ctrlClick(document.querySelector('.task-item[data-id="' + tasks[1].id + '"] .task-title'));
      await wait(90);
      return !document.getElementById('bulkBar').classList.contains('hidden');
    };
    const undoKey = async () => {
      ${blurExpr}
      __V.keyOn(document.body, 'z', { ctrlKey: true });
      await wait(200);
    };

    // 批量删除 + 撤销
    let tasks = mkPairs();
    __V.reset({ tasks, lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(90);
    let sel = await selectTwo(tasks);
    document.querySelector('#bulkBar [data-act="bulk-delete"]').click();
    await wait(200);
    const delOk = sel && !getTask(tasks[0].id) && !getTask(tasks[1].id) && !!getTask(tasks[2].id);
    await undoKey();
    const delUndo = !!getTask(tasks[0].id) && !!getTask(tasks[1].id) && !!getTask(tasks[2].id);

    // 批量移动 + 撤销
    tasks = mkPairs();
    __V.reset({ tasks, lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(90);
    sel = await selectTwo(tasks);
    document.querySelector('#bulkBar [data-act="bulk-move"]').click();
    await wait(90);
    const moveMenu = document.querySelector('#popMenu [data-cmd="bulk-move-list"][data-value="work"]');
    const moveMenuOpen = !!moveMenu && !document.getElementById('popMenu').classList.contains('hidden');
    if (moveMenu) moveMenu.click();
    await wait(180);
    const moveOk = sel && moveMenuOpen && getTask(tasks[0].id).listId === 'work' && getTask(tasks[1].id).listId === 'work'
      && getTask(tasks[2].id).listId === 'inbox';
    await undoKey();
    const moveUndo = getTask(tasks[0].id).listId === 'inbox' && getTask(tasks[1].id).listId === 'inbox';

    // 批量星标 + 撤销
    tasks = mkPairs();
    __V.reset({ tasks, lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(90);
    sel = await selectTwo(tasks);
    document.querySelector('#bulkBar [data-act="bulk-star"]').click();
    await wait(180);
    const starOk = sel && getTask(tasks[0].id).important === true && getTask(tasks[1].id).important === true
      && getTask(tasks[2].id).important === false;
    await undoKey();
    const starUndo = getTask(tasks[0].id).important === false && getTask(tasks[1].id).important === false;

    // 批量设置截止（明天）+ 撤销
    tasks = mkPairs();
    __V.reset({ tasks, lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(90);
    sel = await selectTwo(tasks);
    document.querySelector('#bulkBar [data-act="bulk-due"]').click();
    await wait(90);
    const dueItem = document.querySelector('#popMenu [data-cmd="bulk-due-tomorrow"]');
    const dueMenuOpen = !!dueItem && !document.getElementById('popMenu').classList.contains('hidden');
    if (dueItem) dueItem.click();
    await wait(180);
    const dueOk = sel && dueMenuOpen && getTask(tasks[0].id).dueDate === shiftDate(1)
      && getTask(tasks[1].id).dueDate === shiftDate(1) && getTask(tasks[2].id).dueDate === null;
    await undoKey();
    const dueUndo = getTask(tasks[0].id).dueDate === null && getTask(tasks[1].id).dueDate === null;

    return {
      ok: delOk && delUndo && moveOk && moveUndo && starOk && starUndo && dueOk && dueUndo,
      delOk, delUndo, moveOk, moveUndo, starOk, starUndo, dueOk, dueUndo
    };`);

  /* ============================ 6. 拖拽·到侧栏列表 ============================ */
  await step(wc, 'v1.5 拖拽·到侧栏列表移动与 Ctrl 复制可撤销', `
    ${listsTwo}
    const t1 = mkTask('拖拽移动任务', { order: 1, repeat: 'weekly', repeatAnchorDay: 27 });
    const t2 = mkTask('拖拽保留任务', { order: 2 });
    __V.reset({ tasks: [t1, t2], lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    const card = document.querySelector('.task-item[data-id="' + t1.id + '"]');
    const li = document.querySelector('#listsNav .list-item[data-list="work"]');
    if (!card || !li) return { ok: false, error: '缺少任务卡片或侧栏列表项' };
    const cr = card.getBoundingClientRect();
    const lr = li.getBoundingClientRect();
    __V.drag('dragstart', card, cr.top + 5, cr.left + 20);
    __V.drag('dragover', li, lr.top + lr.height / 2, lr.left + 20);
    await wait(50);
    const highlighted = li.classList.contains('list-drop');
    __V.drag('drop', li, lr.top + lr.height / 2, lr.left + 20);
    await wait(160);
    const movedOk = getTask(t1.id).listId === 'work' && getTask(t2.id).listId === 'inbox';
    const toastText = document.getElementById('toastText').textContent;
    const toastAction = document.getElementById('toastAction');
    const toastOk = toastText.includes('已移动') && !toastAction.classList.contains('hidden') && toastAction.textContent.includes('撤销');
    switchView('list:work');
    await wait(100);
    const domInWork = __V.visibleTaskIds('#taskList > .task-item');
    const dataInWork = sortForView(currentTasks().filter((x) => !x.completed)).map((x) => x.id);
    const domMatches1 = domInWork.join() === dataInWork.join() && getTask(t1.id).listId === 'work';
    // 用 toast 撤销移动
    if (!toastAction.classList.contains('hidden')) toastAction.click();
    await wait(180);
    const undoMoveOk = getTask(t1.id).listId === 'inbox';

    // Ctrl 拖拽复制到另一列表（副本不带重复规则）
    const srcCopy = mkTask('拖拽复制源任务', { order: 1, repeat: 'weekly', repeatAnchorDay: 27 });
    const keep2 = mkTask('拖拽复制保留任务', { order: 2 });
    __V.reset({ tasks: [srcCopy, keep2], lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    const card2 = document.querySelector('.task-item[data-id="' + srcCopy.id + '"]');
    const li2 = document.querySelector('#listsNav .list-item[data-list="work"]');
    if (!card2 || !li2) return { ok: false, error: '复制场景缺少卡片或列表项', movedOk, undoMoveOk };
    const cr2 = card2.getBoundingClientRect();
    const lr2 = li2.getBoundingClientRect();
    __V.drag('dragstart', card2, cr2.top + 5, cr2.left + 20);
    __V.drag('dragover', li2, lr2.top + lr2.height / 2, lr2.left + 20, { ctrlKey: true });
    await wait(50);
    __V.drag('drop', li2, lr2.top + lr2.height / 2, lr2.left + 20, { ctrlKey: true });
    await wait(160);
    const copies = state.tasks.filter((x) => x.id !== srcCopy.id && x.title === srcCopy.title);
    const copy = copies[0];
    const copyOk = !!copy && copies.length === 1 && copy.listId === 'work'
      && getTask(srcCopy.id).listId === 'inbox'
      && copy.repeat === 'none' && copy.repeatRule === null && copy.repeatAnchorDay === null && copy.repeatFrom === null;
    const copyToast = document.getElementById('toastText').textContent.includes('已复制');
    switchView('list:work');
    await wait(100);
    const domCopy = __V.visibleTaskIds('#taskList > .task-item');
    const dataCopy = sortForView(currentTasks().filter((x) => !x.completed)).map((x) => x.id);
    const domMatches2 = domCopy.join() === dataCopy.join() && domCopy.includes(copy && copy.id);
    ${blurExpr}
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(200);
    const undoCopyOk = !!getTask(srcCopy.id) && !getTask(copy && copy.id) && getTask(srcCopy.id).listId === 'inbox';
    return {
      ok: highlighted && movedOk && toastOk && domMatches1 && undoMoveOk && copyOk && copyToast && domMatches2 && undoCopyOk,
      highlighted, movedOk, toastOk, domMatches1, undoMoveOk, copyOk, copyToast, domMatches2, undoCopyOk
    };`);

  /* ============================ 7. 快速添加·智能识别 ============================ */
  await step(wc, 'v1.5 快速添加·识别与不误判', `
    ${listsTwo}
    __V.reset({ tasks: [], lists, view: 'list:inbox', settings: { quickParse: true, sort: 'manual', defaultRemind: { n: 2, unit: 'hour' } } });
    await wait(90);
    const inp = document.getElementById('addInput');
    inp.value = '交报告 明天15点 ! #工作';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(80);
    const previewBox = document.getElementById('addPreview');
    const previewVisible = !previewBox.classList.contains('hidden');
    const previewText = previewBox.textContent;
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(160);
    const t = state.tasks.find((x) => x.title === '交报告');
    const recognized = !!t && t.dueDate === shiftDate(1) && t.dueTime === '15:00'
      && t.important === true && t.listId === 'work'
      && t.remindOffsetMin === 120 && !!t.remindAt && new Date(t.remindAt).getTime() > Date.now();
    const previewOk = previewVisible && previewText.includes('截止') && previewText.includes('重要') && previewText.includes('工作') && previewText.includes('提醒');
    const toastAction = document.getElementById('toastAction');
    const recogToast = !toastAction.classList.contains('hidden') && toastAction.textContent.includes('撤销识别');

    __V.reset({ tasks: [], lists, view: 'list:inbox', settings: { quickParse: true, sort: 'manual' } });
    await wait(80);
    const inp2 = document.getElementById('addInput');
    inp2.value = '关于明天的安排';
    inp2.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(80);
    const noPreview = document.getElementById('addPreview').classList.contains('hidden');
    inp2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(140);
    const plain = state.tasks.find((x) => x.title === '关于明天的安排');
    const noMisparse = !!plain && plain.dueDate === null && plain.dueTime === null
      && plain.important === false && plain.listId === 'inbox' && plain.remindAt === null && noPreview;
    return {
      ok: recognized && previewOk && recogToast && noMisparse,
      recognized, previewOk, recogToast, noMisparse, previewText, task: t && { title: t.title, dueDate: t.dueDate, dueTime: t.dueTime, important: t.important, listId: t.listId }
    };`);

  await step(wc, 'v1.5 快速添加·预览芯片取消识别与添加后撤销识别', `
    ${listsTwo}
    __V.reset({ tasks: [], lists, view: 'list:inbox', settings: { quickParse: true, sort: 'manual' } });
    await wait(90);
    const inp = document.getElementById('addInput');
    inp.value = '交报告 明天15点 ! #工作';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(80);
    const box = document.getElementById('addPreview');
    const chipKinds1 = Array.from(box.querySelectorAll('[data-act="parse-clear"]')).map((x) => x.dataset.kind);
    const dueClear = box.querySelector('[data-act="parse-clear"][data-kind="due"]');
    if (!dueClear) return { ok: false, error: '缺少截止识别芯片', chipKinds1 };
    dueClear.click();
    await wait(80);
    const chipKinds2 = Array.from(box.querySelectorAll('[data-act="parse-clear"]')).map((x) => x.dataset.kind);
    const afterText = box.textContent;
    const reparseOk = !chipKinds2.includes('due') && chipKinds2.includes('important') && chipKinds2.includes('list')
      && !afterText.includes('截止') && afterText.includes('重要') && afterText.includes('工作');
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(160);
    const t = state.tasks.find((x) => x.title && x.title.indexOf('交报告') === 0);
    const partialOk = !!t && t.dueDate === null && t.dueTime === null && t.important === true && t.listId === 'work'
      && t.title === '交报告 明天15点';
    const action = document.getElementById('toastAction');
    const toastOk = !action.classList.contains('hidden') && action.textContent.includes('撤销识别');
    if (toastOk) action.click();
    await wait(180);
    const after = t && getTask(t.id);
    const undoOk = !!after && after.title === '交报告 明天15点 ! #工作'
      && after.dueDate === null && after.dueTime === null
      && after.important === false && after.listId === 'inbox' && after.remindAt === null;
    return {
      ok: reparseOk && partialOk && toastOk && undoOk,
      chipKinds1, chipKinds2, afterText, reparseOk, partialOk, toastOk, undoOk,
      title: t && t.title, after: after && { title: after.title, important: after.important, listId: after.listId }
    };`);

  await step(wc, 'v1.5 快速添加·关闭输入识别设置后不解析', `
    ${listsTwo}
    __V.reset({ tasks: [], lists, view: 'list:inbox', settings: { quickParse: true, sort: 'manual' } });
    await wait(90);
    document.getElementById('btnSettings').click();
    await wait(280);
    const tab = document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="behavior"]');
    if (tab) tab.click();
    await wait(100);
    const toggle = document.querySelector('#settingsBody .st-toggle[data-key="quickParse"]');
    if (!toggle) return { ok: false, error: '缺少输入识别开关' };
    const beforeOn = state.settings.quickParse === true && toggle.classList.contains('on');
    toggle.click();
    await wait(100);
    const offSaved = state.settings.quickParse === false;
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(100);
    const inp = document.getElementById('addInput');
    inp.value = '交报告 明天15点 ! #工作';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(80);
    const previewHidden = document.getElementById('addPreview').classList.contains('hidden');
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(150);
    const t = state.tasks.find((x) => x.title === '交报告 明天15点 ! #工作');
    const rawOk = !!t && t.dueDate === null && t.dueTime === null && t.important === false
      && t.listId === 'inbox' && previewHidden;
    return { ok: beforeOn && offSaved && rawOk, beforeOn, offSaved, rawOk, title: state.tasks[0] && state.tasks[0].title };`);

  /* ============================ 8. 分组·已计划 ============================ */
  await step(wc, 'v1.5 分组·已计划五组顺序计数与空组不出现', `
    const tasks = [
      mkTask('逾期任务', { order: 1, dueDate: shiftDate(-1) }),
      mkTask('今天任务', { order: 2, dueDate: today() }),
      mkTask('明天任务', { order: 3, dueDate: shiftDate(1) }),
      mkTask('本周任务', { order: 4, dueDate: shiftDate(4) }),
      mkTask('以后任务', { order: 5, dueDate: shiftDate(10) }),
    ];
    __V.reset({ tasks, view: 'planned', settings: { groupByDate: 'auto' } });
    await wait(120);
    const readHeads = () => Array.from(document.querySelectorAll('#taskList .sec-head')).map((h) => ({
      label: (h.querySelector('span') || h).textContent.trim(),
      count: Number((h.querySelector('.sec-count') || {}).textContent),
    }));
    const heads = readHeads();
    const labels = heads.map((x) => x.label);
    const expected = ['已逾期', '今天', '明天', '7 天内', '更晚'];
    const orderOk = JSON.stringify(labels) === JSON.stringify(expected);
    const countsOk = heads.length === 5 && heads.every((x) => x.count === 1);
    const cards = document.querySelectorAll('#taskList .task-item').length;
    // 空组不出现：只有今天与以后
    __V.reset({
      tasks: [mkTask('仅今天', { order: 1, dueDate: today() }), mkTask('仅以后', { order: 2, dueDate: shiftDate(12) })],
      view: 'planned', settings: { groupByDate: 'auto' },
    });
    await wait(100);
    const sparse = readHeads();
    const emptyOk = sparse.length === 2 && sparse[0].label === '今天' && sparse[1].label === '更晚'
      && !sparse.some((x) => x.label === '明天' || x.label === '7 天内');
    return { ok: orderOk && countsOk && cards === 5 && emptyOk, labels, heads, countsOk, cards, emptyOk, sparse };`);

  await step(wc, 'v1.5 分组·列表默认不分组、开启后分组、迷你面板不分组', `
    const mk = () => [
      mkTask('列表今天', { order: 1, dueDate: today() }),
      mkTask('列表明天', { order: 2, dueDate: shiftDate(1) }),
    ];
    const tasks = mk();
    __V.reset({ tasks, view: 'list:inbox', settings: { groupByDate: 'auto', sort: 'manual' } });
    await wait(100);
    const defaultNoGroup = document.querySelectorAll('#taskList .sec-head').length === 0
      && document.querySelectorAll('#taskList .task-item').length === 2;
    document.getElementById('btnMore').click();
    await wait(100);
    document.querySelector('#popMenu [data-cmd="more-group-sub"]').click();
    await wait(100);
    const groupItem = document.querySelector('#popMenu [data-cmd="group-mode"][data-value="on"]');
    if (!groupItem) return { ok: false, error: '分组子菜单缺少开启项', defaultNoGroup };
    groupItem.click();
    await wait(140);
    const onHeads = Array.from(document.querySelectorAll('#taskList .sec-head')).map((h) => (h.querySelector('span') || h).textContent.trim());
    const onOk = state.settings.groupByDate === 'on' && onHeads.join(',') === '今天,明天'
      && document.querySelectorAll('#taskList .task-item').length === 2;

    __V.reset({ tasks: mk(), view: 'planned', miniMode: true, settings: { miniMode: true, groupByDate: 'auto' } });
    await wait(140);
    const miniNoSec = miniMode === true && document.querySelectorAll('#miniList .sec-head').length === 0
      && document.querySelectorAll('#miniList .mini-task').length === 2;
    return { ok: defaultNoGroup && onOk && miniNoSec, defaultNoGroup, onOk, onHeads, miniNoSec };`);

  /* ============================ 9. 排序·按视图记忆 ============================ */
  const sortStep = await step(wc, 'v1.5 排序·按视图记忆且智能视图无我的顺序', `
    const tasks = [
      mkTask('Zulu', { order: 1, dueDate: shiftDate(1) }),
      mkTask('Alpha', { order: 2, dueDate: shiftDate(3) }),
      mkTask('Mike', { order: 3, dueDate: shiftDate(2) }),
    ];
    __V.reset({ tasks, view: 'list:inbox' });
    await wait(100);
    const titles = () => Array.from(document.querySelectorAll('#taskList .task-item .task-title')).map((x) => x.textContent.trim());
    const before = titles();
    document.getElementById('btnMore').click();
    await wait(100);
    document.querySelector('#popMenu [data-cmd="more-sort-sub"]').click();
    await wait(100);
    const alphaItem = document.querySelector('#popMenu [data-cmd="sort"][data-value="alpha"]');
    if (!alphaItem) return { ok: false, error: '排序子菜单缺少按字母', before };
    alphaItem.click();
    await wait(140);
    const afterListAlpha = titles();
    const storedList = state.settings.sortByView['list:inbox'];
    const listAlphaOk = before.join(',') === 'Zulu,Alpha,Mike'
      && afterListAlpha.join(',') === 'Alpha,Mike,Zulu' && storedList === 'alpha';

    switchView('planned');
    await wait(120);
    const plannedTitles = titles();
    const plannedSort = sortModeFor('planned');
    const plannedOk = plannedTitles.join(',') === 'Zulu,Mike,Alpha' && plannedSort === 'due'
      && state.settings.sortByView['list:inbox'] === 'alpha';
    document.getElementById('btnMore').click();
    await wait(100);
    document.querySelector('#popMenu [data-cmd="more-sort-sub"]').click();
    await wait(100);
    const smartSortLabels = Array.from(document.querySelectorAll('#popMenu [data-cmd="sort"]')).map((x) => x.textContent.replace(/\\s+/g, ' ').trim());
    const noManual = !smartSortLabels.some((x) => x.includes('我的顺序')) && smartSortLabels.length === 4;
    closeMenu();
    switchView('list:inbox');
    await wait(100);
    const backAlpha = titles();
    const backOk = backAlpha.join(',') === 'Alpha,Mike,Zulu';
    await wait(260);
    return {
      ok: listAlphaOk && plannedOk && noManual && backOk,
      before, afterListAlpha, plannedTitles, plannedSort, smartSortLabels, noManual, backAlpha,
      lastViewSort: state.settings.sortByView['list:inbox']
    };`);

  // 持久化到 data.json 的 settings.sortByView
  try {
    const raw = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    check('v1.5 排序·sortByView 落盘', sortStep && sortStep.ok
      && raw.settings && raw.settings.sortByView
      && raw.settings.sortByView['list:inbox'] === 'alpha'
      && raw.settings.sortByView.planned === 'due', {
      sortByView: raw.settings && raw.settings.sortByView,
    });
  } catch (err) {
    check('v1.5 排序·sortByView 落盘', false, String(err));
  }

  /* ============================ 10. 搜索·关键词/过滤/空态/防抖 ============================ */
  await step(wc, 'v1.5 搜索·多关键词高亮与前缀过滤', `
    ${listsTwo}
    const t1 = mkTask('提交季度报告', { order: 1, listId: 'work', dueDate: today(), important: true });
    const t2 = mkTask('整理报告', { order: 2, listId: 'inbox', dueDate: shiftDate(1) });
    const t3 = mkTask('已完成季度报告', { order: 3, listId: 'work', completed: true, completedAt: Date.now() });
    const t4 = mkTask('重要无截止', { order: 4, listId: 'inbox', important: true });
    const t5 = mkTask('待办有截止', { order: 5, listId: 'inbox', dueDate: shiftDate(2) });
    __V.reset({ tasks: [t1, t2, t3, t4, t5], lists, view: 'list:inbox' });
    await wait(100);
    const setSearch = async (v) => {
      const s = document.getElementById('searchInput');
      s.value = v;
      s.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(230);
    };
    await setSearch('报告 季度');
    const ids1 = currentTasks().map((x) => x.id).sort();
    const multiOk = ids1.join() === [t1.id, t3.id].sort().join();
    const marks = document.querySelectorAll('#taskList mark');
    const markTexts = Array.from(marks).map((m) => m.textContent);
    const joinedMarks = markTexts.join('');
    const highlightOk = marks.length > 0 && joinedMarks.includes('报告') && joinedMarks.includes('季度');
    const titleOk = document.getElementById('pageTitle').textContent === '搜索结果';

    await setSearch('list:工作');
    const idsList = currentTasks().map((x) => x.id).sort();
    const listFilterOk = idsList.join() === [t1.id, t3.id].sort().join()
      && currentTasks().every((x) => x.listId === 'work');

    await setSearch('is:done');
    const doneIds = currentTasks().map((x) => x.id);
    const doneOk = doneIds.length === 1 && doneIds[0] === t3.id;

    await setSearch('has:due');
    const dueIds = currentTasks().map((x) => x.id).sort();
    const hasDueOk = dueIds.join() === [t1.id, t2.id, t5.id].sort().join()
      && currentTasks().every((x) => !!x.dueDate);

    await setSearch('is:important');
    const impIds = currentTasks().map((x) => x.id).sort();
    const impOk = impIds.join() === [t1.id, t4.id].sort().join()
      && currentTasks().every((x) => x.important === true);

    await setSearch('');
    return {
      ok: multiOk && highlightOk && titleOk && listFilterOk && doneOk && hasDueOk && impOk,
      multiOk, highlightOk, titleOk, listFilterOk, doneOk, hasDueOk, impOk,
      ids1, marks: markTexts.length, markTexts, doneIds, dueIds, impIds
    };`);

  await step(wc, 'v1.5 搜索·UI 筛选芯片与空态三个操作', `
    ${listsTwo}
    const t1 = mkTask('提交季度报告', { order: 1, listId: 'work', dueDate: today(), important: true });
    const t2 = mkTask('整理报告', { order: 2, listId: 'inbox', dueDate: shiftDate(1) });
    const t3 = mkTask('已完成季度报告', { order: 3, listId: 'work', completed: true, completedAt: Date.now() });
    __V.reset({ tasks: [t1, t2, t3], lists, view: 'list:work' });
    await wait(100);
    const setSearch = async (v) => {
      const s = document.getElementById('searchInput');
      s.value = v;
      s.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(230);
    };
    await setSearch('报告');
    const filters = document.getElementById('searchFilters');
    const chips = Array.from(filters.querySelectorAll('.search-chip'));
    const chipsVisible = !filters.classList.contains('hidden') && chips.length === 3;
    const chipText = filters.textContent;
    const chipsOk = chipsVisible && chipText.includes('列表') && chipText.includes('状态') && chipText.includes('仅重要');
    // 列表筛选 → 工作
    document.querySelector('#searchFilters [data-act="search-filter-list"]').click();
    await wait(90);
    const listOpt = document.querySelector('#popMenu [data-cmd="search-list"][data-value="work"]');
    const listMenuOpen = !!listOpt;
    if (listOpt) listOpt.click();
    await wait(140);
    const idsWork = currentTasks().map((x) => x.id).sort();
    const listChipOk = listMenuOpen && idsWork.join() === [t1.id, t3.id].sort().join();
    // 状态筛选 → 已完成
    document.querySelector('#searchFilters [data-act="search-filter-status"]').click();
    await wait(90);
    const statusOpt = document.querySelector('#popMenu [data-cmd="search-status"][data-value="done"]');
    const statusMenuOpen = !!statusOpt;
    if (statusOpt) statusOpt.click();
    await wait(140);
    const idsDone = currentTasks().map((x) => x.id);
    const statusChipOk = statusMenuOpen && idsDone.length === 1 && idsDone[0] === t3.id;

    // 清空后重新搜索，仅重要
    await setSearch('');
    await setSearch('报告');
    document.querySelector('#searchFilters [data-act="search-filter-important"]').click();
    await wait(140);
    const idsImp = currentTasks().map((x) => x.id);
    const impChipOk = idsImp.length === 1 && idsImp[0] === t1.id
      && document.querySelector('#searchFilters [data-act="search-filter-important"]').getAttribute('aria-pressed') === 'true';

    // 空结果：应用列表筛选让结果为空，再验证三个操作
    await setSearch('');
    await setSearch('季度报告');
    document.querySelector('#searchFilters [data-act="search-filter-list"]').click();
    await wait(90);
    const inboxOpt = document.querySelector('#popMenu [data-cmd="search-list"][data-value="inbox"]');
    if (inboxOpt) inboxOpt.click();
    await wait(150);
    const empty = document.getElementById('emptyState');
    const emptyVisible = !empty.classList.contains('hidden') && empty.textContent.includes('没有找到');
    const acts = ['clear-search', 'search-in-all', 'create-search-task'].map((a) => empty.querySelector('[data-act="' + a + '"]'));
    const threeOps = emptyVisible && acts.every((x) => !!x);
    // 在全部列表中搜索
    let searchAllOk = false;
    if (acts[1]) {
      acts[1].click();
      await wait(160);
      const idsAll = currentTasks().map((x) => x.id).sort();
      searchAllOk = !document.getElementById('emptyState').classList.contains('hidden') === false
        && idsAll.join() === [t1.id, t3.id].sort().join()
        && searchUI.listId === '';
    }
    // 清除搜索
    await setSearch('zzz没有结果');
    const empty2 = document.getElementById('emptyState');
    const clearBtn = empty2.querySelector('[data-act="clear-search"]');
    let clearOk = false;
    if (clearBtn) {
      clearBtn.click();
      await wait(120);
      clearOk = document.getElementById('searchInput').value === '' && searchText === ''
        && document.getElementById('searchFilters').classList.contains('hidden');
    }
    // 新建任务
    await setSearch('从搜索新建任务');
    const empty3 = document.getElementById('emptyState');
    const createBtn = empty3.querySelector('[data-act="create-search-task"]');
    let createOk = false;
    if (createBtn) {
      createBtn.click();
      await wait(160);
      const nt = state.tasks.find((x) => x.title === '从搜索新建任务');
      createOk = !!nt && searchText === '' && document.getElementById('searchInput').value === ''
        && selectedId === nt.id && document.getElementById('detail').classList.contains('open');
    }
    return {
      ok: chipsOk && listChipOk && statusChipOk && impChipOk && threeOps && searchAllOk && clearOk && createOk,
      chipsOk, listChipOk, statusChipOk, impChipOk, threeOps, searchAllOk, clearOk, createOk,
      idsWork, idsDone, idsImp
    };`);

  await step(wc, 'v1.5 搜索·侧栏无高亮与页脚计数', `
    ${listsTwo}
    const t1 = mkTask('季度报告一', { order: 1, listId: 'work', dueDate: today() });
    const t2 = mkTask('季度报告二完成', { order: 2, listId: 'work', completed: true, completedAt: Date.now() });
    const t3 = mkTask('其他任务', { order: 3, listId: 'inbox' });
    __V.reset({ tasks: [t1, t2, t3], lists, view: 'list:work' });
    await wait(100);
    const s = document.getElementById('searchInput');
    s.value = '季度报告';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(230);
    const activeWhileSearch = document.querySelectorAll('#smartNav .nav-item.active, #listsNav .nav-item.active').length;
    const footerText = document.getElementById('mainFooter').textContent;
    const cur = currentTasks();
    const openN = cur.filter((x) => !x.completed).length;
    const doneN = cur.filter((x) => x.completed).length;
    const footerOk = footerText.includes(openN + ' 项待办') && footerText.includes(doneN + ' 项已完成');
    const searchOk = activeWhileSearch === 0 && cur.length === 2 && openN === 1 && doneN === 1 && footerOk;
    document.getElementById('searchClear').click();
    await wait(120);
    const activeAfter = document.querySelectorAll('#listsNav .nav-item.active').length;
    const restoredOk = activeAfter === 1 && document.getElementById('mainFooter').textContent.includes('1 项待办');
    return { ok: searchOk && restoredOk, activeWhileSearch, footerText, searchOk, activeAfter, restoredOk };`);

  await step(wc, 'v1.5 搜索·防抖仅重绘必要区域', `
    const tasks = [
      mkTask('防抖报告一', { order: 1 }),
      mkTask('防抖报告二', { order: 2 }),
      mkTask('防抖其他', { order: 3 }),
    ];
    __V.reset({ tasks, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    const orig = {
      sidebar: renderSidebar, header: renderHeader, filters: renderSearchFilters,
      tasks: renderTasks, footer: renderFooter, mini: renderMini, detail: renderDetail,
    };
    const counts = { sidebar: 0, header: 0, filters: 0, tasks: 0, footer: 0, mini: 0, detail: 0 };
    renderSidebar = function () { counts.sidebar++; return orig.sidebar.apply(this, arguments); };
    renderHeader = function () { counts.header++; return orig.header.apply(this, arguments); };
    renderSearchFilters = function () { counts.filters++; return orig.filters.apply(this, arguments); };
    renderTasks = function () { counts.tasks++; return orig.tasks.apply(this, arguments); };
    renderFooter = function () { counts.footer++; return orig.footer.apply(this, arguments); };
    renderMini = function () { counts.mini++; return orig.mini.apply(this, arguments); };
    renderDetail = function () { counts.detail++; return orig.detail.apply(this, arguments); };
    let searchVal = '';
    try {
      const s = document.getElementById('searchInput');
      for (const v of ['防', '防抖', '防抖报告']) {
        s.value = v;
        s.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(20);
      }
      await wait(240);
      searchVal = s.value;
    } finally {
      renderSidebar = orig.sidebar; renderHeader = orig.header; renderSearchFilters = orig.filters;
      renderTasks = orig.tasks; renderFooter = orig.footer; renderMini = orig.mini; renderDetail = orig.detail;
    }
    const ok = searchVal === '防抖报告' && counts.tasks === 1 && counts.header === 1
      && counts.sidebar === 1 && counts.filters === 1 && counts.footer === 1 && counts.mini === 1
      && counts.detail === 0 && currentTasks().length === 2;
    return { ok, counts, searchVal };`);

  /* ============================ 11. 保存反馈与撤销栈 ============================ */
  await step(wc, 'v1.5 保存·详情底部显示已保存', `
    const t = mkTask('保存反馈任务', { order: 1, note: '原备注' });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    selectTask(t.id);
    await wait(100);
    const note = document.getElementById('dNote');
    if (!note) return { ok: false, error: '详情缺少备注输入框' };
    note.value = '保存反馈备注内容';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(480);
    const el = document.getElementById('detailSaveState');
    const text = el ? el.textContent.trim() : '';
    const savedOk = !!el && el.closest('.detail-bottom') && el.classList.contains('detail-save')
      && /已保存 \\d{2}:\\d{2}/.test(text);
    return { ok: savedOk, text, className: el && el.className };`);

  // 保存失败提示与点击重试（需要外部 chmod）
  try {
    const failRes = await (async () => {
      fs.chmodSync(dataDir, 0o555);
      try {
        return await evalPage(wc, `
          const el = document.getElementById('dNote');
          if (!el) return { ok: false, error: '详情未打开' };
          el.value = '写盘失败重试备注';
          el.dispatchEvent(new Event('input', { bubbles: true }));
          await wait(560);
          const box = document.getElementById('detailSaveState');
          const btn = box && box.querySelector('[data-act="save-retry"]');
          return {
            text: box ? box.textContent.trim() : '',
            className: box ? box.className : '',
            hasRetry: !!btn,
            banner: !document.getElementById('saveBanner').classList.contains('hidden'),
            note: getTask(selectedId) ? getTask(selectedId).note : ''
          };
        `);
      } finally {
        fs.chmodSync(dataDir, 0o755);
      }
    })();
    const retryRes = await evalPage(wc, `
      const btn = document.querySelector('#detailSaveState [data-act="save-retry"]')
        || document.querySelector('#saveBanner [data-act="save-retry"]');
      if (btn) btn.click(); else retrySaveNow();
      await wait(520);
      const box = document.getElementById('detailSaveState');
      return { text: box ? box.textContent.trim() : '', failed: !!saveFailed, bannerHidden: document.getElementById('saveBanner').classList.contains('hidden') };
    `);
    let savedNote = false;
    try {
      const raw = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      savedNote = raw.tasks.some((t) => t.note === '写盘失败重试备注');
    } catch (_) { savedNote = false; }
    const failVisible = failRes && failRes.hasRetry && /保存失败/.test(failRes.text)
      && failRes.className.includes('is-failed') && failRes.note === '写盘失败重试备注';
    const recovered = retryRes && retryRes.failed === false && retryRes.bannerHidden
      && /已保存 \d{2}:\d{2}/.test(retryRes.text) && savedNote;
    check('v1.5 保存·写盘失败显示保存失败点击重试并可恢复', failVisible && recovered, {
      failRes, retryRes, savedNote,
    });
  } catch (err) {
    try { fs.chmodSync(dataDir, 0o755); } catch (_) { /* 忽略 */ }
    check('v1.5 保存·写盘失败显示保存失败点击重试并可恢复', false, String((err && err.stack) || err));
  }

  await step(wc, 'v1.5 保存·重复完成 toast 撤销 5 秒可点并删除下一期', `
    const t = mkTask('重复撤销任务', { order: 1, dueDate: today(), repeat: 'daily' });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    document.querySelector('.task-item[data-id="' + t.id + '"] .checkbox').click();
    await wait(260);
    const child = state.tasks.find((x) => x.repeatFrom === t.id);
    const action = document.getElementById('toastAction');
    const firstOk = !!child && getTask(t.id).completed === true
      && !action.classList.contains('hidden') && action.textContent === '撤销';
    await wait(3000);
    const stillThere = document.getElementById('toast').classList.contains('show')
      && !document.getElementById('toastAction').classList.contains('hidden');
    if (stillThere) document.getElementById('toastAction').click();
    await wait(220);
    const childGone = !child || !getTask(child.id);
    const parentRestored = getTask(t.id).completed === false && getTask(t.id).completedAt === null;
    const countOk = state.tasks.length === 1;
    return { ok: firstOk && stillThere && childGone && parentRestored && countOk, firstOk, stillThere, childGone, parentRestored, countOk };`);

  await step(wc, 'v1.5 撤销·删除步骤 toast 与 Ctrl+Z', `
    const t = mkTask('删除步骤撤销', {
      order: 1,
      steps: [{ id: 'st1', title: '步骤一', done: false }, { id: 'st2', title: '步骤二', done: false }],
    });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    selectTask(t.id);
    await wait(100);
    const del1 = document.querySelector('#detailInner .step-item[data-sid="st1"] .step-del');
    if (!del1) return { ok: false, error: '详情缺少步骤删除按钮' };
    del1.click();
    await wait(160);
    const removed1 = getTask(t.id).steps.length === 1 && !getTask(t.id).steps.some((s) => s.id === 'st1')
      && document.getElementById('modalMask').classList.contains('hidden');
    const action = document.getElementById('toastAction');
    const toastOk = !action.classList.contains('hidden') && action.textContent.includes('撤销')
      && document.getElementById('toastText').textContent.includes('步骤');
    if (toastOk) action.click();
    await wait(200);
    const restoredByToast = getTask(t.id).steps.length === 2 && getTask(t.id).steps[0].id === 'st1' && getTask(t.id).steps[0].title === '步骤一';
    await wait(60);
    const del2 = document.querySelector('#detailInner .step-item[data-sid="st2"] .step-del');
    if (del2) del2.click();
    await wait(160);
    const removed2 = getTask(t.id).steps.length === 1 && getTask(t.id).steps[0].id === 'st1';
    ${blurExpr}
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(220);
    const restoredByKey = getTask(t.id).steps.length === 2 && getTask(t.id).steps[1].id === 'st2' && getTask(t.id).steps[1].title === '步骤二';
    return { ok: removed1 && toastOk && restoredByToast && removed2 && restoredByKey, removed1, toastOk, restoredByToast, removed2, restoredByKey };`);

  await step(wc, 'v1.5 撤销·删除列表确认后 Ctrl+Z 恢复', `
    const lid = 'l_undo_del';
    const t = mkTask('列表撤销任务', { listId: lid, order: 1, steps: [{ id: 'uls', title: '保留步骤', done: false }] });
    const lists = [
      { id: 'inbox', name: '任务', color: '#2563c9', builtin: true },
      { id: lid, name: '待撤销列表', color: '#6a4fc0', builtin: false },
    ];
    __V.reset({ tasks: [t], lists, view: 'list:' + lid });
    await wait(100);
    const li = document.querySelector('#listsNav .list-item[data-list="' + lid + '"]');
    if (!li) return { ok: false, error: '缺少自定义列表项' };
    const r = li.getBoundingClientRect();
    li.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 20, clientY: r.top + 10 }));
    await wait(100);
    document.querySelector('#popMenu [data-cmd="delete-list"]').click();
    await wait(120);
    const modalOk = document.getElementById('modalTitle').textContent === '删除列表'
      && !document.getElementById('modalMask').classList.contains('hidden');
    document.getElementById('modalOk').click();
    await wait(160);
    const deleted = !getList(lid) && !getTask(t.id);
    ${blurExpr}
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(220);
    const listBack = getList(lid);
    const taskBack = getTask(t.id);
    const restoredOk = !!listBack && listBack.name === '待撤销列表' && !!taskBack
      && taskBack.listId === lid && taskBack.steps.length === 1 && taskBack.steps[0].title === '保留步骤';
    return { ok: modalOk && deleted && restoredOk, modalOk, deleted, restoredOk };`);

  await step(wc, 'v1.5 撤销·清除已完成确认后 Ctrl+Z 恢复', `
    const a = mkTask('待清理完成一', { order: 1, completed: true, completedAt: Date.now() - 1000 });
    const b = mkTask('待清理完成二', { order: 2, completed: true, completedAt: Date.now() - 2000 });
    const c = mkTask('保留待办', { order: 3 });
    __V.reset({ tasks: [a, b, c], view: 'list:inbox', settings: { sort: 'manual', showCompleted: true } });
    await wait(100);
    document.getElementById('btnMore').click();
    await wait(100);
    document.querySelector('#popMenu [data-cmd="clear-completed"]').click();
    await wait(120);
    const modalOk = document.getElementById('modalTitle').textContent === '清除已完成任务'
      && !document.getElementById('modalMask').classList.contains('hidden');
    document.getElementById('modalOk').click();
    await wait(180);
    const cleared = !getTask(a.id) && !getTask(b.id) && !!getTask(c.id);
    ${blurExpr}
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(220);
    const restored = !!getTask(a.id) && !!getTask(b.id) && getTask(a.id).completed === true
      && getTask(b.id).completed === true && !!getTask(c.id);
    return { ok: modalOk && cleared && restored, modalOk, cleared, restored };`);

  await step(wc, 'v1.5 撤销·清空工作区 Ctrl+Z 恢复', `
    const ws = [{ path: 'C:/verify/w1.txt', kind: 'file' }, { path: 'C:/verify/w2dir', kind: 'dir' }];
    const t = mkTask('清空工作区任务', { order: 1, workspace: ws });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    selectTask(t.id);
    await wait(100);
    const btn = document.querySelector('#detailInner [data-act="ws-clear"]');
    if (!btn) return { ok: false, error: '详情缺少清空工作区按钮' };
    btn.click();
    await wait(150);
    const cleared = getTask(t.id).workspace.length === 0;
    const action = document.getElementById('toastAction');
    const toastOk = !action.classList.contains('hidden') && action.textContent.includes('撤销');
    ${blurExpr}
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(220);
    const now = getTask(t.id);
    const restored = now.workspace.length === 2 && now.workspace[0].path === 'C:/verify/w1.txt'
      && now.workspace[1].kind === 'dir'
      && document.querySelectorAll('#detailInner #wsBox .ws-item').length === 2;
    return { ok: cleared && toastOk && restored, cleared, toastOk, restored };`);

  /* ============================ 12. 设置与入口 ============================ */
  await step(wc, 'v1.5 设置·菜单页签与输入识别开关/全局快捷键', `
    ${listsTwo}
    __V.reset({ tasks: [mkTask('设置入口任务', { order: 1 })], lists, view: 'list:inbox' });
    await wait(100);
    // 更多菜单一级 5 项 + 导出子菜单
    document.getElementById('btnMore').click();
    await wait(100);
    const topCount = document.querySelectorAll('#popMenu .pm-item').length;
    document.querySelector('#popMenu [data-cmd="more-export-sub"]').click();
    await wait(80);
    const exportSub = document.getElementById('popMenu');
    const exportSubOk = !!exportSub.querySelector('[data-cmd="export-excel"]')
      && !!exportSub.querySelector('[data-cmd="export"]');
    closeMenu();

    document.getElementById('btnSettings').click();
    await wait(320);
    const tabs = Array.from(document.querySelectorAll('#settingsBody .settings-tab')).map((x) => x.textContent.trim());
    const tabsOk = tabs.join(',') === '外观,行为,数据,关于';
    document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="behavior"]').click();
    await wait(100);
    const bodyText = document.getElementById('settingsBody').textContent;
    const quickToggle = document.querySelector('#settingsBody .st-toggle[data-key="quickParse"]');
    const shortcutInput = document.getElementById('stGlobalShortcut');
    const defaultShortcutOk = !!shortcutInput && shortcutInput.value === 'CommandOrControl+Alt+T'
      && state.settings.globalShortcut === 'CommandOrControl+Alt+T';
    const behaviorOk = !!quickToggle && bodyText.includes('输入时识别日期') && bodyText.includes('全局快捷键');

    // 取消注册路径：清空按钮
    const clearBtn = document.querySelector('#settingsBody [data-act="global-shortcut-clear"]');
    if (clearBtn) clearBtn.click();
    await wait(160);
    const apiAfterClear = await API.getGlobalShortcut();
    const statusAfterClear = document.getElementById('globalShortcutStatus').textContent;
    const clearOk = state.settings.globalShortcut === ''
      && apiAfterClear && apiAfterClear.registered === false
      && statusAfterClear.includes('未启用');

    // 注册路径：修改为 CommandOrControl+Alt+Y 并应用
    const inp2 = document.getElementById('stGlobalShortcut');
    inp2.value = 'CommandOrControl+Alt+Y';
    document.querySelector('#settingsBody [data-act="global-shortcut-apply"]').click();
    await wait(220);
    const apiAfterReg = await API.getGlobalShortcut();
    const statusAfterReg = document.getElementById('globalShortcutStatus').textContent;
    const regOk = state.settings.globalShortcut === 'CommandOrControl+Alt+Y'
      && apiAfterReg && apiAfterReg.ok !== false && apiAfterReg.registered === true
      && apiAfterReg.accelerator === 'CommandOrControl+Alt+Y'
      && statusAfterReg.includes('已注册') && statusAfterReg.includes('CommandOrControl+Alt+Y');

    // 直接调用 API.setGlobalShortcut 返回结构（未注册/再注册）
    const directOff = await API.setGlobalShortcut('');
    const directOn = await API.setGlobalShortcut('CommandOrControl+Alt+Y');
    const directOk = directOff && directOff.ok === true && directOff.accelerator === ''
      && directOn && directOn.ok === true && directOn.accelerator === 'CommandOrControl+Alt+Y'
      && directOn.error == null;
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(100);
    return {
      ok: topCount === 5 && exportSubOk && tabsOk && defaultShortcutOk && behaviorOk && clearOk && regOk && directOk,
      topCount, exportSubOk, tabs, tabsOk, defaultShortcutOk, behaviorOk, clearOk, regOk, directOk,
      apiAfterClear, apiAfterReg, statusAfterClear, statusAfterReg, directOff, directOn
    };`);

  await step(wc, 'v1.5 设置·数据页备份列表与从备份恢复', `
    ${listsTwo}
    const backupTask = mkTask('备份恢复目标任务', { order: 1, listId: 'inbox', note: '备份内容' });
    __V.reset({ tasks: [backupTask], lists, view: 'list:inbox' });
    await wait(100);
    const bk = await API.backupNow('restore-test', stateForSave());
    if (!bk || !bk.ok || !bk.path) return { ok: false, error: 'backupNow 失败', bk };
    const bkName = String(bk.path).split(/[\\\\/]/).pop();
    const changed = mkTask('备份后新增任务', { order: 2, listId: 'work' });
    state.tasks.push(changed);
    persist();
    await wait(260);
    document.getElementById('btnSettings').click();
    await wait(320);
    document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="data"]').click();
    await wait(260);
    const listApi = await API.listBackups();
    const todayName = 'data-' + today().slice(0, 4) + '-' + today().slice(5, 7) + '-' + today().slice(8, 10) + '.json';
    const todayKey = 'data-' + today();
    const hasDaily = !!(listApi && listApi.ok && listApi.backups.some((b) => String(b.name).indexOf(todayKey) === 0));
    const rows = Array.from(document.querySelectorAll('#settingsBody .backup-list .backup-row'));
    const bodyText = document.getElementById('settingsBody').textContent;
    const rowText = rows.map((x) => x.textContent).join(' | ');
    const listOk = rows.length > 0 && bodyText.includes('上次备份时间')
      && /\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}/.test(rowText)
      && bodyText.includes(bkName);
    const openDirBtn = !!document.querySelector('#settingsBody [data-act="open-backups-dir"]');
    const restoreBtn = document.querySelector('#settingsBody [data-act="restore-backup"][data-name="' + bkName + '"]');
    let restoreOk = false;
    let modalInfo = null;
    if (restoreBtn) {
      restoreBtn.click();
      await wait(140);
      const modalVisible = !document.getElementById('modalMask').classList.contains('hidden');
      const title = document.getElementById('modalTitle').textContent;
      const body = document.getElementById('modalBody').textContent;
      const okText = document.getElementById('modalOk').textContent;
      modalInfo = { modalVisible, title, body, okText };
      if (modalVisible) {
        document.getElementById('modalOk').click();
        await wait(420);
      }
      const cur = state.tasks;
      restoreOk = modalVisible && title === '从备份恢复'
        && body.includes('备份恢复目标任务') === false
        && body.includes('1 条任务') && okText.includes('恢复')
        && cur.length === 1 && cur[0].title === '备份恢复目标任务' && cur[0].note === '备份内容';
    }
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(100);
    return {
      ok: hasDaily && listOk && openDirBtn && restoreOk,
      hasDaily, listOk, rows: rows.length, openDirBtn, restoreOk, modalInfo, bkName,
      backupNames: listApi && listApi.backups.slice(0, 5).map((b) => b.name)
    };`);

  /* ============================ 13. 迷你面板功能对齐 ============================ */
  await step(wc, 'v1.5 迷你·详情改所属列表与重复', `
    ${listsTwo}
    const t = mkTask('迷你详情任务', { order: 1, listId: 'inbox' });
    __V.reset({ tasks: [t], lists, view: 'list:inbox', miniMode: true, settings: { miniMode: true, sort: 'manual' } });
    await wait(120);
    const row = document.querySelector('#miniList .mini-task[data-id="' + t.id + '"]');
    if (!row) return { ok: false, error: '迷你列表缺少任务' };
    row.click();
    await wait(100);
    const detailOpen = miniDetail === true && !!document.getElementById('miniTitleInput');
    const moveRow = document.querySelector('#miniDetailInner [data-act="mini-edit-move"]');
    const repeatRow = document.querySelector('#miniDetailInner [data-act="mini-edit-repeat"]');
    if (!moveRow || !repeatRow) return { ok: false, error: '迷你详情缺少列表/重复入口', detailOpen, hasMove: !!moveRow, hasRepeat: !!repeatRow };
    moveRow.click();
    await wait(100);
    const moveMenu = document.getElementById('popMenu');
    const moveMenuOpen = !moveMenu.classList.contains('hidden')
      && !!moveMenu.querySelector('[data-cmd="mini-move-list"][data-value="work"]');
    const moveItem = moveMenu.querySelector('[data-cmd="mini-move-list"][data-value="work"]');
    if (moveItem) moveItem.click();
    await wait(150);
    const movedOk = getTask(t.id).listId === 'work' && miniDetail === true;
    const repeatRow2 = document.querySelector('#miniDetailInner [data-act="mini-edit-repeat"]');
    if (repeatRow2) repeatRow2.click();
    await wait(100);
    const repMenu = document.getElementById('popMenu');
    const repMenuOpen = !repMenu.classList.contains('hidden')
      && !!repMenu.querySelector('[data-cmd="mini-set-repeat"][data-value="daily"]');
    const repItem = repMenu.querySelector('[data-cmd="mini-set-repeat"][data-value="daily"]');
    if (repItem) repItem.click();
    await wait(150);
    const repeatOk = getTask(t.id).repeat === 'daily';
    return { ok: detailOpen && moveMenuOpen && movedOk && repMenuOpen && repeatOk, detailOpen, moveMenuOpen, movedOk, repMenuOpen, repeatOk };`);

  await step(wc, 'v1.5 迷你·视图菜单排序/清除已完成/设置入口', `
    const t = mkTask('迷你菜单任务', { order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', miniMode: true, settings: { miniMode: true, sort: 'manual' } });
    await wait(120);
    document.getElementById('miniViewMenu').click();
    await wait(100);
    const menu = document.getElementById('popMenu');
    const text = menu.textContent;
    const hasEntries = !menu.classList.contains('hidden')
      && text.includes('排序方式') && text.includes('清除已完成') && text.includes('设置')
      && !!menu.querySelector('[data-cmd="mini-sort-sub"]')
      && !!menu.querySelector('[data-cmd="clear-completed"]')
      && !!menu.querySelector('[data-cmd="mini-open-settings"]');
    const settingsItem = menu.querySelector('[data-cmd="mini-open-settings"]');
    let stayedMini = false;
    let settingsOpen = false;
    let fitsWindow = false;
    if (settingsItem) {
      settingsItem.click();
      await wait(340);
      stayedMini = miniMode === true && document.body.classList.contains('mini-mode');
      const mask = document.getElementById('settingsMask');
      const dlg = mask.querySelector('.settings-dialog');
      settingsOpen = !mask.classList.contains('hidden')
        && !!document.querySelector('#settingsBody .settings-tab');
      if (dlg) {
        const r = dlg.getBoundingClientRect();
        const body = document.getElementById('settingsBody');
        fitsWindow = r.left >= 0 && r.right <= window.innerWidth + 0.5 && r.top >= 0 && r.bottom <= window.innerHeight + 0.5
          && body.scrollWidth <= body.clientWidth;
      }
    }
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(100);
    const closedBack = document.getElementById('settingsMask').classList.contains('hidden') && miniMode === true;
    return { ok: hasEntries && stayedMini && settingsOpen && fitsWindow && closedBack, hasEntries, stayedMini, settingsOpen, fitsWindow, closedBack };`);

  await step(wc, 'v1.5 迷你·添加栏铃铛与重复按钮可创建任务', `
    ${listsTwo}
    __V.reset({ tasks: [], lists, view: 'list:inbox', miniMode: true, settings: { miniMode: true, sort: 'manual' } });
    await wait(120);
    const dueBtn = document.getElementById('miniAddDue');
    const remBtn = document.getElementById('miniAddRemind');
    const repBtn = document.getElementById('miniAddRepeat');
    const buttonsOk = !!dueBtn && !!remBtn && !!repBtn;
    if (!buttonsOk) return { ok: false, error: '迷你添加栏缺少截止/提醒/重复按钮' };

    // 重复：每天
    repBtn.click();
    await wait(90);
    const repPanel = document.querySelector('.ed-pop[data-add-ed][data-mini-kind="repeat"]');
    const repPanelOpen = !!repPanel && repPanel.textContent.includes('每天');
    const repDaily = repPanel && repPanel.querySelector('[data-act="mini-repeat-set"][data-value="daily"]');
    if (repDaily) repDaily.click();
    await wait(100);
    const miniInput = document.getElementById('miniAddInput');
    miniInput.value = '迷你重复任务';
    miniInput.dispatchEvent(new Event('input', { bubbles: true }));
    miniInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(160);
    const repTask = state.tasks.find((x) => x.title === '迷你重复任务');
    const repeatOk = !!repTask && repTask.repeat === 'daily';

    // 截止 + 提醒
    ${blurExpr}
    const dueBtn2 = document.getElementById('miniAddDue');
    dueBtn2.click();
    await wait(90);
    const duePanel = document.querySelector('.ed-pop[data-add-ed][data-mini-kind="due"]');
    const dueTomorrow = duePanel && duePanel.querySelector('[data-act="mini-quick"][data-value="tomorrow"]');
    const duePanelOpen = !!duePanel && !!dueTomorrow;
    if (dueTomorrow) dueTomorrow.click();
    await wait(100);
    const remBtn2 = document.getElementById('miniAddRemind');
    remBtn2.click();
    await wait(100);
    const remPanel = document.querySelector('.ed-pop[data-add-ed][data-mini-kind="remind"]');
    const remPreset = remPanel && remPanel.querySelector('[data-act="mini-remind-preset"][data-min="60"]');
    const remPanelOpen = !!remPanel && !!remPreset;
    if (remPreset) remPreset.click();
    await wait(100);
    const miniInput2 = document.getElementById('miniAddInput');
    miniInput2.value = '迷你提醒任务';
    miniInput2.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(60);
    document.getElementById('miniAddBtn').click();
    await wait(160);
    const remTask = state.tasks.find((x) => x.title === '迷你提醒任务');
    const remindOk = !!remTask && remTask.dueDate === shiftDate(1) && remTask.dueTime === '17:00'
      && remTask.remindOffsetMin === 60 && !!remTask.remindAt
      && new Date(remTask.remindAt).getTime() === dueStamp(remTask) - 60 * 60000
      && new Date(remTask.remindAt).getTime() > Date.now();
    return {
      ok: buttonsOk && repPanelOpen && repeatOk && duePanelOpen && remPanelOpen && remindOk,
      buttonsOk, repPanelOpen, repeatOk, duePanelOpen, remPanelOpen, remindOk,
      rem: remTask && { dueDate: remTask.dueDate, dueTime: remTask.dueTime, offset: remTask.remindOffsetMin, remindAt: remTask.remindAt }
    };`);

  await step(wc, 'v1.5 迷你·空态/已完成折叠/页脚保持', `
    __V.reset({ tasks: [], view: 'list:inbox', miniMode: true, settings: { miniMode: true } });
    await wait(120);
    const emptyBox = document.querySelector('#miniList .empty-state');
    const emptyOk = !!emptyBox && /这里还没有任务|还没有任务/.test(emptyBox.textContent)
      && document.getElementById('miniFoot').textContent.includes('0 项待办')
      && document.getElementById('miniFoot').textContent.includes('0 项已完成');

    const open = mkTask('迷你待办', { order: 1 });
    const done = mkTask('迷你完成', { order: 2, completed: true, completedAt: Date.now() - 500 });
    __V.reset({ tasks: [open, done], view: 'list:inbox', miniMode: true, settings: { miniMode: true, showCompleted: true } });
    await wait(120);
    const head = document.querySelector('#miniList .mini-completed-head');
    const listBefore = document.querySelectorAll('#miniList .mini-completed-list .mini-task').length;
    const footerText = document.getElementById('miniFoot').textContent;
    const footOk = footerText.includes('1 项待办') && footerText.includes('1 项已完成');
    let expandedOk = false;
    if (head) {
      head.click();
      await wait(100);
      expandedOk = document.querySelectorAll('#miniList .mini-completed-list .mini-task').length === 1
        && document.querySelector('#miniList .mini-completed-list .mini-task .mini-task-title').textContent.includes('迷你完成');
    }
    const collapseOk = !!head && head.textContent.includes('已完成') && head.textContent.includes('1') && listBefore === 0;
    return { ok: emptyOk && collapseOk && footOk && expandedOk, emptyOk, collapseOk, footOk, expandedOk, footerText };`);

  /* ============================ 14. 全局快捷键唤起 ============================ */
  const focusLarge = await evalPage(wc, `
    const t = mkTask('唤起聚焦任务', { order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', miniMode: false, settings: { miniMode: false, sort: 'manual' } });
    await wait(120);
    document.getElementById('btnSettings').focus();
    return { before: document.activeElement && document.activeElement.id };
  `);
  wc.send('shortcut:focus-add');
  await wait(180);
  const focusLargeAfter = await evalPage(wc, `return { active: document.activeElement && document.activeElement.id, hasAdd: !!document.getElementById('addInput') };`);
  const focusMini = await evalPage(wc, `
    const t = state.tasks[0];
    __V.reset({ tasks: [t], view: 'list:inbox', miniMode: true, settings: { miniMode: true, sort: 'manual' } });
    await wait(120);
    selectedId = t.id; miniDetail = true; renderMini();
    await wait(60);
    return { before: document.activeElement && document.activeElement.id, miniDetail };
  `);
  wc.send('shortcut:focus-add');
  await wait(180);
  const focusMiniAfter = await evalPage(wc, `return { active: document.activeElement && document.activeElement.id, miniDetail, miniMode };`);
  check('v1.5 系统·onShortcutFocusAdd 大/小面板均聚焦添加框', !!focusLarge && !!focusLargeAfter && !!focusMini && !!focusMiniAfter
    && focusLargeAfter.active === 'addInput' && focusMiniAfter.active === 'miniAddInput'
    && focusMiniAfter.miniDetail === false && focusMiniAfter.miniMode === true, {
    beforeLarge: focusLarge && focusLarge.before, afterLarge: focusLargeAfter,
    beforeMini: focusMini && focusMini.before, miniDetailBefore: focusMini && focusMini.miniDetail, afterMini: focusMiniAfter,
  });

  await step(wc, 'v1.5 设置·修改全局快捷键保存并落盘', `
    __V.reset({ tasks: [mkTask('快捷键设置任务', { order: 1 })], view: 'list:inbox', miniMode: false, settings: { miniMode: false } });
    await wait(100);
    document.getElementById('btnSettings').click();
    await wait(320);
    document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="behavior"]').click();
    await wait(100);
    const inp = document.getElementById('stGlobalShortcut');
    if (!inp) return { ok: false, error: '缺少全局快捷键输入框' };
    inp.value = 'CommandOrControl+Alt+U';
    document.querySelector('#settingsBody [data-act="global-shortcut-apply"]').click();
    await wait(220);
    const stateOk = state.settings.globalShortcut === 'CommandOrControl+Alt+U';
    const api = await API.getGlobalShortcut();
    const status = document.getElementById('globalShortcutStatus').textContent;
    const regOk = api && api.registered === true && api.accelerator === 'CommandOrControl+Alt+U'
      && status.includes('已注册');
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(300);
    return { ok: stateOk && regOk, stateOk, regOk, api, status, saved: state.settings.globalShortcut };`);

  try {
    const raw = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    check('v1.5 设置·全局快捷键写入 data.json', raw.settings && raw.settings.globalShortcut === 'CommandOrControl+Alt+U', {
      globalShortcut: raw.settings && raw.settings.globalShortcut,
    });
  } catch (err) {
    check('v1.5 设置·全局快捷键写入 data.json', false, String(err));
  }
};
