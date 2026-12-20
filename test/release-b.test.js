// Today's fascination, musings, conversations he starts himself, and how talkative he is.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stash } = require('../src/brain/stash');
const { Brain } = require('../src/brain/brain');
const { Nest } = require('../src/nest/nest');
const { pickFascination, fits, TOPICS } = require('../src/brain/fascination');

const MINUTE = 60 * 1000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, ms = 2000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await wait(5);
  }
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trinket-b-'));

function setup(extra = {}, { musings = '[interested] The wind is up.\n[delighted] My cap gleams.\nIs it raining?\n[suspicious] That box beeps.' } = {}) {
  const stash = new Stash(tmp());
  const calls = { say: [], idea: [] };
  const llm = {
    async say(req) {
      calls.say.push(req);
      if (/musings/.test(req.messages[0].content)) return musings;
      return '[interested] So, what do you think of bottle caps?';
    },
    async idea(req) { calls.idea.push(req); return { topic: 'bottle caps', angle: 'Ask Sam where bottle caps come from.', subject_slug: '' }; },
    async file() { return { subjects: [] }; },
  };
  let clock = new Date(2026, 11, 20, 15, 0).getTime();
  const brain = new Brain({ stash, llm, options: { settleMs: 5, now: () => clock, random: () => 0.5, ...extra } });
  const events = [];
  for (const e of ['speak', 'hide']) brain.on(e, (d) => events.push([e, d]));
  const lines = [];
  brain.on('log', (e) => lines.push(e.line));
  brain.arrive({ name: 'Sam' });
  return { stash, brain, llm, calls, events, lines, tick: (ms) => { clock += ms; }, now: () => clock };
}

// Runs the nest's idle check the way it is run every 20 seconds, for `minutes`.
async function idle(t, minutes, opts) {
  const did = [];
  for (let m = 0; m < minutes * 3; m++) {
    t.tick(20 * 1000);
    const r = t.brain.idleTick(opts);
    if (r) {
      did.push(r);
      await t.brain._wondering;
      // Let him finish whatever he started, like a person would.
      if (t.brain.convo) t.brain.dismiss();
    }
  }
  return did;
}

test('today\'s fascination: one a day, never the same as yesterday, sometimes from his stash', () => {
  assert.ok(TOPICS.length >= 30);
  const seen = new Set(TOPICS.map((x) => x.topic));
  assert.equal(seen.size, TOPICS.length);
  for (let i = 0; i < 200; i++) {
    const yesterday = TOPICS[i % TOPICS.length].topic;
    assert.notEqual(pickFascination({ yesterday }).topic, yesterday);
  }
  const subjects = [{ slug: 'tarkov', name: 'Escape from Tarkov' }];
  assert.deepEqual(pickFascination({ subjects, random: () => 0.1 }), { topic: 'Escape from Tarkov', slug: 'tarkov' });
  assert.notEqual(pickFascination({ subjects, yesterday: 'Escape from Tarkov', random: () => 0.1 }).topic, 'Escape from Tarkov');

  const t = setup();
  const first = t.brain.today();
  assert.deepEqual(t.brain.today(), first);
  t.tick(3 * 60 * MINUTE);
  assert.deepEqual(t.brain.today(), first); // same day
  t.tick(24 * 60 * MINUTE);
  const next = t.brain.today();
  assert.notEqual(next.topic, first.topic);
  assert.equal(t.stash.state().fascination.topic, next.topic);
  assert.ok(t.lines.some((l) => l === `today's fascination: ${next.topic}`));
  assert.equal(fits({ name: 'Rail Simulator', summary: 'a train game' }, { topic: 'trains and big machines' }), true);
  assert.equal(fits({ name: 'Excel', summary: 'a grid for sums' }, { topic: 'trains and big machines' }), false);
});

test('his description: the shipped one moves on to daily fascinations, an edited one is kept', () => {
  const root = tmp();
  const stash = new Stash(root);
  const now = stash.personality();
  assert.match(now, /Every day something different/);
  assert.doesNotMatch(now, /Two things fascinate him/);
  assert.match(now, /## How he sounds/); // his voice is unchanged
  // The description shipped just before this one is recognised and moved on too.
  const before = '608a515b9ea55486dac0d36da360a1db465e4da929557b7e1b9839693836b91b';
  assert.ok(fs.readFileSync(path.join(__dirname, '../src/brain/stash.js'), 'utf8').includes(before));
  fs.writeFileSync(path.join(root, 'personality.md'), '# Trinket\n\nMy own crow.\n');
  new Stash(root);
  assert.equal(fs.readFileSync(path.join(root, 'personality.md'), 'utf8'), '# Trinket\n\nMy own crow.\n');
});

test('Normal: he mutters every 8 to 15 minutes and starts a chat every 20 to 40', async () => {
  const t = setup();
  const did = await idle(t, 120);
  const musings = did.filter((d) => d === 'musing').length;
  const initiated = did.filter((d) => d === 'initiated').length;
  assert.ok(musings >= 6 && musings <= 14, `musings: ${musings}`);
  assert.ok(initiated >= 3 && initiated <= 6, `initiated: ${initiated}`);
  // Musings: no reply box, never a question, fetched four at a time.
  const muttered = t.events.filter(([e, d]) => e === 'speak' && d.noReply);
  assert.ok(muttered.length >= 6);
  for (const [, d] of muttered) assert.ok(!d.text.includes('?'));
  assert.ok(t.calls.say.filter((r) => /musings/.test(r.messages[0].content)).length <= Math.ceil(muttered.length / 3) + 1);
  assert.ok(t.lines.some((l) => /\[musing\]$/.test(l)));
  // His own conversations: a bigger model chooses, he asks, it is his one question.
  assert.ok(t.calls.idea.length >= 3);
  assert.match(t.calls.idea[0].content, /He is with Sam/);
  assert.match(t.calls.idea[0].content, /Today's fascination: /);
  const opened = t.calls.say.find((r) => /starts a conversation with Sam/.test(r.messages[0].content));
  assert.match(opened.messages[0].content, /What he brings up: bottle caps/);
  assert.match(opened.system, /may ask one question in this reply/);
  assert.ok(t.lines.some((l) => /starts a conversation of his own: bottle caps/.test(l)));
  assert.ok(t.stash.state().ideas.length >= 3);
});

test('Chatty is about twice as often; Quiet is how he always was', async () => {
  const chatty = setup({ talkative: 'chatty' });
  const did = await idle(chatty, 120);
  assert.ok(did.length >= 22, `chatty did ${did.length}`);

  const quiet = setup({ talkative: 'quiet' });
  assert.deepEqual(await idle(quiet, 120), []);
  assert.equal(quiet.calls.say.length, 0);

  // Switching in Settings takes effect without a restart.
  quiet.brain.configure({ talkative: 'normal' });
  assert.ok((await idle(quiet, 60)).length > 0);
});

test('he never starts anything during full-screen, when tired, away, carried, or right after being typed to', async () => {
  const t = setup();
  t.brain.focusChanged({ exe: 'game', title: 'game', full: true });
  assert.deepEqual(await idle(t, 60), []);
  t.brain.focusChanged({ exe: 'game', title: 'game', full: false });
  t.brain.dismiss();

  assert.deepEqual(await idle(t, 60, { carried: true }), []);
  assert.deepEqual(await idle(t, 60, { active: false }), []);

  const tired = setup({ dailyLimit: 1 });
  await tired.brain.userSaid('hello');
  tired.brain.dismiss();
  assert.deepEqual(await idle(tired, 60), []);

  // Typing to him: nothing for a minute after the last keystroke.
  const u = setup();
  u.brain.nextMusingAt = u.now() - 1;
  u.brain.lastChatEndAt = u.now() - 10 * MINUTE;
  u.brain.stillTyping();
  u.tick(30 * 1000);
  assert.equal(u.brain.idleTick(), null);
  u.tick(31 * 1000);
  assert.equal(u.brain.idleTick(), 'musing');
});

test('a musing does not open a conversation; clicking him afterwards starts a normal one', async () => {
  const t = setup();
  t.brain.nextMusingAt = t.now() - 1;
  t.brain.nextInitiateAt = t.now() + 60 * MINUTE;
  assert.equal(t.brain.idleTick(), 'musing');
  await t.brain._wondering;
  assert.equal(t.brain.convo, null);
  const [kind, said] = t.events.at(-1);
  assert.equal(kind, 'speak');
  assert.equal(said.noReply, true);
  assert.equal(said.text, 'The wind is up.');
  assert.equal(said.mood, undefined); // [interested] is his usual face
  assert.equal(t.stash.state().lastQuestionAt, undefined);
  t.brain.poke();
  assert.ok(t.brain.convo);
});

test('a musing with nothing usable says nothing, and is logged', async () => {
  const t = setup({}, { musings: 'What is that?\nWho goes there?' });
  t.brain.nextMusingAt = t.now() - 1;
  t.brain.nextInitiateAt = t.now() + 60 * MINUTE;
  t.brain.idleTick();
  await t.brain._wondering;
  assert.equal(t.events.length, 0);
  assert.ok(t.lines.some((l) => /nothing to mutter/.test(l)));
});

test('his own conversation waits if he asked something recently, and gives way to the person', async () => {
  const t = setup();
  const state = t.stash.state();
  state.lastQuestionAt = t.now() - MINUTE;
  t.stash.saveState(state);
  t.brain.nextInitiateAt = t.now() - 1;
  t.brain.nextMusingAt = t.now() + 60 * MINUTE;
  t.brain.idleTick();
  await t.brain._wondering;
  assert.equal(t.calls.idea.length, 0);

  // The person clicks him while he is still deciding what to bring up.
  const u = setup();
  let release;
  u.llm.idea = () => new Promise((r) => { release = r; });
  u.brain.nextInitiateAt = u.now() - 1;
  u.brain.nextMusingAt = u.now() + 60 * MINUTE;
  u.brain.idleTick();
  u.brain.poke();
  release({ topic: 'x', angle: 'y', subject_slug: '' });
  await u.brain._wondering;
  assert.equal(u.brain.convo.kind, 'chat');
  assert.equal(u.calls.say.length, 0);
});

test('the nest: idle talk only while the person is active and he is not busy or carried; it counts toward the like bar', async (t) => {
  const stash = new Stash(tmp());
  const said = [];
  const llm = {
    async say(req) { said.push(req); return /musings/.test(req.messages[0].content) ? '[interested] Wind.\n[interested] Rain.' : '[interested] Hello?'; },
    async idea() { return { topic: 't', angle: 'a', subject_slug: '' }; },
    async file() { return { subjects: [] }; },
  };
  let clock = 1_000_000_000;
  const brain = new Brain({ stash, llm, options: { settleMs: 5, now: () => clock, random: () => 0.5 } });
  const nest = new Nest({ brain, stash, options: { flightMs: 5, tickMs: 1e9, minStayMs: 600 * MINUTE, maxStayMs: 600 * MINUTE, now: () => clock, random: () => 0 } });
  t.after(() => nest.stop());
  const events = [];
  const handle = nest.join({ id: 'a', name: 'Sam', send: (e) => events.push(e) });
  await until(() => nest.location === 'a');
  brain.nextMusingAt = clock + 1;
  brain.nextInitiateAt = clock + 600 * MINUTE;

  handle.carried(true);
  clock += 5 * MINUTE;
  handle.active();
  nest.tick();
  assert.equal(said.length, 0);
  handle.carried(false);
  nest.tick();
  await until(() => events.some((e) => e.type === 'speak' && e.noReply));

  // Gone from the computer: nothing.
  brain.nextMusingAt = clock + 1;
  clock += 4 * MINUTE;
  const before = said.length;
  brain.idleTick({ active: false });
  assert.equal(said.length, before);

  // Answering his own conversation raises the bar by 5; each message after by 3.
  handle.active();
  brain.nextInitiateAt = clock - 1;
  brain.idleTick({ active: true });
  await brain._wondering;
  assert.equal(brain.convo.kind, 'initiated');
  const like = nest.likeOf('a');
  await handle.say('They come from bottles');
  assert.ok(Math.abs(nest.likeOf('a') - like - 5) < 0.01);
  assert.match(said.at(-1).system, /Today's fascination/);
});

test('the speaking model hears how he feels about the person, lightly', async () => {
  const t = setup();
  t.brain.likeOf = () => 85;
  await t.brain.userSaid('hi');
  assert.match(t.calls.say.at(-1).system, /He is fond of Sam/);
  t.brain.likeOf = () => 10;
  await t.brain.userSaid('hi again');
  assert.match(t.calls.say.at(-1).system, /a touch aloof with them/);
  t.brain.likeOf = () => 50;
  await t.brain.userSaid('and again');
  assert.doesNotMatch(t.calls.say.at(-1).system, /fond of Sam|aloof/);
});

test('filing no longer marks favourites', async () => {
  const t = setup();
  let asked = null;
  t.llm.file = async (req) => { asked = req; return { subjects: [] }; };
  await t.brain.userSaid('hello');
  t.brain.dismiss();
  await t.brain.filing;
  assert.doesNotMatch(asked.system, /is_a_favourite_interest/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../src/brain/llm.js'), 'utf8'), /is_a_favourite_interest/);
});
