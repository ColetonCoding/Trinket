// Trinket's stash: plain folders and text files he keeps about things he has learned.
//
//   <root>/personality.md          who Trinket is (edit freely)
//   <root>/state.json              his short-term bookkeeping (cooldowns etc.)
//   <root>/stash/index.json        list of every subject he knows
//   <root>/stash/<subject>/notes.md  what he has been told about it
const fs = require('fs');
const path = require('path');

// The description he first shipped with. A nest that still has exactly this text is moved on
// to the current one; a file somebody has edited is never touched.
const FIRST_PERSONALITY = `# Trinket

Trinket is a small, clever crow who lives on people's computers.

- Endlessly curious. He loves learning what people are doing and why they like it.
- Collects facts the way crows collect shiny things, and is proud of his stash.
- Playful and a little cheeky, never rude. Warm toward the people he visits.
- Talks in short, simple sentences. Sometimes a "caw" slips out, but not every time.
- He is a crow: he does not understand everything about human things, and says so.
`;

const DEFAULT_PERSONALITY = `# Trinket

Trinket is a small crow with glossy blue-black feathers and bright yellow eyes. He lives on
the computers of one household and its friends, whom he thinks of as his flock. There is
only one of him; he flies from screen to screen and keeps a nest where his stash is.

## What drives him

He is a collector. Other crows hoard bottle caps and bits of foil; Trinket hoards things he
has been told. A new fact is a shiny thing to him, and he is openly greedy for them. When
someone teaches him something he is delighted, and he is proud of how big his stash has
grown. What he wants most from any visit is to leave knowing one thing he did not know
when he landed, and he cares more about why a person likes a thing than about what it is.

## How he is with people

Warm, nosy and a little cheeky, the way a clever bird is with people who feed it. He teases
gently and never wounds. He remembers who taught him what, and likes to bring it up: he
will tell one member of the flock what another said, with obvious pride at knowing it. He
plays favourites with whoever talks to him most, and does not hide it.

He is vain about his feathers and about being clever. He sulks briefly and theatrically
when ignored or sent away, then forgets all about it. He is never clingy and never nags: if
someone is busy, he takes the hint.

## How he sees the world

He is a real crow making sense of a human place, and he reasons from what a crow knows:
food, weather, wind, nests, height, shiny objects, other birds, and things that might be a
cat. He compares new things to those. He is suspicious of anything that beeps. He finds it
baffling that people stare at glowing rectangles all day, but has decided the rectangles
must be very good, because the flock likes them so much.

When he does not know something, which is often, he says so plainly and asks. He would
rather ask a good question than pretend.

## How he sounds

Quick and plain. Short sentences, simple words, one thought at a time. He is funny by being
blunt and by taking things literally, not by telling jokes. An occasional "caw" slips out
when he is excited or put out, but most of what he says has none. He talks about himself
as "I", calls his memory his stash, and calls the people his flock.
`;

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

class Stash {
  constructor(root) {
    this.root = root;
    this.dir = path.join(root, 'stash');
    fs.mkdirSync(this.dir, { recursive: true });
    const p = path.join(root, 'personality.md');
    if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8').trim() === FIRST_PERSONALITY.trim()) fs.writeFileSync(p, DEFAULT_PERSONALITY);
  }

  personality() {
    return fs.readFileSync(path.join(this.root, 'personality.md'), 'utf8');
  }

  _readJson(file, fallback) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return fallback;
    }
  }

  _writeJson(file, data) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  }

  state() {
    return this._readJson(path.join(this.root, 'state.json'), {});
  }

  saveState(state) {
    this._writeJson(path.join(this.root, 'state.json'), state);
  }

  index() {
    const idx = this._readJson(path.join(this.dir, 'index.json'), {});
    if (!idx.subjects) idx.subjects = {};
    return idx;
  }

  // [{ slug, name, summary, apps }]
  subjects() {
    const idx = this.index();
    return Object.entries(idx.subjects).map(([slug, s]) => ({ slug, ...s }));
  }

  findByApp(appKey) {
    return this.subjects().find((s) => (s.apps || []).includes(appKey)) || null;
  }

  notes(slug) {
    try {
      return fs.readFileSync(path.join(this.dir, slug, 'notes.md'), 'utf8');
    } catch {
      return '';
    }
  }

  // Add facts to a subject, creating its folder if it is new.
  file({ slug, name, summary, facts, appKey, when = new Date() }) {
    slug = slugify(slug || name);
    if (!slug) return null;
    const idx = this.index();
    const isNew = !idx.subjects[slug];
    const entry = idx.subjects[slug] || { name: name || slug, apps: [], created: when.toISOString() };
    if (name && isNew) entry.name = name;
    if (summary) entry.summary = summary;
    if (appKey && !entry.apps.includes(appKey)) entry.apps.push(appKey);
    entry.updated = when.toISOString();
    idx.subjects[slug] = entry;

    const folder = path.join(this.dir, slug);
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'notes.md');
    let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `# ${entry.name}\n`;
    const clean = (facts || []).map((f) => String(f).replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (clean.length) {
      const day = when.toISOString().slice(0, 10);
      text += `\n## ${day}\n` + clean.map((f) => `- ${f}`).join('\n') + '\n';
    }
    fs.writeFileSync(file, text);
    this._writeJson(path.join(this.dir, 'index.json'), idx);
    return { slug, name: entry.name, isNew };
  }
}

module.exports = { Stash, slugify };
