const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trinket', {
  onEvent: (callback) => ipcRenderer.on('trinket', (_e, event) => callback(event)),
  ready: () => ipcRenderer.invoke('ready'),
  say: (text) => ipcRenderer.send('say', text),
  dismiss: () => ipcRenderer.send('dismiss'),
  poke: () => ipcRenderer.send('poke'),
  capture: (on) => ipcRenderer.send('capture', on),
});
