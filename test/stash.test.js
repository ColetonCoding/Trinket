const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Stash } = require('../src/brain/stash');
const { backupIfDue, listBackups, restoreBackup } = require('../src/nest/backup');

const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `trinket-${name}-`));
const DAY = 24 * 60 * 60 * 1000;

test('what he was told can be read back, and forgotten one thing at a time', () => {
  const stash = new Stash(temp('forget'));
  stash.file({ slug: 'tarkov', name: 'Escape from Tarkov', summary: 'A shooter.', facts: ['Sam says you escape with loot.', 'Sam says it is hard.'], appKey: 'escapefromtarkov', when: new Date('2026-12-01T10:00:00Z') });
  stash.file({ slug: 'tarkov', facts: ['Riley says the maps are huge.'], when: new Date('2026-12-02T10:00:00Z') });
  assert.deepEqual(stash.entries('tarkov'), [
    { day: '2026-12-01', facts: ['Sam says you escape with loot.', 'Sam says it is hard.'] },
    { day: '2026-12-02', facts: ['Riley says the maps are huge.'] },
  ]);

  assert.equal(stash.forgetFact('tarkov', '2026-12-01', 'Sam says it is hard.'), true);
  assert.equal(stash.forgetFact('tarkov', '2026-12-01', 'never said'), false);
  assert.deepEqual(stash.entries('tarkov').map((d) => d.facts.length), [1, 1]);
  assert.doesNotMatch(stash.notes('tarkov'), /it is hard/);

  // Forgetting the last things forgets the subject, and the program is new to him again.
  stash.forgetFact('tarkov', '2026-12-01', 'Sam says you escape with loot.');
  stash.forgetFact('tarkov', '2026-12-02', 'Riley says the maps are huge.');
  assert.equal(stash.findByApp('escapefromtarkov'), null);
  assert.equal(fs.existsSync(path.join(stash.dir, 'tarkov')), false);
});

test('forgetting only ever touches his own subject folders', () => {
  const root = temp('safe');
  const stash = new Stash(root);
  stash.file({ slug: 'excel', name: 'Excel', facts: ['Sam says it is for sums.'] });
  for (const bad of ['..', '../..', 'excel/..', '', 'Excel', 'nope']) assert.equal(stash.forgetSubject(bad), false);
  assert.equal(fs.existsSync(path.join(root, 'personality.md')), true);
  assert.equal(stash.forgetSubject('excel'), true);
  assert.deepEqual(stash.subjects(), []);
});

test('a copy of his memory is kept each day for two weeks, and can be put back', () => {
  const base = temp('backup');
  const nest = path.join(base, 'nest');
  const backups = path.join(base, 'backups');
  const stash = new Stash(nest);
  stash.file({ slug: 'tarkov', name: 'Escape from Tarkov', facts: ['Sam says you escape with loot.'] });
  const start = new Date(2026, 11, 1, 12).getTime();

  assert.equal(backupIfDue(nest, backups, start), '2026-12-01');
  assert.equal(backupIfDue(nest, backups, start + 1000), null); // already done today
  for (let d = 1; d < 20; d++) backupIfDue(nest, backups, start + d * DAY);
  assert.equal(listBackups(backups).length, 14);
  assert.equal(listBackups(backups)[0], '2026-12-20');

  // He is made to forget everything, then the day-old copy is put back.
  stash.forgetSubject('tarkov');
  assert.deepEqual(new Stash(nest).subjects(), []);
  assert.equal(restoreBackup(nest, backups, '../nest', start), false);
  assert.equal(restoreBackup(nest, backups, '2026-12-19', start + 21 * DAY), true);
  assert.equal(new Stash(nest).subjects()[0].name, 'Escape from Tarkov');
  assert.equal(fs.readdirSync(backups).filter((n) => n.startsWith('before-restore-')).length, 1);
});
