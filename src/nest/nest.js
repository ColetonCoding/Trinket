// The Nest: keeps track of every computer Trinket can visit and which one he is on.
// There is only one Trinket, so he is on at most one computer at a time; when he
// moves, he flies off one screen and lands on another.
//
// Each computer joins with join({ id, name, send }) and gets back a handle to report
// what is happening there. `send(event)` delivers events to that computer:
//
//   thinking / speak / hide / stashed   shown only where he is
//   away {on}                           he flew off (true) or landed here (false)
//   where {here, at, shooUntil}         where he is now, for the tray menu
//   notice {text}                       a short note (for example "he is busy")
const { EventEmitter } = require('events');

const MINUTE = 60 * 1000;

const DEFAULTS = {
  flightMs: 1300, // time in the air between two computers
  minStayMs: 6 * MINUTE, // he stays at least this long before wandering on
  maxStayMs: 15 * MINUTE,
  activeMs: 3 * MINUTE, // someone counts as "at their computer" if seen this recently
  tickMs: 20 * 1000,
};

class Nest extends EventEmitter {
  constructor({ brain, stash, options = {} }) {
    super();
    this.brain = brain;
    this.stash = stash;
    this.o = { ...DEFAULTS, ...options };
    this.now = options.now || (() => Date.now());
    this.random = options.random || Math.random;
    this.devices = new Map();
    this.location = null; // id of the computer he is on, or null when he is at the nest
    this.flying = false;
    this.pendingCall = null;
    this.stayUntil = 0;

    for (const type of ['thinking', 'speak', 'hide', 'stashed']) {
      brain.on(type, (data) => this._sendTo(this.location, { type, ...data }));
    }
    brain.on('ended', () => this._afterConversation());
    this.timer = setInterval(() => this.tick(), this.o.tickMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
    clearTimeout(this._flight);
  }

  // ---- computers coming and going -------------------------------------------------

  join({ id, name, send }) {
    const old = this.devices.get(id);
    if (old) this._drop(old); // the same computer reconnecting
    const device = { id, name: name || 'someone', send, focus: null, lastActive: this.now() };
    this.devices.set(id, device);
    this._tellWhere(device);
    if (this.location === null && !this.flying) this._wander();

    const mine = () => this.devices.get(id) === device;
    return {
      focus: (focus) => {
        if (!mine()) return;
        device.focus = focus;
        device.lastActive = this.now();
        if (this.location === id) this.brain.focusChanged(focus);
      },
      active: () => {
        if (mine()) device.lastActive = this.now();
      },
      rename: (newName) => {
        if (mine() && newName) device.name = newName;
      },
      say: (text) => {
        if (mine() && this.location === id) this.brain.userSaid(text);
      },
      dismiss: () => {
        if (mine() && this.location === id) this.brain.dismiss();
      },
      poke: () => mine() && this.call(id),
      shoo: (minutes) => mine() && this.shoo(id, minutes),
      leave: () => mine() && this._drop(device),
    };
  }

  _drop(device) {
    this.devices.delete(device.id);
    if (this.pendingCall === device.id) this.pendingCall = null;
    if (this.location === device.id) {
      this.brain.leave();
      this.location = null;
      this._tellEveryone();
      this._wander();
    }
  }

  // ---- moving him around ----------------------------------------------------------

  // Someone clicked him (if he is there) or called him over (if he is not).
  call(id) {
    const device = this.devices.get(id);
    if (!device) return;
    this._setShoo(id, 0);
    if (this.location === id) return this.brain.poke();
    if (this.flying || this.brain.isBusy()) {
      this.pendingCall = id;
      const host = this.devices.get(this.location);
      this._sendTo(id, { type: 'notice', text: host ? `Trinket is busy with ${host.name}. He will come over when he is done.` : 'Trinket is on his way.' });
      return;
    }
    this._flyTo(id, () => this.brain.poke());
  }

  shoo(id, minutes) {
    this._setShoo(id, minutes > 0 ? this.now() + minutes * MINUTE : 0);
    if (minutes > 0 && this.location === id) {
      if (this.pendingCall === id) this.pendingCall = null;
      const next = this._pick(id);
      if (next) this._flyTo(next);
      else this._flyTo(null);
    } else {
      this._tellEveryone();
      if (this.location === null) this._wander();
    }
  }

  shooUntil(id) {
    const until = (this.stash.state().shoo || {})[id] || 0;
    return until > this.now() ? until : 0;
  }

  _setShoo(id, until) {
    const state = this.stash.state();
    state.shoo = state.shoo || {};
    if (until) state.shoo[id] = until;
    else delete state.shoo[id];
    this.stash.saveState(state);
  }

  // A computer he could go to: connected, not shooed, with someone recently there.
  _candidates(except) {
    const now = this.now();
    return [...this.devices.values()].filter((d) => d.id !== except && !this.shooUntil(d.id) && now - d.lastActive < this.o.activeMs);
  }

  _pick(except) {
    const list = this._candidates(except);
    if (!list.length) return null;
    return list[Math.floor(this.random() * list.length)].id;
  }

  _wander() {
    if (this.flying || this.brain.isBusy()) return;
    const next = this._pick(this.location);
    if (next) this._flyTo(next);
  }

  _flyTo(id, onLanding) {
    if (this.flying || this.location === id) return;
    const from = this.location;
    this.flying = true;
    this.brain.leave();
    this.location = null;
    if (from) this._sendTo(from, { type: 'away', on: true });
    this._tellEveryone();
    this._flight = setTimeout(() => {
      this.flying = false;
      const device = id && this.devices.get(id);
      if (device && !this.shooUntil(id)) {
        this.location = id;
        this.stayUntil = this.now() + this.o.minStayMs + this.random() * (this.o.maxStayMs - this.o.minStayMs);
        this.brain.arrive({ name: device.name, focus: device.focus });
        this._sendTo(id, { type: 'away', on: false });
        this._tellEveryone();
        if (onLanding) onLanding();
      } else {
        this._tellEveryone();
        if (id) this._wander(); // the place he was heading to is gone; try somewhere else
      }
    }, from ? this.o.flightMs : Math.min(this.o.flightMs, 300));
  }

  _afterConversation() {
    if (this.pendingCall && this.devices.has(this.pendingCall)) {
      const id = this.pendingCall;
      this.pendingCall = null;
      // Let the goodbye and the filing start before he takes off.
      setTimeout(() => this.call(id), 50);
    }
  }

  // Runs every few seconds: shoos that have ended, and wandering.
  tick() {
    const now = this.now();
    const state = this.stash.state();
    const expired = Object.entries(state.shoo || {}).filter(([, until]) => until <= now);
    if (expired.length) {
      for (const [id] of expired) delete state.shoo[id];
      this.stash.saveState(state);
      this._tellEveryone();
    }
    if (this.flying || this.brain.isBusy()) return;
    if (this.pendingCall) return this._afterConversation();
    const here = this.devices.get(this.location);
    if (!here) return this._wander();
    const personGone = now - here.lastActive >= this.o.activeMs;
    if (now >= this.stayUntil || personGone) this._wander();
  }

  // ---- telling computers what is going on -----------------------------------------

  _sendTo(id, event) {
    const device = id && this.devices.get(id);
    if (!device) return;
    try {
      device.send(event);
    } catch {
      /* that computer went away mid-send */
    }
  }

  _tellWhere(device) {
    const host = this.devices.get(this.location);
    this._sendTo(device.id, {
      type: 'where',
      here: this.location === device.id,
      at: host && host.id !== device.id ? host.name : null,
      shooUntil: this.shooUntil(device.id),
    });
  }

  _tellEveryone() {
    for (const device of this.devices.values()) this._tellWhere(device);
  }
}

module.exports = { Nest };
