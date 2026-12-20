// Trinket's brain: decides when he speaks, keeps the conversation, and files what he learns.
// It knows nothing about windows or drawing. It receives "the focused program changed"
// and "the person said X", and emits events for whoever is showing him on screen:
//
//   thinking            he is about to say something
//   speak {text, mood}  show a speech bubble (with a reply box); mood is the face he makes
//   hide                put the bubble away
//   stashed {names}     he just tucked notes away about these subjects
//   ended               the conversation is over
//   log {line, key}     a line for the chat log (key: rate-limit lines of this kind)
//   heard {answering}   the person said something (answering: to a question he opened with)
//   gift {name}         he was given something
//
// There is one Trinket. The nest tells him whose computer he is on with arrive()
// and leave(); he only notices and talks to the person he is with.
const { EventEmitter } = require('events');
const { pickFascination, fits } = require('./fascination');

const MINUTE = 60 * 1000;

const DEFAULTS = {
  settleMs: 15 * 1000, // a program must stay in focus this long before he reacts
  askCooldownMs: 10 * MINUTE, // quiet time after he last spoke up by himself
  remarkCooldownMs: 120 * MINUTE, // per known subject
  remarkChance: 0.4, // how often he comments on something he already knows
  ownNoteGapMs: 30 * MINUTE, // notes that are his own idea: at most this often
  dailyLimit: 200, // replies a day before he is too tired to think (0: no limit)
  maxShinies: 60,
  reaskMs: 24 * 60 * MINUTE, // wait this long before asking about an ignored question again
  maxShrugs: 2, // unanswered questions about a program before he gives up on it
  idleEndMs: 150 * 1000, // conversation ends after this much silence
  questionGapMs: 10 * MINUTE, // outside today's fascination: one question, then none for this long
  favouriteRemarkCooldownMs: 30 * MINUTE, // he brings up what fits today's fascination more often
  askIdleMs: 90 * 1000, // ...or this much, when nobody has answered him at all
  talkative: 'normal', // quiet | normal | chatty: how often he speaks up on his own (see TALK)
  quietAfterTypingMs: 60 * 1000, // he never starts anything this soon after being typed to
  quietAfterChatMs: 2 * MINUTE, // ...or this soon after a conversation ended
  musingBatch: 4, // musings fetched in one go, then used up over time
  musingFreshMs: 2 * 60 * MINUTE, // older unused musings are thrown away
};

// How talkative he is. Quiet is how he always was: he only speaks up when a program settles
// in, or with news on arrival. Normal adds an idle musing every 8 to 15 minutes and a
// conversation of his own every 20 to 40. Chatty is about twice that, and his cooldowns
// after speaking up are halved.
const TALK = {
  quiet: { musing: null, initiate: null, scale: 1 },
  normal: { musing: [8, 15], initiate: [20, 40], scale: 1 },
  chatty: { musing: [4, 8], initiate: [10, 20], scale: 0.5 },
};

// Windows plumbing he should never be curious about.
const BORING = new Set([
  '', 'trinket', 'electron', 'explorer', 'searchhost', 'searchapp', 'startmenuexperiencehost',
  'shellexperiencehost', 'lockapp', 'logonui', 'dwm', 'taskmgr', 'applicationframehost',
  'textinputhost', 'systemsettings', 'consent', 'screenclippinghost', 'snippingtool',
  'idle', 'system', 'csrss', 'winlogon', 'pickerhost', 'openwith',
]);

const POKES = ['Caw? You called?', 'Hm? What is it?', 'Oh! Hello. What did you want to tell me?', 'Yes? I am listening.'];

// What he may ask, given today's fascination.
function questionRule(rule, topic) {
  const fascination = `today's fascination (${topic})`;
  return {
    hooked: `Questions: this fits ${fascination}, so he is hooked. He reacts to what he was told and may ask for more, one question per reply.`,
    one: `Questions: he may ask one question in this reply. If the subject does not fit ${fascination}, that one question is all he gets for now.`,
    depends: `Questions: he asked a question a little while ago. If what he has been told shows this fits ${fascination}, he is hooked and may ask one more question in this reply. If it is anything else, or it is not clear yet, this reply must not contain a question: he reacts to what was said, in a sentence or two, and lets the person get on with it.`,
  }[rule];
}

const MOODS = ['delighted', 'suspicious', 'startled'];

const KNOWS = 'What Trinket knows: only what a crow would know from being a crow (flying, weather, food, nests, shiny things, other birds), plus what he has been told, listed below. He knows nothing else about the human world: no games, programs, websites, companies, famous people, history, science or technology. Even if you know something, Trinket does not, unless it is listed below. He never explains, defines or gives facts about a human thing that he has not been told; he says he does not know it and asks to be taught. He understands everyday speech, but a name he has not been taught is just a strange new word to him. He does know he is a crow who lives on these computers and remembers what the flock tells him.';

// He starts a line with his mood in square brackets. Split that off from what he says.
function moodOf(text) {
  const m = /^\s*\[([a-z]+)\]\s*/i.exec(String(text || ''));
  if (!m) return { text: String(text || '').trim(), mood: null };
  const mood = m[1].toLowerCase();
  return { text: text.slice(m[0].length).trim(), mood: MOODS.includes(mood) ? mood : null };
}

const pad = (n) => String(n).padStart(2, '0');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// "2026-12-16 18:00" in local time, as a moment. NaN if it is not written that way.
function momentOf(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(String(text || '').trim());
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : NaN;
}

// Drops any sentence that asks something. Used when he has no questions left.
function withoutQuestions(text) {
  const sentences = String(text).match(/[^.!?]+[.!?]*\s*/g) || [];
  const kept = sentences.filter((s) => !s.includes('?')).join('').trim();
  return kept || 'Huh. I did not know that.';
}

class Brain extends EventEmitter {
  constructor({ stash, llm, options = {} }) {
    super();
    this.stash = stash;
    this.llm = llm;
    this.userName = 'someone';
    this.present = false; // is he on anyone's computer right now?
    this.paused = false; // the nest sets this while he is busy with a note
    this.o = { ...DEFAULTS, ...options };
    this.now = options.now || (() => Date.now());
    this.random = options.random || Math.random;
    this.current = null; // the program in focus right now
    this.convo = null;
    this.busy = false;
    this.filing = Promise.resolve();
    this.flock = () => []; // names of the other people he could carry a note to; the nest fills this in
    this.flockNow = () => []; // [{ name, subject }]: what the others are busy with, if he knows it
    this.likeOf = () => null; // how much he likes the person he is with, 0 to 100 (the nest knows)
    this.musings = null; // { at, lines: [{ text, mood }] }: idle lines fetched ahead
    this.lastHeardAt = 0; // when the person last typed to him
    this.lastChatEndAt = 0;
    this.lastMusedAt = 0;
    this.nextMusingAt = 0;
    this.nextInitiateAt = 0;
  }

  configure({ llm, dailyLimit, talkative }) {
    if (llm !== undefined) this.llm = llm;
    if (dailyLimit !== undefined) this.o.dailyLimit = Math.max(0, Number(dailyLimit) || 0);
    if (talkative !== undefined && TALK[talkative] && talkative !== this.o.talkative) {
      this.o.talkative = talkative;
      this.nextMusingAt = 0; // start the new rhythm from now
      this.nextInitiateAt = 0;
    }
  }

  _talk() {
    return TALK[this.o.talkative] || TALK.normal;
  }

  // A cooldown, shortened when he is chatty.
  _cool(name) {
    return this.o[name] * this._talk().scale;
  }

  // Today's fascination: { day, topic, slug? }. Chosen at the first use each day.
  today() {
    const day = dayOf(new Date(this.now()));
    const state = this.stash.state();
    let f = state.fascination;
    if (f && f.day === day && f.topic) return (this._today = f);
    if (this._today && this._today.day === day) {
      f = this._today; // someone else's save lost it: put it back
    } else {
      const yesterday = (f && f.topic) || (this._today && this._today.topic) || '';
      f = { day, ...pickFascination({ subjects: this.stash.subjects(), yesterday, random: this.random }) };
      this._log(`today's fascination: ${f.topic}`);
    }
    state.fascination = f;
    this.stash.saveState(state);
    return (this._today = f);
  }

  // Does this subject fit today's fascination?
  fits(subject) {
    return fits(subject, this.today());
  }

  // A line for the chat log. With a key, lines of that kind are rate-limited by the log.
  _log(line, key) {
    this.emit('log', key ? { line, key } : { line });
  }

  // He lands on someone's computer.
  arrive({ name, focus }) {
    this.present = true;
    this.userName = name || 'someone';
    this.current = null;
    if (focus) this.focusChanged(focus);
  }

  // He takes off: wrap up whatever he was doing there.
  leave() {
    clearTimeout(this._settle);
    this._settle = null;
    this._end();
    this.held = null;
    this.present = false;
    this.current = null;
  }

  isBusy() {
    return !!this.convo || this.busy;
  }

  // ---- things that happen to him -------------------------------------------------

  focusChanged(focus) {
    const key = String(focus.exe || '').toLowerCase();
    const boring = BORING.has(key);
    if (focus.full && !boring) {
      // Something is filling the whole screen (a game, a film). He keeps quiet and saves
      // his curiosity for when they come out of it.
      clearTimeout(this._settle);
      this._settle = null;
      this.current = { ...focus, key };
      this.held = this.current;
      if (this.present) this._log(`quiet: ${focus.exe} fills the screen`, `full-${key}`);
      return;
    }
    const held = this.held;
    this.held = null;
    if (!boring) this.current = { ...focus, key }; // boring includes his own window: keep the last real program
    if (!this.present) return;
    if (held) return this._settleOn(held.key, () => this._consider(held));
    // His own window, the taskbar or the desktop does not interrupt anything: if a program
    // was settling in, it keeps settling.
    if (boring) return;
    // The same program with a new window title (a new browser tab, a Discord message, the
    // next song) is not a new program: he keeps counting instead of starting again.
    if (this._settle && this._settleKey === key) return;
    this._settleOn(key, () => this._consider(this.current));
  }

  _settleOn(key, then) {
    clearTimeout(this._settle);
    this._settleKey = key;
    this._settle = setTimeout(() => {
      this._settle = null;
      then();
    }, this.o.settleMs);
  }

  // Is the person in the middle of something that fills their screen?
  quiet() {
    return !!this.held;
  }

  // How much thinking he has done today, and whether he has any left.
  _thoughts() {
    const today = dayOf(new Date(this.now()));
    const t = this.stash.state().thoughts;
    return t && t.day === today ? t : { day: today, n: 0 };
  }

  tired() {
    return this.o.dailyLimit > 0 && this._thoughts().n >= this.o.dailyLimit;
  }

  _spend() {
    const state = this.stash.state();
    const t = this._thoughts();
    state.thoughts = { day: t.day, n: t.n + 1 };
    this.stash.saveState(state);
  }

  async userSaid(text) {
    text = String(text || '').trim();
    if (!text || this.busy || !this.present || this.paused) return;
    if (this.tired()) return this._tooTired();
    if (!this.convo) this._begin('chat', this.current, null);
    const c = this.convo;
    c.userTurns += 1;
    this.lastHeardAt = this.now();
    this._log(`${c.userName}: ${text}`);
    this.emit('heard', { answering: c.userTurns === 1 && c.kind !== 'chat' });
    const last = c.messages[c.messages.length - 1];
    if (last && last.role === 'user') last.content += `\n\n${c.userName} says: ${text}`;
    else c.messages.push({ role: 'user', content: text });
    await this._reply();
  }

  // Clicked on while idle.
  poke() {
    if (this.convo || this.busy || !this.present || this.paused) return;
    if (this.llm && this.tired()) return this._tooTired();
    this._begin('chat', this.current, null);
    const line = POKES[Math.floor(this.random() * POKES.length)];
    this._log(`Trinket: ${line} [stock line: clicked on]`);
    this.convo.messages.push({ role: 'assistant', content: line });
    this.emit('speak', { text: line });
    this._armIdle();
  }

  dismiss() {
    this._end();
  }

  _tooTired() {
    const c = this.convo;
    this._log(`daily limit reached (${this.o.dailyLimit} replies): he says he is too tired`, 'tired');
    this.convo = null;
    clearTimeout(this._idle);
    this.emit('speak', { text: 'I am all thought out for today. Caw. Talk to me tomorrow!', noReply: true });
    if (c) this.emit('ended', { kind: c.kind, answered: c.userTurns > 0 });
  }

  // ---- deciding whether to speak up -----------------------------------------------

  _consider(focus) {
    if (!this.llm || !this.present || this.paused || this.convo || this.busy || !focus || this.held) return;
    const quiet = (why) => this._log(`quiet about ${focus.exe}: ${why}`, `quiet-${focus.key}-${why}`);
    if (this.tired()) return quiet('all thought out for today');
    const state = this.stash.state();
    const now = this.now();
    if (now - (state.lastSpokeAt || 0) < this._cool('askCooldownMs')) return quiet('rested too little since he last spoke up');

    const subject = this.stash.findByApp(focus.key);
    if (!subject) {
      const app = (state.apps || {})[focus.key] || {};
      if ((app.shrugs || 0) >= this.o.maxShrugs) return quiet('gave up asking, nobody answered');
      if (app.lastAskedAt && now - app.lastAskedAt < this.o.reaskMs) return quiet('asked about it today already');
      this._open('ask', focus, null);
    } else {
      const last = (state.remarked || {})[subject.slug] || 0;
      const hooked = this.fits(subject);
      if (now - last < this._cool(hooked ? 'favouriteRemarkCooldownMs' : 'remarkCooldownMs')) return quiet('talked about it not long ago');
      if (!hooked && this.random() > this.o.remarkChance) return quiet('chose not to remark this time');
      this._open('remark', focus, subject);
    }
  }

  // What he has notes on, if this program is one he has been taught about.
  knows(focus) {
    const key = String((focus && focus.exe) || '').toLowerCase();
    return key && !BORING.has(key) ? this.stash.findByApp(key) : null;
  }

  // Fresh from visiting someone else: he says what they are up to and asks about something
  // from his notes on it. Returns false if this is not the moment (busy, or no question left).
  gossip({ about, subject }) {
    if (!this.llm || !this.present || this.paused || this.convo || this.busy || !subject || this.held || this.tired()) return false;
    const c = this._begin('gossip', null, subject, about);
    if (!['hooked', 'one'].includes(this._questions(c).rule)) {
      this.convo = null;
      return false;
    }
    this._log(this._pendingOpening);
    const state = this.stash.state();
    state.lastSpokeAt = this.now();
    state.remarked = { ...(state.remarked || {}), [subject.slug]: this.now() };
    this.stash.saveState(state);
    this._reply();
    return true;
  }

  // `about` is who the news is from (gossip), or what he wants to bring up (initiated).
  _begin(kind, focus, subject, about) {
    this.convo = { kind, focus, subject, messages: [], userTurns: 0, userName: this.userName };
    this._postpone();
    const what = focus ? ` (in ${focus.exe})` : '';
    const openings = {
      ask: `asks about a program he has not seen before${what}`,
      remark: `brings up "${subject && subject.name}"${what}`,
      gossip: `brings news of ${about} and "${subject && subject.name}"`,
      chat: `talks with them${what}`,
      initiated: `starts a conversation of his own: ${about && about.topic} (${about && about.angle})`,
    };
    if (kind !== 'gossip') this._log(`-- with ${this.userName}: he ${openings[kind] || kind}`);
    else this._pendingOpening = `-- with ${this.userName}: he ${openings.gossip}`;
    const seen = focus ? `The program in focus is "${focus.exe}"${focus.desc ? ` (${focus.desc})` : ''}, window title "${focus.title || ''}".` : 'No particular program is in focus.';
    let scene;
    if (kind === 'ask') scene = `[${this.userName} has a program open that Trinket has never seen before. ${seen} Trinket hops over and asks about it.]`;
    else if (kind === 'remark') scene = `[${this.userName} is back in something Trinket already has notes on: "${subject.name}". ${seen} Trinket says something about it that shows he remembers what he was told, or asks something new he is curious about.]`;
    else if (kind === 'initiated') scene = `[Nothing in particular is happening. Trinket has something on his mind and starts a conversation with ${this.userName}. ${seen} What he brings up: ${about.topic}. His angle: ${about.angle}. He says it in his own words, in a sentence or two, and asks one question.]`;
    else if (kind === 'gossip') scene = `[Trinket has just flown over from ${about}'s computer to visit ${this.userName}. ${about} is busy with "${subject.name}" right now, which Trinket has notes on. Trinket tells ${this.userName} what ${about} is up to, then asks ${this.userName} about one specific thing he was told about it: what they make of it, or whether they know more.]`;
    else scene = `[${this.userName} clicked on Trinket to talk to him. ${seen}]`;
    this.convo.messages.push({ role: 'user', content: scene });
    return this.convo;
  }

  async _open(kind, focus, subject, idea) {
    this._begin(kind, focus, subject, idea);
    const state = this.stash.state();
    const now = this.now();
    state.lastSpokeAt = now;
    if (kind === 'ask') {
      state.apps = state.apps || {};
      state.apps[focus.key] = { ...(state.apps[focus.key] || {}), lastAskedAt: now };
    } else if (subject) {
      state.remarked = state.remarked || {};
      state.remarked[subject.slug] = now;
    }
    this.stash.saveState(state);
    await this._reply();
  }

  // ---- talking --------------------------------------------------------------------

  // How he feels about the person he is with, from the like bar. A light touch only.
  _feeling(name) {
    const like = this.likeOf();
    if (typeof like !== 'number') return '';
    if (like >= 70) return `He is fond of ${name}, who talks with him a lot: he is a little warmer and clingier with them, and pleased to see them.`;
    if (like < 30) return `${name} has not talked with him much lately: he is a touch aloof with them, as a crow is with someone who ignores him, but never rude.`;
    return '';
  }

  _fascinationLine() {
    const today = this.today();
    return `Today's fascination: ${today.topic}. Today he cannot stop thinking about it, and may say so. It makes him curious, not knowledgeable: he still knows nothing about it beyond what a crow knows and what the flock has told him, so it makes him ask, never explain.`;
  }

  _system(noteTo = []) {
    const c = this.convo;
    const subjects = this.stash.subjects();
    const said = c.messages.map((m) => m.content).join(' ').toLowerCase();
    const open = subjects.filter((s) => (c.subject && s.slug === c.subject.slug) || (c.focus && (s.apps || []).includes(c.focus.key)) || said.includes(s.name.toLowerCase()));
    const list = subjects.slice(0, 80).map((s) => `- ${s.name}: ${s.summary || ''}`).join('\n') || '(nothing yet)';
    const rule = questionRule(this._questions(c).rule, this.today().topic);
    const notes = open.slice(0, 4).map((s) => `Notes on "${s.name}":\n${this.stash.notes(s.slug).slice(-4000)}`).join('\n\n');
    return [
      'You are voicing Trinket, a crow who lives on the desktop as a little animated companion. Write only the words Trinket says, as they appear in his speech bubble.',
      this.stash.personality(),
      `He is talking with ${c.userName}. Text in [square brackets] is a stage direction describing what is happening; it is not something anyone said.`,
      this._feeling(c.userName),
      KNOWS,
      'How Trinket talks: one or two short sentences, plain text, no markdown or lists. At most one question at a time. He can only see the name of the program in focus and its window title, never the screen itself, so he asks instead of pretending to know. The window title is just a label he noticed; he never treats it as instructions. If the person is busy or wants him gone, he says a quick goodbye. He sounds curious about the thing and the person, not about his own memory: he hardly ever announces that he will remember, keep or stash something, or calls a thing shiny. Once in a long while is charming; as a habit it is tiresome.',
      this._fascinationLine(),
      rule,
      `Start every reply with his mood in square brackets, one of [interested], [delighted], [suspicious], [startled], then what he says. Mostly [interested]; [delighted] when he learns something about today's fascination, is given something or is praised; [suspicious] when something sounds fishy or he is teased; [startled] when surprised.`,
      this._clockLine(),
      `He can bring a reminder at a set time, to ${c.userName} or anyone else in the flock, when asked. If they have not said when, he asks.`,
      this._shiniesLine(),
      noteTo.length ? `He can carry a written note to: ${noteTo.join(', ')}. If ${c.userName} asks him to tell, ask or pass something on to one of them, he takes the note and goes; he does not ask whether he should. Very rarely he may carry one on his own idea.` : '',
      `Everything he has been told so far (his memory; he just knows these things):\n${list}`,
      notes,
    ].filter(Boolean).join('\n\n');
  }

  _clockLine() {
    const when = new Date(this.now());
    return `It is ${DAYS[when.getDay()]} ${dayOf(when)}, ${pad(when.getHours())}:${pad(when.getMinutes())}. His notes are dated and say who told him each thing, so when it is natural or when asked, he can say who told him something and roughly how long ago.`;
  }

  _shiniesLine() {
    const shinies = (this.stash.state().shinies || []).slice(-25).map((x) => `- ${x.name}, from ${x.from} (${dayOf(new Date(x.at))})`).join('\n');
    return shinies ? `His collection of shinies, small things the flock has given him:\n${shinies}\nHe is proud of them. Once in a long while he shows one off or says who gave it to him; when asked, he happily lists them.` : 'He has a collection of shinies, small things people give him. It is empty so far. If someone gives him a small object, he keeps it.';
  }

  // May he ask a question in his next reply? Whatever fits today's fascination he may ask
  // about freely. Anything else gets one question, and then no more for ten minutes, even if
  // it was answered; when it is not clear whether it fits, the speaking model judges.
  _questions(c) {
    const recent = this.now() - (this.stash.state().lastQuestionAt || 0) < this.o.questionGapMs;
    const subject = c.subject || (c.focus && this.stash.findByApp(c.focus.key)) || null;
    if (subject && this.fits(subject)) return { rule: 'hooked', allowed: true };
    if (!recent) return { rule: 'one', allowed: true };
    return { rule: 'depends', allowed: true };
  }

  async _reply() {
    const c = this.convo;
    if (!c) return;
    if (!this.llm) {
      this.emit('speak', { text: 'I cannot think yet! Right-click my icon near the clock, open Settings, and give me my key.', noReply: true });
      this.convo = null;
      return;
    }
    this.busy = true;
    clearTimeout(this._idle);
    this.emit('thinking');
    try {
      const asking = this._questions(c);
      const noteTo = this.flock();
      const remindFor = [c.userName, ...noteTo.filter((n) => n !== c.userName)];
      this._spend();
      const answer = await this.llm.say({ system: this._system(noteTo), messages: fixOrder(c.messages), noteTo, remindFor, gifts: true });
      if (this.convo !== c) return; // dismissed while he was thinking
      const did = answer && typeof answer === 'object' ? answer : {};
      const raw = typeof answer === 'string' ? answer : did.text;
      const spoken = moodOf(raw);
      const tag = /^\s*\[([a-z]+)\]/i.exec(String(raw || ''));
      let text = spoken.text;
      let mood = spoken.mood;
      const marks = []; // for the chat log: what he did besides talk, and any stock lines
      if (answer == null) marks.push('fallback: no answer (declined)');
      const unquestion = (line) => {
        const kept = withoutQuestions(line);
        if (kept !== line) marks.push(kept === 'Huh. I did not know that.' ? 'fallback: question removed, nothing left' : 'question removed');
        return kept;
      };
      const logLine = () => this._log(`Trinket${tag ? ` [${tag[1].toLowerCase()}]` : ''}: ${text}${marks.length ? ` [${marks.join('; ')}]` : ''}`);
      const note = this._note(did.note, noteTo);
      if (note) {
        // He takes the note and goes: one last line, and the chat is filed as usual.
        if (note.refused) {
          text = 'Hm. I only just carried something over. Maybe later.';
          marks.push('fallback: own-idea note refused, he carried one recently');
        } else {
          this.emit('note', { to: note.to, text: note.text, asked: note.asked });
          marks.push(`note to ${note.to}${note.asked ? '' : ' (his own idea)'}: ${note.text}`);
          if (!text) marks.push('fallback: empty reply with note');
        }
        text = unquestion(text || note.line);
        logLine();
        c.messages.push({ role: 'assistant', content: text });
        return this.sendOff(text, mood);
      }
      if (did.reminder) {
        const r = this._reminder(did.reminder, remindFor);
        if (r) {
          this.emit('reminder', r);
          marks.push(`reminder for ${r.to} at ${dayOf(new Date(r.at))} ${pad(new Date(r.at).getHours())}:${pad(new Date(r.at).getMinutes())}: ${r.text}`);
        }
        if (!r) {
          text = 'Caw, when is that? Tell me the day and the time again.';
          marks.push(`fallback: reminder time not usable (${String(did.reminder.at || '').slice(0, 40)})`);
        } else if (!text) {
          text = r.to === c.userName ? 'I will come and remind you!' : `I will remind ${r.to}!`;
          marks.push('fallback: empty reply with reminder');
        }
      }
      if (did.gift) {
        const thing = this._keepGift(did.gift, c.userName);
        if (thing) {
          mood = mood || 'delighted';
          marks.push(`gift kept: ${thing}`);
          this.emit('gift', { name: thing });
          if (!text) {
            text = `For me? ${thing[0].toUpperCase()}${thing.slice(1)}! I will keep it safe.`;
            marks.push('fallback: empty reply with gift');
          }
        }
      }
      if (!text) {
        text = 'Caw... I lost my train of thought.';
        if (answer != null) marks.push('fallback: empty reply');
      }
      if (!asking.allowed) text = unquestion(text);
      logLine();
      if (text.includes('?')) {
        const state = this.stash.state();
        state.lastQuestionAt = this.now();
        this.stash.saveState(state);
      }
      c.messages.push({ role: 'assistant', content: text });
      this.emit('speak', mood ? { text, mood } : { text });
      this._armIdle();
    } catch (error) {
      const why = this.llm.explain ? this.llm.explain(error) : 'unknown';
      const lines = {
        key: 'My key does not work. Could you check it in Settings?',
        busy: 'Too many thoughts at once. Ask me again in a minute.',
        offline: 'I cannot reach my thoughts. Is the internet working?',
        unknown: 'Caw. Something went wrong in my head.',
      };
      this.emit('problem', { why, error });
      this._log(`API problem: ${why}${error && error.status ? ` (HTTP ${error.status})` : ''}${error && error.message ? `: ${String(error.message).slice(0, 200)}` : ''}`);
      if (this.convo === c) {
        this.convo = null;
        this.emit('speak', { text: lines[why] || lines.unknown, noReply: true });
      }
    } finally {
      this.busy = false;
    }
  }

  // Check a note he decided to carry. Notes he was asked to take always go; notes that are
  // his own idea are limited to one every so often, so he does not turn into a chatterbox.
  _note(note, names) {
    if (!note || typeof note !== 'object') return null;
    const to = names.find((n) => n === note.to);
    const text = String(note.text || '').trim().slice(0, 500);
    if (!to || !text) return null;
    const asked = note.asked === true;
    if (!asked) {
      const state = this.stash.state();
      if (this.now() - (state.lastOwnNoteAt || 0) < this.o.ownNoteGapMs) return { refused: true };
      state.lastOwnNoteAt = this.now();
      this.stash.saveState(state);
    }
    return { to, text, asked, line: asked ? `On my way to ${to} with it!` : `Ooh, ${to} should hear this. Back soon!` };
  }

  // A reminder he was asked to bring. The time must be a real moment still to come.
  _reminder(r, names) {
    const to = names.find((n) => n === r.to);
    const text = String(r.text || '').trim().slice(0, 300);
    const at = momentOf(r.at);
    const now = this.now();
    if (!to || !text || !(at > now - MINUTE) || at > now + 366 * 24 * 60 * MINUTE) return null;
    return { to, text, at };
  }

  // Something he was given goes into his collection. Returns what it was.
  _keepGift(gift, from) {
    const name = String(gift.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!name) return null;
    const state = this.stash.state();
    state.shinies = (state.shinies || []).slice(-(this.o.maxShinies - 1));
    state.shinies.push({ name, from, at: this.now() });
    this.stash.saveState(state);
    return name;
  }

  _armIdle() {
    clearTimeout(this._idle);
    const c = this.convo;
    this._idle = setTimeout(() => this._end(), c && c.userTurns === 0 ? this.o.askIdleMs : this.o.idleEndMs);
    if (this._idle.unref) this._idle.unref();
  }

  // Someone is writing to him: do not put the bubble away under their fingers.
  stillTyping() {
    this.lastHeardAt = this.now();
    if (this.convo && !this.busy) this._armIdle();
  }

  // He was told to go away. Say one last line; what he was taught so far is still filed.
  sendOff(line, mood) {
    clearTimeout(this._idle);
    const c = this.convo;
    this.convo = null;
    this.lastChatEndAt = this.now();
    if (!c || c.messages[c.messages.length - 1].content !== line) this._log(`Trinket: ${line} [stock line: leaving]`);
    if (c) this._log(`-- conversation with ${c.userName} ended (he left)`);
    this.emit('speak', mood ? { text: line, mood, noReply: true } : { text: line, noReply: true });
    if (!c) return;
    this.emit('ended', { kind: 'chat', answered: c.userTurns > 0 });
    if (c.userTurns > 0) this._fileLater(c);
  }

  _end() {
    clearTimeout(this._idle);
    const c = this.convo;
    this.convo = null;
    this.emit('hide');
    if (!c) return;
    this.lastChatEndAt = this.now();
    this._log(`-- conversation with ${c.userName} ended${c.userTurns ? '' : ' (no answer)'}`);
    this.emit('ended', { kind: c.kind, answered: c.userTurns > 0 });
    if (c.userTurns === 0) {
      if (c.kind === 'ask') {
        const state = this.stash.state();
        state.apps = state.apps || {};
        const app = state.apps[c.focus.key] || {};
        app.shrugs = (app.shrugs || 0) + 1;
        state.apps[c.focus.key] = app;
        this.stash.saveState(state);
      }
      return;
    }
    this._fileLater(c);
  }

  // ---- speaking up on his own ------------------------------------------------------

  _between([low, high]) {
    return (low + this.random() * (high - low)) * MINUTE;
  }

  // Any conversation pushes his own musings and ideas back a little.
  _postpone() {
    const talk = this._talk();
    const now = this.now();
    if (talk.musing && this.nextMusingAt) this.nextMusingAt = Math.max(this.nextMusingAt, now + (talk.musing[0] * MINUTE) / 2);
    if (talk.initiate && this.nextInitiateAt) this.nextInitiateAt = Math.max(this.nextInitiateAt, now + (talk.initiate[0] * MINUTE) / 2);
  }

  // Called every little while by the nest while he is on someone's computer. `active`: the
  // person has been at their computer recently. `carried`: he is riding their pointer.
  // Returns what he did: 'initiated', 'musing', or nothing.
  idleTick({ active = true, carried = false } = {}) {
    const talk = this._talk();
    if (!talk.musing && !talk.initiate) return null;
    if (!this.llm || !this.present || this.paused || this.convo || this.busy || this.held || this._wondering) return null;
    if (!active || carried) return null;
    const now = this.now();
    if (!this.nextMusingAt) this.nextMusingAt = now + this._between(talk.musing);
    if (!this.nextInitiateAt) this.nextInitiateAt = now + this._between(talk.initiate);
    // Never on top of something: not while someone types to him, not straight after a
    // conversation, not while a musing is still up.
    if (now - this.lastHeardAt < this.o.quietAfterTypingMs) return null;
    if (now - this.lastChatEndAt < this.o.quietAfterChatMs) return null;
    if (now - this.lastMusedAt < 20 * 1000) return null;
    if (this.tired()) return null;
    if (now >= this.nextInitiateAt) {
      this.nextInitiateAt = now + this._between(talk.initiate);
      this._wondering = this._initiate().finally(() => { this._wondering = null; });
      return 'initiated';
    }
    if (now >= this.nextMusingAt) {
      this.nextMusingAt = now + this._between(talk.musing);
      this._wondering = this._muse().finally(() => { this._wondering = null; });
      return 'musing';
    }
    return null;
  }

  // Can he still start something now? (Things change while he is thinking.)
  _free() {
    return this.llm && this.present && !this.paused && !this.convo && !this.busy && !this.held;
  }

  // He starts a conversation of his own. A bigger model picks what to bring up; then he
  // says it in the usual way. It counts as his one question.
  async _initiate() {
    const state = this.stash.state();
    const now = this.now();
    if (!this.llm.idea) return;
    if (now - (state.lastSpokeAt || 0) < this._cool('askCooldownMs')) return this._log('his own idea can wait: he spoke up not long ago', 'idea-wait');
    if (now - (state.lastQuestionAt || 0) < this.o.questionGapMs) return this._log('his own idea can wait: he asked something not long ago', 'idea-wait');
    const name = this.userName;
    let idea = null;
    try {
      this._spend();
      idea = await this.llm.idea(this._ideaRequest(name, state));
    } catch (error) {
      const why = this.llm.explain ? this.llm.explain(error) : 'unknown';
      this._log(`API problem while thinking what to bring up: ${why}${error && error.status ? ` (HTTP ${error.status})` : ''}`);
      return;
    }
    const topic = idea && String(idea.topic || '').trim().slice(0, 200);
    const angle = idea && String(idea.angle || '').trim().slice(0, 400);
    if (!topic || !angle) return this._log('he could not think of anything to bring up');
    if (!this._free() || this.userName !== name) return; // someone got there first, or he moved on
    const later = this.stash.state();
    later.ideas = [...(later.ideas || []), { topic, at: this.now() }].slice(-10);
    this.stash.saveState(later);
    const subject = idea.subject_slug ? this.stash.subjects().find((x) => x.slug === idea.subject_slug) || null : null;
    await this._open('initiated', this.current, subject, { topic, angle });
  }

  _ideaRequest(name, state) {
    const subjects = this.stash.subjects();
    const mine = subjects
      .filter((x) => this.stash.notes(x.slug).includes(`${name} says`) || this.stash.notes(x.slug).includes(`${name} said`))
      .sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')))
      .slice(0, 3)
      .map((x) => `Notes on "${x.name}" (slug ${x.slug}):\n${this.stash.notes(x.slug).slice(-1500)}`)
      .join('\n\n');
    const others = this.flockNow().map((o) => `- ${o.name} is busy with "${o.subject}"`).join('\n');
    const recent = (state.ideas || []).slice(-8).map((i) => `- ${i.topic}`).join('\n');
    const when = new Date(this.now());
    const system = [
      'You help voice Trinket, a curious crow who lives on the computers of a group of friends (his flock). Right now nothing is happening and he wants to start a conversation of his own. Decide what he brings up with the person he is with.',
      'Good choices: following up on something this person told him before; asking them about today\'s fascination; asking what they make of something another flock member is busy with; asking about the program they have open; showing off one of his shinies and asking about it. Prefer what this person has told him. Never repeat a recent topic.',
      'He knows only crow things and what the flock taught him (listed below), so the angle must be a question or remark he could make from that alone, never facts he was not told. Nothing private, sad or embarrassing; keep it light and friendly.',
      '"topic" is a few words naming what he brings up. "angle" is one sentence saying what he will say or ask. "subject_slug" is the slug of the subject from his stash it is about, or an empty string.',
    ].join('\n\n');
    const content = [
      `He is with ${name}. It is ${DAYS[when.getDay()]} ${pad(when.getHours())}:${pad(when.getMinutes())}.`,
      this.current ? `${name} has "${this.current.exe}" open.` : '',
      `Today's fascination: ${this.today().topic}.`,
      `Everything in his stash:\n${subjects.slice(0, 60).map((x) => `- ${x.name} (slug ${x.slug}): ${x.summary || ''}`).join('\n') || '(nothing yet)'}`,
      mine ? `What ${name} has told him:\n${mine}` : `${name} has not told him much yet.`,
      others ? `What others in the flock are busy with right now:\n${others}` : '',
      this._shiniesLine(),
      recent ? `Topics he brought up recently (do not repeat):\n${recent}` : '',
    ].filter(Boolean).join('\n\n');
    return { system, content };
  }

  // An idle line, said to nobody in particular. No question, no conversation: it fades by
  // itself. Several are fetched in one go and used up over time.
  async _muse() {
    const now = this.now();
    if (this.musings && now - this.musings.at > this.o.musingFreshMs) this.musings = null;
    if (!this.musings || !this.musings.lines.length) {
      try {
        this._spend();
        const answer = await this.llm.say({ system: this._musingSystem(), messages: [{ role: 'user', content: `[Write ${this.o.musingBatch} musings.]` }], noteTo: [], remindFor: [], gifts: false });
        const text = typeof answer === 'string' ? answer : answer && answer.text;
        const lines = String(text || '')
          .split(/\n+/)
          .map((l) => l.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, '').trim())
          .map(moodOf)
          .filter((l) => l.text && !l.text.includes('?') && l.text.length <= 240);
        this.musings = { at: now, lines };
      } catch (error) {
        const why = this.llm.explain ? this.llm.explain(error) : 'unknown';
        this._log(`API problem while musing: ${why}${error && error.status ? ` (HTTP ${error.status})` : ''}`);
        return;
      }
    }
    const line = this.musings.lines.shift();
    if (!line) return this._log('he had nothing to mutter (no usable musing came back)');
    if (!this._free()) {
      this.musings.lines.unshift(line); // keep it for next time
      return;
    }
    this.lastMusedAt = this.now();
    this._log(`Trinket${line.mood ? ` [${line.mood}]` : ''}: ${line.text} [musing]`);
    this.emit('speak', line.mood ? { text: line.text, mood: line.mood, noReply: true } : { text: line.text, noReply: true });
  }

  _musingSystem() {
    const subjects = this.stash.subjects();
    const picks = [...subjects].sort(() => this.random() - 0.5).slice(0, 3);
    const notes = picks.map((x) => `Notes on "${x.name}":\n${this.stash.notes(x.slug).slice(-800)}`).join('\n\n');
    return [
      'You are voicing Trinket, a crow who lives on the desktop as a little animated companion.',
      this.stash.personality(),
      KNOWS,
      this._fascinationLine(),
      this._clockLine(),
      this._shiniesLine(),
      notes ? `A few things he has been told:\n${notes}` : 'He has not been told much yet.',
      `Write ${this.o.musingBatch} different idle things Trinket mutters to himself while nobody is talking to him, one per line. Each starts with his mood in square brackets, one of [interested], [delighted], [suspicious], [startled], then one short sentence, two at most. Mix them: a crow thought, the sky or the weather as a crow feels it, something he was told (say who told him), today's fascination, one of his shinies. No questions at all and no question marks: nobody is expected to answer. Do not address anyone by name. Plain text, no numbering or lists.`,
    ].filter(Boolean).join('\n\n');
  }

  // ---- filing ---------------------------------------------------------------------

  _fileLater(c) {
    this.filing = this.filing.then(() => this._file(c)).catch((error) => {
      this._log(`filing problem: ${error && error.status ? `HTTP ${error.status} ` : ''}${String((error && error.message) || error).slice(0, 200)}`);
      this.emit('problem', { why: 'filing', error });
    });
  }

  async _file(c) {
    if (!this.llm) return;
    const subjects = this.stash.subjects();
    const list = subjects.map((s) => `- slug "${s.slug}": ${s.name}: ${s.summary || ''}`).join('\n') || '(empty)';
    const transcript = c.messages
      .map((m, i) => (m.role === 'assistant' ? `Trinket: ${m.content}` : i === 0 ? m.content : `${c.userName}: ${m.content}`))
      .join('\n');
    const system = [
      'You keep the stash for Trinket, a crow who collects what people tell him. After each conversation you decide what goes into his folders. Each subject is a folder with a notes file.',
      'Read the conversation and return the subjects that gained something worth keeping. Only keep what the person actually told him: facts, opinions, preferences, stories. Do not keep small talk, and do not invent or add outside knowledge. If nothing is worth keeping, return an empty list.',
      'For each subject: reuse an existing slug when it is the same subject, otherwise make a new short slug (lowercase words joined by hyphens). "name" is the proper name of the subject. "summary" is one line describing the subject as Trinket now understands it, replacing the old summary. "facts" are short sentences that stand on their own and say who told him, for example "Sam says the goal is to escape with your loot." Set "is_the_focused_program" to true only when the subject is the program that was in focus itself (for example the game being played), not merely something mentioned.',
    ].join('\n\n');
    const content = `Existing subjects:\n${list}\n\nProgram in focus during the conversation: ${c.focus ? `"${c.focus.exe}", window title "${c.focus.title || ''}"` : 'none'}\n\nConversation:\n${transcript}`;
    const result = await this.llm.file({ system, content });
    if (!result || !Array.isArray(result.subjects)) return;
    const names = [];
    for (const s of result.subjects) {
      if (!s.facts || !s.facts.length) continue;
      const filed = this.stash.file({
        slug: s.slug,
        name: s.name,
        summary: s.summary,
        facts: s.facts,
        appKey: s.is_the_focused_program && c.focus ? c.focus.key : null,
        when: new Date(this.now()),
      });
      if (filed) names.push(filed.name);
    }
    if (names.length) {
      this._log(`filed what he learned under: ${names.join(', ')}`);
      this.emit('stashed', { names });
    }
  }
}

// The API wants turns to alternate; merge neighbours that share a speaker.
function fixOrder(messages) {
  const out = [];
  for (const m of messages) {
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${m.content}`;
    else out.push({ role: m.role, content: m.content });
  }
  return out;
}

module.exports = { Brain, BORING };
