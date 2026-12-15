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
  $('personalityPart').hidden = m === 'perch' || !(current && current.hasNest);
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
    b.textContent = current.addresses.join('  or  ') || '(this computer is not on a network)';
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
  $('personality').value = current.personality;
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
    ...(current.hasNest && m !== 'perch' ? { personality: $('personality').value } : {}),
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

$('resetPersonality').addEventListener('click', () => {
  $('personality').value = current.defaultPersonality;
});

$('stash').addEventListener('click', () => window.settings.openStash());

load();
