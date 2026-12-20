// The Nest: keeps track of every computer Trinket can visit and which one he is on.
// There is only one Trinket, so he is on at most one computer at a time; when he
// moves, he flies off one screen and lands on another.
//
// Each computer joins with join({ id, name, send }) and gets back a handle to report
// what is happening there. `send(event)` delivers events to that computer:
//
//   thinking / speak / hide / stashed   shown only where he is
//   away {on}                           he flew off (true) or landed here (false)
//   where {here, at, shooUntil, people} where he is now and who else is in the flock
//   notice {text}                       a short remark (for example "he is busy")
//   letter {on}                         he has a note in his beak
//   note {id, from, fromId, text}       he is handing over a note; answer with noteRead(id)
//
// It emits 'log' {line, key} for the chat log, including the brain's own lines.
//
// He also carries notes between people, and he has favourites: he visits people who
// answer him more often, and stays with them longer.
const { EventEmitter } = require('events');

const MINUTE = 60 * 1000;

const DEFAULTS = {
  goodbyeMs: 1800, // how long his parting words stay up before he takes off
  flightMs: 2600, // time in the air between two computers (long enough to fly off one screen first)
  minStayMs: 6 * MINUTE, // he stays at least this long before wandering on
  maxStayMs: 15 * MINUTE,
  activeMs: 3 * MINUTE, // someone counts as "at their computer" if seen this recently
  readWaitMs: 10 * MINUTE, // how long he holds a note out before trying again later
  retryMs: 5 * MINUTE,
  composeMs: 5 * MINUTE, // how long he waits while someone writes a note
  maxNotes: 50,
  gossipGapMs: 30 * MINUTE, // at most this often he arrives with news of the person he just left
  gossipChance: 0.6,
  tickMs: 20 * 1000,
};

const GOODBYES = ['Fine. I know when I am not wanted. Caw.', 'Off I go, then. Caw!', 'Hmph. I have other windowsills, you know.', 'All right, all right. I am going.'];

// "go away", "shoo", "leave me alone for an hour"... Returns how many minutes to stay away,
// or 0 when the words are not telling him to leave. Only short remarks count, so a long
// explanation that happens to contain "go away" is still just conversation.
function sentAway(text) {
  const t = String(text || '').toLowerCase();
  if (t.length > 60) return 0;
  if (!/\b(go away|shoo|buzz off|leave me alone|get lost|fly away|fly off|go home|scram|get out|leave)\b/.test(t)) return 0;
  const hours = t.match(/(\d+(?:\.\d+)?|an?|one|two|three|four)\s*(?:hours?|hrs?)\b/);
  const mins = t.match(/(\d+)\s*(?:minutes?|mins?)\b/);
  const words = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };
  let minutes = 30;
  if (hours) minutes = Math.round((words[hours[1]] || Number(hours[1])) * 60);
  else if (mins) minutes = Number(mins[1]);
  return Math.max(5, Math.min(24 * 60, minutes));
}

const SHINIES = '~shinies';

// How much he likes each person: a bar from 0 to 100, starting at 40. It rises when they
// talk to him and sinks slowly when they do not, so it shows who has been paying him
// attention lately.
//
// The sinking is a slow fade toward 0: the bar loses 1/50 of itself each hour
// (value * e^(-hours / 50)). Around the middle that is about 1 point an hour:
//   from 50, a day without him loses 50 * (1 - e^(-24/50)) = about 19 points;
//   three days of silence leave 50 * e^(-72/50) = about 12 (nearly empty).
// One ordinary conversation a day (he asks, they answer: +5, then four or five more
// messages at +3 each) adds about 17 to 20, which keeps the bar near the middle. Talking
// to him more pushes it up, where each day's fade is bigger, so it settles rather than
// sticking at 100.
const LIKE = {
  start: 40,
  fadeHours: 50,
  talk: 3, // each message they send him
  answer: 5, // answering a question he opened with (instead of the +3)
  gift: 8,
  sentAway: -10, // in words or from the menu
  ignored: -2, // a question of his that nobody answered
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
    this.reading = null; // id of the note he is holding out to someone
    this.holding = false; // someone is writing a note for him to carry
    this.carried = false; // he is riding someone's mouse pointer

    for (const type of ['thinking', 'speak', 'hide', 'stashed']) {
      brain.on(type, (data) => this._sendTo(this.location, { type, ...data }));
    }
    brain.flock = () => this._others(this.location).map((p) => p.name);
    brain.on('log', (entry) => this.emit('log', entry));
    brain.likeOf = () => (this.location ? this.likeOf(this.location) : null);
    brain.flockNow = () => this._flockNow();
    brain.on('heard', ({ answering }) => this._like(this.location, answering ? LIKE.answer : LIKE.talk));
    brain.on('gift', () => this._like(this.location, LIKE.gift));
    brain.on('note', (note) => this._noteFromChat(note));
    brain.on('reminder', (r) => this._reminderFromChat(r));
    brain.on('ended', (result) => {
      if (result && !result.answered && result.kind !== 'chat') this._like(this.location, LIKE.ignored);
      this._afterConversation();
    });
    this._migrateLikes();
    this.timer = setInterval(() => this.tick(), this.o.tickMs);
    if (this.timer.unref) this.timer.unref();
  }

  _log(line, key) {
    this.emit('log', key ? { line, key } : { line });
  }

  _nameOf(id) {
    const d = id && this.devices.get(id);
    if (d) return d.name;
    const p = id && (this.stash.state().people || {})[id];
    return p ? p.name : 'someone';
  }

  stop() {
    clearInterval(this.timer);
    clearTimeout(this._flight);
    clearTimeout(this._readTimer);
    clearTimeout(this._holdTimer);
    clearTimeout(this._carryTimer);
  }

  knowledge() {
    // The star now marks what fits today's fascination.
    const subjects = this.stash.subjects()
      .map((s) => ({ slug: s.slug, name: s.name, summary: s.summary || '', favourite: this.brain.fits(s), updated: s.updated || s.created || '' }))
      .sort((a, b) => a.name.localeCompare(b.name));
    // His collection of small gifts is shown as the first thing he knows about.
    return [{ slug: SHINIES, name: 'His shinies', summary: 'Small things the flock has given him. To give him one, tell him so: "here, have this bottle cap".', favourite: false, shinies: true }, ...subjects];
  }

  _shinies() {
    const days = [];
    for (const x of this.stash.state().shinies || []) {
      const day = new Date(x.at).toISOString().slice(0, 10);
      let entry = days.find((d) => d.day === day);
      if (!entry) days.push((entry = { day, facts: [] }));
      entry.facts.push(`${x.name}, from ${x.from}`);
    }
    return days;
  }

  _dropShiny(day, fact) {
    const state = this.stash.state();
    const before = (state.shinies || []).length;
    state.shinies = (state.shinies || []).filter((x) => fact && !(new Date(x.at).toISOString().slice(0, 10) === day && `${x.name}, from ${x.from}` === fact));
    this.stash.saveState(state);
    return state.shinies.length < before;
  }

  // Busy in any way that means he should not be sent somewhere else right now.
  busy() {
    return this.flying || this.brain.isBusy() || !!this.reading || this.holding;
  }

  _syncPause() {
    this.brain.paused = !!this.reading || this.holding;
  }

  // ---- computers coming and going -------------------------------------------------

  join({ id, name, send }) {
    const old = this.devices.get(id);
    if (old) this._drop(old, true); // the same computer reconnecting
    this._log(`${name || 'someone'}'s computer ${old ? 'reconnected (the old connection was still open)' : 'connected'}`);
    const device = { id, name: name || 'someone', send, focus: null, lastActive: this.now() };
    this.devices.set(id, device);
    this._remember(id, device.name);
    this._tellEveryone();
    if (!this._deliverNext() && this.location === null && !this.flying) this._wander();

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
        if (!mine() || !newName) return;
        if (newName !== device.name) this._log(`${device.name} is now called ${newName}`);
        device.name = newName;
        this._remember(id, newName);
        this._tellEveryone();
      },
      say: (text) => {
        if (!mine() || this.location !== id) return;
        const minutes = sentAway(text);
        if (minutes && !this.brain.busy) return this._sendAway(id, minutes);
        this.brain.userSaid(text);
      },
      typing: () => mine() && this.location === id && this.brain.stillTyping(),
      // His stash, for the "What Trinket knows" window. Everyone in the flock may look, and
      // may make him forget something.
      knowledge: async () => (mine() ? this.knowledge() : []),
      notesOn: async (slug) => (!mine() ? [] : slug === SHINIES ? this._shinies() : this.stash.entries(String(slug))),
      forget: async ({ slug, day, fact } = {}) => {
        if (!mine()) return false;
        if (slug === SHINIES) return this._dropShiny(String(day), fact ? String(fact) : '');
        return fact ? this.stash.forgetFact(String(slug), String(day), String(fact)) : this.stash.forgetSubject(String(slug));
      },
      dismiss: () => {
        if (mine() && this.location === id) this.brain.dismiss();
      },
      poke: () => mine() && this.call(id),
      shoo: (minutes) => {
        if (!mine()) return;
        if (minutes > 0) this._like(id, LIKE.sentAway);
        this.shoo(id, minutes);
      },
      compose: (on) => mine() && this._compose(id, on),
      note: (note) => mine() && this._takeNote(device, note || {}),
      noteRead: (noteId) => mine() && this._noteRead(id, noteId),
      carried: (on) => mine() && this._carried(id, on),
      leave: () => mine() && this._drop(device),
    };
  }

  // Someone picked him up on their pointer: he does not start anything while riding it.
  _carried(id, on) {
    clearTimeout(this._carryTimer);
    this.carried = !!on && this.location === id;
    if (this.carried) this._carryTimer = setTimeout(() => { this.carried = false; }, 10 * MINUTE);
  }

  // What the others at their computers are busy with, when he has been taught about it.
  // Only a subject's name, never a window title (the same rule as his news on arrival).
  _flockNow() {
    const now = this.now();
    return [...this.devices.values()]
      .filter((d) => d.id !== this.location && d.focus && now - d.lastActive < this.o.activeMs)
      .map((d) => ({ name: d.name, subject: (this.brain.knows(d.focus) || {}).name }))
      .filter((x) => x.subject);
  }

  _drop(device, replaced) {
    if (!replaced) this._log(`${device.name}'s computer disconnected`);
    this.devices.delete(device.id);
    if (this.location === device.id) this.carried = false;
    if (this.pendingCall === device.id) this.pendingCall = null;
    if (this.location === device.id) {
      clearTimeout(this._readTimer);
      clearTimeout(this._holdTimer);
      this.reading = null; // the note stays in the queue for next time
      this.holding = false;
      this._syncPause();
      this.brain.leave();
      this.location = null;
      this._tellEveryone();
      if (!this._deliverNext()) this._wander();
    } else {
      this._tellEveryone();
    }
  }

  // ---- people and favourites ------------------------------------------------------

  _remember(id, name) {
    const state = this.stash.state();
    state.people = state.people || {};
    const known = state.people[id] || { like: LIKE.start, likeAt: this.now() };
    state.people[id] = { ...known, name, lastSeen: this.now() };
    this.stash.saveState(state);
  }

  // The like bar, 0 to 100, as it is right now (see LIKE).
  likeOf(id) {
    const person = (this.stash.state().people || {})[id];
    if (!person) return LIKE.start;
    const { value, at } = this._likeBase(person);
    const hours = Math.max(0, this.now() - at) / (60 * MINUTE);
    return Math.max(0, Math.min(100, value * Math.exp(-hours / LIKE.fadeHours)));
  }

  // The stored value and when it was set. People from before the like bar get one from
  // their old answered/asked history (strangers then were 0.5, which becomes 40).
  _likeBase(person) {
    if (typeof person.like === 'number' && typeof person.likeAt === 'number') return { value: person.like, at: person.likeAt };
    let value = LIKE.start;
    if (typeof person.asked === 'number' || typeof person.answered === 'number') {
      const old = Math.max(0.1, Math.min(1.5, ((person.answered || 0) + 1) / ((person.asked || 0) + 2)));
      value = Math.max(0, Math.min(100, Math.round(LIKE.start + (old - 0.5) * 60)));
    }
    return { value, at: this.now() };
  }

  // Once: everyone known from before the like bar gets a bar from their old history.
  _migrateLikes() {
    const state = this.stash.state();
    let changed = false;
    for (const person of Object.values(state.people || {})) {
      if (typeof person.like === 'number' && typeof person.likeAt === 'number') continue;
      const { value, at } = this._likeBase(person);
      person.like = value;
      person.likeAt = at;
      delete person.asked;
      delete person.answered;
      changed = true;
    }
    if (changed) this.stash.saveState(state);
  }

  _like(id, delta) {
    const state = this.stash.state();
    const person = (state.people || {})[id];
    if (!person || !delta) return;
    const before = this.likeOf(id);
    person.like = Math.max(0, Math.min(100, before + delta));
    person.likeAt = this.now();
    delete person.asked; // the old way of keeping score
    delete person.answered;
    this.stash.saveState(state);
    this._tellEveryone(); // everyone may see everyone's bar
  }

  // Used to pick where he goes: never zero, so someone he hardly sees still gets visits.
  fondness(id) {
    return 0.15 + this.likeOf(id) / 100;
  }

  // ---- carrying notes -------------------------------------------------------------

  // Someone started or stopped writing a note: he waits quietly meanwhile.
  _compose(id, on) {
    if (this.location !== id) return;
    clearTimeout(this._holdTimer);
    if (on) this.brain.dismiss();
    this.holding = !!on;
    this._syncPause();
    if (on) {
      this._holdTimer = setTimeout(() => {
        this.holding = false;
        this._syncPause();
      }, this.o.composeMs);
    }
  }

  _takeNote(sender, { to, text }) {
    text = String(text || '').trim().slice(0, 500);
    const state = this.stash.state();
    const person = (state.people || {})[to];
    if (!text || !person || to === sender.id) return;
    if (this.location !== sender.id) {
      return this._sendTo(sender.id, { type: 'notice', text: 'Trinket has to be here to take a note. Call him over first.' });
    }
    this._compose(sender.id, false);
    const note = this._keepNote({ fromId: sender.id, from: sender.name, to, text });
    this._log(`${sender.name} gave him a written note for ${person.name}`);
    if (!this._deliverNext(sender.id, note)) {
      this._sendTo(sender.id, { type: 'notice', text: `${person.name} is not around right now. Trinket will bring your note when they are.` });
    }
  }

  _keepNote({ fromId, from, to, text, notBefore }) {
    const state = this.stash.state();
    this._noteCount = (this._noteCount || 0) + 1;
    const id = `${this.now().toString(36)}-${Math.floor(this.random() * 1e9).toString(36)}-${this._noteCount}`;
    state.notes = (state.notes || []).slice(-(this.o.maxNotes - 1));
    state.notes.push({ id, fromId, from, to, text, at: this.now(), ...(notBefore ? { notBefore, reminder: true } : {}) });
    this.stash.saveState(state);
    return state.notes[state.notes.length - 1];
  }

  // Everyone in the flock except the person on this computer.
  _others(id) {
    return Object.entries(this.stash.state().people || {})
      .filter(([other]) => other !== id)
      .map(([other, p]) => ({ id: other, name: p.name }));
  }

  // In conversation he promised a reminder: a note that waits for its moment. It may be
  // for the person he is talking with.
  _reminderFromChat({ to, text, at }) {
    const here = this.location;
    const sender = this.devices.get(here);
    if (!sender) return;
    const reader = sender.name === to ? { id: here } : this._others(here).find((p) => p.name === to);
    if (reader) this._keepNote({ fromId: here, from: sender.name, to: reader.id, text, notBefore: at });
  }

  // In conversation he decided to carry a note: because he was asked to, or on his own idea.
  _noteFromChat({ to, text, asked }) {
    const here = this.location;
    const sender = this.devices.get(here);
    const reader = this._others(here).find((p) => p.name === to);
    if (!sender || !reader) return;
    const note = this._keepNote({ fromId: here, from: asked ? sender.name : 'Trinket', to: reader.id, text });
    // Let him finish his line before he takes off.
    setTimeout(() => {
      if (this._deliverNext(asked ? here : null, note) || !asked) return;
      this._sendTo(here, { type: 'notice', text: `${reader.name} is not around right now. Trinket will bring your note when they are.` });
    }, this.o.goodbyeMs);
  }

  // Start delivering the oldest note whose reader is at their computer. Returns true if he set off.
  _deliverNext(announceTo, justTaken) {
    if (this.busy()) return false;
    const now = this.now();
    const note = (this.stash.state().notes || []).find((n) => {
      const d = this.devices.get(n.to);
      return d && !this.shooUntil(n.to) && now - d.lastActive < this.o.activeMs && (n.retryAt || 0) <= now && (n.notBefore || 0) <= now;
    });
    if (!note) return false;
    const reader = this.devices.get(note.to);
    if (announceTo && justTaken && justTaken.id === note.id) {
      this._sendTo(announceTo, { type: 'notice', text: `Trinket is taking your note to ${reader.name}.` });
    }
    if (this.location === note.to) this._handOver(note);
    else {
      this._sendTo(this.location, { type: 'letter', on: true });
      this._flyTo(note.to, () => this._handOver(note));
    }
    return true;
  }

  _handOver(note) {
    this._log(`holds out a ${note.reminder ? 'reminder' : 'note'} from ${note.from} to ${this._nameOf(note.to)}`);
    this.reading = note.id;
    this._syncPause();
    this._sendTo(note.to, { type: 'note', id: note.id, from: note.from, fromId: note.fromId, text: note.text, ...(note.reminder ? { reminder: true, own: note.fromId === note.to } : {}) });
    clearTimeout(this._readTimer);
    this._readTimer = setTimeout(() => {
      // Nobody took it. Keep the note and try again later.
      this._log(`nobody took the ${note.reminder ? 'reminder' : 'note'}; he will try again later`);
      const state = this.stash.state();
      const kept = (state.notes || []).find((n) => n.id === note.id);
      if (kept) kept.retryAt = this.now() + this.o.retryMs;
      this.stash.saveState(state);
      this.reading = null;
      this._syncPause();
      this._sendTo(note.to, { type: 'hide' });
      this._sendTo(note.to, { type: 'letter', on: false });
    }, this.o.readWaitMs);
  }

  _noteRead(readerId, noteId) {
    if (this.reading !== noteId || this.location !== readerId) return;
    clearTimeout(this._readTimer);
    const state = this.stash.state();
    const note = (state.notes || []).find((n) => n.id === noteId);
    state.notes = (state.notes || []).filter((n) => n.id !== noteId);
    this.stash.saveState(state);
    this.reading = null;
    this._syncPause();
    const reader = this.devices.get(readerId);
    if (reader) this._log(`${reader.name} read the ${note && note.reminder ? 'reminder' : 'note'}`);
    if (note && reader && note.fromId !== readerId) this._sendTo(note.fromId, { type: 'notice', text: `${reader.name} read your ${note.reminder ? 'reminder' : 'note'}.` });
    this._deliverNext();
  }

  // ---- moving him around ----------------------------------------------------------

  // Someone clicked him (if he is there) or called him over (if he is not).
  call(id) {
    const device = this.devices.get(id);
    if (!device) return;
    this._setShoo(id, 0);
    if (this.location === id) return this.brain.poke();
    if (this.busy()) {
      this.pendingCall = id;
      const host = this.devices.get(this.location);
      this._sendTo(id, { type: 'notice', text: host ? `Trinket is busy with ${host.name}. He will come over when he is done.` : 'Trinket is on his way.' });
      return;
    }
    this._flyTo(id, () => this.brain.poke());
  }

  // Told to go away in words: he says goodbye, then leaves like a tray-menu shoo.
  _sendAway(id, minutes) {
    this._log(`sent away in words by ${this._nameOf(id)} for ${minutes} minutes`);
    this._like(id, LIKE.sentAway);
    this.brain.sendOff(GOODBYES[Math.floor(this.random() * GOODBYES.length)]);
    setTimeout(() => {
      if (this.location !== id) return;
      this.shoo(id, minutes);
      const length = minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} minutes`;
      this._sendTo(id, { type: 'notice', text: `Trinket will stay away for ${length}. Right-click his icon near the clock to call him back.` });
    }, this.o.goodbyeMs);
  }

  shoo(id, minutes) {
    if (minutes > 0) this._log(`${this._nameOf(id)} keeps him away for ${minutes} minutes`);
    else if (this.shooUntil(id)) this._log(`${this._nameOf(id)} lets him come back`);
    this._setShoo(id, minutes > 0 ? this.now() + minutes * MINUTE : 0);
    if (minutes > 0 && this.location === id) {
      if (this.pendingCall === id) this.pendingCall = null;
      clearTimeout(this._readTimer);
      clearTimeout(this._holdTimer);
      this.reading = null;
      this.holding = false;
      this._syncPause();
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
    // Favourites: the more someone answers him, the likelier he visits them.
    const list = this._candidates(except).map((d) => ({ id: d.id, weight: this.fondness(d.id) }));
    if (!list.length) return null;
    let roll = this.random() * list.reduce((sum, c) => sum + c.weight, 0);
    for (const c of list) {
      roll -= c.weight;
      if (roll < 0) return c.id;
    }
    return list[list.length - 1].id;
  }

  _wander() {
    if (this.busy()) return;
    const next = this._pick(this.location);
    if (next) this._flyTo(next, this._newsFrom(this.location));
  }

  // Now and then he arrives with news: what the person he just left is doing, if it is
  // something he has been taught about. Only the subject's name is passed on, never a
  // window title, and never a program on that person's ignore list (he never hears of those).
  _newsFrom(fromId) {
    const from = this.devices.get(fromId);
    const now = this.now();
    if (!from || !from.focus || now - from.lastActive >= this.o.activeMs) return undefined;
    if (now - (this.stash.state().lastGossipAt || 0) < this.o.gossipGapMs) return undefined;
    const subject = this.brain.knows(from.focus);
    if (!subject || this.random() > this.o.gossipChance) return undefined;
    const about = from.name;
    return () => {
      if (!this.brain.gossip({ about, subject })) return;
      const state = this.stash.state();
      state.lastGossipAt = this.now();
      this.stash.saveState(state);
    };
  }

  _flyTo(id, onLanding) {
    if (this.flying || this.location === id) return;
    const from = this.location;
    this.flying = true;
    this.brain.leave();
    this.location = null;
    const fromName = from && this.devices.get(from) ? this.devices.get(from).name : null;
    const toName = id && this.devices.get(id) ? this.devices.get(id).name : null;
    this._log(toName ? `flies to ${toName}` : 'flies home to his nest');
    if (from) this._sendTo(from, { type: 'away', on: true, toward: toName });
    this._tellEveryone();
    this._flight = setTimeout(() => {
      this.flying = false;
      const device = id && this.devices.get(id);
      if (device && !this.shooUntil(id)) {
        this.location = id;
        const stay = this.o.minStayMs + this.random() * (this.o.maxStayMs - this.o.minStayMs);
        this.stayUntil = this.now() + stay * (0.6 + 0.8 * (this.likeOf(id) / 100)); // longer with people he likes
        this.brain.arrive({ name: device.name, focus: device.focus });
        this._sendTo(id, { type: 'away', on: false, from: fromName });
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
    if (this.busy()) return;
    if (this._deliverNext()) return;
    if (this.pendingCall) return this._afterConversation();
    const here = this.devices.get(this.location);
    if (!here) return this._wander();
    const personGone = now - here.lastActive >= this.o.activeMs;
    if (now >= this.stayUntil || personGone) return this._wander();
    // Nothing else going on: he may mutter something, or start a conversation himself.
    this.brain.idleTick({ active: true, carried: this.carried });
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
      like: Math.round(this.likeOf(device.id)),
      fascination: this.brain.llm ? this.brain.today().topic : '',
      people: Object.entries(this.stash.state().people || {})
        .filter(([id]) => id !== device.id)
        .map(([id, p]) => ({ id, name: p.name, online: this.devices.has(id), like: Math.round(this.likeOf(id)) })),
    });
  }

  _tellEveryone() {
    for (const device of this.devices.values()) this._tellWhere(device);
  }
}

module.exports = { Nest, sentAway };
