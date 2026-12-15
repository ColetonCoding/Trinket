const $ = (id) => document.getElementById(id);

async function load() {
  const s = await window.settings.get();
  $('userName').value = s.userName;
  $('ignore').value = s.ignore;
  $('apiKey').placeholder = s.hasKey ? 'A key is saved. Type a new one to replace it.' : 'sk-ant-...';
}

$('save').addEventListener('click', async () => {
  const result = await window.settings.save({ userName: $('userName').value, apiKey: $('apiKey').value, ignore: $('ignore').value });
  $('apiKey').value = '';
  $('status').textContent = result.hasKey ? 'Saved.' : 'Saved, but he still needs a key.';
  load();
});

$('stash').addEventListener('click', () => window.settings.openStash());

load();
