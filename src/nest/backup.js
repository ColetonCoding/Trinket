// Keeps dated copies of Trinket's memory (his stash, his character and his bookkeeping), so
// a mistake or a damaged file does not lose everything he has learned.
//
//   <backups>/2026-12-16/   one folder a day, the newest two weeks kept
//   <backups>/before-restore-.../   what he knew just before a restore, in case it was a mistake
const fs = require('fs');
const path = require('path');

const KEEP_DAYS = 14;
const KEEP_UNDO = 3;
const isDay = (name) => /^\d{4}-\d{2}-\d{2}$/.test(name);
const dayOf = (when) => {
  const d = new Date(when);
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

function folders(backupsDir) {
  try {
    return fs.readdirSync(backupsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch {
    return [];
  }
}

// The days there is a backup for, newest first.
function listBackups(backupsDir) {
  return folders(backupsDir).filter(isDay).reverse();
}

// Makes today's copy if there is not one yet. Returns the day's name if it made one.
function backupIfDue(nestDir, backupsDir, when = Date.now()) {
  const day = dayOf(when);
  const target = path.join(backupsDir, day);
  if (fs.existsSync(target) || !fs.existsSync(path.join(nestDir, 'stash'))) return null;
  // Copy to a temporary name first, so a half-finished copy is never mistaken for a backup.
  const partial = path.join(backupsDir, `.partial-${day}`);
  fs.rmSync(partial, { recursive: true, force: true });
  fs.mkdirSync(backupsDir, { recursive: true });
  // His chat logs are not part of his memory, and are not copied.
  const logs = path.join(nestDir, 'logs');
  fs.cpSync(nestDir, partial, { recursive: true, filter: (src) => path.resolve(src) !== path.resolve(logs) });
  fs.renameSync(partial, target);
  const days = listBackups(backupsDir);
  for (const old of days.slice(KEEP_DAYS)) fs.rmSync(path.join(backupsDir, old), { recursive: true, force: true });
  return day;
}

// Puts a day's copy back. What he knew just before is kept in a "before-restore" folder.
function restoreBackup(nestDir, backupsDir, day, when = Date.now()) {
  if (!isDay(day) || !listBackups(backupsDir).includes(day)) return false;
  const undo = path.join(backupsDir, `before-restore-${dayOf(when)}-${when}`);
  if (fs.existsSync(nestDir)) fs.renameSync(nestDir, undo);
  fs.cpSync(path.join(backupsDir, day), nestDir, { recursive: true });
  // The chat logs stay as they were: putting back his memory does not rewrite what happened.
  const logs = path.join(undo, 'logs');
  if (fs.existsSync(logs)) {
    fs.rmSync(path.join(nestDir, 'logs'), { recursive: true, force: true });
    fs.renameSync(logs, path.join(nestDir, 'logs'));
  }
  const undos = folders(backupsDir).filter((n) => n.startsWith('before-restore-')).reverse();
  for (const old of undos.slice(KEEP_UNDO)) fs.rmSync(path.join(backupsDir, old), { recursive: true, force: true });
  return true;
}

module.exports = { backupIfDue, listBackups, restoreBackup };
