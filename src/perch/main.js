// The Perch: draws Trinket on the desktop of this computer.
//
// Where his brain runs depends on the "mode" chosen in Settings:
//   solo   his nest is on this computer and nobody else connects (the default)
//   nest   his nest is on this computer and other computers connect to it
//   perch  his nest is on another computer; this one only shows him when he visits
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, safeStorage, nativeImage, powerMonitor, clipboard } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { Stash } = require('../brain/stash');
const { Brain } = require('../brain/brain');
const { Nest } = require('../nest/nest');
const { serveNest, DEFAULT_PORT, MAX_SAY, MAX_NOTE } = require('../nest/server');
const { createLog } = require('../nest/chatlog');
const { connectToNest, testNest } = require('./remote');
const { backupIfDue, listBackups, restoreBackup } = require('../nest/backup');
const { watchDesktop } = require('./focus');

const FAKE = process.env.TRINKET_FAKE === '1'; // development only: no Claude, pretend focus changes
// Development only: keep a test run's settings and memory in a folder of its own.
if (FAKE && process.env.TRINKET_FAKE_HOME) app.setPath('userData', process.env.TRINKET_FAKE_HOME);
const WIDTH = 400;
const HEIGHT = 440;

let overlay = null;
let settingsWindow = null;
let knowledgeWindow = null;
let tray = null;
let watcher = null;
let taskbar = null; // { left, top, right, bottom }: where the Windows taskbar is right now
let brain = null; // only in solo and nest mode
let nest = null;
let server = null;
let link = null; // how this computer talks to the nest, wherever it is
let ignore = new Set();
let log = null; // the chat log on the nest; a connection log on the other computers
const status = { here: false, at: null, shooUntil: 0, people: [], link: 'connected', serverError: '', like: null, fascination: '' };

// Where the crow stands inside his window. The window is bigger than he is, to leave
// room for his speech bubble; normally he is at its bottom-right, or bottom-left when
// "flipped" because he has been put down near the left edge of the screen.
const CROW_X = 313; // centre of the crow from the window's left edge (87 when flipped)
const CROW_FLIPPED_X = WIDTH - CROW_X;
const FEET = 4; // while he rides the pointer, its tip is this far above the bottom of his feet
let spot = null; // { x, y, flip }: where he was last put down, or null for his usual corner
let carrying = null; // the timer that makes him follow the mouse
let flight = null; // a flight across the screen that is planned or under way
let walk = null; // a stroll along the bottom of the screen that is planned or under way

const configFile = () => path.join(app.getPath('userData'), 'config.json');
const nestDir = () => path.join(app.getPath('userData'), 'nest');
const backupsDir = () => path.join(app.getPath('userData'), 'backups');
// The nest keeps his chat log next to his stash; the other computers a connection log.
const logsDir = (mode) => (mode === 'perch' ? path.join(app.getPath('userData'), 'logs') : path.join(nestDir(), 'logs'));

function loadConfig() {
  let c = {};
  try {
    c = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
  } catch {
    /* first run */
  }
  if (!['solo', 'nest', 'perch'].includes(c.mode)) c.mode = 'solo';
  if (!c.deviceId) {
    c.deviceId = crypto.randomUUID();
    saveConfig(c);
  }
  return c;
}

function saveConfig(config) {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(config, null, 2));
}

function unseal(value) {
  if (!value) return '';
  try {
    if (value.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'));
    return value;
  } catch {
    return '';
  }
}

function seal(value) {
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(value).toString('base64');
  return value;
}

const limitOf = (config) => (Number.isFinite(config.dailyLimit) ? config.dailyLimit : 300); // replies a day
const talkOf = (config) => (['quiet', 'normal', 'chatty'].includes(config.talkative) ? config.talkative : 'normal');
const userNameOf = (config) => config.userName || os.userInfo().username;

function makeLlm(config) {
  if (FAKE) {
    let n = 0;
    return {
      async say({ messages, noteTo = [], remindFor = [] }) {
        const asked = /^tell (\w+) (.+)$/i.exec(String(messages[messages.length - 1].content).split('says: ').pop());
        if (asked && noteTo.includes(asked[1])) return { text: `Off to ${asked[1]} I go!`, note: { to: asked[1], text: asked[2], asked: true } };
        const said = String(messages[messages.length - 1].content).split('says: ').pop();
        if (/^remind me/i.test(said)) { const d = new Date(Date.now() + 4000); const p2 = (x) => String(x).padStart(2, '0'); return { text: '[delighted] I will!', reminder: { to: remindFor[0], text: said.replace(/^remind me (to )?/i, ''), at: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}` } }; }
        if (/^here, have (.+)$/i.test(said)) return { text: null, gift: { name: /^here, have (.+)$/i.exec(said)[1] } };
        if (/^boo/i.test(said)) return '[startled] Caw! Do not do that.';
        if (/^\[Write \d+ musings/.test(said)) return '[interested] The wind smells of rain today.\n[delighted] My bottle cap is the shiniest thing on this desk.\n[suspicious] Something in here keeps beeping.\nWhat is that?\n[interested] Clouds are just slow birds.';
        n += 1;
        return n % 2 === 1 ? 'Ooh, what is this you have open? I have never seen it before!' : 'Huh! I did not know that.'; },
      async idea() { return { topic: 'the bottle cap', angle: 'Ask where bottle caps come from.', subject_slug: '' }; },
      async file() { return { subjects: [{ slug: 'escape-from-tarkov', name: 'Escape from Tarkov', summary: 'A game.', facts: ['It is a game about escaping.'], is_the_focused_program: true }] }; },
    };
  }
  const apiKey = unseal(config.apiKey);
  // Loaded only where he thinks (the nest), and only once there is a key: it is the
  // heaviest thing in the app, and the other computers never need it.
  return apiKey ? require('../brain/llm').createLlm({ apiKey }) : null;
}

function localAddresses() {
  const list = [];
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const a of addresses || []) if (a.family === 'IPv4' && !a.internal) list.push(a.address);
  }
  return list;
}

// ---- the window he is drawn in ------------------------------------------------------

function send(event) {
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send('trinket', event);
}

// Where he was last put down; otherwise the bottom-right corner of the main screen,
// standing on top of the taskbar.
// The y of the "floor" he stands on, on this display: the top of the taskbar. Windows only
// tells apps about a taskbar that is always shown; one set to hide itself slides up over
// the bottom of the screen, so its own position is checked as well and he rides up and
// down with it. (That position is only known for the main display.)
function floorOf(display) {
  const area = display.workArea;
  let floor = area.y + area.height;
  const b = display.bounds;
  if (taskbar && display.id === screen.getPrimaryDisplay().id) {
    const alongBottom = taskbar.right - taskbar.left > (taskbar.bottom - taskbar.top) * 2 && taskbar.top > b.y + b.height / 2;
    // Never trust it further than a very tall taskbar's worth.
    if (alongBottom) floor = Math.min(floor, Math.max(taskbar.top, b.y + b.height - 240));
  }
  return floor;
}

const NEAR_FLOOR = 90; // put down this close to the bottom, he counts as standing on the floor

function homeBounds() {
  let flip = false;
  let x;
  let y;
  const display = spot && screen.getAllDisplays().find((d) => {
    const a = d.workArea;
    return spot.x >= a.x - 1 && spot.y >= a.y - 1 && spot.x + WIDTH <= a.x + a.width + 1 && spot.y + HEIGHT <= a.y + a.height + 1;
  });
  if (display) {
    ({ x, y, flip } = spot);
    const floor = floorOf(display) - HEIGHT;
    const onFloor = y >= display.workArea.y + display.workArea.height - HEIGHT - NEAR_FLOOR;
    y = onFloor ? floor : Math.min(y, floor); // on the floor he follows it; perched higher he only makes way
  } else {
    const primary = screen.getPrimaryDisplay();
    x = primary.workArea.x + primary.workArea.width - WIDTH - 8;
    y = floorOf(primary) - HEIGHT;
  }
  return { x, y, flip: !!flip };
}

function place() {
  if (!overlay || overlay.isDestroyed() || carrying || flight || walk) return;
  const home = homeBounds();
  overlay.setBounds({ x: home.x, y: home.y, width: WIDTH, height: HEIGHT });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  send({ type: 'flip', on: home.flip });
}

// Keeps him on the taskbar as it slides. Some versions of Windows report the slide step by
// step, and he simply goes where it is. Others report one big jump while the taskbar is
// still gliding on screen; then he glides too, over about the same time.
const GLIDE_MS = 200;
let glide = null;

function followFloor() {
  if (!overlay || overlay.isDestroyed() || carrying || flight || walk) return;
  const now = overlay.getBounds();
  const home = homeBounds();
  if (glide) return; // already gliding; it aims at wherever the floor is each step
  if (Math.abs(home.y - now.y) <= 20 && home.x === now.x) {
    overlay.setBounds({ x: home.x, y: home.y, width: WIDTH, height: HEIGHT });
    return;
  }
  const from = now.y;
  const start = Date.now();
  glide = setInterval(() => {
    if (!overlay || overlay.isDestroyed() || carrying || flight || walk) return stopGlide();
    const t = Math.min(1, (Date.now() - start) / GLIDE_MS);
    const target = homeBounds();
    const eased = 1 - (1 - t) * (1 - t) * (1 - t);
    overlay.setBounds({ x: target.x, y: Math.round(from + (target.y - from) * eased), width: WIDTH, height: HEIGHT });
    if (t >= 1) stopGlide();
  }, 8);
}

function stopGlide() {
  clearInterval(glide);
  glide = null;
}

// ---- strolling along the bottom of the screen ----
// Now and then he walks to a new spot. Only when he is standing on the "floor" (just above
// the taskbar): if he was put down somewhere higher, he stays on his perch.
const WALK_SPEED = 112; // pixels a second, matched to the stride of his walk frames

// Where he stands is what matters, not where his window is: his window reaches further to
// one side (where his bubble goes) than the other. Near the left edge the bubble has to be
// on his right, near the right edge on his left, so he may need to turn the window around.
const crowOffset = (flip) => (flip ? CROW_FLIPPED_X : CROW_X);
const EDGE = CROW_FLIPPED_X; // how close his middle may come to either edge

function planWalk() {
  if (!overlay || overlay.isDestroyed() || carrying || flight || walk) return null;
  const home = homeBounds();
  const display = screen.getDisplayMatching({ x: home.x, y: home.y, width: WIDTH, height: HEIGHT });
  const area = display.workArea;
  const floorNow = () => floorOf(display) - HEIGHT;
  const floor = floorNow();
  if (Math.abs(home.y - floor) > 2) return null;
  const min = area.x + EDGE;
  const max = area.x + area.width - EDGE;
  if (max - min < 300) return null;
  const from = home.x + crowOffset(home.flip);
  let to = from;
  for (let tries = 0; tries < 8 && Math.abs(to - from) < 150; tries++) {
    const step = (150 + Math.random() * 450) * (Math.random() < 0.5 ? -1 : 1);
    to = Math.round(Math.max(min, Math.min(max, from + step)));
  }
  if (Math.abs(to - from) < 150) return null;
  walk = { area, floorNow, from, to, crow: from, y: floor, flip: fits(to, home.flip, area), ms: (Math.abs(to - from) / WALK_SPEED) * 1000, timer: null, done: null };
  return { right: to > from, turn: walk.flip !== home.flip, flip: walk.flip };
}

// Which way round his window must be for it (and so his bubble) to be on screen when he
// stands at this spot. Keeps the way it is when either would do.
function fits(crow, flip, area) {
  if (crow - CROW_X < area.x) return true;
  if (crow + CROW_X > area.x + area.width) return false;
  return flip;
}

// Turns his window around for the walk ahead, without moving him.
function turnForWalk() {
  const w = walk;
  if (!w || overlay.isDestroyed()) return;
  overlay.setBounds({ x: w.crow - crowOffset(w.flip), y: w.y, width: WIDTH, height: HEIGHT });
}

function goWalk() {
  return new Promise((resolve) => {
    const w = walk;
    if (!w || w.timer) return resolve();
    w.done = resolve;
    w.moved = true;
    const start = Date.now();
    w.timer = setInterval(() => {
      const t = Math.min(1, (Date.now() - start) / w.ms);
      w.crow = Math.round(w.from + (w.to - w.from) * t);
      w.y = w.floorNow(); // the taskbar may slide up or down under him as he goes
      if (!overlay.isDestroyed()) overlay.setBounds({ x: w.crow - crowOffset(w.flip), y: w.y, width: WIDTH, height: HEIGHT });
      if (t >= 1) stopWalk();
    }, 16);
  });
}

// Ends a stroll wherever he has got to, and remembers that as his spot.
function stopWalk() {
  const w = walk;
  if (!w) return;
  walk = null;
  clearInterval(w.timer);
  if (w.moved) {
    // Stopped part-way, his window may hang off the screen: turn it whichever way fits here.
    const flip = fits(w.crow, w.flip, w.area);
    spot = { x: w.crow - crowOffset(flip), y: w.y, flip };
    const config = loadConfig();
    config.spot = spot;
    saveConfig(config);
  }
  place();
  if (w.done) w.done();
}

// ---- flying across the screen ----
// His window is moved along an arc between his spot and a point just off the screen.
// Each other person has a fixed side, so he always leaves toward (and returns from)
// the same direction for them.
function planFlight(kind, name) {
  stopWalk();
  const home = homeBounds();
  const here = screen.getDisplayMatching({ x: home.x, y: home.y, width: WIDTH, height: HEIGHT }).bounds;
  const all = screen.getAllDisplays().map((d) => d.bounds);
  const leftEdge = Math.min(...all.map((b) => b.x));
  const rightEdge = Math.max(...all.map((b) => b.x + b.width));
  let far;
  if (name) {
    const sum = [...String(name)].reduce((n, ch) => n + ch.codePointAt(0), 0);
    const right = sum % 2 === 1;
    far = { x: right ? rightEdge + 20 : leftEdge - WIDTH - 20, y: here.y + Math.round(here.height * 0.3) - HEIGHT };
  } else {
    // To or from his nest: straight up and away.
    far = { x: home.x + (home.flip ? -260 : 260), y: here.y - HEIGHT - 20 };
  }
  const from = kind === 'out' ? home : far;
  const to = kind === 'out' ? far : home;
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  flight = {
    kind,
    from,
    to,
    lift: { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 170 }, // the top of the arc
    ms: Math.max(1200, Math.min(2200, distance / 1.1)),
    timer: null,
  };
  if (kind === 'in') overlay.setBounds({ x: far.x, y: far.y, width: WIDTH, height: HEIGHT });
  return { right: to.x > from.x };
}

function fly() {
  return new Promise((resolve) => {
    const f = flight;
    if (!f || !overlay || overlay.isDestroyed()) return resolve();
    const start = Date.now();
    f.timer = setInterval(() => {
      const t = Math.min(1, (Date.now() - start) / f.ms);
      const e = f.kind === 'out' ? t * t : 1 - (1 - t) * (1 - t); // speed up leaving, slow down landing
      const x = (1 - e) * (1 - e) * f.from.x + 2 * (1 - e) * e * f.lift.x + e * e * f.to.x;
      const y = (1 - e) * (1 - e) * f.from.y + 2 * (1 - e) * e * f.lift.y + e * e * f.to.y;
      if (!overlay.isDestroyed()) overlay.setBounds({ x: Math.round(x), y: Math.round(y), width: WIDTH, height: HEIGHT });
      if (t < 1) return;
      clearInterval(f.timer);
      if (f.kind === 'in') endFlight();
      else setTimeout(() => flight === f && endFlight(), 800); // in case the page never reports back
      resolve();
    }, 16);
  });
}

function endFlight() {
  if (flight) clearInterval(flight.timer);
  flight = null;
  place();
}


// He hops onto the mouse pointer and rides it until he is put down with a click.
function carry(on) {
  if (!overlay || overlay.isDestroyed()) return;
  if (on) {
    if (carrying || flight) return;
    stopWalk();
    const flipped = !!(spot && spot.flip);
    carrying = setInterval(() => {
      const p = screen.getCursorScreenPoint();
      overlay.setBounds({ x: p.x - (flipped ? CROW_FLIPPED_X : CROW_X), y: p.y - HEIGHT + FEET, width: WIDTH, height: HEIGHT });
    }, 16);
    return;
  }
  if (!carrying) return;
  clearInterval(carrying);
  carrying = null;
  // Put him down where the pointer is, shifting just enough to keep his bubble on screen.
  const p = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(p);
  const area = display.workArea;
  const flip = p.x - CROW_X < area.x; // too close to the left edge: he turns around
  let x = p.x - (flip ? CROW_FLIPPED_X : CROW_X);
  x = Math.max(area.x, Math.min(area.x + area.width - WIDTH, x));
  const y = Math.max(area.y, Math.min(floorOf(display) - HEIGHT, p.y - HEIGHT + FEET));
  spot = { x, y, flip };
  const config = loadConfig();
  config.spot = spot;
  saveConfig(config);
  place();
}

function backToCorner() {
  stopWalk();
  spot = null;
  const config = loadConfig();
  delete config.spot;
  saveConfig(config);
  place();
}

function createOverlay() {
  overlay = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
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
  overlay.setIgnoreMouseEvents(true, { forward: true }); // clicks pass through except on Trinket himself
  overlay.loadFile(path.join(__dirname, 'index.html'));
  overlay.once('ready-to-show', () => {
    place();
    overlay.showInactive();
  });
  // The taskbar can move, resize or hide, and screens come and go: keep him standing on it.
  for (const event of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(event, place);
  setInterval(place, 15000);
}

function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) return settingsWindow.focus();
  settingsWindow = new BrowserWindow({
    width: 500,
    height: 860,
    title: 'Trinket settings',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '../../assets/icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload-settings.js') },
  });
  settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
}

function openKnowledge() {
  if (knowledgeWindow && !knowledgeWindow.isDestroyed()) return knowledgeWindow.focus();
  knowledgeWindow = new BrowserWindow({
    width: 780,
    height: 600,
    minWidth: 560,
    minHeight: 380,
    title: 'What Trinket knows',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '../../assets/icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload-knowledge.js') },
  });
  knowledgeWindow.loadFile(path.join(__dirname, 'knowledge.html'));
}

// ---- the icon near the clock --------------------------------------------------------

function refreshTray() {
  if (!tray) return;
  const config = loadConfig();
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const offline = config.mode === 'perch' && status.link !== 'connected';
  const problems = { lost: 'Cannot reach the nest', denied: 'The nest did not accept the flock password', locked: 'Too many wrong passwords. The nest will listen again in 10 minutes', unset: 'No nest address set' };

  let tip = 'Trinket';
  if (offline) tip = `Trinket: ${problems[status.link] || 'not connected'}`;
  else if (status.here) tip = 'Trinket is here';
  else if (status.shooUntil) tip = `Trinket is staying away until ${clock(status.shooUntil)}`;
  else if (status.at) tip = `Trinket is visiting ${status.at}`;
  else tip = 'Trinket is at his nest';
  if (!offline && status.like !== null) tip += `\nHe likes you: ${status.like}`;
  tray.setToolTip(tip);

  const items = [];
  if (offline) {
    items.push({ label: problems[status.link] || 'Not connected', enabled: false });
  } else if (status.here) {
    items.push({ label: 'Talk to Trinket', click: () => link.poke() });
    if (status.people.length) items.push({ label: 'Send a note with Trinket', click: () => send({ type: 'compose' }) });
    items.push({ label: 'Go for a walk', click: () => send({ type: 'walk' }) });
  } else {
    items.push({ label: status.at ? `Call Trinket over (he is visiting ${status.at})` : 'Call Trinket over', click: () => link.poke() });
  }
  if (!offline) {
    if (status.shooUntil) items.push({ label: `Let Trinket come back (away until ${clock(status.shooUntil)})`, click: () => link.shoo(0) });
    else {
      items.push({
        label: 'Keep Trinket away from this computer',
        submenu: [
          { label: 'For 30 minutes', click: () => link.shoo(30) },
          { label: 'For 1 hour', click: () => link.shoo(60) },
          { label: 'For 4 hours', click: () => link.shoo(240) },
        ],
      });
    }
  }
  if (spot) items.push({ label: 'Put Trinket back in his corner', click: backToCorner });
  if (!offline && (status.fascination || status.like !== null)) {
    items.push({ type: 'separator' });
    if (status.fascination) items.push({ label: `Today he is fascinated by ${status.fascination}`, enabled: false });
    if (status.like !== null) items.push({ label: `He likes you: ${status.like} of 100`, enabled: false });
  }
  items.push({ type: 'separator' });
  if (!offline) items.push({ label: 'What Trinket knows', click: openKnowledge });
  items.push({ label: 'Settings', click: openSettings });
  items.push({ type: 'separator' });
  items.push({ label: `Trinket version ${app.getVersion()}`, enabled: false });
  items.push({ label: 'Quit', click: () => app.quit() });
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

// Everything the nest tells this computer arrives here.
function onNestEvent(event) {
  if (event.type === 'where') {
    status.here = !!event.here;
    status.at = event.at || null;
    status.shooUntil = event.shooUntil || 0;
    status.people = Array.isArray(event.people) ? event.people : [];
    status.like = Number.isFinite(event.like) ? event.like : null;
    status.fascination = typeof event.fascination === 'string' ? event.fascination : '';
    refreshTray();
    send({ type: 'people' }); // the note button appears once there is someone to write to
    send({ type: 'like', value: status.like });
  } else if (event.type === 'link') {
    const words = { connected: 'connected to the nest', lost: 'cannot reach the nest', denied: 'the nest refused the flock password', locked: 'the nest has locked this computer out for a while (too many wrong passwords)', unset: 'no nest address set' };
    if (log && event.state !== status.link) log.write(words[event.state] || event.state);
    status.link = event.state;
    refreshTray();
  } else {
    send(event);
  }
}

// ---- starting up --------------------------------------------------------------------

function connect(config) {
  const me = { id: config.deviceId, name: userNameOf(config) };
  if (config.mode === 'perch') {
    link = connectToNest({ address: config.nestAddress, password: unseal(config.flockPassword), ...me, onEvent: onNestEvent });
    return;
  }
  const stash = new Stash(nestDir());
  const fakeTimes = FAKE ? { settleMs: 1500, askIdleMs: Number(process.env.TRINKET_FAKE_IDLE) || 90000, quietAfterChatMs: 3000, quietAfterTypingMs: 3000 } : {};
  brain = new Brain({ stash, llm: makeLlm(config), options: { dailyLimit: limitOf(config), talkative: talkOf(config), ...fakeTimes } });
  brain.on('problem', (d) => console.error('Trinket problem:', d.why, d.error && d.error.message));
  nest = new Nest({ brain, stash, options: FAKE && process.env.TRINKET_FAKE_TICK ? { tickMs: Number(process.env.TRINKET_FAKE_TICK) } : {} });
  if (FAKE && process.env.TRINKET_FAKE_TALK) {
    // Development only: musings and his own conversations every few seconds.
    const [musing, initiate] = process.env.TRINKET_FAKE_TALK.split(',').map(Number);
    brain.nextMusingAt = Date.now() + musing * 1000;
    brain.nextInitiateAt = Date.now() + initiate * 1000;
  }
  nest.on('log', (entry) => log.write(entry.line, entry.key ? { key: entry.key } : undefined));
  if (config.mode === 'nest') {
    server = serveNest({
      nest,
      password: unseal(config.flockPassword),
      port: DEFAULT_PORT,
      onLog: (line, key) => log.write(line, key ? { key } : undefined),
      onError: (e) => {
        status.serverError = e.code === 'EADDRINUSE' ? 'Another program is already using his network port.' : e.message;
        console.error('nest server:', e.message);
        log.write(`the nest could not listen for other computers: ${status.serverError}`);
      },
    });
  }
  link = nest.join({ ...me, send: onNestEvent });

  // A dated copy of his memory, once a day; chat logs older than 30 days go at the same time.
  const backup = () => {
    try {
      backupIfDue(nestDir(), backupsDir());
    } catch (e) {
      console.error('backup:', e.message);
    }
    log.prune();
  };
  backup();
  setInterval(backup, 60 * 60 * 1000);
}

function start() {
  const config = loadConfig();
  ignore = new Set((config.ignore || []).map((s) => s.toLowerCase()));
  spot = config.spot && Number.isFinite(config.spot.x) && Number.isFinite(config.spot.y) ? config.spot : null;
  log = createLog(logsDir(config.mode));
  log.write(`Trinket ${app.getVersion()} started (${config.mode === 'perch' ? 'his nest is on another computer' : config.mode === 'nest' ? 'this computer is his nest' : 'only this computer'})`);
  if (config.mode === 'perch') {
    log.prune();
    setInterval(() => log.prune(), 60 * 60 * 1000);
  }
  // Applied on every start, not only when Settings is saved: an update or a reinstall then
  // never leaves the choice undone.
  if (app.isPackaged) {
    try {
      app.setLoginItemSettings({ openAtLogin: config.autoStart !== false });
    } catch (e) {
      console.error('start with Windows:', e.message);
    }
  }

  ipcMain.on('say', (_e, text) => link.say(String(text).slice(0, MAX_SAY)));
  ipcMain.on('typing', () => link.typing());
  ipcMain.on('dismiss', () => link.dismiss());
  ipcMain.on('poke', () => link.poke());
  ipcMain.on('capture', (_e, on) => {
    if (overlay && !overlay.isDestroyed()) overlay.setIgnoreMouseEvents(!on, { forward: true });
  });
  ipcMain.on('carry', (_e, on) => {
    carry(!!on);
    if (link.carried) link.carried(!!on);
  });
  ipcMain.handle('fly:prepare', (_e, plan) => planFlight(plan && plan.kind === 'in' ? 'in' : 'out', plan && plan.name));
  ipcMain.handle('fly:go', () => fly());
  ipcMain.on('fly:end', endFlight);
  ipcMain.handle('walk:plan', () => planWalk());
  ipcMain.handle('walk:turn', () => turnForWalk());
  ipcMain.handle('walk:go', () => goWalk());
  ipcMain.on('walk:stop', stopWalk);
  ipcMain.on('compose', (_e, on) => link.compose(!!on));
  ipcMain.on('note', (_e, note) => link.note({ to: String(note.to), text: String(note.text).slice(0, MAX_NOTE) }));
  ipcMain.on('noteRead', (_e, id) => link.noteRead(String(id)));
  ipcMain.handle('people', () => status.people);
  ipcMain.handle('know:list', () => link.knowledge());
  ipcMain.handle('know:notes', (_e, slug) => link.notesOn(String(slug)));
  ipcMain.handle('know:flock', () => ({
    fascination: status.fascination,
    me: { name: userNameOf(loadConfig()), like: status.like },
    people: status.people.map((p) => ({ name: p.name, like: Number.isFinite(p.like) ? p.like : null })),
  }));
  ipcMain.handle('know:forget', (_e, what) => link.forget({ slug: String(what.slug), day: what.day, fact: what.fact }));
  ipcMain.handle('ready', () => ({ away: !status.here, flip: !!(spot && spot.flip) }));

  ipcMain.handle('settings:get', () => {
    const c = loadConfig();
    return {
      mode: c.mode,
      userName: userNameOf(c),
      hasKey: !!unseal(c.apiKey),
      hasPassword: !!unseal(c.flockPassword),
      nestAddress: c.nestAddress || '',
      ignore: (c.ignore || []).join('\n'),
      dailyLimit: limitOf(c),
      talkative: talkOf(c),
      autoStart: c.autoStart !== false,
      addresses: localAddresses(),
      port: DEFAULT_PORT,
      serverError: status.serverError,
      backups: nest ? listBackups(backupsDir()) : [],
    };
  });
  ipcMain.handle('settings:save', (_e, values) => {
    const c = loadConfig();
    const before = JSON.stringify([c.mode, c.nestAddress || '', c.flockPassword]);
    c.mode = ['solo', 'nest', 'perch'].includes(values.mode) ? values.mode : 'solo';
    c.userName = String(values.userName || '').trim().slice(0, 40) || os.userInfo().username;
    c.ignore = String(values.ignore || '').split(/[\n,]/).map((s) => s.trim().replace(/\.exe$/i, '')).filter(Boolean);
    c.nestAddress = String(values.nestAddress || '').trim().slice(0, 200);
    c.autoStart = !!values.autoStart;
    if (['quiet', 'normal', 'chatty'].includes(values.talkative)) c.talkative = values.talkative;
    if (values.dailyLimit !== undefined && values.dailyLimit !== '') c.dailyLimit = Math.max(0, Math.min(100000, Math.round(Number(values.dailyLimit)) || 0));
    const key = String(values.apiKey || '').trim();
    if (key) c.apiKey = seal(key);
    const password = String(values.flockPassword || '').trim();
    if (password) c.flockPassword = seal(password);
    saveConfig(c);

    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: c.autoStart });
    if (before !== JSON.stringify([c.mode, c.nestAddress, c.flockPassword])) {
      // Where his nest is has changed: start again from scratch.
      setTimeout(() => {
        app.relaunch();
        app.exit(0);
      }, 600);
      return { ok: true, restarting: true };
    }
    ignore = new Set(c.ignore.map((s) => s.toLowerCase()));
    if (brain) brain.configure({ llm: makeLlm(c), dailyLimit: limitOf(c), talkative: talkOf(c) });
    link.rename(c.userName);
    return { ok: true, hasKey: !!unseal(c.apiKey) };
  });
  ipcMain.handle('settings:test', (_e, values) => {
    const c = loadConfig();
    return testNest({ address: String(values.address || ''), password: String(values.password || '').trim() || unseal(c.flockPassword) });
  });
  ipcMain.handle('settings:restore', (_e, day) => {
    if (!nest) return false;
    nest.stop();
    let done = false;
    try {
      done = restoreBackup(nestDir(), backupsDir(), String(day));
    } catch (e) {
      console.error('restore:', e.message);
    }
    // Start again so he reads his restored memory from scratch.
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 900);
    return done;
  });
  // The only web pages Trinket ever opens, and only when a button in Settings is pressed.
  const PAGES = { tailscale: 'https://tailscale.com/download/windows', guide: 'https://github.com/ColetonCoding/Trinket/blob/main/docs/INSTALL.md' };
  ipcMain.on('settings:open', (_e, what) => { if (Object.hasOwn(PAGES, what)) shell.openExternal(PAGES[what]); });
  ipcMain.on('settings:copy', (_e, address) => { if (localAddresses().includes(address)) clipboard.writeText(address); });
  ipcMain.on('settings:stash', () => shell.openPath(path.join(nestDir(), 'stash')));
  ipcMain.on('settings:logs', () => {
    fs.mkdirSync(log.dir, { recursive: true });
    shell.openPath(log.dir);
  });

  createOverlay();
  const icon = nativeImage.createFromPath(path.join(__dirname, '../../assets/icon.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.on('click', () => link.poke());

  connect(config);
  refreshTray();

  // Programs on the ignore list are never reported, not even to the nest.
  const report = (focus) => {
    if (!ignore.has(String(focus.exe || '').toLowerCase())) link.focus(focus);
  };
  // He rides up and down with a taskbar that hides itself.
  const taskbarMoved = (rect) => {
    if (![rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite)) return;
    taskbar = rect;
    followFloor();
  };

  if (FAKE && process.env.TRINKET_FAKE_TASKBAR) {
    // Development only: a pretend self-hiding taskbar that slides up and down every few seconds.
    // TRINKET_FAKE_TASKBAR_STEPS=1 reports the slide step by step instead of as one jump.
    const b = screen.getPrimaryDisplay().bounds;
    const at = (shown) => taskbarMoved({ left: b.x, right: b.x + b.width, top: Math.round(b.y + b.height - 2 - 46 * shown), bottom: Math.round(b.y + b.height + 46 * (1 - shown)) });
    let up = false;
    setInterval(() => {
      up = !up;
      if (!process.env.TRINKET_FAKE_TASKBAR_STEPS) return at(up ? 1 : 0);
      const start = Date.now();
      const slide = setInterval(() => {
        const t = Math.min(1, (Date.now() - start) / 250);
        at(up ? t : 1 - t);
        if (t >= 1) clearInterval(slide);
      }, 16);
    }, Number(process.env.TRINKET_FAKE_TASKBAR) || 3000);
  }
  watcher = watchDesktop({
    dir: app.getPath('userData'),
    onFocus: FAKE ? () => {} : report, // a test run only sees its pretend program
    onTaskbar: taskbarMoved,
    onError: (e) => console.error('desktop watcher:', e.message),
    onRestart: (code) => log.write(`the helper that watches which program is in focus stopped (code ${code}); restarting it`, { key: 'helper-restart' }),
  });
  // Waking from sleep: the line to the nest may have died meanwhile. Check it now.
  powerMonitor.on('resume', () => {
    log.write('this computer woke from sleep');
    if (link && link.reconnect) link.reconnect();
  });
  // Let the nest know when someone is actually at this computer.
  setInterval(() => {
    if (powerMonitor.getSystemIdleTime() < 90) link.active();
  }, 30000);

  if (FAKE && process.env.TRINKET_FAKE_OPEN === 'knowledge') openKnowledge();
  if (FAKE && process.env.TRINKET_FAKE_OPEN === 'settings') openSettings();
  if (FAKE) {
    const fake = process.env.TRINKET_FAKE_FOCUS || 'EscapeFromTarkov';
    setTimeout(() => report({ exe: fake, title: fake, desc: '' }), 1000);
    setInterval(() => link.active(), 2000);
  }
  const needsKey = config.mode !== 'perch' && !brain.llm;
  const needsNest = config.mode === 'perch' && !config.nestAddress;
  if (needsKey || needsNest) openSettings();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => link && link.poke());
  // His windows only ever show his own pages: no browsing elsewhere, no new windows,
  // and no camera, microphone, location or other permissions.
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.session.setPermissionRequestHandler((_wc, _permission, allow) => allow(false));
  });
  // He is a small picture and some text: drawing him needs no graphics card. Without this
  // Chromium keeps a separate graphics process running that uses more memory than he does.
  app.disableHardwareAcceleration();
  app.whenReady().then(start);
  app.on('window-all-closed', () => {}); // he lives in the tray; closing Settings must not quit him
  app.on('before-quit', () => {
    if (log) log.write('Trinket was closed');
    if (watcher) watcher.stop();
    if (link) link.leave();
    if (nest) nest.stop();
    if (server) server.close();
  });
}
