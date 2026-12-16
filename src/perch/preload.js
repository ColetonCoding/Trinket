const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trinket', {
  onEvent: (callback) => ipcRenderer.on('trinket', (_e, event) => callback(event)),
  ready: () => ipcRenderer.invoke('ready'),
  people: () => ipcRenderer.invoke('people'),
  say: (text) => ipcRenderer.send('say', text),
  typing: () => ipcRenderer.send('typing'),
  dismiss: () => ipcRenderer.send('dismiss'),
  poke: () => ipcRenderer.send('poke'),
  capture: (on) => ipcRenderer.send('capture', on),
  carry: (on) => ipcRenderer.send('carry', on),
  flyPrepare: (kind, name) => ipcRenderer.invoke('fly:prepare', { kind, name }),
  flyGo: () => ipcRenderer.invoke('fly:go'),
  flyEnd: () => ipcRenderer.send('fly:end'),
  walkPlan: () => ipcRenderer.invoke('walk:plan'),
  walkTurn: () => ipcRenderer.invoke('walk:turn'),
  walkGo: () => ipcRenderer.invoke('walk:go'),
  walkStop: () => ipcRenderer.send('walk:stop'),
  compose: (on) => ipcRenderer.send('compose', on),
  sendNote: (to, text) => ipcRenderer.send('note', { to, text }),
  noteRead: (id) => ipcRenderer.send('noteRead', id),
});
