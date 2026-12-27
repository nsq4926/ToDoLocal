'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Electron 32+ 通过 webUtils 获取拖入文件的真实路径；更早的版本由渲染层用 file.path 兜底。
let webUtils = null;
try { ({ webUtils } = require('electron')); } catch (_) { webUtils = null; }

contextBridge.exposeInMainWorld('todoAPI', {
  isElectron: true,
  load: () => ipcRenderer.invoke('data:load'),
  save: (data) => ipcRenderer.invoke('data:save', data),
  saveSync: (data) => ipcRenderer.sendSync('data:save-sync', data),
  exportData: (json) => ipcRenderer.invoke('data:export', json),
  importData: () => ipcRenderer.invoke('data:import'),
  exportExcel: (payload) => ipcRenderer.invoke('data:export-excel', payload),
  backupNow: (kind, data) => ipcRenderer.invoke('data:backup-now', kind, data),
  listBackups: () => ipcRenderer.invoke('data:list-backups'),
  readBackup: (name) => ipcRenderer.invoke('data:read-backup', name),
  openBackupsDir: () => ipcRenderer.invoke('data:open-backups-dir'),
  // 兼容旧调用 notify(title, body) 与新的对象调用 notify({ title, body, kind, taskId, ids })。
  notify: (payload, body) => ipcRenderer.invoke('notify', payload, body),
  onNotifyClick: (callback) => ipcRenderer.on('notify:click', (_event, payload) => callback(payload)),
  info: () => ipcRenderer.invoke('app:info'),
  getSystemTheme: () => ipcRenderer.invoke('app:get-system-theme'),
  onSystemTheme: (callback) => ipcRenderer.on('system-theme-changed', (_event, theme) => callback(theme)),
  win: (action) => ipcRenderer.send('win:action', action),
  winMode: (mode) => ipcRenderer.send('win:mode', mode),
  isMaximized: () => ipcRenderer.invoke('win:isMaximized'),
  setPin: (flag) => ipcRenderer.invoke('win:set-pin', flag),
  getWinConfig: () => ipcRenderer.invoke('win:get-config'),
  setWinConfig: (patch) => ipcRenderer.invoke('win:set-config', patch),
  log: (message) => ipcRenderer.send('app:log', String(message || '')),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  onMaximizedChange: (callback) => {
    ipcRenderer.on('win:maximized-changed', (_event, value) => callback(value));
  },
  onFlush: (callback) => ipcRenderer.on('app:flush', () => callback()),
  onTrayAction: (callback) => ipcRenderer.on('tray:toggle-mini', () => callback('toggle-mini')),
  onTrayTask: (callback) => ipcRenderer.on('tray:open-task', (_event, payload) => callback(payload)),
  onTrayToggleTask: (callback) => ipcRenderer.on('tray:toggle-task', (_event, payload) => callback(payload)),
  updateTray: (payload) => ipcRenderer.send('tray:update', payload),
  getAutoStart: () => ipcRenderer.invoke('settings:get-autostart'),
  setAutoStart: (enable) => ipcRenderer.invoke('settings:set-autostart', enable),
  onAutoStartChanged: (callback) => ipcRenderer.on('tray:autostart-changed', (_event, value) => callback(value)),
  getGlobalShortcut: () => ipcRenderer.invoke('settings:get-global-shortcut'),
  setGlobalShortcut: (accelerator) => ipcRenderer.invoke('settings:set-global-shortcut', accelerator),
  onShortcutFocusAdd: (callback) => ipcRenderer.on('shortcut:focus-add', () => callback()),
  pickWorkspace: (mode) => ipcRenderer.invoke('dialog:pick-workspace', mode),
  statPaths: (targets) => ipcRenderer.invoke('fs:stat-paths', targets),
  openPath: (target) => ipcRenderer.invoke('shell:open-path', target),
  pathForFile: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        const p = webUtils.getPathForFile(file);
        if (p) return p;
      }
    } catch (_) { /* 回退到 file.path */ }
    try { return (file && file.path) || ''; } catch (_) { return ''; }
  },
});
