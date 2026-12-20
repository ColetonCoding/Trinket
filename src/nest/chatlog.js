// Plain-text daily logs, one line per thing that happened, so the owner can read back what
// Trinket said and did, and when a computer lost its connection.
//
//   <dir>/2026-12-20.txt     "14:03:12  Sam: it is a game about escaping"
//
// On the nest this is his chat log (conversations, his movements, connection troubles).
// On the other computers it is a small connection log. Files older than KEEP_DAYS are
// deleted by prune(). Never write the API key, the flock password or note text from the
// note composer into it: callers only pass what is safe to keep.
const fs = require('fs');
const path = require('path');

const KEEP_DAYS = 30;
const REPEAT_MS = 10 * 60 * 1000; // the same kind of line at most this often, when asked to
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isLog = (name) => /^\d{4}-\d{2}-\d{2}\.txt$/.test(name);

// Keeps a log line on one line, and not absurdly long.
const oneLine = (value, max = 2400) => String(value == null ? '' : value).replace(/\s*[\r\n]+\s*/g, ' / ').slice(0, max);

function createLog(dir, { now = () => Date.now(), keepDays = KEEP_DAYS } = {}) {
  const recent = new Map(); // key -> when a rate-limited line was last written

  // write('Sam: hello') or write('quiet: full-screen', { key: 'quiet-full' }) to rate-limit.
  function write(line, { key, everyMs = REPEAT_MS } = {}) {
    const t = now();
    if (key) {
      if (t - (recent.get(key) || -Infinity) < everyMs) return false;
      recent.set(key, t);
      if (recent.size > 200) recent.clear();
    }
    const d = new Date(t);
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, `${dayOf(d)}.txt`), `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}  ${oneLine(line)}\n`);
      return true;
    } catch {
      return false; // a log must never stop him working
    }
  }

  // Deletes logs older than keepDays. Returns how many went.
  function prune() {
    const cutoff = dayOf(new Date(now() - keepDays * 24 * 60 * 60 * 1000));
    let gone = 0;
    let names = [];
    try {
      names = fs.readdirSync(dir).filter(isLog);
    } catch {
      return 0;
    }
    for (const name of names) {
      if (name.slice(0, 10) < cutoff) {
        try {
          fs.rmSync(path.join(dir, name), { force: true });
          gone += 1;
        } catch {
          /* try again next time */
        }
      }
    }
    return gone;
  }

  return { write, prune, dir };
}

module.exports = { createLog, oneLine, KEEP_DAYS };
