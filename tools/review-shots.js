'use strict';
/* ToDoLocal 审查工具：驱动真实 Electron 入口（tools/verify.js 同款方式），
   在隔离的临时数据目录下逐个状态截图、测量对比度/点击区/字体，并把动画逐帧录成 PNG 序列 + 拼接图。
   用法： node_modules/.bin/electron tools/review-shots.js <outDir> <mode>
     mode = states   静态状态截图 + 度量
     mode = anim     动画逐帧
   只读：不改 src/，数据写到系统临时目录。 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow, nativeImage } = require('electron');

const outDir = path.resolve(process.argv[process.argv.length - 2] || 'verify-out');
const mode = process.argv[process.argv.length - 1] || 'states';
fs.mkdirSync(outDir, { recursive: true });
const tmpData = path.join(os.tmpdir(), 'todo-review-' + Date.now());
app.setPath('userData', tmpData);
require('../src/main.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = { mode, shots: [], metrics: {}, anim: [] };
let wc = null;

async function js(code) {
  return wc.executeJavaScript(`(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); ${code} })()`, true);
}
async function shot(name) {
  const img = await wc.capturePage();
  const file = path.join(outDir, name + '.png');
  fs.writeFileSync(file, img.toPNG());
  results.shots.push(name);
  return file;
}
/** 连续抓帧：action 起始瞬间开始，每隔 interval ms 截一帧，共 frames 帧。 */
async function frames(name, actionCode, framesN = 12, interval = 16) {
  const dir = path.join(outDir, 'anim', name);
  fs.mkdirSync(dir, { recursive: true });
  const p = js(actionCode);
  const imgs = [];
  const t0 = Date.now();
  for (let i = 0; i < framesN; i++) {
    const img = await wc.capturePage();
    imgs.push({ t: Date.now() - t0, png: img.toPNG() });
    await wait(interval);
  }
  await p.catch(() => {});
  imgs.forEach((f, i) => fs.writeFileSync(path.join(dir, String(i).padStart(2, '0') + '.png'), f.png));
  results.anim.push({ name, frames: imgs.map((f) => f.t) });
  return dir;
}

/** 强制窗口内容区尺寸（Xvfb 无窗口管理器时 setSize 可能不生效），并记录实际视口以便校验。 */
async function forceMini(w, h) {
  const win = BrowserWindow.getAllWindows()[0];
  win.setMinimumSize(200, 200);
  win.setContentSize(w, h);
  await wait(450);
  const got = await js(`return [innerWidth, innerHeight];`);
  results.miniViewport = results.miniViewport || [];
  results.miniViewport.push({ want: [w, h], got });
  return got;
}

async function run() {
  const win = BrowserWindow.getAllWindows()[0];
  const METRICS = fs.readFileSync(path.join(__dirname, 'review-metrics.js'), 'utf8');
  if (!win) { results.error = 'no window'; return finish(); }
  wc = win.webContents;
  const size = mode === 'anim' ? { width: 1280, height: 820 } : { width: 1280, height: 820 };
  win.setContentSize(size.width, size.height);
  win.setSize(1280, 820);
  await wait(900);

  const SEED = `
    state.lists = [{ id:'inbox', name:'任务', color:'#2563c9', builtin:true }];
    state.lists.push({ id:'l_work', name:'工作', color:'#6a4fc0', builtin:false }, { id:'l_home', name:'家庭', color:'#c1622a', builtin:false }, { id:'l_study', name:'学习', color:'#237a55', builtin:false });
    state.tasks = [];
    const base = Date.now();
    const mk = (title, extra) => { const t = mkTask(title, Object.assign({ listId:'inbox', order: state.tasks.length + 1, createdAt: base }, extra)); state.tasks.push(t); return t; };
    mk('完成产品需求评审', { listId:'l_work', important:true, dueDate: shiftDate(1), dueTime:'10:00', remindAt:new Date(Date.now()+3600000).toISOString(), steps:[{id:'s1',title:'整理评审材料',done:true},{id:'s2',title:'确认参会人',done:false},{id:'s3',title:'发送会议邀请',done:false}], workspace:[{path:'D:\\\\Projects\\\\Atlas\\\\需求文档.docx',kind:'file'},{path:'D:\\\\Projects\\\\Atlas',kind:'dir'}], note:'评审前先和设计对齐交互稿。' });
    mk('整理本周会议纪要', { listId:'l_work', dueDate: today(), dueTime:'17:00', steps:[{id:'s4',title:'回顾录音',done:false},{id:'s5',title:'提炼行动项',done:false}] });
    mk('更新设计规范文档', { listId:'l_work', dueDate: shiftDate(5), dueTime:'15:30', remindAt:new Date(Date.now()+2*86400000).toISOString() });
    mk('续订健身房会员', { listId:'l_home', dueDate: shiftDate(-1), dueTime:'12:00' });
    mk('给阳台的绿植换盆', { listId:'l_home' });
    mk('读完《设计中的设计》第三章', { listId:'l_study', important:true, note:'重点看「无印良品」那一节，和白噪音专辑一起看。' });
    mk('准备周三的英语口语材料', { listId:'l_study', dueDate: shiftDate(2), dueTime:'20:00' });
    mk('预约年度体检', { listId:'inbox' });
    const d1 = mk('回复物业关于门禁的邮件', { completed:true, completedAt: Date.now() - 7200000, listId:'inbox' });
    const d2 = mk('提交上周的报销单', { completed:true, completedAt: Date.now() - 86400000 * 0.5, listId:'l_work' });
  `;

  if (mode === 'states') {
    await js(`${SEED} view='upcoming'; selectedId=null; searchText=''; $('searchInput').value=''; completedOpen=false; expandedSteps=new Set(); document.documentElement.dataset.theme='blue'; state.settings.theme='blue'; state.settings.showCompleted=true; state.settings.collapsed=false; $('appShell').classList.remove('collapsed'); renderAll(); await wait(400); return 1;`);
    await shot('01-upcoming-blue');
    await js(`view='important'; animateListOnce=true; renderAll(); await wait(400); return 1;`); await shot('02-important');
    await js(`view='planned'; animateListOnce=true; renderAll(); await wait(400); return 1;`); await shot('03-planned');
    await js(`view='list:l_work'; animateListOnce=true; renderAll(); await wait(400); return 1;`); await shot('04-list-work');
    await js(`completedOpen=true; renderAll(); await wait(300); return 1;`); await shot('05-completed-open');
    await js(`completedOpen=false; document.querySelector('#taskList .task-item .task-body').click(); await wait(500); return 1;`); await shot('06-detail-open');
    await js(`const b=document.querySelector('#detail .d-row[data-field="due"]'); b.click(); await wait(300); return 1;`); await shot('07-detail-due-editor');
    await js(`const b=document.querySelector('#detail .d-row[data-field="remind"]'); b.click(); await wait(300); return 1;`); await shot('08-detail-remind-editor');
    await js(`document.querySelector('#detail [data-act="d-close"]').click(); await wait(400);
      const t=document.querySelector('#taskList .task-item .steps-toggle'); t.click(); await wait(300); return 1;`); await shot('09-card-steps-expanded');
    await js(`document.querySelector('#taskList .task-item .ts-due').click(); await wait(300); return 1;`); await shot('10-inline-due-popover');
    await js(`closeMenu(); document.querySelector('#taskList .task-item').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:760,clientY:240})); await wait(300); return 1;`); await shot('11-context-menu');
    await js(`document.querySelector('#popMenu [data-cmd="task-move-sub"]').click(); await wait(300); return 1;`); await shot('12-context-submenu');
    await js(`closeMenu(); $('btnMore').click(); await wait(300); return 1;`); await shot('13-more-menu');
    await js(`closeMenu(); $('btnSuggest').click(); await wait(200); closeMenu(); $('btnSettings').click(); await wait(500); return 1;`); await shot('14-settings');
    await js(`closeSettings(); $('btnNewList').click(); await wait(400); return 1;`); await shot('15-new-list-editor');
    await js(`closeListEditor(); view='list:l_work'; renderAll(); const t=state.tasks[0]; deleteTask(t.id); await wait(400); return 1;`); await shot('16-delete-modal');
    // 关闭模态后等一帧再操作；弹层内的按钮用属性选择器定位，避免因索引变化取空。
    await js(`closeModal(); await wait(200);
      const dueBtn = document.querySelector('#taskList .task-item:not(.done) .ts-due'); dueBtn.click(); await wait(300);
      const tg = document.querySelector('#popMenu [data-act="due-caltoggle"]'); if (tg) tg.click(); await wait(300);
      return { menuHidden: $('popMenu').classList.contains('hidden'), hasCal: !!document.querySelector('#popMenu .de-cal') };`);
    await shot('16b-inline-calendar-open');
    await js(`closeMenu(); await wait(150); const rb = document.querySelector('#taskList .task-item:not(.done) .ts-remind'); if (rb) rb.click(); await wait(300); return 1;`); await shot('16c-inline-remind-popover');
    await js(`closeMenu(); await wait(150); document.querySelector('#addBox [data-add="due"]').click(); await wait(300); return 1;`); await shot('16d-add-due-panel');
    await js(`const at = document.querySelector('#addOptions [data-act="ao-caltoggle"]'); if (at) at.click(); await wait(300); return 1;`); await shot('16e-add-calendar-open');
    await js(`closeAddOptions(); await wait(150); return 1;`);
    await js(`closeModal(); $('btnSidebar').click(); await wait(400); return 1;`); await shot('17-sidebar-collapsed');
    await js(`$('btnSidebar').click(); await wait(300); const s=$('searchInput'); s.value='设计'; s.dispatchEvent(new Event('input',{bubbles:true})); await wait(300); return 1;`); await shot('18-search');
    await js(`$('searchClear').click(); view='upcoming'; state.tasks=[]; renderAll(); await wait(300); return 1;`); await shot('19-empty');
    // 19 号空态已清空任务；这里重新注入种子（SEED 会先重置 lists），后续主题/迷你面板截图才有内容。
    await js(`${SEED} view='todaydone'; renderAll(); await wait(300); return 1;`); await shot('20-todaydone');
    await js(`view='upcoming'; document.documentElement.dataset.theme='dark'; state.settings.theme='dark'; renderAll(); await wait(300); return 1;`); await shot('21-dark-upcoming');
    await js(`document.querySelector('#taskList .task-item .task-body').click(); await wait(500); return 1;`); await shot('22-dark-detail');
    await js(`document.documentElement.dataset.theme='purple'; renderAll(); await wait(300); return 1;`); await shot('23-purple-detail');
    await js(`document.documentElement.dataset.theme='green'; selectedId=null; renderAll(); await wait(300); return 1;`); await shot('24-green');
    await js(`document.documentElement.dataset.theme='peach'; renderAll(); await wait(300); return 1;`); await shot('25-peach');
    await js(`document.documentElement.dataset.theme='pink'; renderAll(); await wait(300); return 1;`); await shot('26-pink');
    await js(`document.documentElement.dataset.theme='blue'; setMiniMode(true); await wait(600); return 1;`); await shot('27-mini-list');
    const mv = await forceMini(380, 620);
    await shot('28-mini-380');
    await js(`document.querySelector('#miniList .mini-task').click(); await wait(500); return 1;`); await shot('29-mini-detail');
    results.metricsMiniDetail = await wc.executeJavaScript(METRICS, true).catch((e) => ({ error: String(e) }));
    await js(`document.getElementById('miniBack').click(); await wait(400); return 1;`);
    results.metricsMiniList = await wc.executeJavaScript(METRICS, true).catch((e) => ({ error: String(e) }));
    await js(`document.getElementById('miniBack').click(); await wait(300); setMiniMode(false); await wait(500); return 1;`);
    win.setMinimumSize(940, 560);
    win.setContentSize(1280, 820);
    await wait(400);
    await js(`view='list:l_work'; renderAll(); await wait(300); return 1;`); await shot('30-list-work-restored');

    // ---- 度量：对比度 / 点击区 / 字号 ----
    const measure = async () => wc.executeJavaScript(METRICS, true).catch((e) => ({ error: String(e && e.stack || e) }));
    results.metrics = await measure();
    // 逐主题：同一状态（列表视图 + 详情打开 + 步骤展开）下对 6 套主题分别度量
    await js(`document.querySelector('#taskList .task-item .task-body').click(); await wait(500); return 1;`);
    results.metricsByTheme = {};
    for (const th of ['blue', 'purple', 'green', 'peach', 'pink', 'dark']) {
      await js(`document.documentElement.dataset.theme='${th}'; await wait(250); return 1;`);
      await shot('31-theme-' + th + '-detail');
      results.metricsByTheme[th] = await measure();
    }
    await js(`document.documentElement.dataset.theme='blue'; selectedId=null; renderAll(); await wait(300); return 1;`);
    // 展开卡片内步骤后的点击区
    await js(`document.querySelector('#taskList .task-item .steps-toggle').click(); await wait(300); return 1;`);
    results.metricsStepsExpanded = await measure();
    // 菜单打开时的度量
    await js(`$('btnMore').click(); await wait(300); return 1;`);
    results.metricsMenuOpen = await measure();
    await js(`closeMenu(); return 1;`);
    // 侧栏折叠态的度量
    await js(`$('btnSidebar').click(); await wait(350); return 1;`);
    results.metricsCollapsedTargets = await js(`
      const out=[]; for (const el of document.querySelectorAll('#btnSidebar, .collapsed .search-wrap, .collapsed .nav-item, .collapsed .list-item')) { const r=el.getBoundingClientRect(); out.push({label:(el.getAttribute('title')||String(el.className)), w:Math.round(r.width*10)/10, h:Math.round(r.height*10)/10}); } return out;`);
    await js(`$('btnSidebar').click(); await wait(300); return 1;`);
    // 弹层/菜单里的字号
    await js(`$('btnMore').click(); await wait(300); return 1;`);
    results.metricsMenu = await js(`
      const out=[]; for (const el of document.querySelectorAll('#popMenu .pm-item, #popMenu .pm-head')) { const cs=getComputedStyle(el); const r=el.getBoundingClientRect(); out.push({cls:el.className, text:el.textContent.trim().slice(0,14), size:parseFloat(cs.fontSize), h:Math.round(r.height)}); } return out;`);
    await js(`closeMenu(); return 1;`);
  }

  if (mode === 'anim') {
    await js(`${SEED} view='list:l_work'; selectedId=null; document.documentElement.dataset.theme='blue'; state.settings.theme='blue'; expandedSteps=new Set(); completedOpen=false; state.settings.showCompleted=true; renderAll(); await wait(400); return 1;`);
    // 1) 列表进入动画（切换视图）
    await frames('view-switch', `view='planned'; animateListOnce=true; renderAll();`, 12, 16);
    await js(`view='list:l_work'; renderAll(); await wait(300); return 1;`);
    // 2) 详情面板打开（flex-basis 过渡）
    await frames('detail-open', `document.querySelector('#taskList .task-item .task-body').click();`, 16, 16);
    await frames('detail-close', `document.querySelector('#detail [data-act="d-close"]').click();`, 16, 16);
    // 3) 复选框勾选 → 完成
    await frames('toggle-complete', `document.querySelector('#taskList .task-item .checkbox').click();`, 12, 16);
    await js(`state.tasks.forEach(t=>{ if(!t.steps) t.steps=[]; }); const t=state.tasks.find(x=>x.completed); if(t){t.completed=false;t.completedAt=null;} persist(); renderAll(); await wait(200); return 1;`);
    // 4) 菜单弹出 popIn
    await frames('menu-pop', `$('btnMore').click();`, 10, 16);
    await js(`closeMenu(); await wait(200); return 1;`);
    // 5) 侧栏折叠（width 过渡 180ms）
    await frames('sidebar-collapse', `$('btnSidebar').click();`, 14, 16);
    await frames('sidebar-expand', `$('btnSidebar').click();`, 14, 16);
    // 6) 已完成折叠区展开
    await frames('completed-expand', `$('btnCompletedToggle').click();`, 12, 16);
    await js(`$('btnCompletedToggle').click(); await wait(200); return 1;`);
    // 7) 卡片内步骤展开
    await frames('steps-expand', `document.querySelector('#taskList .task-item .steps-toggle').click();`, 12, 16);
    await js(`document.querySelector('#taskList .task-item .steps-toggle').click(); await wait(200); return 1;`);
    // 8) toast 进出
    await frames('toast', `showToast('已完成');`, 14, 16);
    await js(`$('toast').classList.remove('show'); await wait(200); return 1;`);
    // 9) FLIP 拖拽重排（用 liveReorderTask 模拟）
    await frames('flip-reorder', `const items=document.querySelectorAll('#taskList .task-item'); items[0].classList.add('dragging'); liveReorderTask(items[3], false);`, 12, 16);
    await js(`renderTasks(); await wait(200); return 1;`);
    // 10) 设置弹窗出现
    await frames('settings-open', `openSettings();`, 10, 16);
    await js(`closeSettings(); await wait(200); return 1;`);
    // 11) 小窗弹出（截止日期编辑器）
    await frames('due-popover', `document.querySelector('#taskList .task-item .ts-due').click();`, 10, 16);
    await js(`closeMenu(); await wait(200); return 1;`);
    // 12) 切换到迷你面板
    // 先把窗口缩到迷你尺寸再切换：在 1280 宽下切换会在过渡期以大面板布局渲染迷你视图。
    await forceMini(380, 620);
    await frames('mini-switch', `setMiniMode(true);`, 14, 16);
    await frames('mini-push-detail', `document.querySelector('#miniList .mini-task').click();`, 14, 16);
    await frames('mini-push-back', `document.getElementById('miniBack').click();`, 14, 16);
    win.setMinimumSize(940, 560); win.setContentSize(1280, 820);
    await js(`await wait(300); setMiniMode(false); await wait(400); return 1;`);
    // 13) 模糊搜索输入时的重渲染（每键一次 renderAll）
    await frames('search-type', `const s=$('searchInput'); s.value='设'; s.dispatchEvent(new Event('input',{bubbles:true}));`, 8, 16);
    await js(`$('searchClear').click(); return 1;`);
    // 14) 迷你面板状态：上一步已切回大面板，这里必须先重新进入迷你模式再缩窗口，
    //     否则拍到的是「大面板被压进 380px」。拍摄前校验 body 确实带有 mini-mode。
    await js(`setMiniMode(true); await wait(500); return 1;`);
    await forceMini(380, 620);
    const miniState = await js(`return { mini: miniMode, cls: document.body.classList.contains('mini-mode'), shellHidden: $('appShell').classList.contains('hidden'), vw: innerWidth };`);
    results.miniStateCheck = miniState;
    await shot('m-01-mini-list');
    await js(`document.querySelector('#miniList .mini-task').click(); await wait(500); return 1;`); await shot('m-02-mini-detail');
    await js(`document.getElementById('miniBack').click(); await wait(400); $('miniViewMenu').click(); await wait(300); return 1;`); await shot('m-03-mini-view-menu');
    await js(`closeMenu(); const t=state.tasks.find(x=>x.steps&&x.steps.length); if(t){ miniListStepsOpen.add(t.id); renderMini(); } await wait(300); return 1;`); await shot('m-04-mini-steps');
    win.setMinimumSize(940, 560); win.setContentSize(1280, 820);
    await js(`setMiniMode(false); await wait(300); return 1;`);
    // 完成帧率统计所需的纯渲染耗时
    results.perf = await js(`
      const t0=performance.now(); for(let i=0;i<20;i++){ renderAll(); } const t1=performance.now();
      const t2=performance.now(); for(let i=0;i<20;i++){ renderTasks(); } const t3=performance.now();
      return { renderAll_ms_per_call: Math.round((t1-t0)/20*100)/100, renderTasks_ms_per_call: Math.round((t3-t2)/20*100)/100, domNodes: document.querySelectorAll('*').length };`);
  }

  finish();
}

function finish() {
  results.userData = tmpData;
  fs.writeFileSync(path.join(outDir, 'review-report.json'), JSON.stringify(results, null, 2));
  console.log('REVIEW_REPORT=' + JSON.stringify({ mode, shots: results.shots.length, anim: results.anim.length, metrics: !!results.metrics, perf: results.perf, error: results.error }));
  setTimeout(() => app.exit(0), 150);
}

app.whenReady().then(() => setTimeout(() => {
  run().catch((err) => { results.error = String(err && err.stack || err); finish(); });
}, 1200));
