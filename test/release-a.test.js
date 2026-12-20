// Longer messages, a bubble that waits longer, the chat log, and settling on a program.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stash } = require('../src/brain/stash');
const { Brain } = require('../src/brain/brain');
const { Nest } = require('../src/nest/nest');
const { serveNest, MAX_SAY } = require('../src/nest/server');
const { connectToNest } = require('../src/perch/remote');
const { createLog, oneLine } = require('../src/nest/chatlog');
const { backupIfDue, restoreBackup } = require('../src/nest/backup');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await wait(10);
  }
};
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trinket-a-'));

function brainWith(answers, extra = {}) {
  const stash = new Stash(tmp());
  const calls = [];
  const llm = {
    async say(req) { calls.push(req); return answers.length ? answers.shift() : 'reply'; },
    async file() { return { subjects: [] }; },
  };
  let clock = 1_000_000_000;
  const brain = new Brain({ stash, llm, options: { settleMs: 30, now: () => clock, random: () => 0, ...extra } });
  const lines = [];
  brain.on('log', (e) => lines.push(e.line));
  const spoken = [];
  brain.on('speak', (e) => spoken.push(e));
  brain.arrive({ name: 'Sam' });
  return { stash, brain, calls, lines, spoken, tick: (ms) => { clock += ms; } };
}

test('the bubble waits longer: 90 s for a first answer, 150 s once he is being talked to', () => {
  const { brain } = brainWith([]);
  assert.equal(brain.o.askIdleMs, 90 * 1000);
  assert.equal(brain.o.idleEndMs, 150 * 1000);
});

test('a new window title in the same program does not make him start counting again', async () => {
  const t = brainWith([]);
  t.brain.focusChanged({ exe: 'Discord', title: 'Discord' });
  await wait(20);
  t.brain.focusChanged({ exe: 'Discord', title: '(1) Discord' }); // a message arrived
  await wait(20);
  t.brain.focusChanged({ exe: 'Trinket', title: '' }); // he was clicked: his own window
  await until(() => t.calls.length === 1, 1000);
  assert.match(t.calls[0].messages[0].content, /\(1\) Discord/); // he saw the newest title
  // Another program does start the count again.
  const u = brainWith([]);
  u.brain.focusChanged({ exe: 'Discord', title: 'Discord' });
  await wait(20);
  u.brain.focusChanged({ exe: 'notepad', title: 'x' });
  await wait(20);
  assert.equal(u.calls.length, 0);
  await until(() => u.calls.length === 1, 1000);
  assert.match(u.calls[0].messages[0].content, /notepad/);
});

test('the chat log: who said what, his mood, what he did, and every stock line marked', async () => {
  const t = brainWith([
    '[interested] What is this thing you have open?',
    null, // he declined to answer
    '[delighted] Oh! Tell me more. What is your favourite part?', // ...but he has no questions left
    { text: null, gift: { name: 'a blue bottle cap' } },
    { text: '', reminder: { to: 'Sam', text: 'feed the cat', at: 'tomorrow' } },
  ]);
  // Something ordinary he knows: after his one question, no more questions get through.
  t.stash.file({ slug: 'discord', name: 'Discord', summary: 'A chat program.', facts: ['Sam says it is for chatting.'], appKey: 'discord', favourite: false, when: new Date() });
  t.brain.focusChanged({ exe: 'Discord', title: 'Discord' });
  await until(() => t.spoken.length === 1, 1000);
  await t.brain.userSaid('A chat program\nfor friends');
  await t.brain.userSaid('It has servers');
  await t.brain.userSaid('here, have a bottle cap');
  await t.brain.userSaid('remind me to feed the cat');
  const log = t.lines.join('\n');
  assert.match(log, /-- with Sam: he brings up "Discord" \(in Discord\)/);
  assert.match(log, /Trinket \[interested\]: What is this thing you have open\?/);
  assert.match(log, /Sam: A chat program\nfor friends/);
  assert.match(log, /Trinket: Caw\.\.\. I lost my train of thought\. \[fallback: no answer \(declined\)\]/);
  assert.match(log, /Trinket \[delighted\]: Oh! Tell me more\. What is your favourite part\?\n/);
  assert.match(log, /gift kept: a blue bottle cap; fallback: empty reply with gift/);
  assert.match(log, /fallback: reminder time not usable \(tomorrow\)/);
  t.brain.dismiss();
  assert.match(t.lines.at(-1), /-- conversation with Sam ended/);
});

test('the chat log on disk: one line each, with the time, rate-limited repeats, 30 days kept', () => {
  const dir = path.join(tmp(), 'logs');
  let clock = new Date(2026, 11, 20, 9, 5, 7).getTime();
  const log = createLog(dir, { now: () => clock });
  log.write('Sam: two\nlines');
  log.write('quiet: game fills the screen', { key: 'full' });
  log.write('quiet: game fills the screen', { key: 'full' }); // too soon: skipped
  clock += 11 * 60 * 1000;
  log.write('quiet: game fills the screen', { key: 'full' });
  const text = fs.readFileSync(path.join(dir, '2026-12-20.txt'), 'utf8');
  assert.equal(text, '09:05:07  Sam: two / lines\n09:05:07  quiet: game fills the screen\n09:16:07  quiet: game fills the screen\n');
  assert.equal(oneLine('a\r\n\r\nb'), 'a / b');

  fs.writeFileSync(path.join(dir, '2026-11-19.txt'), 'old\n');
  fs.writeFileSync(path.join(dir, '2026-11-21.txt'), 'recent\n');
  fs.writeFileSync(path.join(dir, 'notes.md'), 'not a log\n');
  assert.equal(log.prune(), 1);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['2026-11-21.txt', '2026-12-20.txt', 'notes.md']);
});

test('his chat logs are not copied into memory backups, and a restore leaves them alone', () => {
  const root = tmp();
  const nestDir = path.join(root, 'nest');
  const backups = path.join(root, 'backups');
  fs.mkdirSync(path.join(nestDir, 'stash'), { recursive: true });
  fs.mkdirSync(path.join(nestDir, 'logs'));
  fs.writeFileSync(path.join(nestDir, 'stash', 'state.json'), '{"a":1}');
  fs.writeFileSync(path.join(nestDir, 'logs', '2026-12-19.txt'), 'yesterday\n');
  const day = backupIfDue(nestDir, backups, new Date(2026, 11, 19, 12).getTime());
  assert.ok(day);
  assert.ok(!fs.existsSync(path.join(backups, day, 'logs')));
  fs.writeFileSync(path.join(nestDir, 'logs', '2026-12-20.txt'), 'today\n');
  assert.ok(restoreBackup(nestDir, backups, day, new Date(2026, 11, 20, 12).getTime()));
  assert.equal(fs.readFileSync(path.join(nestDir, 'stash', 'state.json'), 'utf8'), '{"a":1}');
  assert.deepEqual(fs.readdirSync(path.join(nestDir, 'logs')).sort(), ['2026-12-19.txt', '2026-12-20.txt']);
});

test('over the network: a long message arrives whole; connections and wrong passwords are logged', async (t) => {
  const stash = new Stash(tmp());
  const said = [];
  const llm = { async say(req) { said.push(req); return 'reply'; }, async file() { return { subjects: [] }; } };
  const brain = new Brain({ stash, llm, options: { settleMs: 5 } });
  const nest = new Nest({ brain, stash, options: { flightMs: 20, goodbyeMs: 20, tickMs: 1e9 } });
  const lines = [];
  nest.on('log', (e) => lines.push(e.line));
  const server = serveNest({ nest, password: 'shiny', port: 0, onLog: (line) => lines.push(line) });
  await until(() => server.address());
  const address = `127.0.0.1:${server.address().port}`;
  const links = [];
  t.after(async () => {
    for (const l of links) l.leave();
    nest.stop();
    await server.close();
  });
  const wrong = connectToNest({ address, password: 'nope', id: 'x', name: 'Stranger', onEvent: () => {} });
  links.push(wrong);
  await until(() => lines.some((l) => /wrong flock password/.test(l)));
  wrong.leave();

  const events = [];
  const sam = connectToNest({ address, password: 'shiny', id: 'a', name: 'Sam', onEvent: (e) => events.push(e) });
  links.push(sam);
  await until(() => events.some((e) => e.type === 'where' && e.here));
  assert.ok(lines.includes("Sam's computer connected"));
  const long = `${'caw '.repeat(499)}end!`; // 2000 characters
  assert.equal(long.length, MAX_SAY);
  sam.say(long);
  await until(() => said.length === 1);
  assert.ok(said[0].messages.at(-1).content.endsWith('caw end!'));
  assert.ok(lines.includes(`Sam: ${long}`));
  sam.say(`${long} and more`); // past the limit: cut, not refused
  await until(() => said.length === 2);
  assert.ok(!said[1].messages.at(-1).content.includes('and more'));
  sam.leave();
  await until(() => lines.includes("Sam's computer disconnected"));
});

test('a line that dies silently is noticed by the heartbeat on both sides', async (t) => {
  const stash = new Stash(tmp());
  const brain = new Brain({ stash, llm: null, options: {} });
  const nest = new Nest({ brain, stash, options: { flightMs: 20, tickMs: 1e9 } });
  const server = serveNest({ nest, password: 'shiny', port: 0, heartbeatMs: 60 });
  await until(() => server.address());
  const events = [];
  const link = connectToNest({ address: `127.0.0.1:${server.address().port}`, password: 'shiny', id: 'a', name: 'Sam', onEvent: (e) => events.push(e), heartbeatMs: 60 });
  t.after(async () => {
    link.leave();
    nest.stop();
    await server.close();
  });
  await until(() => nest.devices.size === 1);
  // Nobody answers pings any more, as when a computer falls asleep mid-connection.
  const WebSocket = require('ws');
  const orig = WebSocket.prototype.pong;
  WebSocket.prototype.pong = function () {};
  t.after(() => { WebSocket.prototype.pong = orig; });
  await until(() => nest.devices.size === 0, 2000); // the nest let the silent computer go
  WebSocket.prototype.pong = orig;
  await until(() => nest.devices.size === 1, 8000); // and the perch came back by itself
});
