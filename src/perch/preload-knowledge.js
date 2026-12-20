const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('knowledge', {
  list: () => ipcRenderer.invoke('know:list'),
  notes: (slug) => ipcRenderer.invoke('know:notes', slug),
  forget: (what) => ipcRenderer.invoke('know:forget', what),
  flock: () => ipcRenderer.invoke('know:flock'),
});
