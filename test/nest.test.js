const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stash } = require('../src/brain/stash');
const { Brain } = require('../src/brain/brain');
const { Nest, sentAway } = require('../src/nest/nest');
const { serveNest } = require('../src/nest/server');
const { connectToNest } = require('../src/perch/remote');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await wait(10);
  }
};

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trinket-nest-'));
  const stash = new Stash(root);
  const said = [];
  const llm = {
    async say(req) { said.push(req); return `reply ${said.length}`; },
    async file() { return { subjects: [] }; },
  };
  let clock = 1_000_000_000;
  const brain = new Brain({ stash, llm, options: { settleMs: 5, now: () => clock, random: () => 0 } });
  const nest = new Nest({ brain, stash, options: { flightMs: 20, goodbyeMs: 20, tickMs: 1e9, minStayMs: 60000, maxStayMs: 60000, now: () => clock, random: () => 0 } });
  const join = (id, name) => {
    const events = [];
    const handle = nest.join({ id, name, send: (e) => events.push(e) });
    const last = (type) => events.filter((e) => e.type === type).at(-1);
    return { id, events, handle, last, here: () => (last('where') || {}).here === true };
  };
  return { root, stash, brain, nest, said, join, tick: (ms) => { clock += ms; } };
}

test('there is one Trinket: he is on one computer at a time and only talks there', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  const riley = s.join('b', 'Riley');
  await wait(50);
  assert.equal(riley.here(), false);
  assert.equal(riley.last('where').at, 'Sam');

  // Riley's programs are not his business while he is with Sam.
  riley.handle.focus({ exe: 'blender', title: 'Blender' });
  riley.handle.say('hello?');
  await wait(40);
  assert.equal(s.said.length, 0);

  sam.handle.focus({ exe: 'EscapeFromTarkov', title: 'EscapeFromTarkov' });
  await until(() => sam.last('speak'));
  assert.match(s.said[0].messages[0].content, /Sam has a program open/);
  assert.equal(riley.events.some((e) => e.type === 'speak'), false);
});

test('calling him over: he finishes his conversation, then flies', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  const riley = s.join('b', 'Riley');
  sam.handle.poke();
  await sam.handle.say('hi');
  assert.ok(s.brain.isBusy());

  riley.handle.poke();
  assert.match(riley.last('notice').text, /busy with Sam/);
  assert.equal(riley.here(), false);

  sam.handle.dismiss();
  await until(() => riley.here());
  assert.equal(sam.here(), false);
  // Each side is told who he is flying to or from, so he can leave in their direction.
  assert.deepEqual(sam.last('away'), { type: 'away', on: true, toward: 'Riley' });
  assert.deepEqual(riley.last('away'), { type: 'away', on: false, from: 'Sam' });
  assert.equal(sam.last('where').at, 'Riley');
  await until(() => riley.last('speak')); // he greets whoever called him
});

test('shooing sends him elsewhere, and he wanders on after his stay', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  const riley = s.join('b', 'Riley');

  sam.handle.shoo(60);
  await until(() => riley.here());
  assert.ok(sam.last('where').shooUntil > 0);

  // His stay with Riley runs out, but Sam is off limits: he stays put.
  s.tick(2 * 60 * 1000);
  sam.handle.active();
  riley.handle.active();
  s.nest.tick();
  await wait(60);
  assert.equal(riley.here(), true);

  // Once the shoo has run out he is free to wander back.
  s.tick(61 * 60 * 1000);
  sam.handle.active();
  riley.handle.active();
  s.nest.tick();
  await until(() => sam.here());
  assert.equal(sam.last('where').shooUntil, 0);
});

test('alone and shooed, he goes back to his nest; a computer leaving frees him', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  sam.handle.shoo(30);
  await until(() => !sam.here());
  await wait(60);
  assert.equal(s.nest.location, null);
  sam.handle.poke(); // calling him cancels the shoo
  await until(() => sam.here());

  const riley = s.join('b', 'Riley');
  sam.handle.leave();
  await until(() => riley.here());
});

test('over the network: password is required, and events reach the right computer', async (t) => {
  const s = setup();
  const server = serveNest({ nest: s.nest, password: 'shiny', port: 0 });
  await until(() => server.address());
  const address = `127.0.0.1:${server.address().port}`;
  const links = [];
  t.after(async () => {
    for (const l of links) l.leave();
    s.nest.stop();
    await server.close();
  });
  const dial = (id, name, password) => {
    const events = [];
    const link = connectToNest({ address, password, id, name, onEvent: (e) => events.push(e) });
    links.push(link);
    const last = (type) => events.filter((e) => e.type === type).at(-1);
    return { link, events, last };
  };

  const stranger = dial('x', 'Stranger', 'wrong');
  await until(() => stranger.last('link') && stranger.last('link').state === 'denied');
  assert.equal(s.nest.devices.size, 0);

  const sam = dial('a', 'Sam', 'shiny');
  await until(() => sam.last('where') && sam.last('where').here);
  sam.link.focus({ exe: 'EscapeFromTarkov', title: 'EscapeFromTarkov' });
  await until(() => sam.last('speak'));
  sam.link.say('It is a game');
  await until(() => s.said.length === 2);
  assert.match(s.said[1].messages.at(-1).content, /It is a game/);

  sam.link.leave();
  await until(() => s.nest.devices.size === 0);
  assert.equal(s.nest.location, null);
});

test('carrying a note: he takes it, flies, hands it over, and tells the sender it was read', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  const riley = s.join('b', 'Riley');
  assert.deepEqual(sam.last('where').people, [{ id: 'b', name: 'Riley', online: true }]);

  sam.handle.compose(true);
  sam.handle.focus({ exe: 'EscapeFromTarkov', title: 'x' }); // he does not interrupt note writing
  await wait(40);
  assert.equal(s.said.length, 0);

  sam.handle.note({ to: 'b', text: 'Dinner is at 6' });
  assert.match(sam.last('notice').text, /taking your note to Riley/);
  assert.deepEqual(sam.last('letter'), { type: 'letter', on: true });
  await until(() => riley.last('note'));
  assert.equal(riley.here(), true);
  assert.equal(riley.last('note').from, 'Sam');
  assert.equal(riley.last('note').text, 'Dinner is at 6');

  // While he holds the note out he neither chats nor leaves.
  riley.handle.focus({ exe: 'blender', title: 'x' });
  sam.handle.poke();
  await wait(60);
  assert.equal(s.said.length, 0);
  assert.equal(riley.here(), true);
  assert.equal(s.stash.state().notes.length, 1);

  riley.handle.noteRead(riley.last('note').id);
  assert.equal(s.stash.state().notes.length, 0);
  assert.match(sam.last('notice').text, /Riley read your note/);
});

test('a note for someone who is away waits, and is delivered when they come back', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  const riley = s.join('b', 'Riley');
  riley.handle.leave();
  assert.deepEqual(sam.last('where').people, [{ id: 'b', name: 'Riley', online: false }]);

  sam.handle.note({ to: 'b', text: 'Call me' });
  assert.match(sam.last('notice').text, /Riley is not around/);
  assert.equal(sam.here(), true);

  const back = s.join('b', 'Riley');
  await until(() => back.last('note'));
  assert.equal(back.last('note').text, 'Call me');
  // Notes survive a restart: they live in the nest's state file.
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.root, 'state.json'), 'utf8')).notes.length, 1);
});

test('favourites: answering him raises fondness, ignoring him lowers it', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  assert.equal(s.nest.fondness('a'), 0.5);

  sam.handle.focus({ exe: 'EscapeFromTarkov', title: 'x' });
  await until(() => sam.last('speak'));
  await sam.handle.say('It is a game');
  sam.handle.dismiss();
  const liked = s.nest.fondness('a');
  assert.ok(liked > 0.5);

  for (let i = 0; i < 3; i++) {
    s.tick(25 * 60 * 60 * 1000);
    sam.handle.focus({ exe: `mystery${i}`, title: 'x' });
    await until(() => s.brain.convo);
    await wait(10);
    sam.handle.dismiss();
  }
  assert.ok(s.nest.fondness('a') < liked);
});

test('telling him to go away in words: he says goodbye, flies off, and stays away', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  sam.handle.poke();
  await until(() => sam.last('speak'));
  sam.handle.say('go away for an hour');
  await until(() => sam.last('speak').noReply);
  assert.equal(s.said.length, 0); // his goodbye is his own; no thinking needed
  await until(() => sam.last('away') && sam.last('away').on === true);
  await until(() => !sam.here());
  assert.ok(sam.last('where').shooUntil > 0);
  assert.match(sam.last('notice').text, /stay away for 1 hour/);
});

test('which words send him away, and for how long', () => {
  assert.equal(sentAway('go away'), 30);
  assert.equal(sentAway('Shoo!'), 30);
  assert.equal(sentAway('leave me alone for 2 hours'), 120);
  assert.equal(sentAway('go away for 45 minutes'), 45);
  assert.equal(sentAway('It is a game where you escape with loot'), 0);
  assert.equal(sentAway('In this game you leave the map before the timer ends, otherwise you lose everything'), 0);
});
