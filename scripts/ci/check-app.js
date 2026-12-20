// CI check: start the real app in its development mode (TRINKET_FAKE=1: a pretend program
// in focus and a pretend brain, no key needed) and drive it over the Chrome DevTools
// protocol. He must appear, ask about the pretend program, answer a typed reply, and
// Settings must open. Failures are printed as GitHub ::error:: annotations.
//
//   node scripts/ci/check-app.js            (needs playwright-core and electron installed)
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');

const PORT = 9339;
const root = path.join(__dirname, '..', '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'trinket-app-'));
const errors = [];
const fail = (message) => {
  errors.push(message);
  console.log(`::error::App check: ${message}`);
};
const step = (words) => console.log(`- ${words}`);

async function main() {
  const electron = require('electron'); // the path to the Electron binary
  const env = { ...process.env, TRINKET_FAKE: '1', TRINKET_FAKE_HOME: home, TRINKET_FAKE_OPEN: 'settings', ELECTRON_ENABLE_LOGGING: '1' };
  const args = [root, `--remote-debugging-port=${PORT}`];
  if (process.platform === 'linux') args.push('--no-sandbox'); // only for running this check on a Linux machine
  const app = spawn(electron, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  app.stdout.on('data', (d) => { output += d; });
  app.stderr.on('data', (d) => { output += d; });
  let browser = null;
  try {
    // The DevTools port takes a moment to open.
    for (let i = 0; i < 60 && !browser; i++) {
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
      } catch {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    if (!browser) throw new Error('the app did not open its DevTools port within 30 s');
    const pages = () => browser.contexts().flatMap((c) => c.pages());
    const find = async (name) => {
      for (let i = 0; i < 60; i++) {
        const page = pages().find((p) => p.url().endsWith(name));
        if (page) return page;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(`no ${name} window within 15 s`);
    };

    const crow = await find('index.html');
    crow.on('pageerror', (e) => fail(`page error in his window: ${e.message}`));
    step('his window appeared');
    await crow.waitForFunction(() => !document.getElementById('crow').classList.contains('away'), null, { timeout: 20000 });
    step('he landed');

    await crow.waitForFunction(() => /never seen it before/.test(document.getElementById('text').textContent), null, { timeout: 30000 });
    step(`he asked: "${await crow.$eval('#text', (e) => e.textContent)}"`);
    const logs = path.join(home, 'nest', 'logs');
    const log = fs.readdirSync(logs).map((f) => fs.readFileSync(path.join(logs, f), 'utf8')).join('');
    if (!/\(in EscapeFromTarkov\)/.test(log)) fail('the chat log does not show him asking about the pretend program');

    await crow.click('#input');
    await crow.keyboard.type('It is a game about escaping with loot');
    await crow.keyboard.press('Enter');
    await crow.waitForFunction(() => /did not know that/.test(document.getElementById('text').textContent), null, { timeout: 20000 });
    step(`he answered: "${await crow.$eval('#text', (e) => e.textContent)}"`);

    const settings = await find('settings.html');
    await settings.waitForFunction(() => document.getElementById('userName').value.length > 0, null, { timeout: 15000 });
    const talk = await settings.$eval('#talkative', (e) => e.value);
    step(`Settings opened (name "${await settings.$eval('#userName', (e) => e.value)}", talkative ${talk})`);
    if (talk !== 'normal') fail(`Settings shows talkative "${talk}", expected "normal"`);
  } catch (e) {
    fail(e.message);
  } finally {
    if (browser) await browser.close().catch(() => {});
    app.kill();
  }
  if (errors.length) {
    console.log('App output:\n' + output.slice(-4000));
    process.exit(1);
  }
  console.log('App check: OK');
  process.exit(0);
}

setTimeout(() => {
  fail('took longer than 3 minutes');
  process.exit(1);
}, 3 * 60 * 1000).unref();
main();
