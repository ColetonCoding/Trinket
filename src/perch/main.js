// The Perch: draws Trinket on the desktop and connects him to his brain.
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, safeStorage, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { Stash } = require('../brain/stash');
const { Brain } = require('../brain/brain');
const { createLlm } = require('../brain/llm');
const { watchFocus } = require('./focus');

const FAKE = process.env.TRINKET_FAKE === '1'; // development only: no Claude, pretend focus changes
const WIDTH = 400;
const HEIGHT = 440;

let overlay = null;
let settingsWindow = null;
let tray = null;
let brain = null;
let watcher = null;
let backTimer = null;

const configFile = () => path.join(app.getPath('userData'), 'config.json');
const nestDir = () => path.join(app.getPath('userData'), 'nest');

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(configFile(), 'utf8'));
  } catch {
    return {};
  }
}

function saveConfig(config) {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(config, null, 2));
}

function readKey(config) {
  if (!config.apiKey) return '';
  try {
    if (config.apiKey.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(config.apiKey.slice(4), 'base64'));
    return config.apiKey;
  } catch {
    return '';
  }
}

function storeKey(key) {
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(key).toString('base64');
  return key;
}

function makeLlm(config) {
  if (FAKE) {
    let n = 0;
    return {
      async say() { n += 1; return n === 1 ? 'Ooh, what is this shiny thing you have open? I have never seen it before!' : 'Caw! I will remember that.'; },
      async file() { return { subjects: [{ slug: 'escape-from-tarkov', name: 'Escape from Tarkov', summary: 'A game.', facts: ['It is a game about escaping.'], is_the_focused_program: true }] }; },
    };
  }
  const apiKey = readKey(config);
  return apiKey ? createLlm({ apiKey }) : null;
}

function send(type, data = {}) {
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send('trinket', { type, ...data });
}

function createOverlay() {
  const area = screen.getPrimaryDisplay().workArea;
  overlay = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    x: area.x + area.width - WIDTH - 8,
    y: area.y + area.height - HEIGHT,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true, { forward: true }); // clicks pass through except on Trinket himself
  overlay.loadFile(path.join(__dirname, 'index.html'));
  overlay.once('ready-to-show', () => overlay.showInactive());
}

function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) return settingsWindow.focus();
  settingsWindow = new BrowserWindow({
    width: 480,
    height: 640,
    title: 'Trinket settings',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '../../assets/icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload-settings.js') },
  });
  settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
}

function shoo(minutes) {
  brain.shoo(minutes);
  refreshTray();
}

function refreshTray() {
  if (!tray) return;
  const away = brain.awayUntil();
  clearTimeout(backTimer);
  if (away) backTimer = setTimeout(() => shoo(0), Math.max(1000, away - Date.now()));
  const until = away ? new Date(away).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  tray.setToolTip(away ? `Trinket is away until ${until}` : 'Trinket');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Talk to Trinket', enabled: !away, click: () => brain.poke() },
      away
        ? { label: `Call Trinket back (away until ${until})`, click: () => shoo(0) }
        : {
            label: 'Shoo Trinket away',
            submenu: [
              { label: 'For 30 minutes', click: () => shoo(30) },
              { label: 'For 1 hour', click: () => shoo(60) },
              { label: 'For 4 hours', click: () => shoo(240) },
            ],
          },
      { type: 'separator' },
      { label: "Open Trinket's stash", click: () => shell.openPath(path.join(nestDir(), 'stash')) },
      { label: 'Settings', click: openSettings },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ])
  );
}

function start() {
  const config = loadConfig();
  const stash = new Stash(nestDir());
  brain = new Brain({
    stash,
    llm: makeLlm(config),
    userName: config.userName || os.userInfo().username,
    ignore: config.ignore || [],
    options: FAKE ? { settleMs: 1500 } : {},
  });

  brain.on('thinking', () => send('thinking'));
  brain.on('speak', (d) => send('speak', d));
  brain.on('hide', () => send('hide'));
  brain.on('stashed', (d) => send('stashed', d));
  brain.on('away', (d) => send('away', { on: d.until > Date.now() }));
  brain.on('problem', (d) => console.error('Trinket problem:', d.why, d.error && d.error.message));

  ipcMain.on('say', (_e, text) => brain.userSaid(text));
  ipcMain.on('dismiss', () => brain.dismiss());
  ipcMain.on('poke', () => brain.poke());
  ipcMain.on('capture', (_e, on) => {
    if (overlay && !overlay.isDestroyed()) overlay.setIgnoreMouseEvents(!on, { forward: true });
  });
  ipcMain.handle('ready', () => ({ away: brain.awayUntil() > 0, hasKey: !!brain.llm }));

  ipcMain.handle('settings:get', () => {
    const c = loadConfig();
    return { userName: c.userName || os.userInfo().username, hasKey: !!readKey(c), ignore: (c.ignore || []).join('\n') };
  });
  ipcMain.handle('settings:save', (_e, values) => {
    const c = loadConfig();
    c.userName = String(values.userName || '').trim() || os.userInfo().username;
    c.ignore = String(values.ignore || '').split(/[\n,]/).map((s) => s.trim().replace(/\.exe$/i, '')).filter(Boolean);
    const key = String(values.apiKey || '').trim();
    if (key) c.apiKey = storeKey(key);
    saveConfig(c);
    brain.configure({ llm: makeLlm(c), userName: c.userName, ignore: c.ignore });
    return { ok: true, hasKey: !!readKey(c) };
  });
  ipcMain.on('settings:stash', () => shell.openPath(path.join(nestDir(), 'stash')));

  createOverlay();

  const icon = nativeImage.createFromPath(path.join(__dirname, '../../assets/icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.on('click', () => brain.poke());
  refreshTray();

  watcher = watchFocus({
    dir: app.getPath('userData'),
    onFocus: (focus) => brain.focusChanged(focus),
    onError: (e) => console.error('focus watcher:', e.message),
  });

  if (FAKE) setTimeout(() => brain.focusChanged({ exe: 'EscapeFromTarkov', title: 'EscapeFromTarkov', desc: '' }), 1000);
  if (!brain.llm) openSettings();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => brain && brain.poke());
  app.whenReady().then(start);
  app.on('window-all-closed', () => {}); // he lives in the tray; closing Settings must not quit him
  app.on('before-quit', () => watcher && watcher.stop());
}
