const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stash } = require('../src/brain/stash');
const { Brain } = require('../src/brain/brain');

const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function setup(extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trinket-'));
  const stash = new Stash(root);
  const calls = { say: [], file: [] };
  const llm = {
    async say(req) { calls.say.push(req); return `reply ${calls.say.length}`; },
    async file(req) {
      calls.file.push(req);
      return { subjects: [{ slug: 'Escape From Tarkov!', name: 'Escape from Tarkov', summary: 'A hardcore extraction shooter.', facts: ['Sam says you have to escape with your loot.'], is_the_focused_program: true }] };
    },
  };
  let clock = 1_000_000_000;
  const brain = new Brain({ stash, llm, options: { settleMs: 5, idleEndMs: 5000, now: () => clock, random: () => 0, ...extra } });
  brain.arrive({ name: 'Sam' });
  const events = [];
  for (const e of ['thinking', 'speak', 'hide', 'stashed']) brain.on(e, (d) => events.push([e, d]));
  return { root, stash, llm, calls, brain, events, tick: (ms) => { clock += ms; } };
}

const tarkov = { exe: 'EscapeFromTarkov', title: 'EscapeFromTarkov', desc: '' };

test('asks about an unknown program, files the answer, and remembers it', async () => {
  const t = setup();
  t.brain.focusChanged(tarkov);
  await wait(30);
  assert.equal(t.calls.say.length, 1);
  assert.match(t.calls.say[0].messages[0].content, /never seen before/);
  assert.match(t.calls.say[0].messages[0].content, /EscapeFromTarkov/);
  assert.deepEqual(t.events.at(-1), ['speak', { text: 'reply 1' }]);

  await t.brain.userSaid('It is a game where you escape with loot');
  assert.equal(t.calls.say.length, 2);
  const roles = t.calls.say[1].messages.map((m) => m.role);
  assert.deepEqual(roles, ['user', 'assistant', 'user']);

  t.brain.dismiss();
  await t.brain.filing;
  assert.equal(t.calls.file.length, 1);
  assert.match(t.calls.file[0].content, /Sam: It is a game/);
  const notes = fs.readFileSync(path.join(t.root, 'stash', 'escape-from-tarkov', 'notes.md'), 'utf8');
  assert.match(notes, /# Escape from Tarkov/);
  assert.match(notes, /- Sam says you have to escape with your loot\./);
  assert.equal(t.stash.findByApp('escapefromtarkov').slug, 'escape-from-tarkov');
  assert.deepEqual(t.events.at(-1), ['stashed', { names: ['Escape from Tarkov'] }]);

  // Coming back later: he knows it now, so he remarks using his notes instead of asking.
  t.tick(3 * 60 * 60 * 1000);
  t.brain.focusChanged({ exe: 'notepad', title: 'x' });
  t.brain.focusChanged(tarkov);
  await wait(30);
  assert.equal(t.calls.say.length, 3);
  assert.match(t.calls.say[2].messages[0].content, /already has notes/);
  assert.match(t.calls.say[2].system, /Sam says you have to escape/);
});

test('stays quiet for boring programs, during cooldown, and when he is not there', async () => {
  const t = setup();
  t.brain.focusChanged({ exe: 'explorer', title: '' });
  await wait(30);
  assert.equal(t.calls.say.length, 0);

  t.brain.leave();
  t.brain.focusChanged(tarkov);
  t.brain.poke();
  await t.brain.userSaid('hello?');
  await wait(30);
  assert.equal(t.calls.say.length, 0);

  // He lands while the program is already open, and asks about it.
  t.brain.arrive({ name: 'Riley', focus: tarkov });
  await wait(30);
  assert.equal(t.calls.say.length, 1);
  assert.match(t.calls.say[0].messages[0].content, /Riley has a program open/);
  t.brain.dismiss();

  // Just spoke: a different unknown program does not make him pop up again yet.
  t.brain.focusChanged({ exe: 'blender', title: 'Blender' });
  await wait(30);
  assert.equal(t.calls.say.length, 1);
});

test('he is told to know only crow things and his stash', async () => {
  const t = setup();
  t.brain.poke();
  await t.brain.userSaid('what is minecraft?');
  assert.match(t.calls.say[0].system, /knows nothing else about the human world/);
  assert.match(t.calls.say[0].system, /asks to be taught/);
  t.brain.dismiss();
  await t.brain.filing;
});

test('gives up on a program after being ignored twice', async () => {
  const t = setup();
  for (let i = 0; i < 4; i++) {
    t.tick(25 * 60 * 60 * 1000);
    t.brain.focusChanged(tarkov);
    await wait(30);
    t.brain.dismiss();
  }
  assert.equal(t.calls.say.length, 2);
  assert.equal(t.calls.file.length, 0);
});

test('poke opens a chat without calling Claude until the person speaks', async () => {
  const t = setup();
  t.brain.poke();
  assert.equal(t.calls.say.length, 0);
  assert.equal(t.events.at(-1)[0], 'speak');
  await t.brain.userSaid('hello');
  assert.deepEqual(t.calls.say[0].messages.map((m) => m.role), ['user', 'assistant', 'user']);
  t.brain.dismiss();
  await t.brain.filing;
});

test('without a key he explains instead of failing', async () => {
  const t = setup();
  t.brain.configure({ llm: null });
  t.brain.poke();
  await t.brain.userSaid('hi');
  assert.match(t.events.at(-1)[1].text, /Settings/);
});

test('an unanswered question goes away by itself; typing keeps him waiting', async () => {
  const t = setup({ askIdleMs: 600 });
  t.brain.focusChanged(tarkov);
  await until(() => t.events.at(-1) && t.events.at(-1)[0] === 'speak');
  await wait(350);
  t.brain.stillTyping(); // someone is writing an answer: the wait starts over
  await wait(400); // past the first deadline, well short of the new one
  assert.equal(t.events.at(-1)[0], 'speak');
  await until(() => t.events.at(-1)[0] === 'hide');
});

test('his character: an untouched old description is replaced, an edited one is kept', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trinket-who-'));
  const first = "# Trinket\n\nTrinket is a small, clever crow who lives on people's computers.\n\n- Endlessly curious. He loves learning what people are doing and why they like it.\n- Collects facts the way crows collect shiny things, and is proud of his stash.\n- Playful and a little cheeky, never rude. Warm toward the people he visits.\n- Talks in short, simple sentences. Sometimes a \"caw\" slips out, but not every time.\n- He is a crow: he does not understand everything about human things, and says so.\n";
  fs.writeFileSync(path.join(root, 'personality.md'), first);
  assert.match(new Stash(root).personality(), /Plain curiosity/);
  fs.writeFileSync(path.join(root, 'personality.md'), 'Trinket is a pirate crow.');
  assert.equal(new Stash(root).personality(), 'Trinket is a pirate crow.');
});

// A crow who would ask a question in every single reply, if allowed.
function nosy(extra = {}) {
  const t = setup(extra);
  t.llm.say = async (req) => { t.calls.say.push(req); return 'Shiny! What else does it do?'; };
  return t;
}
const sheets = { exe: 'excel', title: 'Budget', desc: '' };

test('something ordinary gets one question; after that, more only if it fits today\'s fascination', async () => {
  const t = nosy();
  t.llm.file = async () => ({ subjects: [{ slug: 'excel', name: 'Excel', summary: 'A grid for sums.', facts: ['Sam says it is for the household budget.'], is_the_focused_program: true }] });
  t.brain.focusChanged(sheets);
  await until(() => t.events.some((e) => e[0] === 'speak'));
  assert.match(t.events.at(-1)[1].text, /\?/); // his one question
  assert.match(t.calls.say[0].system, /may ask one question in this reply/);
  // random() is 0 here, so today's fascination is the first topic in the list.
  assert.match(t.calls.say[0].system, /Today's fascination: games where people shoot at each other/);
  await t.brain.userSaid('It is for the budget');
  assert.match(t.calls.say[1].system, /If what he has been told shows this fits today's fascination \(games where people shoot at each other\)/);
  assert.match(t.calls.say[1].system, /If it is anything else, or it is not clear yet, this reply must not contain a question/);
  t.brain.dismiss();
  await t.brain.filing;
  assert.equal(t.brain.fits(t.stash.findByApp('excel')), false);

  // Ten minutes after his question, he may ask one again.
  t.tick(11 * 60 * 1000);
  t.brain.poke();
  await t.brain.userSaid('and a chart');
  assert.match(t.calls.say.at(-1).system, /may ask one question in this reply/);
});

test('what fits today\'s fascination keeps him asking', async () => {
  const t = nosy();
  t.llm.file = async () => ({ subjects: [{ slug: 'tarkov', name: 'Escape from Tarkov', summary: 'A hardcore extraction shooter.', facts: ['Sam says it is a shooter.'], is_the_focused_program: true }] });
  t.brain.focusChanged(tarkov);
  await until(() => t.events.some((e) => e[0] === 'speak'));
  await t.brain.userSaid('It is a shooter where you escape with loot');
  t.brain.dismiss();
  await t.brain.filing;
  assert.equal(t.brain.fits(t.stash.findByApp('escapefromtarkov')), true);

  t.tick(60 * 1000);
  t.brain.poke();
  await t.brain.userSaid('I found a rare rifle');
  assert.match(t.calls.say.at(-1).system, /this fits today's fascination \(games where people shoot at each other\), so he is hooked/);
  assert.match(t.events.at(-1)[1].text, /\?/);
});

test('his mood comes with his words, and is not shown as text', async () => {
  const t = setup();
  t.llm.say = async () => '[delighted] A shooter! Tell me everything.';
  await t.brain.userSaid('it is a shooter');
  assert.deepEqual(t.events.at(-1), ['speak', { text: 'A shooter! Tell me everything.', mood: 'delighted' }]);
  t.llm.say = async () => '[grumpy] Hm.';
  await t.brain.userSaid('ok');
  assert.deepEqual(t.events.at(-1), ['speak', { text: 'Hm.' }]); // a mood he has no face for
});

test('while something fills the screen he keeps quiet, and asks once they come out of it', async () => {
  const t = setup();
  t.brain.focusChanged({ ...tarkov, full: true });
  await wait(40);
  assert.equal(t.calls.say.length, 0);
  assert.equal(t.brain.quiet(), true);
  t.brain.focusChanged({ exe: 'explorer', title: '', desc: '' }); // back at the desktop
  await wait(40);
  assert.equal(t.calls.say.length, 1);
  assert.match(t.calls.say[0].messages[0].content, /EscapeFromTarkov/);
});

test('a daily limit: after that many replies he is too tired until tomorrow', async () => {
  const t = setup({ dailyLimit: 2 });
  await t.brain.userSaid('one');
  await t.brain.userSaid('two');
  assert.equal(t.calls.say.length, 2);
  await t.brain.userSaid('three');
  assert.equal(t.calls.say.length, 2);
  assert.match(t.events.at(-1)[1].text, /thought out for today/);
  t.brain.focusChanged(tarkov); // he does not start anything by himself either
  await wait(30);
  assert.equal(t.calls.say.length, 2);
  t.tick(24 * 60 * 60 * 1000);
  await t.brain.userSaid('good morning');
  assert.equal(t.calls.say.length, 3);
  t.brain.configure({ dailyLimit: 0 }); // no limit at all
  for (let i = 0; i < 4; i += 1) await t.brain.userSaid('more');
  assert.equal(t.calls.say.length, 7);
});

test('reminders need a real time still to come; gifts go into his collection', async () => {
  const t = setup();
  const reminders = [];
  t.brain.on('reminder', (r) => reminders.push(r));
  t.brain.flock = () => ['Riley'];
  let asked;
  t.llm.say = async (req) => { asked = req; return { text: '[interested] I will!', reminder: { to: 'Sam', text: 'Take the bins out.', at: '1970-01-12 20:30' } }; };
  await t.brain.userSaid('remind me at half eight to take the bins out');
  assert.deepEqual(asked.remindFor, ['Sam', 'Riley']);
  assert.match(asked.system, /It is Monday 1970-01-12/);
  assert.deepEqual(reminders, [{ to: 'Sam', text: 'Take the bins out.', at: new Date(1970, 0, 12, 20, 30).getTime() }]);
  assert.equal(t.events.at(-1)[1].text, 'I will!');

  t.llm.say = async () => ({ text: 'Done!', reminder: { to: 'Sam', text: 'Too late.', at: '1969-12-31 10:00' } });
  await t.brain.userSaid('remind me yesterday');
  assert.equal(reminders.length, 1);
  assert.match(t.events.at(-1)[1].text, /when is that/);

  t.llm.say = async () => ({ text: null, gift: { name: 'a blue bottle cap' } });
  await t.brain.userSaid('here, have this bottle cap');
  assert.deepEqual(t.events.at(-1), ['speak', { text: 'For me? A blue bottle cap! I will keep it safe.', mood: 'delighted' }]);
  assert.deepEqual(t.stash.state().shinies.map((x) => [x.name, x.from]), [['a blue bottle cap', 'Sam']]);
  t.llm.say = async (req) => { asked = req; return 'Hm.'; };
  await t.brain.userSaid('what do you have?');
  assert.match(asked.system, /- a blue bottle cap, from Sam \(1970-01-12\)/);
});
