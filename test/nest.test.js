const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stash } = require('../src/brain/stash');
const { Brain } = require('../src/brain/brain');
const { Nest, sentAway } = require('../src/nest/nest');
const { serveNest } = require('../src/nest/server');
const { connectToNest, testNest } = require('../src/perch/remote');
const { session, newNonce } = require('../src/nest/seal');
const WebSocket = require('ws');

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
  assert.deepEqual(sam.last('where').people, [{ id: 'b', name: 'Riley', online: true, like: 40 }]);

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
  assert.deepEqual(sam.last('where').people, [{ id: 'b', name: 'Riley', online: false, like: 40 }]);

  sam.handle.note({ to: 'b', text: 'Call me' });
  assert.match(sam.last('notice').text, /Riley is not around/);
  assert.equal(sam.here(), true);

  const back = s.join('b', 'Riley');
  await until(() => back.last('note'));
  assert.equal(back.last('note').text, 'Call me');
  // Notes survive a restart: they live in the nest's state file.
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.root, 'state.json'), 'utf8')).notes.length, 1);
});

test('the like bar: talking raises it, ignoring and sending him away lower it, silence fades it', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  assert.equal(s.nest.likeOf('a'), 40);
  assert.equal(sam.last('where').like, 40);

  sam.handle.focus({ exe: 'EscapeFromTarkov', title: 'x' });
  await until(() => sam.last('speak'));
  await sam.handle.say('It is a game'); // answering his question: +5
  await sam.handle.say('You escape with loot'); // +3
  assert.equal(Math.round(s.nest.likeOf('a')), 48);
  assert.equal(sam.last('where').like, 48); // he sees his own bar go up
  sam.handle.dismiss();

  s.tick(25 * 60 * 60 * 1000);
  sam.handle.focus({ exe: 'mystery', title: 'x' });
  await until(() => s.brain.convo);
  await wait(10);
  const before = s.nest.likeOf('a');
  sam.handle.dismiss(); // ignored: -2
  assert.ok(Math.abs(s.nest.likeOf('a') - (before - 2)) < 0.01);

  // A day of silence: from 50 it fades by about 19 (the bar loses 1/50 of itself an hour).
  s.nest._like('a', 50 - s.nest.likeOf('a'));
  s.tick(24 * 60 * 60 * 1000);
  assert.equal(Math.round(s.nest.likeOf('a')), 31);
  // Three days: nearly empty.
  s.tick(48 * 60 * 60 * 1000);
  assert.equal(Math.round(s.nest.likeOf('a')), 12);

  // Sent away from the menu: -10, never below 0.
  sam.handle.shoo(30);
  assert.equal(Math.round(s.nest.likeOf('a')), 2);
  sam.handle.shoo(30);
  assert.equal(s.nest.likeOf('a'), 0);
  assert.ok(s.nest.fondness('a') > 0); // he still visits now and then
});

test('the like bar: people from before it get one from their old history, once', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trinket-nest-'));
  const stash = new Stash(root);
  stash.saveState({ people: { a: { name: 'Sam', asked: 10, answered: 10 }, b: { name: 'Riley', asked: 8, answered: 0 }, c: { name: 'New' } } });
  const brain = new Brain({ stash, llm: null, options: {} });
  const nest = new Nest({ brain, stash, options: { tickMs: 1e9 } });
  nest.stop();
  const people = stash.state().people;
  assert.equal(Math.round(people.a.like), 40 + Math.round((11 / 12 - 0.5) * 60));
  assert.equal(people.b.like, 40 + Math.round((0.1 - 0.5) * 60));
  assert.equal(people.c.like, 40);
  assert.equal(people.a.asked, undefined);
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

test('the line between computers is encrypted, ordered and tamper-proof', () => {
  const a = newNonce();
  const b = newNonce();
  const nest = session('four random shiny words', a, b, 'nest');
  const perch = session('four random shiny words', a, b, 'perch');
  const first = perch.seal({ type: 'say', text: 'the secret plan' });
  const second = perch.seal({ type: 'say', text: 'part two' });
  assert.equal(first.includes('secret'), false);
  assert.deepEqual(nest.open(first), { type: 'say', text: 'the secret plan' });
  assert.equal(nest.open(first), null); // the same message played back is refused

  const fresh = session('four random shiny words', a, b, 'nest');
  const copy = Buffer.from(first);
  copy[3] ^= 1;
  assert.equal(fresh.open(copy), null); // changed on the way
  assert.equal(session('a wrong guess', a, b, 'nest').open(first), null);
  assert.equal(session('four random shiny words', newNonce(), b, 'nest').open(second), null); // recorded from another connection
});

test('over the network: no password on the wire, old-style logins refused, guessing locks out', async (t) => {
  const s = setup();
  const server = serveNest({ nest: s.nest, password: 'shiny', port: 0, maxTries: 3, lockMs: 60000 });
  await until(() => server.address());
  const url = `ws://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    s.nest.stop();
    await server.close();
  });

  // What an unencrypted login used to look like: now it is simply hung up on.
  const old = new WebSocket(url);
  const got = [];
  old.on('message', (raw, isBinary) => got.push(isBinary ? 'binary' : JSON.parse(raw.toString()).type));
  old.on('open', () => old.send(JSON.stringify({ type: 'hello', id: 'x', name: 'Old', password: 'shiny' })));
  await new Promise((r) => old.on('close', r));
  assert.deepEqual(got, ['knock']);
  assert.equal(s.nest.devices.size, 0);

  // Three wrong passwords, then even the right one has to wait.
  const attempt = (password) => new Promise((resolve) => {
    const socket = new WebSocket(url);
    let answer = 'closed';
    socket.on('message', (raw, isBinary) => {
      if (isBinary) { answer = 'welcome'; return socket.close(); }
      const m = JSON.parse(raw.toString());
      if (m.type === 'knock') {
        const nonce = newNonce();
        socket.send(JSON.stringify({ type: 'knock', nonce }));
        socket.send(session(password, m.nonce, nonce, 'perch').seal({ type: 'hello', id: 'g', name: 'Guesser' }));
      } else answer = m.type;
    });
    socket.on('close', () => resolve(answer));
  });
  assert.equal(await attempt('guess1'), 'denied');
  assert.equal(await attempt('guess2'), 'denied');
  assert.equal(await attempt('guess3'), 'locked');
  assert.equal(await attempt('shiny'), 'locked');
  assert.equal(s.nest.devices.size, 0);
});

test('now and then he arrives with news of the person he just left, and a question about it', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  s.stash.file({ slug: 'tarkov', name: 'Escape from Tarkov', summary: 'A shooter.', facts: ['Sam says you escape with your loot.'], appKey: 'escapefromtarkov', favourite: true });
  s.stash.saveState({ ...s.stash.state(), lastSpokeAt: 1_000_000_000, remarked: { tarkov: 1_000_000_000 } }); // he has just talked about it with Sam
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  const riley = s.join('b', 'Riley');
  sam.handle.focus({ exe: 'EscapeFromTarkov', title: 'secret window title' });
  await wait(30);
  assert.equal(s.said.length, 0);

  s.tick(20 * 60 * 1000); // his stay with Sam is over
  sam.handle.active();
  riley.handle.active();
  s.nest.tick();
  await until(() => riley.here());
  await until(() => riley.last('speak'));
  const scene = s.said[0].messages[0].content;
  assert.match(scene, /flown over from Sam's computer to visit Riley/);
  assert.match(scene, /Sam is busy with "Escape from Tarkov"/);
  assert.doesNotMatch(JSON.stringify(s.said[0]), /secret window title/);
  assert.match(s.said[0].system, /Sam says you escape with your loot/); // his notes, to ask something specific

  // Flying straight back, he has no fresh gossip: that waits half an hour.
  riley.handle.dismiss();
  riley.handle.focus({ exe: 'EscapeFromTarkov', title: 'x' });
  s.tick(20 * 60 * 1000);
  sam.handle.active();
  riley.handle.active();
  s.nest.tick();
  await until(() => sam.here());
  await wait(40);
  assert.equal(s.said.filter((r) => /flown over/.test(r.messages[0].content)).length, 1);
});

test('over the network: anyone in the flock can see what he knows and make him forget; the connection test tells the truth', async (t) => {
  const s = setup();
  s.stash.file({ slug: 'tarkov', name: 'Escape from Tarkov', summary: 'A shooter.', facts: ['Sam says you escape with loot.', 'Sam says it is hard.'], favourite: true, when: new Date('2026-12-01T10:00:00Z') });
  const server = serveNest({ nest: s.nest, password: 'shiny', port: 0 });
  await until(() => server.address());
  const address = `127.0.0.1:${server.address().port}`;
  const events = [];
  const link = connectToNest({ address, password: 'shiny', id: 'b', name: 'Riley', onEvent: (e) => events.push(e) });
  t.after(async () => {
    link.leave();
    s.nest.stop();
    await server.close();
  });
  await until(() => events.some((e) => e.type === 'link' && e.state === 'connected'));

  const known = await link.knowledge();
  assert.equal(known[0].shinies, true); // his collection of gifts always comes first
  assert.deepEqual(known.slice(1).map((k) => [k.slug, k.name, k.favourite]), [['tarkov', 'Escape from Tarkov', true]]);
  assert.deepEqual(await link.notesOn('tarkov'), [{ day: '2026-12-01', facts: ['Sam says you escape with loot.', 'Sam says it is hard.'] }]);
  assert.equal(await link.forget({ slug: 'tarkov', day: '2026-12-01', fact: 'Sam says it is hard.' }), true);
  assert.deepEqual((await link.notesOn('tarkov'))[0].facts, ['Sam says you escape with loot.']);
  assert.equal(await link.forget({ slug: 'tarkov' }), true);
  assert.equal((await link.knowledge()).length, 1);

  assert.equal(await testNest({ address, password: 'shiny' }), 'ok');
  assert.equal(await testNest({ address, password: 'wrong' }), 'denied');
  assert.equal(await testNest({ address: '127.0.0.1:9', password: 'shiny', timeoutMs: 1500 }), 'unreachable');
  assert.equal(await testNest({ address: '', password: 'shiny' }), 'unset');
  await wait(50);
  assert.deepEqual([...s.nest.devices.keys()], ['b']);
  assert.deepEqual(Object.keys(s.stash.state().people), ['b']); // the test never joined the flock
});

test('asked in chat, he writes the note himself and flies it over; his own ideas are rationed', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  const riley = s.join('b', 'Riley');
  riley.handle.active();
  let offered;
  s.brain.llm.say = async (req) => {
    offered = req.noteTo;
    return { text: 'Dinner! I will tell Riley right now.', note: { to: 'Riley', text: 'Dinner is ready.', asked: true } };
  };
  sam.handle.say('tell Riley dinner is ready');
  await until(() => riley.last('note'));
  assert.deepEqual(offered, ['Riley']); // never offered a note to the person he is talking to
  assert.equal(sam.last('speak').text, 'Dinner! I will tell Riley right now.');
  assert.equal(sam.last('speak').noReply, true);
  assert.deepEqual({ ...riley.last('note'), id: 0 }, { type: 'note', id: 0, from: 'Sam', fromId: 'a', text: 'Dinner is ready.' });
  riley.handle.noteRead(riley.last('note').id);

  // His own idea: signed by him, and only one every half hour.
  const own = { text: null, note: { to: 'Sam', text: 'Riley says the soup was good.', asked: false } };
  s.brain.llm.say = async () => own;
  await until(() => riley.here() && !s.nest.busy());
  riley.handle.say('the soup was good');
  await until(() => sam.last('note'));
  assert.equal(riley.last('speak').text, 'Ooh, Sam should hear this. Back soon!');
  assert.equal(sam.last('note').from, 'Trinket');
  assert.equal(sam.last('note').fromId, 'b');
  sam.handle.noteRead(sam.last('note').id);
  await until(() => sam.here() && !s.nest.busy());
  s.brain.llm.say = async () => ({ text: 'Off I go!', note: { to: 'Riley', text: 'Sam liked it too.', asked: false } });
  const before = riley.events.filter((e) => e.type === 'note').length;
  sam.handle.say('I liked it too');
  await until(() => /only just carried/.test(sam.last('speak').text));
  await wait(80);
  assert.equal(riley.events.filter((e) => e.type === 'note').length, before);

  // A name that is not in the flock is not a note at all.
  s.brain.llm.say = async () => ({ text: 'Who is that?', note: { to: 'Nobody', text: 'hi', asked: true } });
  await until(() => !s.nest.busy());
  sam.handle.say('tell Nobody hi');
  await until(() => sam.last('speak').text === 'Who is that?');
  assert.equal((s.stash.state().notes || []).length, 0);
});

test('a reminder waits for its moment, then he brings it; his shinies can be seen and thrown away', async (t) => {
  const s = setup();
  t.after(() => s.nest.stop());
  const sam = s.join('a', 'Sam');
  await until(() => sam.here());
  const riley = s.join('b', 'Riley');
  const at = (minutes) => { const d = new Date(1_000_000_000 + minutes * 60000); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  s.brain.llm.say = async () => ({ text: 'I will!', reminder: { to: 'Sam', text: 'Take the bins out.', at: at(30) } });
  sam.handle.say('remind me in half an hour to take the bins out');
  await until(() => (s.stash.state().notes || []).length === 1);
  s.brain.llm.say = async () => ({ text: 'I will!', reminder: { to: 'Riley', text: 'Dentist.', at: at(90) } });
  sam.handle.say('and remind Riley in an hour and a half about the dentist');
  await until(() => (s.stash.state().notes || []).length === 2);
  sam.handle.dismiss();
  s.nest.tick();
  await wait(60);
  assert.equal(sam.last('note'), undefined); // not yet

  s.tick(31 * 60000);
  sam.handle.active();
  riley.handle.active();
  s.nest.tick();
  await until(() => sam.last('note'));
  assert.deepEqual({ ...sam.last('note'), id: 0 }, { type: 'note', id: 0, from: 'Sam', fromId: 'a', text: 'Take the bins out.', reminder: true, own: true });
  assert.equal(riley.last('note'), undefined);
  sam.handle.noteRead(sam.last('note').id);

  s.tick(60 * 60000);
  sam.handle.active();
  riley.handle.active();
  s.nest.tick();
  await until(() => riley.last('note'));
  assert.equal(riley.last('note').own, false);
  assert.equal(riley.last('note').from, 'Sam');
  riley.handle.noteRead(riley.last('note').id);
  assert.equal(sam.last('notice').text, 'Riley read your reminder.');

  await until(() => !s.nest.busy());
  s.brain.llm.say = async () => ({ text: 'Ooh!', gift: { name: 'a marble' } });
  riley.handle.say('here, have this marble');
  await until(() => (s.stash.state().shinies || []).length === 1);
  const known = await sam.handle.knowledge();
  assert.equal(known[0].shinies, true);
  const days = await sam.handle.notesOn(known[0].slug);
  assert.deepEqual(days.map((d) => d.facts), [['a marble, from Riley']]);
  assert.equal(await sam.handle.forget({ slug: known[0].slug, day: days[0].day, fact: 'a marble, from Riley' }), true);
  assert.deepEqual(await sam.handle.notesOn(known[0].slug), []);
});
