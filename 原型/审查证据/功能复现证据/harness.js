'use strict';
/* 审查复现驱动（仓库外，只读引用 src/main.js）。
   用法： electron harness.js --phase=main|burst|corrupt|wrongshape|badrepeat [--impfile=file]
   数据目录指向 /tmp，不触碰仓库。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');
const { app, BrowserWindow, dialog, Tray } = electron;

const argv = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const i = a.indexOf('=');
  return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const phase = argv.phase || 'main';
const outDir = argv.out || '/tmp/todolocal-audit/out';
const tmpData = argv.data || path.join(os.tmpdir(), 'todo-audit-' + phase + '-' + process.pid);
const REPO = '/home/sanqiu/AgentWork/ToDoList';
fs.mkdirSync(tmpData, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });
app.setPath('userData', tmpData);
try { app.setPath('sessionData', tmpData); } catch (_) { /* 旧版本无此路径名 */ }
console.log('ARGV ' + JSON.stringify(process.argv));

const dataFile = path.join(tmpData, 'data', 'data.json');
const seed = (obj) => { fs.mkdirSync(path.dirname(dataFile), { recursive: true }); fs.writeFileSync(dataFile, typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8'); };
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// 预置数据文件（启动期场景）
if (phase === 'burst') {
  const mk = (title, hoursAgo) => ({ id: title, title, listId: 'inbox', completed: false, remindAt: new Date(Date.now() - hoursAgo * 3600000).toISOString(), reminded: false, steps: [] });
  seed({ version: 1, settings: {}, lists: [{ id: 'inbox', name: '任务', color: '#2563c9', builtin: true }],
    tasks: [mk('一天前错过的提醒', 24), mk('五小时前错过的提醒', 5), mk('五十小时前错过的提醒', 50), mk('三天后的提醒', -72)] });
}
if (phase === 'corrupt') {
  // 模拟写到一半断电：合法 JSON 的前半截
  seed('{"version":1,"settings":{"theme":"dark"},"lists":[{"id":"inbox","name":"任务"}],"tasks":[{"id":"a1","title":"用户积攒了半年的重要任务');
}
if (phase === 'wrongshape') seed({ version: 2, items: [{ title: 'x' }] });
if (phase === 'badrepeat') {
  seed({ version: 1, settings: {}, lists: [{ id: 'inbox', name: '任务', color: '#2563c9', builtin: true }],
    tasks: [
      { id: 'a', title: '来自新版本的任务', listId: 'inbox', repeat: 'workday', dueDate: day(1), steps: [] },
      { id: 'b', title: '正常任务', listId: 'inbox', steps: [] },
      { id: 'c', title: '已错过提醒的任务', listId: 'inbox', remindAt: new Date(Date.now() - 3600000).toISOString(), reminded: false, steps: [] },
    ] });
}

// 对话框桩：原生对话框无法自动化
dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(tmpData, 'export.json') });
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: argv.impfile ? [argv.impfile] : [] });

// 托盘菜单重建计数
let trayMenuBuilds = 0;
const origSetCtx = Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu = function (menu) { trayMenuBuilds++; return origSetCtx.call(this, menu); };

require(REPO + '/src/main.js');

const results = { phase, tmpData, dataFile, electron: process.versions.electron, platform: process.platform, steps: [] };
const rec = (name, data) => { results.steps.push(Object.assign({ name }, data)); console.log('STEP ' + name + ' ' + JSON.stringify(data)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let wc = null;
async function js(code) {
  return wc.executeJavaScript(`(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); ${code} })()`, true);
}
async function key(kc, extra) {
  wc.sendInputEvent(Object.assign({ type: 'keyDown', keyCode: kc }, extra || {}));
  wc.sendInputEvent(Object.assign({ type: 'keyUp', keyCode: kc }, extra || {}));
}
async function mouse(x, y, clickCount) {
  wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) });
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount });
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount });
}
const titleGeo = (title) => js(`
  const it = [...document.querySelectorAll('#taskList > .task-item .task-title')].find(e => e.textContent === ${JSON.stringify(title)}); if (!it) return null;
  const r = it.getBoundingClientRect(); const rg = document.createRange(); rg.selectNodeContents(it); const tr = rg.getBoundingClientRect();
  const main = document.querySelector('.main-inner').getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, height: r.height, textLeft: tr.left, textRight: tr.right, textWidth: tr.width, mainLeft: main.left, mainWidth: main.width };`);
const inlineOpen = () => js(`return { inlineEdit: !!document.querySelector('.task-item .inline-edit') };`);
async function closeInline() { await key('Escape'); await wait(80); await key('Escape'); await wait(320); }

async function bootPhase(errors) {
  const before = fs.existsSync(dataFile) ? fs.readFileSync(dataFile, 'utf8') : '(不存在)';
  const st = await js(`
    window.__errs = []; window.addEventListener('error', (e) => window.__errs.push(String(e.message)));
    window.addEventListener('unhandledrejection', (e) => window.__errs.push('rej:' + String((e.reason && e.reason.message) || e.reason)));
    const bootState = { tasks: state.tasks.length, reminded: state.tasks.map(t => t.reminded), titles: state.tasks.map(t => t.title), theme: document.documentElement.dataset.theme };
    const atBoot = { view, pageTitle: $('pageTitle').textContent, smartNav: $('smartNav').children.length, listNav: $('listsNav').children.length, cards: $('taskList').children.length };
    const c0 = $('appShell').classList.contains('collapsed'); $('btnSidebar').click(); await wait(60);
    const sidebarToggleWorks = $('appShell').classList.contains('collapsed') !== c0;
    let navErr = null;
    try { document.querySelector('.nav-item[data-view="planned"]').click(); await wait(120); document.querySelector('.list-item').click(); await wait(120); }
    catch (e) { navErr = String(e); }
    await wait(2600);
    return { bootState, atBoot, sidebarToggleWorks, navErr, afterNav: { view, pageTitle: $('pageTitle').textContent, cards: $('taskList').children.length },
      remindedAfter2s: state.tasks.map(t => t.reminded), pageErrors: window.__errs };`);
  await wait(400);
  const after = fs.existsSync(dataFile) ? fs.readFileSync(dataFile, 'utf8') : '(不存在)';
  let afterInfo = null;
  try { const j = JSON.parse(after); afterInfo = { tasks: j.tasks.length, titles: j.tasks.map((t) => t.title), theme: j.settings && j.settings.theme, keys: Object.keys(j) }; } catch (e) { afterInfo = { parseError: String(e) }; }
  rec('boot-phase', { beforeHead: String(before).slice(0, 110), beforeLen: String(before).length, replaced: before !== after, afterLen: after.length, afterInfo, renderer: st, consoleErrors: errors.slice(0, 8) });
}

async function run() {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) { rec('window', { error: 'no window' }); return; }
  wc = win.webContents;
  const errors = [];
  wc.on('console-message', (...args) => {
    const text = args.map((a) => (a && typeof a === 'object' ? (a.message || JSON.stringify(a)) : String(a))).join(' ');
    if (/error|Uncaught|失败/i.test(text)) errors.push(text);
  });
  if (wc.isLoading()) await new Promise((r) => wc.once('did-finish-load', r));
  await wait(1200);
  win.setContentSize(1280, 820);
  await wait(400);

  if (phase !== 'main') { await bootPhase(errors); return; }

  // ---------- 主阶段：渲染层测试集 ----------
  const suiteSrc = fs.readFileSync('/tmp/todolocal-audit/renderer-tests.js', 'utf8');
  const suite = await wc.executeJavaScript(`(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); ${suiteSrc}; return await runAll(); })()`, true);
  suite.forEach((r) => rec('T:' + r.name, r.ok ? { data: r.data } : { error: r.error }));

  // ---------- 真实输入：双击标题内联编辑 ----------
  await js(`resetAll('list:inbox'); await wait(350);`);
  const longTitle = '欢迎使用 To Do 本地版';
  const geo = await titleGeo(longTitle);
  await mouse(geo.left + 6, geo.top + geo.height / 2, 1);
  await wait(320);
  const afterClick = await titleGeo(longTitle);
  await mouse(geo.left + 6, geo.top + geo.height / 2, 2);
  await wait(200);
  const dbl1 = await inlineOpen();
  await closeInline();
  // 对照：详情已打开时再双击
  await mouse(afterClick.left + 6, geo.top + geo.height / 2, 1);
  await wait(320);
  const geo2 = await titleGeo(longTitle);
  await mouse(geo2.left + 6, geo2.top + geo2.height / 2, 2);
  await wait(200);
  const dbl2 = await inlineOpen();
  await closeInline();
  // 短标题：点在文字末端附近（详情关闭）
  await js(`resetAll('list:inbox'); state.tasks.push(mkTask('短标题', { order: 99 })); renderAll(); await wait(300);`);
  const shortGeo = await titleGeo('短标题');
  const sx = shortGeo.textRight - 5;
  await mouse(sx, shortGeo.top + shortGeo.height / 2, 1);
  await wait(320);
  const shortAfter = await titleGeo('短标题');
  await mouse(sx, shortGeo.top + shortGeo.height / 2, 2);
  await wait(200);
  const dbl3 = await inlineOpen();
  await mouse(sx, shortGeo.top + shortGeo.height / 2, 2);
  await wait(200);
  const dbl3b = await inlineOpen();
  await closeInline();
  // 短标题：点在文字最左端（详情关闭）——对照组
  await mouse(shortGeo.left + 2, shortGeo.top + shortGeo.height / 2, 1);
  await wait(320);
  await mouse(shortGeo.left + 2, shortGeo.top + shortGeo.height / 2, 2);
  await wait(200);
  const dbl4 = await inlineOpen();
  await closeInline();
  rec('dblclick-title', {
    longTitle: { geo, afterClick, titleShiftPx: Math.round(afterClick.left - geo.left), mainShiftPx: Math.round(afterClick.mainLeft - geo.mainLeft), mainWidthBefore: Math.round(geo.mainWidth), mainWidthAfter: Math.round(afterClick.mainWidth),
      detailClosedThenDblclick: dbl1, detailOpenThenDblclick: dbl2 },
    shortTitleNearTextEnd: { textWidth: Math.round(shortGeo.textWidth), clickOffsetFromTextLeft: Math.round(sx - shortGeo.textLeft), shiftPx: Math.round(shortAfter.left - shortGeo.left), firstDblclick: dbl3, dblclickAgainWithDetailOpen: dbl3b },
    shortTitleAtTextStart: { firstDblclick: dbl4 },
  });

  // ---------- 真实输入：模态框键盘 ----------
  await js(`resetAll('list:inbox'); deleteTask(state.tasks[0].id); await wait(100);`).then(() => rec('modal-open', { note: 'modal opened' }));
  await key('Enter'); await wait(150);
  const afterEnter = await js(`return { modalStillOpen: !$('modalMask').classList.contains('hidden'), tasks: state.tasks.length };`);
  let tabs = 0; const focusTrail = [];
  for (; tabs < 40; tabs++) {
    await key('Tab'); await wait(40);
    const a = await js(`const a = document.activeElement; return { id: a.id || '', cls: String(a.className || '').slice(0, 30), tag: a.tagName };`);
    focusTrail.push(a.id || a.cls || a.tag);
    if (a.id === 'modalOk' || a.id === 'modalCancel') break;
  }
  await key('Tab'); await wait(40);
  const nextTab = await js(`const a = document.activeElement; return { id: a.id || '', title: a.title || '', cls: String(a.className || '').slice(0, 30) };`);
  rec('modal-keyboard', { afterEnter, tabsToReachModalButtons: tabs + 1, focusTrail, tabAfterThat: nextTab });
  await js(`closeModal(); resetAll('list:inbox'); await wait(200);`);

  // ---------- 真实输入：方向键 / Delete / Tab 序 ----------
  const g3 = await titleGeo('欢迎使用 To Do 本地版');
  const firstId = await js(`return document.querySelector('#taskList > .task-item').dataset.id;`);
  await mouse(g3.left + 5, g3.top + g3.height / 2, 1); await wait(250);
  await key('ArrowDown'); await key('ArrowDown'); await wait(80);
  await key('Delete'); await wait(150);
  const delKey = await js(`return { selectionChangedByArrows: selectedId !== ${JSON.stringify(firstId)}, selectedId, modalFromDeleteKey: !$('modalMask').classList.contains('hidden'), modalTitle: $('modalTitle').textContent };`);
  await key('Escape'); await wait(120);
  const tabOrder = [];
  for (let i = 0; i < 7; i++) {
    await key('Tab'); await wait(30);
    tabOrder.push(await js(`const a = document.activeElement; return (a.title || a.id || a.className || a.tagName).toString().slice(0, 14);`));
  }
  rec('keyboard', { delKey, tabOrderFromClickPoint: tabOrder });

  // ---------- 托盘菜单重建频率 ----------
  await js(`resetAll('list:inbox'); await wait(250);`);
  const c1 = trayMenuBuilds;
  await js(`selectedId = state.tasks[0].id; renderDetail(); const ta = $('dTitle'); ta.focus();
    for (let i = 0; i < 6; i++) { ta.value = '标题输入中' + i; ta.dispatchEvent(new Event('input', { bubbles: true })); await wait(260); }
    const focusKeptWhileTyping = document.activeElement === $('dTitle');`);
  const c2 = trayMenuBuilds;
  const focusKept = await js(`return { typingInDetailTitleKeepsFocus: document.activeElement === $('dTitle') };`);
  rec('tray-rebuild', { perSixDebouncedEdits: c2 - c1, focusKept });

  // ---------- 保存失败是否静默 ----------
  await js(`window.__rej = []; window.addEventListener('unhandledrejection', (e) => window.__rej.push(String((e.reason && e.reason.message) || e.reason)));
    resetAll('list:inbox'); persist(); await wait(400);`);
  const fileBefore = fs.readFileSync(dataFile, 'utf8');
  fs.chmodSync(path.dirname(dataFile), 0o555);
  const saveFail = await js(`$('toast').classList.remove('show'); state.tasks[0].title = '磁盘只读期间的修改'; persist(); await wait(600);
    return { rejections: window.__rej.slice(0, 1), toastShown: $('toast').classList.contains('show'), toastText: $('toast').textContent, modalShown: !$('modalMask').classList.contains('hidden'), memoryTitle: state.tasks[0].title };`);
  fs.chmodSync(path.dirname(dataFile), 0o755);
  const fileDuring = fs.readFileSync(dataFile, 'utf8');
  rec('save-failure', Object.assign({}, saveFail, { fileUnchanged: fileDuring === fileBefore, fileHasNewTitle: fileDuring.includes('磁盘只读期间的修改') }));

  // ---------- 落盘文件里的运行期字段 ----------
  await js(`resetAll('list:inbox'); await openSettings(); closeSettings(); state.tasks[0].title = '触发保存'; persist(); await wait(500);`);
  const saved = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  rec('data-json-fields', { keys: Object.keys(saved), hasAutoStart: '__autoStart' in saved, hasAppInfo: '__appInfo' in saved, appInfoKeys: saved.__appInfo ? Object.keys(saved.__appInfo) : null });

  // ---------- 托盘点任务：搜索态 ----------
  const trayPick = await js(`
    resetAll('list:inbox'); state.tasks.push(mkTask('只在列表里的任务', { order: 99 })); renderAll();
    $('searchInput').value = '完全不匹配的关键词'; $('searchInput').dispatchEvent(new Event('input', { bubbles: true })); await wait(60);
    return { id: state.tasks.find(t => t.title === '只在列表里的任务').id, results: currentTasks().length };`);
  wc.send('tray:open-task', { id: trayPick.id, view: 'upcoming' });
  await wait(200);
  const trayPickAfter = await js(`return { selectedId, detailOpen: $('detail').classList.contains('open'), searchText, visibleInList: !!document.querySelector('#taskList .task-item[data-id="' + selectedId + '"]') };`);
  rec('tray-open-task-while-searching', Object.assign({ before: trayPick }, trayPickAfter));
  await js(`$('searchClear').click(); resetAll('list:inbox'); await wait(200);`);

  // ---------- 快捷键（真实按键） ----------
  await js(`setMiniMode(true); await wait(150); document.activeElement && document.activeElement.blur();`);
  await key('N', { control: true }); await wait(120);
  const miniCtrlN = await js(`const a = document.activeElement; return { active: a.id || a.tagName };`);
  await key('F', { control: true }); await wait(120);
  const miniCtrlF = await js(`const a = document.activeElement; return { active: a.id || a.tagName };`);
  await js(`setMiniMode(false); await wait(150); $('appShell').classList.add('collapsed'); await wait(80); document.activeElement && document.activeElement.blur();`);
  await key('F', { control: true }); await wait(150);
  const collCtrlF = await js(`const a = document.activeElement; return { active: a.id || a.tagName, sidebarStillCollapsed: $('appShell').classList.contains('collapsed') };`);
  await js(`$('appShell').classList.remove('collapsed'); $('searchInput').value = '已有'; await wait(80);`);
  await key('F', { control: true }); await wait(80);
  const selInfo = await js(`return { active: document.activeElement.id, selectionLength: $('searchInput').selectionEnd - $('searchInput').selectionStart };`);
  wc.sendInputEvent({ type: 'char', keyCode: '新' }); await wait(80);
  const ctrlFAgain = await js(`const r = { value: $('searchInput').value }; $('searchClear').click(); return r;`);
  // 列表编辑器打开时 Ctrl+N；Esc 关闭列表编辑器
  await js(`openListEditor(null); await wait(60);`);
  await key('N', { control: true }); await wait(80);
  const ctrlNWithListEditor = await js(`const a = document.activeElement; return { active: a.id, listEditorOpen: !$('newListEditor').classList.contains('hidden') };`);
  await key('Escape'); await wait(80);
  await js(`closeListEditor(); resetAll('list:inbox'); await wait(150);`);
  rec('shortcuts', { miniCtrlN, miniCtrlF, collapsedCtrlF: collCtrlF, ctrlFAgain, selInfo, ctrlNWithListEditor });

  // ---------- 导入流程（桩对话框） ----------
  if (argv.impfile) {
    const imp = await js(`
      resetAll(); state.lists.push({ id: 'l_custom', name: '自定义旧列表', color: '#237a55', builtin: false }); renderAll();
      view = 'list:l_custom'; selectedId = state.tasks[0].id; renderDetail(); await wait(100);
      const before = { tasksBefore: state.tasks.length, listsBefore: state.lists.length };
      const r = await API.importData();
      let parsed = null; try { parsed = normalize(JSON.parse(r.content)); } catch (e) {}
      await handleCommand('import', { value: '' }); await wait(80);
      const modal = { visible: !$('modalMask').classList.contains('hidden'), title: $('modalTitle').textContent, body: $('modalBody').textContent };
      $('modalOk').click(); await wait(250);
      return Object.assign(before, { imported: parsed ? { tasks: parsed.tasks.length, lists: parsed.lists.length } : null, modal, tasksNow: state.tasks.length, listsNow: state.lists.map(l => l.name),
        viewAfter: view, pageTitle: $('pageTitle').textContent, activeNav: document.querySelectorAll('.nav-item.active, .list-item.active').length,
        visibleCards: document.querySelectorAll('#taskList .task-item').length, theme: document.documentElement.dataset.theme, selectedId });`);
    await wait(500);
    rec('import', imp);
  }

  rec('console-errors', { errors: errors.slice(0, 12) });
}

app.whenReady().then(() => setTimeout(async () => {
  try { await run(); } catch (err) { rec('harness-error', { error: String(err && err.stack || err) }); }
  fs.writeFileSync(path.join(outDir, phase + '.json'), JSON.stringify(results, null, 2), 'utf8');
  setTimeout(() => app.exit(0), 150);
}, 1500));
