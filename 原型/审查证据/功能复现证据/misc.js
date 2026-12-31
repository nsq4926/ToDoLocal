'use strict';
const fs = require('fs');
const { app, BrowserWindow, dialog } = require('electron');
const tmp = '/tmp/todolocal-audit/ud-misc'; fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
app.setPath('userData', tmp);
dialog.showSaveDialog = async () => ({ canceled: true }); dialog.showOpenDialog = async () => ({ canceled: true });
require('/home/sanqiu/AgentWork/ToDoList/src/main.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
process.on('uncaughtException', (e) => { console.log('ERRM ' + (e && e.stack || e)); });
process.on('unhandledRejection', (e) => { console.log('ERRM-REJ ' + (e && e.stack || e)); });
app.whenReady().then(() => setTimeout(async () => { try {
  const win = BrowserWindow.getAllWindows()[0]; const wc = win.webContents;
  wc.on('console-message', (...a) => console.log('RC ' + a.map(x => (x && x.message) || String(x)).join(' ').slice(0, 200)));
  if (wc.isLoading()) await new Promise((r) => wc.once('did-finish-load', r));
  await wait(1500);
  const r = await wc.executeJavaScript(`(async () => {
    const out = {};
    out.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    // dueStamp 对“无时间”的任务按 23:59；核对有/无时间两种解析
    const __d = shiftDate(1);
    out.dueStamp = { withTime: new Date(__d + 'T09:00:00').toString().slice(0, 24), noTime: new Date(__d + 'T23:59:00').toString().slice(0, 24) };
    // Excel 超链接：空格 / # / 中文 / 盘符 / UNC
    const BS = String.fromCharCode(92);
    out.fileUrl = { space: fileUrl('C:' + BS + 'My Docs' + BS + 'a b.docx'), hash: fileUrl('C:' + BS + 'dir' + BS + 'a#b.txt'), cn: fileUrl('D:' + BS + '项目' + BS + '文档 v2' + BS + '方案.docx'), unc: fileUrl(BS + BS + 'server' + BS + 'share' + BS + 'x.xlsx') };
    // Excel 截止日期列是否带时间；提醒时间/完成时间是否有列
    const __t = mkTask('E', { dueDate: __d, dueTime: '21:15', remindAt: new Date().toISOString(), completed: true, completedAt: Date.now() });
    state.tasks = [__t]; const __p = buildExcelPayload(); const __row = __p.rows[0];
    out.excel = { headers: __p.headers.map(h => h.title), dueCell: __row[5].v, remindColumn: __p.headers.some(h => /提醒/.test(h.title)), completedAtColumn: __p.headers.some(h => /完成(时间|日期)/.test(h.title)) };
    // 迷你面板在“今日完成”视图
    state = defaultState(); view = 'todaydone'; renderAll();
    out.todaydone = { bigCards: document.querySelectorAll('#taskList > .task-item').length, emptyHidden: $('emptyState').classList.contains('hidden'), emptyText: $('emptyState').textContent.trim() };
    // 步骤拖出后原任务只剩 0 步骤；拖出继承 repeat
    return out;
  })()`, true);
  console.log('MISC ' + JSON.stringify(r));
  await wait(300);
  // 残留 tmp：写入中断后 .tmp 是否被清理 / 阻塞后续
  const dir = tmp + '/data'; fs.writeFileSync(dir + '/data.json.tmp', 'garbage', 'utf8');
  const r2 = await wc.executeJavaScript(`(async () => { state.tasks[0].title = 'x'; persist(); await new Promise(r => setTimeout(r, 400)); const t = state.tasks[0].title; return { saved: t }; })()`, true);
  await new Promise((res) => setTimeout(res, 300));
  console.log('TMP ' + JSON.stringify({ afterSave: r2, tmpExists: fs.existsSync(dir + '/data.json.tmp'), files: fs.readdirSync(dir) }));
  setTimeout(() => app.exit(0), 100);
  } catch (e) { console.log('ERRM-TRY ' + (e && e.stack || e)); app.exit(1); }
}, 1000));
