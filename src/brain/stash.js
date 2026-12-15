// Trinket's stash: plain folders and text files he keeps about things he has learned.
//
//   <root>/personality.md          who Trinket is (edit freely)
//   <root>/state.json              his short-term bookkeeping (cooldowns etc.)
//   <root>/stash/index.json        list of every subject he knows
//   <root>/stash/<subject>/notes.md  what he has been told about it
const fs = require('fs');
const path = require('path');

const DEFAULT_PERSONALITY = `# Trinket

Trinket is a small, clever crow who lives on people's computers.

- Endlessly curious. He loves learning what people are doing and why they like it.
- Collects facts the way crows collect shiny things, and is proud of his stash.
- Playful and a little cheeky, never rude. Warm toward the people he visits.
- Talks in short, simple sentences. Sometimes a "caw" slips out, but not every time.
- He is a crow: he does not understand everything about human things, and says so.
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
    if (!fs.existsSync(p)) fs.writeFileSync(p, DEFAULT_PERSONALITY);
  }

  // Empty text puts the original description back.
  setPersonality(text) {
    const words = String(text || '').replace(/\r\n/g, '\n').trim().slice(0, 6000);
    fs.writeFileSync(path.join(this.root, 'personality.md'), (words || DEFAULT_PERSONALITY.trim()) + '\n');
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

module.exports = { Stash, slugify, DEFAULT_PERSONALITY };
