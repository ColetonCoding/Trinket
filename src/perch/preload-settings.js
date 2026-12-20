const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settings', {
  get: () => ipcRenderer.invoke('settings:get'),
  save: (values) => ipcRenderer.invoke('settings:save', values),
  openStash: () => ipcRenderer.send('settings:stash'),
  openLogs: () => ipcRenderer.send('settings:logs'),
  test: (values) => ipcRenderer.invoke('settings:test', values),
  open: (what) => ipcRenderer.send('settings:open', what),
  copy: (address) => ipcRenderer.send('settings:copy', address),
  restore: (day) => ipcRenderer.invoke('settings:restore', day),
});
