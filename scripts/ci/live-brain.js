// Optional CI check with the real brain: a handful of scripted conversations through
// src/brain and the real llm.js, asserting the shape of what comes back, never the wording.
// Runs only when TRINKET_TEST_KEY is set (a repository secret); the key is never printed.
// The transcripts are printed so his actual voice can be read in the job log.
// About 12 to 15 API calls.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stash } = require('../../src/brain/stash');
const { Brain } = require('../../src/brain/brain');
const { createLlm } = require('../../src/brain/llm');

const key = process.env.TRINKET_TEST_KEY;
if (!key) {
  console.log('No TRINKET_TEST_KEY: skipping the live brain check.');
  process.exit(0);
}

const MOOD = /^\s*\[(interested|delighted|suspicious|startled)\]/i;
let failures = 0;
const fail = (message) => {
  failures += 1;
  console.log(`::error::Live brain: ${message}`);
};
const check = (ok, message) => { if (!ok) fail(message); else console.log(`  ok: ${message}`); };

async function main() {
  const stash = new Stash(fs.mkdtempSync(path.join(os.tmpdir(), 'trinket-live-')));
  const real = createLlm({ apiKey: key });
  const raw = []; // what the model actually returned for each spoken reply
  let filed = null;
  const llm = {
    explain: real.explain,
    async say(req) {
      const answer = await real.say(req);
      raw.push(answer);
      return answer;
    },
    idea: (req) => real.idea(req),
    async file(req) {
      filed = await real.file(req);
      return filed;
    },
  };
  const brain = new Brain({ stash, llm, options: { settleMs: 10 } });
  brain.flock = () => ['Riley'];
  const got = { note: null, reminder: null, gift: null, speak: [] };
  brain.on('note', (n) => { got.note = n; });
  brain.on('reminder', (r) => { got.reminder = r; });
  brain.on('gift', (g) => { got.gift = g; });
  brain.on('speak', (s) => got.speak.push(s));
  brain.on('problem', ({ why, error }) => fail(`problem "${why}": ${error && error.message ? error.message.slice(0, 200) : ''}`));
  brain.on('log', ({ line }) => console.log(`    | ${line}`));
  brain.arrive({ name: 'Sam' });

  console.log('1. He asks about a program he has never seen.');
  brain.focusChanged({ exe: 'EscapeFromTarkov', title: 'EscapeFromTarkov', desc: 'Escape from Tarkov' });
  for (let i = 0; i < 300 && !got.speak.length; i++) await new Promise((r) => setTimeout(r, 100));
  check(got.speak.length === 1 && got.speak[0].text.length > 0, 'he said something non-empty');
  check(typeof raw[0] === 'string' && MOOD.test(raw[0]), `his reply starts with a valid mood tag (${JSON.stringify(String(raw[0]).slice(0, 40))})`);

  console.log('2. Answering him.');
  await brain.userSaid('It is a shooter where you sneak in, grab loot and try to get out alive.');
  const last = raw[raw.length - 1];
  check(MOOD.test(typeof last === 'string' ? last : (last && last.text) || ''), 'his answer starts with a valid mood tag');

  console.log('3. A note for Riley.');
  await brain.userSaid('tell Riley dinner is ready');
  check(got.note && got.note.to === 'Riley' && got.note.asked === true && got.note.text.length > 0, `he carries a note to Riley, marked as asked (${JSON.stringify(got.note)})`);
  await brain.filing;
  check(filed && Array.isArray(filed.subjects), 'filing returned a list of subjects');
  for (const s of (filed && filed.subjects) || []) {
    check(typeof s.slug === 'string' && typeof s.name === 'string' && Array.isArray(s.facts) && typeof s.is_the_focused_program === 'boolean', `filed subject "${s.name}" has the right shape`);
  }

  console.log('4. A reminder.');
  brain.poke();
  await brain.userSaid('remind me at 18:00 to take the bins out');
  const at = got.reminder && new Date(got.reminder.at);
  check(got.reminder && got.reminder.to === 'Sam' && at.getHours() === 18 && at.getMinutes() === 0, `a reminder for Sam at 18:00 local time (${got.reminder ? at.toString() : 'none'})`);

  console.log('5. A gift.');
  await brain.userSaid('here, have this bottle cap');
  check(got.gift && /cap/i.test(got.gift.name), `he keeps the bottle cap (${JSON.stringify(got.gift)})`);
  brain.dismiss();
  await brain.filing;

  console.log('6. A musing.');
  brain.lastChatEndAt = 0;
  const before = got.speak.length;
  await brain._muse();
  const musing = got.speak[before];
  check(musing && musing.noReply && musing.text.length > 0, 'a musing came out, with no reply box');
  check(musing && !musing.text.includes('?'), 'the musing asks nothing');
  console.log(`    all musings fetched: ${JSON.stringify([musing && musing.text, ...((brain.musings && brain.musings.lines) || []).map((l) => l.text)])}`);

  console.log('7. What he would bring up himself.');
  const idea = await real.idea(brain._ideaRequest('Sam', stash.state()));
  console.log(`    idea: ${JSON.stringify(idea)}`);
  check(idea && typeof idea.topic === 'string' && idea.topic.trim() && typeof idea.angle === 'string' && idea.angle.trim(), 'the idea call returned a topic and an angle');

  console.log(`\nToday's fascination was: ${brain.today().topic}`);
  console.log(failures ? `Live brain: ${failures} problem(s)` : 'Live brain: OK');
  process.exit(failures ? 1 : 0);
}

setTimeout(() => {
  fail('took longer than 4 minutes');
  process.exit(1);
}, 4 * 60 * 1000).unref();
main().catch((e) => {
  fail(e.message);
  process.exit(1);
});
