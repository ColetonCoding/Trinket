const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trinket', {
  onEvent: (callback) => ipcRenderer.on('trinket', (_e, event) => callback(event)),
  ready: () => ipcRenderer.invoke('ready'),
  people: () => ipcRenderer.invoke('people'),
  say: (text) => ipcRenderer.send('say', text),
  dismiss: () => ipcRenderer.send('dismiss'),
  poke: () => ipcRenderer.send('poke'),
  capture: (on) => ipcRenderer.send('capture', on),
  carry: (on) => ipcRenderer.send('carry', on),
  compose: (on) => ipcRenderer.send('compose', on),
  sendNote: (to, text) => ipcRenderer.send('note', { to, text }),
  noteRead: (id) => ipcRenderer.send('noteRead', id),
});
