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
    try {
      if (typeof lastSavedAt !== 'undefined') lastSavedAt = null;
      if (typeof saveStateVisible !== 'undefined') saveStateVisible = false;
      if (typeof saveStateTimer !== 'undefined' && saveStateTimer) { clearTimeout(saveStateTimer); saveStateTimer = null; }
      if (typeof selectedIds !== 'undefined') selectedIds = new Set();
      if (typeof multiSelectActive !== 'undefined') multiSelectActive = false;
      if (typeof lastClickedId !== 'undefined') lastClickedId = null;
      if (typeof lastListView !== 'undefined') lastListView = null;
      if (typeof parseDisabledKinds !== 'undefined') parseDisabledKinds = new Set();
      if (typeof searchUI !== 'undefined') searchUI = { listId: '', status: 'all', important: false };
      if (typeof searchQueryCache !== 'undefined') searchQueryCache = null;
      if (typeof undoStack !== 'undefined') undoStack = [];
      if (typeof cmdOpen !== 'undefined') cmdOpen = false;
      if (typeof cmdQuery !== 'undefined') cmdQuery = '';
      if (typeof cmdItems !== 'undefined') cmdItems = [];
      if (typeof cmdIndex !== 'undefined') cmdIndex = 0;
      if (typeof ctxSubParent !== 'undefined') ctxSubParent = null;
      if (typeof closeCommandPalette === 'function') closeCommandPalette();
      else if (typeof closeCmdPalette === 'function') closeCmdPalette();
      else if (typeof closePalette === 'function') closePalette();
      if (typeof backupList !== 'undefined') backupList = [];
      if (typeof backupListState !== 'undefined') backupListState = { loading: false, loaded: false, ok: false, dir: '', error: '' };
      if (typeof lastBackupAt !== 'undefined') lastBackupAt = null;
      if (typeof globalShortcutState !== 'undefined') globalShortcutState = { desired: '', ok: true, accelerator: '', registered: false, error: '', configured: false };
      if (typeof miniRemindCalOpen !== 'undefined') miniRemindCalOpen = false;
      if (typeof miniRemindView !== 'undefined') miniRemindView = null;
      if (typeof miniRemindDraft !== 'undefined') miniRemindDraft = { date: null, h: null, m: null };
      if (typeof toastRemaining !== 'undefined') toastRemaining = 0;
      if (typeof toastDeadline !== 'undefined') toastDeadline = 0;
      if (typeof toastPaused !== 'undefined') toastPaused = false;
    } catch (_) { /* 兼容旧版本字段 */ }
    document.body.classList.remove('mini-mode');

    const st = defaultState();
    st.tasks = [];
    if (Array.isArray(opts.tasks)) st.tasks = opts.tasks;
    if (Array.isArray(opts.lists)) st.lists = opts.lists;
    st.trash = Array.isArray(opts.trash) ? opts.trash : [];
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

  /* 构造带 dataTransfer 的拖放事件并派发。extra 可传 ctrlKey/shiftKey 等修饰键。 */
  drag(type, target, clientY, clientX, extra) {
    const init = Object.assign({
      bubbles: true, cancelable: true, view: window,
      clientX: clientX == null ? 20 : clientX,
      clientY: clientY == null ? 0 : clientY,
    }, extra || {});
    const ev = new MouseEvent(type, init);
    const dt = {
      effectAllowed: '', dropEffect: 'none', types: [], files: [],
      setData(t, v) { this.types.push(t); },
      getData() { return ''; },
    };
    Object.defineProperty(ev, 'dataTransfer', { value: dt });
    target.dispatchEvent(ev);
    return ev;
  },

  /* 派发键盘事件：默认在 document.activeElement（若在输入框内就是输入框）冒泡。 */
  key(key, opts) {
    const o = Object.assign({ key: key, bubbles: true, cancelable: true }, opts || {});
    const target = (opts && opts.target) || document.activeElement || document.body;
    const ev = new KeyboardEvent('keydown', o);
    target.dispatchEvent(ev);
    return ev;
  },

  keyOn(target, key, opts) {
    const o = Object.assign({ key: key, bubbles: true, cancelable: true }, opts || {});
    const ev = new KeyboardEvent('keydown', o);
    target.dispatchEvent(ev);
    return ev;
  },

  ctrlClick(el) {
    if (!el) return false;
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true, view: window }));
    return true;
  },

  /* 按可见 DOM 顺序找出当前打开任务的 id（含分组视图）。 */
  visibleTaskIds(selector) {
    return Array.from(document.querySelectorAll(selector || '#taskList > .task-item'))
      .filter((el) => !el.classList.contains('hidden') && el.offsetParent !== null)
      .map((el) => el.dataset.id);
  },

  /* 按按钮文字查找弹层/容器内的按钮或菜单项。 */
  findByText(root, selector, text) {
    const list = Array.from((root || document).querySelectorAll(selector));
    return list.find((el) => String(el.textContent || '').replace(/\s+/g, ' ').includes(text)) || null;
  },

  domTaskIds(selector) {
    return Array.from(document.querySelectorAll(selector || '#taskList > .task-item')).map((x) => x.dataset.id);
  },

};
