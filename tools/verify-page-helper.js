'use strict';

/* 注入到渲染页面的测试辅助（由 tools/verify.js 通过 executeJavaScript 执行）。
   依赖 app.js 的全局函数与状态绑定，不修改应用源码。 */
window.__V = {
  wait(ms) { return new Promise((r) => setTimeout(r, ms)); },

  reset(opts) {
    opts = opts || {};
    try { closeMenu(); } catch (_) { /* 忽略 */ }
    try { closeAddOptions(); } catch (_) { /* 忽略 */ }
    try { closeSettings(); } catch (_) { /* 忽略 */ }
    try { closeModal(); } catch (_) { /* 忽略 */ }
    try { closeNeuMenu(); } catch (_) { /* 忽略 */ }
    try { closeListEditor(); } catch (_) { /* 忽略 */ }
    try { hideToast(); } catch (_) { /* 忽略 */ }
    clearTimeout(saveTimer); saveTimer = null;
    clearTimeout(searchTimer); searchTimer = null;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    clearTimeout(toastTimer); toastTimer = null;
    if (inlineEditCancel) { try { inlineEditCancel(); } catch (_) { /* 忽略 */ } }
    inlineEditCancel = null;
    const si = $('searchInput'); if (si) si.value = '';
    const sc = $('searchClear'); if (sc) sc.classList.add('hidden');
    searchText = '';
    selectedId = null; detailEditor = null; miniDetail = false;
    dueView = null; dueCalOpen = false; addOptsView = null; addOptsCalOpen = false;
    remindCalOpen = false; remindCalView = null;
    remindDraft = { taskId: null, date: null, h: null, m: null };
    addRemindCalOpen = false; addRemindView = null;
    addRemind = { date: null, h: null, m: null };
    miniView = null; miniCalOpen = false;
    miniAddOpts = emptyAddOpts(); addOpts = emptyAddOpts();
    resetAddOpts(); resetMiniAddOpts();
    expandedSteps = new Set();
    miniStepsCollapsed = new Set();
    miniListStepsOpen = new Set();
    miniCompletedOpen = false; completedOpen = false;
    listEditor = null;
    settingsTab = 'appearance';
    const nle = $('newListEditor'); if (nle) nle.classList.add('hidden');
    savePaused = false; saving = false; saveQueued = false; saveFailed = null;
    document.body.classList.remove('mini-mode');

    const st = defaultState();
    st.tasks = [];
    if (Array.isArray(opts.tasks)) st.tasks = opts.tasks;
    if (Array.isArray(opts.lists)) st.lists = opts.lists;
    if (opts.settings) st.settings = Object.assign(deepClone(DEFAULT_SETTINGS), opts.settings);
    state = st;
    view = opts.view || 'upcoming';
    miniMode = opts.miniMode === true || (opts.miniMode !== false && !!state.settings.miniMode);
    state.settings.miniMode = miniMode;
    applyTheme();
    syncCollapsed();
    applyMiniMode();
    animateListOnce = false;
    renderAll();
    renderSaveBanner();
    lastTrayJSON = '';
    try { pushTray(); } catch (_) { /* 忽略 */ }
    return true;
  },

  /* 在容器 rootSelector 内找到/切换到包含 dateStr 的月份并点击日期格。 */
  async pickCalendarDate(rootSelector, prefix, dateStr) {
    const daySel = rootSelector + ' [data-act="' + prefix + '-day"][data-date="' + dateStr + '"]';
    if (!document.querySelector(rootSelector + ' [data-act="' + prefix + '-day"]')) {
      const toggle = document.querySelector(rootSelector + ' [data-act="' + prefix + '-caltoggle"]')
        || document.querySelector(rootSelector + ' [data-act="' + prefix + '-caltoggle"]');
      if (toggle) { toggle.click(); await this.wait(50); }
    }
    for (let i = 0; i < 24 && !document.querySelector(daySel); i++) {
      const dir = dateStr < today() ? '-1' : '1';
      const navs = Array.from(document.querySelectorAll(rootSelector + ' [data-act="' + prefix + '-nav"]'));
      const btn = navs.find((b) => b.dataset.delta === dir) || navs[navs.length - 1];
      if (!btn) break;
      btn.click();
      await this.wait(40);
    }
    const cell = document.querySelector(daySel);
    if (!cell) return false;
    cell.click();
    await this.wait(80);
    return true;
  },

  /* 构造带 dataTransfer 的拖放事件并派发。 */
  drag(type, target, clientY, clientX) {
    const ev = new MouseEvent(type, {
      bubbles: true, cancelable: true, view: window,
      clientX: clientX == null ? 20 : clientX,
      clientY: clientY == null ? 0 : clientY,
    });
    const dt = {
      effectAllowed: '', dropEffect: 'none', types: [], files: [],
      setData(t, v) { this.types.push(t); },
      getData() { return ''; },
    };
    Object.defineProperty(ev, 'dataTransfer', { value: dt });
    target.dispatchEvent(ev);
    return ev;
  },

  domTaskIds(selector) {
    return Array.from(document.querySelectorAll(selector || '#taskList > .task-item')).map((x) => x.dataset.id);
  },

};
