const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settings', {
  get: () => ipcRenderer.invoke('settings:get'),
  save: (values) => ipcRenderer.invoke('settings:save', values),
  openStash: () => ipcRenderer.send('settings:stash'),
  test: (values) => ipcRenderer.invoke('settings:test', values),
  restore: (day) => ipcRenderer.invoke('settings:restore', day),
});
