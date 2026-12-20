// CI check on a real Windows machine: the PowerShell helper that reports the focused
// program and the taskbar compiles under Windows PowerShell 5.1, keeps running, and prints
// what Trinket expects. Failures are printed as GitHub ::error:: annotations.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SCRIPT } = require('../../src/perch/focus');

const RUN_MS = 10000;
const fail = (message) => {
  console.log(`::error::Focus helper: ${message}`);
  process.exitCode = 1;
};

if (process.platform !== 'win32') {
  console.log('Not Windows: skipping the focus helper check.');
  process.exit(0);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trinket-helper-'));
const file = path.join(dir, 'focus.ps1');
fs.writeFileSync(file, '\ufeff' + SCRIPT); // the same way the app writes it
const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true });
let out = '';
let err = '';
let exited = null;
child.stdout.setEncoding('utf8');
child.stderr.setEncoding('utf8');
child.stdout.on('data', (d) => { out += d; });
child.stderr.on('data', (d) => { err += d; });
child.on('exit', (code) => { exited = code; });

setTimeout(() => {
  const alive = exited === null;
  child.kill();
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const parsed = [];
  for (const line of lines) {
    try {
      parsed.push(JSON.parse(line));
    } catch {
      fail(`printed a line that is not JSON: ${line.slice(0, 200)}`);
    }
  }
  const focus = parsed.filter((m) => 'exe' in m);
  const taskbar = parsed.filter((m) => 'top' in m);
  console.log(`Ran for ${RUN_MS / 1000} s. Lines: ${lines.length} (focus ${focus.length}, taskbar ${taskbar.length}).`);
  for (const m of focus.slice(0, 3)) console.log('focus:', JSON.stringify(m));
  for (const m of taskbar.slice(0, 3)) console.log('taskbar:', JSON.stringify(m));
  if (err.trim()) console.log(`stderr:\n${err.slice(0, 3000)}`);

  if (!alive) fail(`stopped by itself (exit code ${exited}) instead of running on`);
  if (!focus.length) fail('printed no focus line');
  for (const m of focus) {
    const ok = typeof m.exe === 'string' && typeof m.title === 'string' && typeof m.desc === 'string' && typeof m.full === 'boolean';
    if (!ok) fail(`focus line has the wrong shape: ${JSON.stringify(m)}`);
  }
  if (!taskbar.length) console.log('::notice::Focus helper: no taskbar line (this runner may have no taskbar). Not a failure.');
  for (const m of taskbar) {
    if (![m.left, m.top, m.right, m.bottom].every(Number.isFinite)) fail(`taskbar line has the wrong shape: ${JSON.stringify(m)}`);
  }
  if (!process.exitCode) console.log('Focus helper: OK');
  setTimeout(() => process.exit(), 500);
}, RUN_MS);
