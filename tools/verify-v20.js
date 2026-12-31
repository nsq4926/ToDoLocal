'use strict';
/* v2.0 验收用例（回收站 / 高级重复 / 跟随系统 / 字体大小 / 托盘快速勾选 / 设置布局）
   由 tools/verify.js 调用，复用其 step/check/evalPage 与页面 __V 辅助。 */

module.exports = async function runV20(ctx) {
  const {
    wc, step, check, evalPage, wait, fs, path, os, cp,
    dataDir, dataFile, tmpData, setOpenDialog, trayUpdates,
  } = ctx;

  const listsTwo = `
    const lists = [
      { id: 'inbox', name: '任务', color: '#2563c9', builtin: true },
      { id: 'work', name: '工作', color: '#6a4fc0', builtin: false },
    ];
  `;
  const navExpr = `(document.getElementById('btnTrash') || document.getElementById('trashNav')
    || document.querySelector('.sidebar [data-view="trash"], .sidebar [data-act="view"][data-view="trash"]')
    || Array.from(document.querySelectorAll('.sidebar button')).find((b) => /回收站/.test(b.textContent || '')))`;
  const rowExpr = `(document.querySelectorAll('#trashList .trash-item, #taskList .trash-item, .trash-item, .trash-row, #trashList > .item'))`;
  const findBtnExpr = `(row, re) => row && (Array.from(row.querySelectorAll('button')).find((b) => re.test((b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '') + ' ' + (b.dataset.act || ''))) || row.querySelector('button'))`;

  /* ============================ 1. 回收站·删除与恢复 ============================ */
  await step(wc, 'v2.0 回收站·删除任务进入回收站（含步骤/工作区/备注）', `
    ${listsTwo}
    const steps = [{ id: 'ts1', title: '步骤甲', done: true }, { id: 'ts2', title: '步骤乙', done: false }];
    const ws = [{ path: 'C:/verify/trash-ws.txt', kind: 'file' }, { path: 'C:/verify/trash-dir', kind: 'dir' }];
    const t = mkTask('回收站任务', { listId: 'work', order: 1, steps, workspace: ws, note: '回收备注' });
    const keep = mkTask('回收站保留任务', { listId: 'work', order: 2 });
    __V.reset({ tasks: [t, keep], lists, view: 'list:work', settings: { sort: 'manual' } });
    await wait(120);
    const before = state.trash.length;
    selectTask(t.id);
    await wait(100);
    const delBtn = document.querySelector('#detailInner .d-delete') || document.querySelector('#detailInner [data-act="d-delete"]');
    if (!delBtn) return { ok: false, error: '缺少详情删除按钮' };
    delBtn.click();
    await wait(220);
    const entry = state.trash.find((e) => e && e.kind === 'task' && e.data && e.data.id === t.id);
    const gone = !getTask(t.id);
    const keepOk = !!getTask(keep.id);
    const originOk = !entry || entry.originListId === undefined || entry.originListId === 'work';
    const nav = ${navExpr};
    const navText = nav ? (nav.textContent || '').replace(/\\s+/g, ' ').trim() : '';
    const navCount = nav && /1/.test(navText);
    return {
      ok: before === 0 && state.trash.length === before + 1 && !!entry && gone && keepOk && originOk && !!nav && navCount,
      before, after: state.trash.length, gone, keepOk, originOk, navText, hasNav: !!nav,
    };`);

  await step(wc, 'v2.0 回收站·从侧栏进入回收站并恢复任务', `
    await wait(60);
    const nav = ${navExpr};
    if (!nav) return { ok: false, error: '侧栏缺少回收站入口' };
    nav.click();
    await wait(180);
    const title = document.getElementById('pageTitle').textContent;
    const rows = Array.from(${rowExpr});
    const row = rows.find((r) => (r.textContent || '').includes('回收站任务'));
    const findBtn = ${findBtnExpr};
    const restoreBtn = row && (row.querySelector('[data-act="trash-restore"]') || findBtn(row, /恢复/));
    const purgeBtn = row && (row.querySelector('[data-act="trash-purge"], [data-act="trash-delete"]') || findBtn(row, /彻底删除|永久删除/));
    const viewOk = view === 'trash' && /回收站/.test(title);
    if (!restoreBtn) return { ok: false, viewOk, title, rowCount: rows.length, hasRestore: false, hasPurge: !!purgeBtn, rowText: row && row.textContent };
    restoreBtn.click();
    await wait(240);
    const t = state.tasks.find((x) => x.title === '回收站任务');
    const stepsOk = !!t && Array.isArray(t.steps) && t.steps.length === 2
      && t.steps[0].title === '步骤甲' && t.steps[0].done === true && t.steps[1].title === '步骤乙';
    const wsOk = !!t && Array.isArray(t.workspace) && t.workspace.length === 2
      && t.workspace[0].path === 'C:/verify/trash-ws.txt' && t.workspace[1].kind === 'dir';
    const backOk = !!t && t.listId === 'work' && t.note === '回收备注' && stepsOk && wsOk;
    const emptied = state.trash.length === 0;
    return {
      ok: viewOk && !!restoreBtn && !!purgeBtn && backOk && emptied,
      viewOk, title, rowCount: rows.length, hasRestore: !!restoreBtn, hasPurge: !!purgeBtn,
      backOk, stepsOk, wsOk, emptied, listId: t && t.listId, trashLength: state.trash.length,
    };`);

  await step(wc, 'v2.0 回收站·原列表不存在时回落到默认列表', `
    ${listsTwo}
    const t = mkTask('原列表已删任务', { listId: 'work', order: 1, note: '回落备注' });
    __V.reset({ tasks: [t], lists, view: 'list:work', settings: { sort: 'manual' } });
    await wait(100);
    deleteTask(t.id);
    await wait(120);
    // 删除原列表（此时列表里已无任务）
    await handleCommand('delete-list', { value: 'work' });
    await wait(100);
    document.getElementById('modalOk').click();
    await wait(160);
    const listGone = !getList('work');
    const taskEntry = state.trash.find((e) => e && e.kind === 'task' && e.data && e.data.id === t.id);
    const nav = ${navExpr};
    if (!taskEntry || !nav) return { ok: false, listGone, hasEntry: !!taskEntry, hasNav: !!nav };
    nav.click();
    await wait(160);
    const rows = Array.from(${rowExpr});
    const row = rows.find((r) => (r.textContent || '').includes('原列表已删任务'));
    const findBtn = ${findBtnExpr};
    const restoreBtn = row && (row.querySelector('[data-act="trash-restore"]') || findBtn(row, /恢复/));
    if (!restoreBtn) return { ok: false, listGone, rowFound: !!row, hasRestore: false };
    restoreBtn.click();
    await wait(220);
    const back = state.tasks.find((x) => x.id === t.id) || state.tasks.find((x) => x.title === '原列表已删任务');
    return {
      ok: listGone && !!back && back.listId === 'inbox' && back.note === '回落备注',
      listGone, listId: back && back.listId, back: !!back,
    };`);

  /* ============================ 2. 回收站·列表删除与恢复 ============================ */
  await step(wc, 'v2.0 回收站·删除列表进入回收站并可恢复列表与任务', `
    ${listsTwo}
    const t1 = mkTask('列表内任务一', { listId: 'work', order: 1, steps: [{ id: 'ls1', title: '列表步骤', done: false }], note: '列表备注' });
    const t2 = mkTask('列表内任务二', { listId: 'work', order: 2 });
    const inboxTask = mkTask('收件箱保留', { listId: 'inbox', order: 3 });
    __V.reset({ tasks: [t1, t2, inboxTask], lists, view: 'list:work', settings: { sort: 'manual' } });
    await wait(120);
    const li = document.querySelector('#listsNav .list-item[data-list="work"]');
    if (!li) return { ok: false, error: '缺少自定义列表项' };
    const r = li.getBoundingClientRect();
    li.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 20, clientY: r.top + 10 }));
    await wait(120);
    const delCmd = document.querySelector('#popMenu [data-cmd="delete-list"]');
    if (!delCmd) return { ok: false, error: '右键菜单缺少删除列表' };
    delCmd.click();
    await wait(120);
    const modalOk = !document.getElementById('modalMask').classList.contains('hidden')
      && document.getElementById('modalTitle').textContent === '删除列表';
    document.getElementById('modalOk').click();
    await wait(220);
    const listGone = !getList('work') && !getTask(t1.id) && !getTask(t2.id) && !!getTask(inboxTask.id);
    const entry = state.trash.find((e) => e && e.kind === 'list');
    const nav = ${navExpr};
    if (!entry || !nav) return { ok: false, modalOk, listGone, hasEntry: !!entry, hasNav: !!nav };
    nav.click();
    await wait(180);
    const rows = Array.from(${rowExpr});
    const row = rows.find((x) => (x.textContent || '').includes('工作'));
    const findBtn = ${findBtnExpr};
    const restoreBtn = row && (row.querySelector('[data-act="trash-restore"]') || findBtn(row, /恢复/));
    if (!restoreBtn) return { ok: false, modalOk, listGone, rowFound: !!row, hasRestore: false, rowText: row && row.textContent };
    restoreBtn.click();
    await wait(240);
    const l = getList('work');
    const back1 = getTask(t1.id);
    const back2 = getTask(t2.id);
    const listOk = !!l && l.name === '工作' && l.color === '#6a4fc0';
    const tasksOk = !!back1 && back1.listId === 'work' && back1.steps.length === 1 && back1.steps[0].title === '列表步骤'
      && back1.note === '列表备注' && !!back2 && back2.listId === 'work';
    return {
      ok: modalOk && listGone && listOk && tasksOk && state.trash.length === 0,
      modalOk, listGone, listOk, tasksOk, trashLength: state.trash.length,
      list: l && { id: l.id, name: l.name, color: l.color },
    };`);

  /* ============================ 3. 回收站·彻底删除与清空/撤销 ============================ */
  await step(wc, 'v2.0 回收站·彻底删除条目与清空回收站可撤销', `
    ${listsTwo}
    const a = mkTask('回收站彻底一', { order: 1 });
    const b = mkTask('回收站彻底二', { order: 2 });
    const c = mkTask('回收站彻底三', { order: 3 });
    __V.reset({ tasks: [a, b, c], lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    deleteTask(a.id);
    deleteTask(b.id);
    deleteTask(c.id);
    await wait(140);
    const nav = ${navExpr};
    if (!nav) return { ok: false, error: '缺少回收站入口' };
    nav.click();
    await wait(180);
    const rows = () => Array.from(${rowExpr});
    const rowB = rows().find((r) => (r.textContent || '').includes('回收站彻底二'));
    const findBtn = ${findBtnExpr};
    const purgeBtn = rowB && (rowB.querySelector('[data-act="trash-purge"], [data-act="trash-delete"]') || findBtn(rowB, /彻底删除|永久删除/));
    if (!purgeBtn) return { ok: false, rowFound: !!rowB, rows: rows().length };
    purgeBtn.click();
    await wait(160);
    const afterPurge = state.trash.length;
    const purgedEntry = state.trash.some((e) => e && e.data && e.data.id === b.id);
    const clearBtn = document.querySelector('[data-act="trash-empty"], [data-act="trash-clear"]')
      || Array.from(document.querySelectorAll('button')).find((x) => /清空回收站/.test(x.textContent || ''));
    if (!clearBtn) return { ok: false, afterPurge, hasClear: false };
    clearBtn.click();
    await wait(140);
    const modalVisible = !document.getElementById('modalMask').classList.contains('hidden');
    if (modalVisible) { document.getElementById('modalOk').click(); await wait(180); }
    const emptied = state.trash.length === 0;
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(240);
    const restored = state.trash.length === afterPurge && state.trash.some((e) => e && e.data && e.data.id === a.id)
      && state.trash.some((e) => e && e.data && e.data.id === c.id) && !state.trash.some((e) => e && e.data && e.data.id === b.id);
    return {
      ok: afterPurge === 2 && !purgedEntry && modalVisible && emptied && restored,
      afterPurge, purgedEntry, modalVisible, emptied, restored, trashAfterUndo: state.trash.length,
    };`);

  await step(wc, 'v2.0 回收站·删除任务后 Ctrl+Z 撤销不重复写入回收站', `
    const t = mkTask('撤销删除不入回收站', { order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    deleteTask(t.id);
    await wait(120);
    const inTrash = state.trash.length === 1;
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(220);
    const back = !!getTask(t.id);
    const trashAfter = state.trash.length;
    const noDup = state.trash.filter((e) => e && e.data && e.data.id === t.id).length === 0;
    return { ok: inTrash && back && trashAfter === 0 && noDup, inTrash, back, trashAfter, noDup };`);

  await step(wc, 'v2.0 回收站·批量删除/清除已完成/删除列表写入回收站，撤销后不重复', `
    ${listsTwo}
    // 批量删除
    const a = mkTask('批量入回收一', { order: 1 });
    const b = mkTask('批量入回收二', { order: 2 });
    const keep = mkTask('批量保留任务', { order: 3 });
    __V.reset({ tasks: [a, b, keep], lists, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    document.querySelector('.task-item[data-id="' + a.id + '"] .task-title').click();
    await wait(70);
    __V.ctrlClick(document.querySelector('.task-item[data-id="' + b.id + '"] .task-title'));
    await wait(90);
    const bulkDel = document.querySelector('#bulkBar [data-act="bulk-delete"]');
    if (bulkDel) bulkDel.click();
    await wait(200);
    const bulkTrashOk = state.trash.length === 2 && state.trash.every((e) => e.kind === 'task')
      && !getTask(a.id) && !getTask(b.id) && !!getTask(keep.id);
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(220);
    const bulkUndoOk = !!getTask(a.id) && !!getTask(b.id) && state.trash.length === 0;

    // 清除已完成
    const done = mkTask('清除完成进回收', { order: 1, completed: true, completedAt: Date.now() });
    const open = mkTask('清除保留待办', { order: 2 });
    __V.reset({ tasks: [done, open], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    await handleCommand('clear-completed', { value: '' });
    await wait(100);
    document.getElementById('modalOk').click();
    await wait(180);
    const clearTrashOk = state.trash.length === 1 && state.trash[0].kind === 'task'
      && state.trash[0].data && state.trash[0].data.id === done.id && !getTask(done.id) && !!getTask(open.id);
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(220);
    const clearUndoOk = !!getTask(done.id) && state.trash.length === 0;

    // 删除列表
    const lt = mkTask('列表进回收任务', { listId: 'work', order: 1 });
    __V.reset({ tasks: [lt], lists, view: 'list:work', settings: { sort: 'manual' } });
    await wait(100);
    await handleCommand('delete-list', { value: 'work' });
    await wait(100);
    document.getElementById('modalOk').click();
    await wait(180);
    const listTrashOk = state.trash.length === 1 && state.trash[0].kind === 'list' && !getList('work') && !getTask(lt.id);
    __V.keyOn(document.body, 'z', { ctrlKey: true });
    await wait(220);
    const listUndoOk = !!getList('work') && !!getTask(lt.id) && state.trash.length === 0;

    return {
      ok: bulkDel && bulkTrashOk && bulkUndoOk && clearTrashOk && clearUndoOk && listTrashOk && listUndoOk,
      bulkDel: !!bulkDel, bulkTrashOk, bulkUndoOk, clearTrashOk, clearUndoOk, listTrashOk, listUndoOk,
      trashAfter: state.trash.length,
    };`);

  /* ============================ 4. 回收站·30 天清理（真实重启） ============================ */
  try {
    const base = path.join(os.tmpdir(), 'todo-verify-trash-' + Date.now());
    fs.mkdirSync(base, { recursive: true });
    const childScript = path.join(__dirname, 'verify-trash-child.js');
    const env = Object.assign({}, process.env);
    delete env.ELECTRON_RUN_AS_NODE;
    env.TODO_VERIFY_TRASH_DIR = base;
    const child = cp.spawnSync(process.execPath, [childScript], { env, encoding: 'utf8', timeout: 45000 });
    let result = null;
    try { result = JSON.parse(fs.readFileSync(path.join(base, 'result.json'), 'utf8')); } catch (_) { result = null; }
    const p = result && result.page ? result.page : {};
    const trash = Array.isArray(p.trash) ? p.trash : [];
    const oldGone = !trash.some((x) => x && (x.id === 't_old_31' || x.title === '31 天前删除的任务'));
    const recentKept = trash.some((x) => x && (x.id === 't_recent_29' || x.title === '29 天前删除的任务'));
    const fTrash = Array.isArray(result && result.fileTrash) ? result.fileTrash : [];
    const fileOldGone = !fTrash.some((x) => x && (x.id === 't_old_31' || x.title === '31 天前删除的任务'));
    const fileRecentKept = fTrash.some((x) => x && (x.id === 't_recent_29' || x.title === '29 天前删除的任务'));
    check('v2.0 回收站·30 天清理（真实重启后清除 31 天前、保留 29 天内）', !!result && !result.fatal
      && Array.isArray(p.trash) && oldGone && recentKept && trash.length === 1
      && result.fileRawOk && fileOldGone && fileRecentKept && Array.isArray(result.fileTrash)
      && p.tasks && p.tasks.includes('t_live'), {
      status: child.status, signal: child.signal,
      stderr: String(child.stderr || '').slice(-400),
      pageTrash: p.trash, fileTrash: result && result.fileTrash,
      oldGone, recentKept, fileOldGone, fileRecentKept, fatal: result && result.fatal,
    });
    try { fs.rmSync(base, { recursive: true, force: true }); } catch (_) { /* 忽略 */ }
  } catch (err) {
    check('v2.0 回收站·30 天清理（真实重启后清除 31 天前、保留 29 天内）', false, String((err && err.stack) || err));
  }

  /* ============================ 5. 回收站·导入覆盖可回退 ============================ */
  try {
    const importFile = path.join(tmpData, 'v20-import-new.json');
    fs.writeFileSync(importFile, JSON.stringify({
      version: 1,
      lists: [{ id: 'inbox', name: '新任务列表', color: '#2563c9', builtin: true }],
      tasks: [
        { id: 'new1', title: '导入后的新任务一', listId: 'inbox' },
        { id: 'new2', title: '导入后的新任务二', listId: 'inbox' },
      ],
    }), 'utf8');
    if (typeof setOpenDialog === 'function') setOpenDialog(async () => ({ canceled: false, filePaths: [importFile] }));
    const importRes = await evalPage(wc, `
      const oldList = { id: 'work', name: '旧列表', color: '#6a4fc0', builtin: false };
      const oldTask = mkTask('导入前旧任务', {
        listId: 'work', order: 1, steps: [{ id: 'is1', title: '旧步骤', done: true }], note: '旧备注'
      });
      const lists = [
        { id: 'inbox', name: '任务', color: '#2563c9', builtin: true },
        oldList,
      ];
      __V.reset({ tasks: [oldTask], lists, view: 'list:work', settings: { sort: 'manual' } });
      await wait(120);
      await handleCommand('import', { value: '' });
      await wait(160);
      const modalOk = !document.getElementById('modalMask').classList.contains('hidden')
        && document.getElementById('modalTitle').textContent === '导入数据';
      const okBtn = document.getElementById('modalOk');
      if (okBtn) okBtn.click();
      await wait(700);
      const newTitles = state.tasks.map((t) => t.title).sort();
      const oldGone = !state.tasks.some((t) => t.title === '导入前旧任务') && !state.lists.some((l) => l.id === 'work');
      const entry = state.trash.find((e) => e && e.kind === 'snapshot')
        || state.trash.find((e) => JSON.stringify(e || {}).includes('导入前旧任务'));
      const nav = ${navExpr};
      if (!entry || !nav) return { ok: false, modalOk, newTitles, oldGone, hasEntry: !!entry, hasNav: !!nav, trash: state.trash };
      nav.click();
      await wait(180);
      const rows = Array.from(${rowExpr});
      const row = rows.find((r) => /导入前旧任务|恢复导入前|导入前/.test(r.textContent || '')) || rows[0];
      const findBtn = ${findBtnExpr};
      const restoreBtn = row && (row.querySelector('[data-act="trash-restore"]') || findBtn(row, /恢复/));
      if (!restoreBtn) return { ok: false, modalOk, newTitles, oldGone, rowFound: !!row, trash: state.trash };
      restoreBtn.click();
      await wait(320);
      const oldBack = state.tasks.find((t) => t.title === '导入前旧任务');
      const oldListBack = getList('work');
      const newGone = !state.tasks.some((t) => t.title === '导入后的新任务一' || t.title === '导入后的新任务二');
      const oldOk = !!oldBack && oldBack.listId === 'work' && oldBack.note === '旧备注'
        && oldBack.steps.length === 1 && oldBack.steps[0].title === '旧步骤'
        && !!oldListBack && oldListBack.name === '旧列表' && oldListBack.color === '#6a4fc0';
      const snapshotGone = !state.trash.some((e) => e && e.kind === 'snapshot');
      return {
        ok: modalOk && oldGone && newTitles.join(',') === '导入后的新任务一,导入后的新任务二'
          && oldOk && newGone && snapshotGone,
        modalOk, oldGone, newTitles, oldOk, newGone, snapshotGone, trashLength: state.trash.length,
        trashKinds: state.trash.map((e) => e && e.kind),
      };
    `);
    check('v2.0 回收站·导入覆盖旧数据进回收站并可恢复', importRes && importRes.ok === true, importRes);
  } catch (err) {
    check('v2.0 回收站·导入覆盖旧数据进回收站并可恢复', false, String((err && err.stack) || err));
  } finally {
    if (typeof setOpenDialog === 'function') setOpenDialog(async () => ({ canceled: true, filePaths: [] }));
  }

  /* ============================ 6. 回收站 UI ============================ */
  await step(wc, 'v2.0 回收站·侧栏入口数量/折叠态/空态/条目/底部清空与设置入口', `
    ${listsTwo}
    const mkTrash = (title) => ({ kind: 'task', data: mkTask(title, {}), deletedAt: new Date().toISOString(), originListId: 'inbox' });
    __V.reset({ tasks: [mkTask('正常任务', {})], lists, trash: [mkTrash('回收站条目甲'), mkTrash('回收站条目乙')], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(140);
    const nav = ${navExpr};
    const navText = nav ? (nav.textContent || '').replace(/\\s+/g, ' ').trim() : '';
    const navCountOk = !!nav && /回收站/.test(navText) && /2/.test(navText);
    nav && nav.click();
    await wait(180);
    const listTitle = document.getElementById('pageTitle').textContent;
    const listViewOk = view === 'trash' && /回收站/.test(listTitle);
    const rows = Array.from(${rowExpr});
    const rowA = rows.find((r) => (r.textContent || '').includes('回收站条目甲'));
    const findBtn = ${findBtnExpr};
    const rowButtonsOk = !!rowA && !!(rowA.querySelector('[data-act="trash-restore"]') || findBtn(rowA, /恢复/))
      && !!(rowA.querySelector('[data-act="trash-purge"], [data-act="trash-delete"]') || findBtn(rowA, /彻底删除|永久删除/));
    const clearBtn = document.querySelector('[data-act="trash-empty"], [data-act="trash-clear"]')
      || Array.from(document.querySelectorAll('button')).find((b) => /清空回收站/.test(b.textContent || ''));
    const clearBottom = !!clearBtn;
    const clearInFoot = !!(clearBtn && (clearBtn.closest('#mainFooter, .main-footer, .trash-foot, .trash-bottom') || /清空回收站/.test(document.getElementById('mainFooter') ? document.getElementById('mainFooter').textContent : '')));

    // 折叠态可用
    state.settings.collapsed = true; syncCollapsed();
    await wait(80);
    const navCollapsed = ${navExpr};
    const collapsedClass = document.getElementById('appShell').classList.contains('collapsed');
    let collapsedClickOk = false;
    if (navCollapsed) { navCollapsed.click(); await wait(140); collapsedClickOk = view === 'trash'; }
    state.settings.collapsed = false; syncCollapsed();
    await wait(60);

    // 空态
    __V.reset({ tasks: [], lists, trash: [], view: 'upcoming', settings: { sort: 'manual' } });
    await wait(100);
    const nav2 = ${navExpr};
    nav2 && nav2.click();
    await wait(160);
    const emptyEl = document.querySelector('#taskList .empty-state, #trashList .empty-state, #emptyState');
    const emptyVisible = !!emptyEl && !emptyEl.classList.contains('hidden')
      && /回收站|空|没有/.test(emptyEl.textContent || '');
    const emptyTitle = document.getElementById('pageTitle').textContent;

    // 设置 › 数据页入口
    document.getElementById('btnSettings').click();
    await wait(280);
    document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="data"]').click();
    await wait(220);
    const openTrashBtn = document.querySelector('#settingsBody [data-act="open-trash"], #settingsBody [data-act="settings-open-trash"]')
      || Array.from(document.querySelectorAll('#settingsBody button')).find((b) => /打开回收站/.test(b.textContent || ''));
    const hasOpenTrash = !!openTrashBtn;
    let openTrashOk = false;
    if (openTrashBtn) {
      openTrashBtn.click();
      await wait(200);
      openTrashOk = view === 'trash' && document.getElementById('settingsMask').classList.contains('hidden');
    }

    // 迷你模式不崩溃
    __V.reset({ tasks: [], lists, trash: [mkTrash('迷你回收站条目')], view: 'upcoming', miniMode: true, settings: { miniMode: true, sort: 'manual' } });
    await wait(140);
    let miniOk = true;
    try { switchView('trash'); await wait(120); miniOk = !!document.body && typeof state !== 'undefined'; } catch (_) { miniOk = false; }
    setMiniMode(false, { silent: true });
    await wait(100);

    return {
      ok: navCountOk && listViewOk && rowButtonsOk && clearBottom && collapsedClass && collapsedClickOk
        && emptyVisible && hasOpenTrash && openTrashOk && miniOk,
      navText, navCountOk, listViewOk, listTitle, rows: rows.length, rowButtonsOk, clearBottom, clearInFoot,
      collapsedClass, collapsedClickOk, emptyVisible, emptyTitle, hasOpenTrash, openTrashOk, miniOk,
    };`);

  /* ============================ 7. 重复·工作日 ============================ */
  await step(wc, 'v2.0 重复·工作日（周五完成下一期为下周一）', `
    const now = new Date();
    const delta = (5 - now.getDay() + 7) % 7;
    const fri = new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta);
    const friStr = dateStr(fri);
    const mon = new Date(fri.getFullYear(), fri.getMonth(), fri.getDate() + 3);
    const monStr = dateStr(mon);
    const completedAt = new Date(fri.getFullYear(), fri.getMonth(), fri.getDate(), 12, 0, 0).getTime();
    const nd = TS.nextDue({ dueDate: friStr, dueTime: '09:30', repeat: 'workdays', repeatAnchorDay: null }, completedAt);
    const pureOk = nd.dueDate === monStr && nd.dueTime === '09:30';
    const t = mkTask('工作日重复任务', { dueDate: friStr, dueTime: '09:30', repeat: 'workdays', order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    document.querySelector('.task-item[data-id="' + t.id + '"] .checkbox').click();
    await wait(320);
    const child = state.tasks.find((x) => x.repeatFrom === t.id);
    const uiOk = !!child && child.dueDate === monStr && child.dueTime === '09:30'
      && child.repeat === 'workdays';
    const card = child && document.querySelector('.task-item[data-id="' + child.id + '"]');
    const labelOk = !!card && /工作日/.test(card.textContent || '');
    return {
      ok: pureOk && uiOk && labelOk,
      pureOk, friStr, monStr, nd, uiOk, child: child && { dueDate: child.dueDate, dueTime: child.dueTime, repeat: child.repeat }, labelOk,
    };`);

  /* ============================ 8. 重复·自定义间隔 ============================ */
  await step(wc, 'v2.0 重复·自定义间隔（详情编辑器与添加栏设置每 3 天）', `
    const due5 = shiftDate(5);
    const due8 = shiftDate(8);
    const nd = TS.nextDue({ dueDate: due5, repeat: 'custom', repeatRule: { interval: 3, unit: 'day' } }, Date.now());
    const pureOk = nd.dueDate === due8 && nd.repeatRule && nd.repeatRule.interval === 3 && nd.repeatRule.unit === 'day';
    const label = repeatLabelOf('custom', { interval: 3, unit: 'day' });
    const labelPureOk = label === '每 3 天';

    const setCustomIn = (root) => {
      if (!root) return false;
      const sel = root.querySelector('select[data-act="de-repeat"], select[data-act="ao-repeat"], select[data-act="repeat-select"]');
      if (sel) {
        sel.value = 'custom';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }
      const customChip = root.querySelector('[data-value="custom"], [data-act="de-repeat-custom"], [data-act="ao-repeat-custom"], [data-act="mini-repeat-custom"]')
        || Array.from(root.querySelectorAll('button')).find((b) => /自定义/.test(b.textContent || ''));
      if (customChip) customChip.click();
      return !!customChip;
    };
    const setRule = (root) => {
      if (!root) return false;
      const num = root.querySelector('[data-act="de-repeat-interval"], [data-act="ao-repeat-interval"], [data-act="repeat-interval"], [data-act="repeat-rule-interval"], input[type="number"]');
      const sel = root.querySelector('[data-act="de-repeat-unit"], [data-act="ao-repeat-unit"], [data-act="repeat-unit"], [data-act="repeat-rule-unit"]')
        || Array.from(root.querySelectorAll('select')).find((s) => (s.dataset.act || '') !== 'de-repeat' && (s.dataset.act || '') !== 'ao-repeat');
      if (!num || !sel) return false;
      num.value = '3';
      sel.value = 'day';
      num.dispatchEvent(new Event('input', { bubbles: true }));
      num.dispatchEvent(new Event('change', { bubbles: true }));
      if (sel.isConnected) sel.dispatchEvent(new Event('change', { bubbles: true }));
      const save = Array.from(root.querySelectorAll('button')).find((b) => /保存|应用|确定/.test(b.textContent || ''))
        || root.querySelector('[data-act="repeat-apply"], [data-act="de-repeat-apply"], [data-act="ao-repeat-apply"]');
      if (save) save.click();
      return true;
    };

    // 详情重复编辑器
    const t = mkTask('自定义间隔详情任务', { dueDate: due5, repeat: 'none', order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    selectTask(t.id);
    await wait(100);
    const row = document.querySelector('#detailInner .d-row[data-field="repeat"]');
    if (!row) return { ok: false, pureOk, labelPureOk, error: '缺少详情重复行' };
    row.click();
    await wait(140);
    const editor = document.querySelector('#detailInner [data-repeat-editor], #detailInner .d-editor[data-field="repeat"], #detailInner .d-editor');
    const clickedCustom = setCustomIn(editor);
    await wait(100);
    const editor2 = document.querySelector('#detailInner [data-repeat-editor], #detailInner .d-editor[data-field="repeat"], #detailInner .d-editor');
    const ruleSet = setRule(editor2);
    await wait(180);
    let detailTask = getTask(t.id);
    const detailOk = clickedCustom && ruleSet && detailTask.repeat === 'custom'
      && detailTask.repeatRule && detailTask.repeatRule.interval === 3 && detailTask.repeatRule.unit === 'day';
    const detailLabelOk = /每 3 天/.test(document.getElementById('detailInner').textContent || '');

    // 添加栏重复面板
    __V.reset({ tasks: [], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    document.querySelector('.add-tool[data-add="repeat"]').click();
    await wait(100);
    const panel = document.getElementById('addOptions');
    const addCustom = setCustomIn(panel);
    await wait(100);
    const addRule = setRule(panel);
    await wait(100);
    const inp = document.getElementById('addInput');
    inp.value = '添加栏自定义重复任务';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(200);
    const added = state.tasks.find((x) => x.title === '添加栏自定义重复任务');
    const addOk = addCustom && addRule && !!added && added.repeat === 'custom'
      && added.repeatRule && added.repeatRule.interval === 3 && added.repeatRule.unit === 'day';

    // 完成下一期 = 原截止 + 3 天
    let completeOk = false;
    let nextDue = null;
    if (added) {
      updateTask(added.id, { dueDate: due5, dueTime: null });
      renderAll();
      await wait(80);
      const card = document.querySelector('.task-item[data-id="' + added.id + '"]');
      if (card) card.querySelector('.checkbox').click();
      await wait(320);
      const child = state.tasks.find((x) => x.repeatFrom === added.id);
      nextDue = child && child.dueDate;
      completeOk = !!child && child.dueDate === due8 && child.repeat === 'custom'
        && child.repeatRule && child.repeatRule.interval === 3 && child.repeatRule.unit === 'day';
    }
    return {
      ok: pureOk && labelPureOk && detailOk && detailLabelOk && addOk && completeOk,
      pureOk, labelPureOk, label, detailOk, detailLabelOk, addOk, completeOk,
      added: added && { repeat: added.repeat, rule: added.repeatRule }, nextDue,
    };`);

  /* ============================ 9. 重复·每年与 Excel 文案 ============================ */
  await step(wc, 'v2.0 重复·每年（闰日 2/29 次年 2/28 锚点保持）与普通日期 +1 年', `
    const ndLeap = TS.nextDue(
      { dueDate: '2028-02-29', dueTime: '08:00', repeat: 'yearly', repeatAnchorDay: 29 },
      new Date(2028, 1, 29, 12, 0, 0).getTime()
    );
    const leapOk = ndLeap.dueDate === '2029-02-28' && ndLeap.dueTime === '08:00' && ndLeap.repeatAnchorDay === 29;
    const ndNormal = TS.nextDue(
      { dueDate: '2028-03-15', dueTime: null, repeat: 'yearly', repeatAnchorDay: 15 },
      new Date(2028, 2, 15, 12, 0, 0).getTime()
    );
    const normalOk = ndNormal.dueDate === '2029-03-15' && ndNormal.repeatAnchorDay === 15;
    const t = mkTask('闰日每年任务', { dueDate: '2028-02-29', repeat: 'yearly', repeatAnchorDay: 29, order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(100);
    document.querySelector('.task-item[data-id="' + t.id + '"] .checkbox').click();
    await wait(320);
    const child = state.tasks.find((x) => x.repeatFrom === t.id);
    const uiOk = !!child && child.dueDate === '2029-02-28' && child.repeatAnchorDay === 29 && child.repeat === 'yearly';
    return {
      ok: leapOk && normalOk && uiOk, leapOk, normalOk, uiOk, ndLeap, ndNormal,
      child: child && { dueDate: child.dueDate, anchor: child.repeatAnchorDay, repeat: child.repeat },
    };`);

  await step(wc, 'v2.0 重复·Excel 重复状态列显示每年/工作日/每 3 天', `
    const tasks = [
      mkTask('Excel工作日', { repeat: 'workdays', order: 1 }),
      mkTask('Excel每年', { repeat: 'yearly', order: 2 }),
      mkTask('Excel自定义', { repeat: 'custom', repeatRule: { interval: 3, unit: 'day' }, order: 3 }),
      mkTask('Excel每月', { repeat: 'monthly', order: 4 }),
    ];
    __V.reset({ tasks, view: 'list:inbox', settings: { sort: 'manual' } });
    await wait(80);
    const payload = buildExcelPayload();
    const val = (title) => {
      const row = payload.rows.find((r) => r[2] && r[2].v === title);
      return row && row[8] ? row[8].v : null;
    };
    const v1 = val('Excel工作日'), v2 = val('Excel每年'), v3 = val('Excel自定义'), v4 = val('Excel每月');
    return {
      ok: v1 === '工作日' && v2 === '每年' && v3 === '每 3 天' && v4 === '每月',
      workdays: v1, yearly: v2, custom: v3, monthly: v4,
    };`);

  /* ============================ 10. 主题·跟随系统 ============================ */
  await step(wc, 'v2.0 主题·设置外观开启跟随系统并配对主题色', `
    const t = mkTask('主题跟随任务', { order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { theme: 'paper', accent: 'blue', themeMode: 'fixed', sort: 'manual' } });
    await wait(100);
    document.getElementById('btnSettings').click();
    await wait(280);
    const modeCtrl = document.querySelector('#settingsBody [data-act="set-theme-mode"][data-value="system"]')
      || document.querySelector('#settingsBody .st-toggle[data-key="themeMode"]')
      || document.querySelector('#settingsBody [data-act="toggle-theme-mode"]')
      || Array.from(document.querySelectorAll('#settingsBody button, #settingsBody input')).find((x) => /跟随系统/.test((x.textContent || '') + ' ' + (x.getAttribute('aria-label') || '')));
    if (!modeCtrl) return { ok: false, error: '外观页缺少跟随系统控件' };
    if (modeCtrl.type === 'checkbox' && !modeCtrl.checked) modeCtrl.click();
    else modeCtrl.click();
    await wait(160);
    const systemModeOn = state.settings.themeMode === 'system';
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(120);
    return {
      ok: systemModeOn, systemModeOn, themeMode: state.settings.themeMode,
      hasControls: !!modeCtrl,
    };`);

  // 由主进程向页面发送系统主题变化（真实 preload 回调路径）
  wc.send('system-theme-changed', 'dark');
  await wait(220);
  const dark1 = await evalPage(wc, `
    const ds = document.documentElement.dataset;
    return { ok: ds.mode === 'dark' && ds.theme === 'night', theme: ds.theme, mode: ds.mode, systemTheme: typeof systemTheme !== 'undefined' ? systemTheme : null };`);
  wc.send('system-theme-changed', 'light');
  await wait(200);
  const light1 = await evalPage(wc, `
    const ds = document.documentElement.dataset;
    return { ok: ds.mode === 'light' && ds.theme === 'paper', theme: ds.theme, mode: ds.mode };`);
  // frost 配对 dusk
  const frostSet = await evalPage(wc, `
    state.settings.theme = 'frost'; applyTheme(); persist(); renderAll();
    await wait(120);
    return { ok: document.documentElement.dataset.theme === 'frost', theme: document.documentElement.dataset.theme, mode: document.documentElement.dataset.mode };`);
  wc.send('system-theme-changed', 'dark');
  await wait(200);
  const dark2 = await evalPage(wc, `
    const ds = document.documentElement.dataset;
    return { ok: ds.mode === 'dark' && ds.theme === 'dusk', theme: ds.theme, mode: ds.mode };`);
  wc.send('system-theme-changed', 'light');
  await wait(200);
  const light2 = await evalPage(wc, `
    const ds = document.documentElement.dataset;
    return { ok: ds.mode === 'light' && ds.theme === 'frost', theme: ds.theme, mode: ds.mode };`);
  // 固定模式不受系统主题影响
  const fixedSet = await evalPage(wc, `
    document.getElementById('btnSettings').click();
    await wait(260);
    const fixedCtrl = document.querySelector('#settingsBody [data-act="set-theme-mode"][data-value="fixed"]')
      || document.querySelector('#settingsBody .st-toggle[data-key="themeMode"]')
      || document.querySelector('#settingsBody [data-act="toggle-theme-mode"]');
    if (fixedCtrl) fixedCtrl.click();
    await wait(140);
    const mode = state.settings.themeMode;
    const fixed = document.querySelector('#settingsBody [data-act="set-theme-mode"][data-value="fixed"]');
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(100);
    return { mode };
  `);
  wc.send('system-theme-changed', 'dark');
  await wait(200);
  const fixedDark = await evalPage(wc, `
    const ds = document.documentElement.dataset;
    return { theme: ds.theme, mode: ds.mode };
  `);
  wc.send('system-theme-changed', 'light');
  await wait(200);
  const fixedLight = await evalPage(wc, `
    const ds = document.documentElement.dataset;
    return { theme: ds.theme, mode: ds.mode };
  `);
  // 持久化 themeMode
  const persistSet = await evalPage(wc, `
    state.settings.themeMode = 'system'; applyTheme(); persist();
    await wait(420);
    return { themeMode: state.settings.themeMode };
  `);
  let persistedMode = null;
  try {
    const raw = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    persistedMode = raw.settings && raw.settings.themeMode;
  } catch (_) { persistedMode = null; }
  check('v2.0 主题·系统深浅色切换（paper→night、frost→dusk、固定模式不受影响、持久化）',
    dark1 && dark1.ok && light1 && light1.ok && frostSet && frostSet.ok
      && dark2 && dark2.ok && light2 && light2.ok
      && fixedSet && fixedSet.mode === 'fixed'
      && fixedDark && fixedDark.theme === 'frost' && fixedDark.mode === 'light'
      && fixedLight && fixedLight.theme === 'frost' && fixedLight.mode === 'light'
      && persistedMode === 'system', {
      dark1, light1, frostSet, dark2, light2, fixedSet, fixedDark, fixedLight, persistedMode,
    });
  // 恢复正常状态（避免影响后续用例）
  await evalPage(wc, `
    state.settings.themeMode = 'fixed'; state.settings.theme = 'paper'; applyTheme(); persist();
    await wait(80);
    return { ok: true };
  `);

  /* ============================ 11. 字体·三档 ============================ */
  const fontRes = await step(wc, 'v2.0 字体·小/标准/大三档比例 13:14:16 并持久化', `
    const t = mkTask('字体测试任务', { order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual', fontScale: 'md' } });
    await wait(120);
    document.getElementById('btnSettings').click();
    await wait(280);
    const sizes = {};
    const datasets = {};
    const states = {};
    for (const scale of ['sm', 'md', 'lg']) {
      const btn = document.querySelector('#settingsBody [data-act="set-font-scale"][data-value="' + scale + '"]')
        || document.querySelector('#settingsBody [data-font-scale="' + scale + '"]')
        || Array.from(document.querySelectorAll('#settingsBody button')).find((b) => (b.dataset && b.dataset.value === scale) && /小|标准|大/.test(b.textContent || ''));
      if (!btn) return { ok: false, error: '缺少字体档位按钮：' + scale };
      btn.click();
      await wait(120);
      datasets[scale] = document.documentElement.dataset.font;
      states[scale] = state.settings.fontScale;
      const title = document.querySelector('#taskList .task-title') || document.querySelector('.task-title');
      sizes[scale] = title ? parseFloat(getComputedStyle(title).fontSize) : null;
    }
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(420);
    return {
      ok: datasets.sm === 'sm' && datasets.md === 'md' && datasets.lg === 'lg'
        && states.sm === 'sm' && states.md === 'md' && states.lg === 'lg'
        && sizes.sm === 13 && sizes.md === 14 && sizes.lg === 16
        && state.settings.fontScale === 'lg',
      sizes, datasets, states, fontScale: state.settings.fontScale,
    };`);
  await wait(400);
  let fontFile = null;
  try {
    const raw = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    fontFile = raw.settings && raw.settings.fontScale;
  } catch (_) { fontFile = null; }
  check('v2.0 字体·fontScale 落盘', fontRes && fontRes.ok === true && fontFile === 'lg', {
    page: fontRes, fontFile,
  });

  /* ============================ 12. 托盘·勾选（真实 IPC + tray:update） ============================ */
  await step(wc, 'v2.0 托盘·主进程 IPC 勾选任务并同步 tray:update 与 DOM', `
    if (!Array.isArray(window.__trayMark)) window.__trayMark = [];
    const t = mkTask('托盘勾选任务', { dueDate: today(), order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual', trayList: 'upcoming' } });
    await wait(140);
    return { ok: getTask(t.id).completed === false, id: t.id, before: JSON.stringify(getTask(t.id)) };`);
  if (trayUpdates) trayUpdates.length = 0;
  let trayId = null;
  try {
    trayId = await evalPage(wc, `return state.tasks.find((x) => x.title === '托盘勾选任务').id;`);
  } catch (_) { trayId = null; }
  if (trayId) {
    wc.send('tray:toggle-task', { id: trayId, completed: true });
    await wait(300);
  }
  const trayTrue = await evalPage(wc, `
    const t = getTask(${JSON.stringify(trayId)});
    const card = document.querySelector('#taskList .task-item[data-id="' + ${JSON.stringify(trayId)} + '"]');
    return {
      ok: !!t && t.completed === true && !!t.completedAt && !card,
      completed: t && t.completed, completedAt: t && t.completedAt, cardGone: !card,
      toast: document.getElementById('toastText').textContent,
    };`);
  const trayPayloadAfterDone = trayUpdates ? trayUpdates.slice() : [];
  const donePayloadLatest = trayPayloadAfterDone.length ? trayPayloadAfterDone[trayPayloadAfterDone.length - 1].payload : null;
  const donePayloadOk = !!donePayloadLatest && Array.isArray(donePayloadLatest.tasks)
    && !donePayloadLatest.tasks.some((x) => x && x.id === trayId);
  if (trayId) {
    wc.send('tray:toggle-task', { id: trayId, completed: false });
    await wait(300);
  }
  const trayFalse = await evalPage(wc, `
    const t = getTask(${JSON.stringify(trayId)});
    const card = document.querySelector('#taskList .task-item[data-id="' + ${JSON.stringify(trayId)} + '"]');
    return {
      ok: !!t && t.completed === false && t.completedAt === null && !!card,
      completed: t && t.completed, completedAt: t && t.completedAt, cardBack: !!card,
    };`);
  const trayPayloadAfterUndo = trayUpdates ? trayUpdates.slice() : [];
  const undoPayloadLatest = trayPayloadAfterUndo.length ? trayPayloadAfterUndo[trayPayloadAfterUndo.length - 1].payload : null;
  const undoPayloadOk = !!undoPayloadLatest && Array.isArray(undoPayloadLatest.tasks)
    && undoPayloadLatest.tasks.some((x) => x && x.id === trayId);
  check('v2.0 托盘·主进程 IPC 勾选/恢复任务并同步 DOM 与 tray:update',
    !!trayId && trayTrue && trayTrue.ok && donePayloadOk && trayFalse && trayFalse.ok && undoPayloadOk, {
    trayId, trayTrue, donePayloadOk, donePayloadLatest, trayFalse, undoPayloadOk, undoPayloadLatest,
    updates: trayPayloadAfterUndo.length,
  });

  // 今日完成来源
  if (trayUpdates) trayUpdates.length = 0;
  const todayDoneRes = await evalPage(wc, `
    const t = mkTask('今日完成来源任务', { completed: true, completedAt: Date.now(), order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual', trayList: 'todaydone' } });
    await wait(140);
    return { ok: getTask(t.id).completed === true, id: t.id };
  `);
  if (todayDoneRes && todayDoneRes.id) {
    wc.send('tray:toggle-task', { id: todayDoneRes.id, completed: false });
    await wait(300);
  }
  const todayDoneAfter = await evalPage(wc, `
    const t = getTask(${JSON.stringify(todayDoneRes && todayDoneRes.id)});
    return { ok: !!t && t.completed === false && t.completedAt === null, completed: t && t.completed, completedAt: t && t.completedAt };
  `);
  const tdPayloads = trayUpdates ? trayUpdates.slice() : [];
  const tdLatest = tdPayloads.length ? tdPayloads[tdPayloads.length - 1].payload : null;
  const tdPayloadOk = !!tdLatest && Array.isArray(tdLatest.tasks)
    && !tdLatest.tasks.some((x) => x && x.id === todayDoneRes.id);
  check('v2.0 托盘·今日完成来源勾选恢复后从托盘移除', !!todayDoneRes && todayDoneRes.ok && todayDoneAfter && todayDoneAfter.ok && tdPayloadOk, {
    todayDoneRes, todayDoneAfter, tdPayloadOk, tdLatest,
  });

  // 重复任务
  if (trayUpdates) trayUpdates.length = 0;
  const repeatRes = await evalPage(wc, `
    const t = mkTask('托盘重复任务', { dueDate: today(), repeat: 'daily', order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual', trayList: 'upcoming' } });
    await wait(140);
    return { ok: true, id: t.id };
  `);
  if (repeatRes && repeatRes.id) {
    wc.send('tray:toggle-task', { id: repeatRes.id, completed: true });
    await wait(340);
  }
  const repeatAfter = await evalPage(wc, `
    const parent = getTask(${JSON.stringify(repeatRes && repeatRes.id)});
    const child = state.tasks.find((x) => x.repeatFrom === ${JSON.stringify(repeatRes && repeatRes.id)});
    return {
      ok: !!parent && parent.completed === true && !!child && child.completed === false && child.repeat === 'daily',
      parentCompleted: parent && parent.completed, child: child && { id: child.id, dueDate: child.dueDate, repeat: child.repeat },
    };
  `);
  const repPayloads = trayUpdates ? trayUpdates.slice() : [];
  const repLatest = repPayloads.length ? repPayloads[repPayloads.length - 1].payload : null;
  const repPayloadOk = !!repLatest && Array.isArray(repLatest.tasks) && !!repeatAfter && !!repeatAfter.child
    && repLatest.tasks.some((x) => x && x.id === repeatAfter.child.id)
    && !repLatest.tasks.some((x) => x && x.id === (repeatRes && repeatRes.id));
  check('v2.0 托盘·重复任务勾选生成下一期并同步托盘', !!repeatRes && !!repeatAfter && repeatAfter.ok && repPayloadOk, {
    repeatRes, repeatAfter, repPayloadOk, repLatest,
  });

  /* ============================ 13. 设置外观/数据页布局 ============================ */
  await step(wc, 'v2.0 设置·外观/数据页新增控件与旧功能保持', `
    ${listsTwo}
    __V.reset({ tasks: [mkTask('设置布局任务', { order: 1 })], lists, view: 'list:inbox', settings: { sort: 'manual', theme: 'paper', accent: 'blue' } });
    await wait(100);
    document.getElementById('btnSettings').click();
    await wait(300);
    const appearanceText = document.getElementById('settingsBody').textContent;
    const swatches = document.querySelectorAll('#settingsBody .theme-swatch').length;
    const inks = document.querySelectorAll('#settingsBody .ink-opt').length;
    const followCtrl = document.querySelector('#settingsBody [data-act="set-theme-mode"][data-value="system"]')
      || document.querySelector('#settingsBody .st-toggle[data-key="themeMode"]')
      || document.querySelector('#settingsBody [data-act="toggle-theme-mode"]')
      || Array.from(document.querySelectorAll('#settingsBody button, #settingsBody input')).find((x) => /跟随系统/.test((x.textContent || '') + ' ' + (x.getAttribute('aria-label') || '')));
    const fontOpts = ['sm', 'md', 'lg'].map((scale) => document.querySelector('#settingsBody [data-act="set-font-scale"][data-value="' + scale + '"]')
      || document.querySelector('#settingsBody [data-font-scale="' + scale + '"]')
      || Array.from(document.querySelectorAll('#settingsBody button')).find((b) => (b.dataset && b.dataset.value === scale) && /小|标准|大/.test(b.textContent || '')));
    const hasFollow = !!followCtrl;
    const fontCountOk = fontOpts.every(Boolean);

    // 旧功能：主题色与强调色仍可用
    const themeNight = document.querySelector('#settingsBody [data-act="set-theme-color"][data-value="night"]');
    if (themeNight) themeNight.click();
    await wait(100);
    const accentGreen = document.querySelector('#settingsBody .ink-opt[data-act="set-accent"][data-value="green"]');
    if (accentGreen) accentGreen.click();
    await wait(100);
    const ds = document.documentElement.dataset;
    const oldAppearanceOk = swatches === 4 && inks === 5 && ds.theme === 'night' && ds.accent === 'green'
      && state.settings.theme === 'night' && state.settings.accent === 'green';

    document.querySelector('#settingsBody [data-act="settings-tab"][data-tab="data"]').click();
    await wait(220);
    const dataText = document.getElementById('settingsBody').textContent;
    const openTrash = document.querySelector('#settingsBody [data-act="open-trash"], #settingsBody [data-act="settings-open-trash"]')
      || Array.from(document.querySelectorAll('#settingsBody button')).find((b) => /打开回收站/.test(b.textContent || ''));
    const hasOpenTrash = !!openTrash && /回收站/.test(dataText);
    const hasExport = !!document.querySelector('#settingsBody [data-act="settings-export"]');
    const hasImport = !!document.querySelector('#settingsBody [data-act="settings-import"]');
    const hasOpenDir = !!document.querySelector('#settingsBody [data-act="open-backups-dir"]');
    const hasClear = !!document.querySelector('#settingsBody [data-act="settings-clear"]');
    const hasBackups = /数据备份/.test(dataText) && /上次备份时间/.test(dataText);
    const dataOldOk = hasOpenTrash && hasExport && hasImport && hasOpenDir && hasClear && hasBackups;
    document.querySelector('#settingsMask [data-act="settings-close"]').click();
    await wait(100);
    return {
      ok: hasFollow && fontCountOk && oldAppearanceOk && dataOldOk,
      hasFollow, fontCountOk, swatches, inks, oldAppearanceOk,
      hasOpenTrash, hasExport, hasImport, hasOpenDir, hasClear, hasBackups,
    };`);

  /* ============================ 13b. 日历选中今天可见性 ============================ */
  await step(wc, 'v2.0 日历·选中当天文字可见且居中', `
    const td = today();
    const t = mkTask('日历选中测试', { dueDate: td, listId: 'inbox', order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual', theme: 'paper', accent: 'blue' } });
    selectedId = t.id; detailEditor = 'due'; dueView = null; dueCalOpen = true; renderAll();
    await wait(140);
    const cell = document.querySelector('#detail .de-cal-day[data-date="' + td + '"]');
    if (!cell) return { ok: false, error: '未找到今天日期格' };
    const cs = getComputedStyle(cell);
    const r = cell.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(cell);
    const tr = range.getBoundingClientRect();
    const centered = Math.abs((tr.left + tr.width / 2) - (r.left + r.width / 2)) < 1
      && Math.abs((tr.top + tr.height / 2) - (r.top + r.height / 2)) < 2;
    const readable = cs.color !== cs.backgroundColor && cs.color === 'rgb(255, 255, 255)';
    const isGrid = cs.display === 'grid';
    const classesOk = cell.classList.contains('sel') && cell.classList.contains('today');
    return {
      ok: readable && centered && isGrid && classesOk,
      color: cs.color, background: cs.backgroundColor, display: cs.display,
      centered, readable, isGrid, classesOk,
      cellW: r.width, textX: tr.left, textW: tr.width,
    };`);

  /* ============================ 13b. 自动默认提醒与主动删除 ============================ */
  await step(wc, 'v2.0 提醒·添加任务自动按默认提醒设置，主动删除后不再自动生成', `
    __V.reset({ tasks: [], view: 'list:inbox', settings: { sort: 'manual', defaultRemind: { n: 2, unit: 'hour' }, defaultDueTime: '17:00' } });
    await wait(80);
    document.querySelector('.add-tool[data-add="due"]').click();
    await wait(80);
    document.querySelector('#addOptions [data-act="ao-quick"][data-value="tomorrow"]').click();
    await wait(80);
    const autoChip = document.querySelector('#addPreview [data-act="add-clear"][data-key="remind"]');
    const autoState = { offset: addOpts.remindOffsetMin, auto: addOpts.remindAuto, chip: !!autoChip };
    if (autoChip) autoChip.click();
    await wait(80);
    const afterClear = {
      offset: addOpts.remindOffsetMin,
      cleared: addOpts.remindCleared,
      chip: !!document.querySelector('#addPreview [data-act="add-clear"][data-key="remind"]'),
    };
    const inp = document.getElementById('addInput');
    inp.value = '主动删除提醒任务';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(120);
    const ta = state.tasks.find((x) => x.title === '主动删除提醒任务');
    const clearedTaskOk = !!ta && ta.dueDate === shiftDate(1) && ta.remindAt === null && ta.remindOffsetMin === null;
    __V.reset({ tasks: [], view: 'list:inbox', settings: { sort: 'manual', defaultRemind: { n: 1, unit: 'hour' }, defaultDueTime: '17:00' } });
    await wait(80);
    document.querySelector('.add-tool[data-add="due"]').click();
    await wait(80);
    document.querySelector('#addOptions [data-act="ao-quick"][data-value="tomorrow"]').click();
    await wait(60);
    const inp2 = document.getElementById('addInput');
    inp2.value = '自动提醒任务';
    inp2.dispatchEvent(new Event('input', { bubbles: true }));
    inp2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(120);
    const tb = state.tasks.find((x) => x.title === '自动提醒任务');
    const autoTaskOk = !!tb && tb.remindOffsetMin === 60 && !!tb.remindAt && new Date(tb.remindAt).getTime() > Date.now();
    __V.reset({ tasks: [], view: 'list:inbox', miniMode: true, settings: { miniMode: true, sort: 'manual', defaultRemind: { n: 1, unit: 'hour' }, defaultDueTime: '17:00' } });
    await wait(140);
    document.getElementById('miniAddDue').click();
    await wait(100);
    const mquick = document.querySelector('.ed-pop[data-add-ed] [data-act="mini-quick"][data-value="tomorrow"]');
    if (mquick) mquick.click();
    await wait(100);
    closeMenu();
    const minp = document.getElementById('miniAddInput');
    minp.value = '迷你自动提醒任务';
    minp.dispatchEvent(new Event('input', { bubbles: true }));
    minp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(120);
    const mc = state.tasks.find((x) => x.title === '迷你自动提醒任务');
    const miniAutoOk = !!mc && mc.remindOffsetMin === 60 && !!mc.remindAt && new Date(mc.remindAt).getTime() > Date.now();
    return {
      ok: autoState.offset === 120 && autoState.auto && autoState.chip
        && afterClear.offset === null && afterClear.cleared && !afterClear.chip
        && clearedTaskOk && autoTaskOk && miniAutoOk,
      autoState, afterClear, clearedTaskOk, autoTaskOk, miniAutoOk,
    };`);

  /* ============================ 13c. 截止/提醒时间：默认预填、范围限制与全天切换 ============================ */
  await step(wc, 'v2.0 时间·全天可切换/取消、时间输入限制范围且默认时间预填', `
    const t = mkTask('时间输入测试', { dueDate: shiftDate(2), dueTime: null, listId: 'inbox', order: 1 });
    __V.reset({ tasks: [t], view: 'list:inbox', settings: { sort: 'manual', defaultDueTime: '15:30', defaultRemind: { n: 2, unit: 'hour' } } });
    await wait(100);
    selectTask(t.id);
    detailEditor = 'due'; dueView = null; dueCalOpen = false; renderAll();
    await wait(100);
    let ed = document.querySelector('#detailInner [data-due-editor]');
    const adBtn = ed && ed.querySelector('[data-act="due-clear-time"]');
    if (!adBtn) return { ok: false, error: '缺少全天按钮' };
    const allDayOn = adBtn.classList.contains('is-on') && adBtn.getAttribute('aria-pressed') === 'true';
    adBtn.click();
    await wait(100);
    const restoredTime = getTask(t.id).dueTime;
    const restoredOk = restoredTime === '15:30';
    document.querySelector('#detailInner [data-act="due-clear-time"]').click();
    await wait(100);
    const backAllDay = getTask(t.id).dueTime === null;
    ed = document.querySelector('#detailInner [data-due-editor]');
    const hEl = ed.querySelector('[data-act="due-h"]');
    const mEl = ed.querySelector('[data-act="due-m"]');
    hEl.value = '09'; hEl.dispatchEvent(new Event('input', { bubbles: true }));
    hEl.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(100);
    const partialOk = getTask(t.id).dueTime === '09:30' && mEl.value === '30';
    ed = document.querySelector('#detailInner [data-due-editor]');
    const h2 = ed.querySelector('[data-act="due-h"]');
    const m2 = ed.querySelector('[data-act="due-m"]');
    h2.value = '2a9'; h2.dispatchEvent(new Event('input', { bubbles: true }));
    m2.value = '7x5'; m2.dispatchEvent(new Event('input', { bubbles: true }));
    const sanitizedOk = h2.value === '23' && m2.value === '59';
    h2.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(100);
    const committedOk = getTask(t.id).dueTime === '23:59';
    detailEditor = 'remind'; renderAll();
    await wait(100);
    const remEd = document.querySelector('#detailInner [data-remind-editor]');
    const remN = remEd && remEd.querySelector('[data-act="rem-n"]');
    const remU = remEd && remEd.querySelector('[data-act="rem-u"]');
    const remindPrefillOk = !!remN && !!remU && remN.value === '2' && remU.value === 'hour';
    detailEditor = 'due'; dueView = null; dueCalOpen = false; renderAll();
    await wait(80);
    const clearBtn = document.querySelector('#detailInner [data-due-editor] [data-act="due-clear"]');
    const clearExists = !!clearBtn;
    if (clearBtn) { clearBtn.click(); await wait(100); }
    const dueCleared = getTask(t.id).dueDate === null;
    return {
      ok: allDayOn && restoredOk && backAllDay && partialOk && sanitizedOk && committedOk && remindPrefillOk && clearExists && dueCleared,
      allDayOn, restoredTime, backAllDay, partialOk, sanitizedOk, committedOk, remindPrefillOk, clearExists, dueCleared,
    };`);

  /* ============================ 13d. 迷你面板手动截止/提醒芯片可清除 ============================ */
  await step(wc, 'v2.0 迷你·添加预览手动截止与提醒芯片可清除（含详情清除）', `
    __V.reset({ tasks: [], view: 'list:inbox', miniMode: true, settings: { miniMode: true, sort: 'manual' } });
    await wait(140);
    const inp = document.getElementById('miniAddInput');
    inp.value = '迷你清除测试';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    miniAddOpts.due = shiftDate(2);
    miniAddOpts.dueTime = null; miniAddOpts.allDay = true;
    miniAddOpts.remindOffsetMin = 1440;
    renderAddPreview();
    await wait(80);
    const dueChip = document.querySelector('#miniAddPreview [data-act="add-clear"][data-key="due"]');
    const remChip = document.querySelector('#miniAddPreview [data-act="add-clear"][data-key="remind"]');
    const bothChips = !!dueChip && !!remChip;
    if (dueChip) dueChip.click();
    await wait(80);
    const afterDue = { due: miniAddOpts.due, rem: miniAddOpts.remindOffsetMin, chips: document.querySelectorAll('#miniAddPreview [data-act="add-clear"]').length };
    miniAddOpts.due = shiftDate(2); miniAddOpts.dueTime = '10:00'; miniAddOpts.allDay = false;
    miniAddOpts.remindOffsetMin = 60;
    renderAddPreview();
    await wait(80);
    const remChip2 = document.querySelector('#miniAddPreview [data-act="add-clear"][data-key="remind"]');
    if (remChip2) remChip2.click();
    await wait(80);
    const afterRem = {
      due: miniAddOpts.due, rem: miniAddOpts.remindOffsetMin,
      dueChip: !!document.querySelector('#miniAddPreview [data-act="add-clear"][data-key="due"]'),
      remChip: !!document.querySelector('#miniAddPreview [data-act="add-clear"][data-key="remind"]'),
    };
    const mt = mkTask('迷你详情清除任务', { listId: 'inbox', order: 1, dueDate: shiftDate(2), dueTime: '10:00', remindOffsetMin: 60 });
    mt.remindAt = TS.safeRemindAt(TS.dueStamp(mt), 60, Date.now());
    __V.reset({ tasks: [mt], view: 'list:inbox', miniMode: true, settings: { miniMode: true, sort: 'manual' } });
    await wait(140);
    openTaskDetail(mt.id);
    await wait(100);
    document.querySelector('#miniDetailInner .mini-d-row[data-act="edit-due-inline"]').click();
    await wait(100);
    const dueClear = document.querySelector('.ed-pop[data-due-editor] [data-act="due-clear"]');
    if (dueClear) dueClear.click();
    await wait(100);
    const detailDueCleared = getTask(mt.id).dueDate === null;
    closeMenu();
    openTaskDetail(mt.id);
    await wait(100);
    document.querySelector('#miniDetailInner .mini-d-row[data-act="edit-remind-inline"]').click();
    await wait(100);
    const remClear = document.querySelector('.ed-pop[data-remind-editor] [data-act="remind-clear"]');
    if (remClear) remClear.click();
    await wait(100);
    const detailRemCleared = getTask(mt.id).remindAt === null && getTask(mt.id).remindOffsetMin === null;
    closeMenu();
    return {
      ok: bothChips && afterDue.due === null && afterDue.rem === null && afterDue.chips === 0
        && afterRem.due === shiftDate(2) && afterRem.rem === null && afterRem.dueChip && !afterRem.remChip
        && detailDueCleared && detailRemCleared,
      bothChips, afterDue, afterRem, detailDueCleared, detailRemCleared,
    };`);

  /* ============================ 13e. 大面板拖拽任务到回收站 ============================ */
  await step(wc, 'v2.0 回收站·大面板拖拽任务到侧栏回收站（可撤销）', `
    const t = mkTask('拖入回收站任务', { listId: 'inbox', order: 1 });
    const keep = mkTask('拖入回收站保留任务', { listId: 'inbox', order: 2 });
    __V.reset({ tasks: [t, keep], view: 'list:inbox', miniMode: false, settings: { miniMode: false, sort: 'manual' } });
    await wait(120);
    const card = document.querySelector('.task-item[data-id="' + t.id + '"]');
    const trash = document.getElementById('btnTrash');
    if (!card || !trash) return { ok: false, error: '缺少任务行或回收站入口' };
    const cr = card.getBoundingClientRect();
    const tr = trash.getBoundingClientRect();
    __V.drag('dragstart', card, cr.top + 5, cr.left + 20);
    await wait(30);
    __V.drag('dragover', trash, tr.top + tr.height / 2, tr.left + 20);
    await wait(30);
    const highlighted = trash.classList.contains('trash-drop');
    __V.drag('drop', trash, tr.top + tr.height / 2, tr.left + 20);
    await wait(140);
    __V.drag('dragend', card, cr.top + 5, cr.left + 20);
    const removed = !getTask(t.id);
    const entry = state.trash.find((e) => e.kind === 'task' && e.data && e.data.id === t.id);
    const kept = !!getTask(keep.id);
    const toast = document.getElementById('toastText').textContent;
    const undoBtn = document.getElementById('toastAction');
    const undoable = !undoBtn.classList.contains('hidden') && undoBtn.textContent === '撤销';
    if (undoable) { undoBtn.click(); await wait(160); }
    const restored = !!getTask(t.id) && !state.trash.some((e) => e.kind === 'task' && e.data && e.data.id === t.id);
    const clearedHighlight = !trash.classList.contains('trash-drop');
    return {
      ok: highlighted && removed && !!entry && kept && /回收站/.test(toast) && undoable && restored && clearedHighlight,
      highlighted, removed, entry: !!entry, kept, toast, undoable, restored, clearedHighlight,
    };`);

  /* ============================ 13f. 自定义全局快捷键规范化与唤起关闭浮层 ============================ */
  await step(wc, 'v2.0 设置·全局快捷键规范化/别名切换并可关闭设置后聚焦添加框', `
    __V.reset({ tasks: [mkTask('快捷键浮层任务', { order: 1 })], view: 'list:inbox', miniMode: false, settings: { miniMode: false, sort: 'manual' } });
    await wait(100);
    const a = await API.setGlobalShortcut(' Ctrl + Alt + I ');
    const aOk = !!a && a.ok === true && a.accelerator === 'Ctrl+Alt+I';
    const b = await API.setGlobalShortcut('CommandOrControl+Alt+I');
    const bOk = !!b && b.ok === true && b.accelerator === 'CommandOrControl+Alt+I';
    const back = await API.setGlobalShortcut('CommandOrControl+Alt+T');
    const backOk = !!back && back.ok === true && back.accelerator === 'CommandOrControl+Alt+T';
    document.getElementById('btnSettings').click();
    await wait(320);
    const settingsOpen = !document.getElementById('settingsMask').classList.contains('hidden');
    return { ok: aOk && bOk && backOk && settingsOpen, aOk, bOk, backOk, settingsOpen, a, b, back };`);
  wc.send('shortcut:focus-add');
  await wait(180);
  await step(wc, 'v2.0 设置·快捷键唤起时关闭设置并聚焦添加框', `
    const settingsHidden = document.getElementById('settingsMask').classList.contains('hidden');
    const active = document.activeElement && document.activeElement.id;
    return { ok: settingsHidden && active === 'addInput', settingsHidden, active };`);

  /* ============================ 14. 字体重载持久化（真实刷新） ============================ */
  try {
    await evalPage(wc, `
      __V.reset({ tasks: [mkTask('重载字体任务', { order: 1, dueDate: shiftDate(1) })], view: 'upcoming', settings: { sort: 'manual', fontScale: 'lg', theme: 'paper', themeMode: 'fixed' } });
      await wait(100);
      persist();
      await wait(500);
      return { ok: state.settings.fontScale === 'lg' };
    `);
    await wc.reload();
    const deadline = Date.now() + 12000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        ready = await wc.executeJavaScript("typeof state !== 'undefined' && !!state && !!document.getElementById('taskList') && document.querySelectorAll('#taskList .task-title').length > 0", true);
        if (ready) break;
      } catch (_) { /* 页面尚未就绪 */ }
      await wait(180);
    }
    await wait(350);
    const reloadRes = await wc.executeJavaScript(`(() => {
      const title = document.querySelector('#taskList .task-title');
      return {
        ready: true,
        fontScale: state.settings.fontScale,
        datasetFont: document.documentElement.dataset.font,
        fontSize: title ? parseFloat(getComputedStyle(title).fontSize) : null,
        taskTitle: title ? title.textContent : '',
      };
    })()`, true);
    check('v2.0 字体·刷新/重载后保持大字号', ready && reloadRes && reloadRes.fontScale === 'lg'
      && reloadRes.datasetFont === 'lg' && reloadRes.fontSize === 16, { ready, reloadRes });
  } catch (err) {
    check('v2.0 字体·刷新/重载后保持大字号', false, String((err && err.stack) || err));
  }
};
