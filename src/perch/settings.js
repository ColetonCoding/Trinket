const $ = (id) => document.getElementById(id);
const mode = () => document.querySelector('input[name=mode]:checked').value;
let current = null;

// 100.64 to 100.127 is the range Tailscale hands out: the address for friends elsewhere.
const tailscale = (a) => { const p = String(a).trim().split(/[.:]/).map(Number); return p[0] === 100 && p[1] >= 64 && p[1] <= 127; };

function button(label, press) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'plain small';
  b.textContent = label;
  b.addEventListener('click', () => press(b));
  return b;
}

// On the nest: the address friends outside the home use, or how to get one.
function tailscalePart() {
  const part = document.createElement('div');
  part.className = 'tailscale';
  const mine = current.addresses.find(tailscale);
  const words = document.createElement('div');
  const buttons = document.createElement('div');
  buttons.className = 'inline';
  if (mine) {
    words.append('Friends outside your home: Tailscale is running here. Once you have shared this computer with them in Tailscale, they enter this address: ');
    const b = document.createElement('b');
    b.textContent = mine;
    words.append(b);
    buttons.append(button('Copy the address', (b2) => { window.settings.copy(mine); b2.textContent = 'Copied'; }));
  } else {
    words.textContent = 'Friends outside your home: they connect through Tailscale, a free private network. It is not running on this computer yet. Install it, sign in, then open Settings again.';
    buttons.append(button('Get Tailscale', () => window.settings.open('tailscale')));
  }
  buttons.append(button('Read the guide', () => window.settings.open('guide')));
  part.append(words, buttons);
  return part;
}

// On a friend's computer: say so if the nest address needs Tailscale and it is not running.
function perchHint() {
  const box = $('perchTailscale');
  box.textContent = '';
  const needs = tailscale($('nestAddress').value);
  const has = current && current.addresses.some(tailscale);
  const words = document.createElement('div');
  const buttons = document.createElement('div');
  buttons.className = 'inline';
  if (needs && !has) {
    words.className = 'warn';
    words.textContent = 'That is a Tailscale address, but Tailscale is not running on this computer. Install it and sign in first.';
    buttons.append(button('Get Tailscale', () => window.settings.open('tailscale')));
  } else if (needs) {
    words.textContent = 'That is a Tailscale address, and Tailscale is running here. Good.';
  } else {
    words.textContent = 'Not in the same home as the nest? You both need Tailscale, and the address starts with 100.';
    if (!has) buttons.append(button('Get Tailscale', () => window.settings.open('tailscale')));
  }
  buttons.append(button('Read the guide', () => window.settings.open('guide')));
  box.append(words, buttons);
}

function showParts() {
  const m = mode();
  $('nestPart').hidden = m !== 'nest';
  $('perchPart').hidden = m !== 'perch';
  $('passwordPart').hidden = m === 'solo';
  $('keyPart').hidden = m === 'perch';
  $('stash').hidden = m === 'perch';
  // The log that exists is the one for how this computer runs now, whatever is ticked.
  $('logs').textContent = current && current.mode === 'perch' ? 'Open connection log' : 'Open his chat logs';
  $('testPart').hidden = m !== 'perch';
  $('testResult').textContent = '';
  $('backupPart').hidden = m === 'perch' || !current || current.mode === 'perch';
  $('passwordHint').textContent = m === 'nest'
    ? 'Make one up. Everyone who connects must type the same password.'
    : 'The password chosen on the nest computer.';
  if (!current) return;
  perchHint();
  $('flockPassword').placeholder = current.hasPassword ? 'A password is saved. Type a new one to change it.' : '';
  const share = $('share');
  share.textContent = '';
  if (m === 'nest') {
    const home = current.addresses.filter((a) => !tailscale(a));
    const line = document.createElement('div');
    line.append('On the other computers in your home, choose "His nest is on another computer" and enter this address: ');
    const b = document.createElement('b');
    b.textContent = home.join('  or  ') || '(this computer is not on a home network)';
    line.append(b);
    share.append(line);
    const note = document.createElement('div');
    note.textContent = 'The first time, Windows will ask whether Trinket may use the network. Choose Allow.';
    share.append(note);
    share.append(tailscalePart());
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
  $('dailyLimit').value = current.dailyLimit;
  $('talkative').value = current.talkative;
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
$('nestAddress').addEventListener('input', perchHint);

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
    dailyLimit: $('dailyLimit').value,
    talkative: $('talkative').value,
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
$('logs').addEventListener('click', () => window.settings.openLogs());

load();
