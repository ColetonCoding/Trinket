const $ = (id) => document.getElementById(id);
const mode = () => document.querySelector('input[name=mode]:checked').value;
let current = null;

function showParts() {
  const m = mode();
  $('nestPart').hidden = m !== 'nest';
  $('perchPart').hidden = m !== 'perch';
  $('passwordPart').hidden = m === 'solo';
  $('keyPart').hidden = m === 'perch';
  $('stash').hidden = m === 'perch';
  $('testPart').hidden = m !== 'perch';
  $('testResult').textContent = '';
  $('backupPart').hidden = m === 'perch' || !current || current.mode === 'perch';
  $('passwordHint').textContent = m === 'nest'
    ? 'Make one up. Everyone who connects must type the same password.'
    : 'The password chosen on the nest computer.';
  if (!current) return;
  $('flockPassword').placeholder = current.hasPassword ? 'A password is saved. Type a new one to change it.' : '';
  const share = $('share');
  share.textContent = '';
  if (m === 'nest') {
    const line = document.createElement('div');
    line.append('On the other computers, choose "His nest is on another computer" and enter this address: ');
    const b = document.createElement('b');
    // 100.64 to 100.127 is the range Tailscale hands out: the address for friends elsewhere.
    const tailscale = (a) => { const p = a.split('.').map(Number); return p[0] === 100 && p[1] >= 64 && p[1] <= 127; };
    b.textContent = current.addresses.map((a) => (tailscale(a) ? `${a} (Tailscale, for friends outside your home)` : a)).join('  or  ') || '(this computer is not on a network)';
    line.append(b);
    share.append(line);
    const note = document.createElement('div');
    note.textContent = 'The first time, Windows will ask whether Trinket may use the network. Choose Allow.';
    share.append(note);
    if (current.serverError) {
      const warn = document.createElement('div');
      warn.className = 'warn';
      warn.textContent = current.serverError;
      share.append(warn);
    }
  }
}

async function load() {
  current = await window.settings.get();
  document.querySelector(`input[name=mode][value=${current.mode}]`).checked = true;
  $('userName').value = current.userName;
  $('nestAddress').value = current.nestAddress;
  $('ignore').value = current.ignore;
  $('autoStart').checked = current.autoStart;
  const select = $('backups');
  select.textContent = '';
  for (const day of current.backups) {
    const option = document.createElement('option');
    option.value = day;
    option.textContent = new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    select.append(option);
  }
  select.hidden = $('restore').hidden = !current.backups.length;
  $('noBackups').hidden = !!current.backups.length;
  $('apiKey').placeholder = current.hasKey ? 'A key is saved. Type a new one to replace it.' : 'sk-ant-...';
  showParts();
}

for (const radio of document.querySelectorAll('input[name=mode]')) radio.addEventListener('change', showParts);

$('save').addEventListener('click', async () => {
  const m = mode();
  const status = $('status');
  status.className = '';
  if (m !== 'solo' && !current.hasPassword && !$('flockPassword').value.trim()) {
    status.className = 'warn';
    status.textContent = 'Please enter a flock password.';
    return;
  }
  if (m === 'perch' && !$('nestAddress').value.trim()) {
    status.className = 'warn';
    status.textContent = 'Please enter the nest address.';
    return;
  }
  const result = await window.settings.save({
    mode: m,
    userName: $('userName').value,
    apiKey: $('apiKey').value,
    flockPassword: $('flockPassword').value,
    nestAddress: $('nestAddress').value,
    ignore: $('ignore').value,
    autoStart: $('autoStart').checked,
  });
  $('apiKey').value = '';
  $('flockPassword').value = '';
  if (result.restarting) {
    status.textContent = 'Saved. Trinket is restarting...';
    return;
  }
  status.textContent = m !== 'perch' && !result.hasKey ? 'Saved, but he still needs a key.' : 'Saved.';
  load();
});

$('test').addEventListener('click', async () => {
  const out = $('testResult');
  out.className = '';
  out.textContent = 'Trying...';
  const result = await window.settings.test({ address: $('nestAddress').value, password: $('flockPassword').value });
  const words = {
    ok: 'Connected. The address and password are right.',
    denied: 'Found the nest, but the flock password is wrong.',
    locked: 'Found the nest, but there were too many wrong passwords. Wait 10 minutes.',
    old: 'Something answered, but not a current Trinket. Update Trinket on the nest computer.',
    unreachable: 'Cannot reach that address. Is the nest computer on, and is the address right?',
    unset: 'Enter the nest address first.',
  };
  out.className = result === 'ok' ? '' : 'warn';
  out.textContent = words[result] || words.unreachable;
});

// Putting a copy back takes two presses, because it replaces what he knows now.
let restoreSure = false;
const restoreReset = () => {
  restoreSure = false;
  $('restore').className = 'plain small';
  $('restore').textContent = 'Put this copy back';
  $('restoreNo').hidden = true;
};
$('restoreNo').addEventListener('click', restoreReset);
$('backups').addEventListener('change', restoreReset);
$('restore').addEventListener('click', async () => {
  if (!restoreSure) {
    restoreSure = true;
    $('restore').className = 'small sure';
    $('restore').textContent = 'Yes, replace what he knows now';
    $('restoreNo').hidden = false;
    return;
  }
  $('restore').disabled = true;
  const done = await window.settings.restore($('backups').value);
  $('status').className = done ? '' : 'warn';
  $('status').textContent = done ? 'Put back. Trinket is restarting...' : 'That copy could not be put back.';
});

$('stash').addEventListener('click', () => window.settings.openStash());

load();
