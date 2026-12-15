const $ = (id) => document.getElementById(id);
const crow = $('crow');
const bubble = $('bubble');
const text = $('text');
const reply = $('reply');
const input = $('input');
const send = $('send');
const chip = $('chip');

let autoHide = null;
let chipTimer = null;

// ---- his six faces ----
const pose = $('pose');
const POSES = ['interested', 'talking', 'suspicious', 'delighted', 'startled', 'sleepy'];
const SLEEP_AFTER = 3 * 60 * 1000;
for (const name of POSES) new Image().src = `../../assets/crow/${name}.png`;
let poseTimer = null;
let talkTimer = null;
let sleepTimer = null;
let asleep = false;

function face(name) {
  pose.src = `../../assets/crow/${name}.png`;
}

// Show a face; optionally settle back to "interested" after a moment.
function setPose(name, thenRestAfter) {
  clearTimeout(poseTimer);
  clearInterval(talkTimer);
  asleep = name === 'sleepy';
  face(name);
  if (thenRestAfter) poseTimer = setTimeout(() => setPose('interested'), thenRestAfter);
  clearTimeout(sleepTimer);
  if (!asleep) sleepTimer = setTimeout(() => { if (bubble.hidden) setPose('sleepy'); }, SLEEP_AFTER);
}

function talk(words) {
  setPose('talking');
  let open = true;
  talkTimer = setInterval(() => { open = !open; face(open ? 'talking' : 'interested'); }, 170);
  poseTimer = setTimeout(() => setPose('interested'), Math.min(3200, 700 + words.length * 30));
}

function wake() {
  if (asleep) setPose('startled', 500);
}

// The window lets clicks fall through to whatever is underneath, except over Trinket and his bubble.
let captured = false;
function setCapture(on) {
  if (on === captured) return;
  captured = on;
  window.trinket.capture(on);
}
window.addEventListener('mousemove', (e) => {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  setCapture(!!(el && el.closest('.hit')));
});
document.addEventListener('mouseleave', () => setCapture(false));

function hideBubble() {
  clearTimeout(autoHide);
  bubble.hidden = true;
  setPose('interested');
  input.value = '';
}

function hop() {
  crow.classList.remove('hop');
  void crow.getBoundingClientRect();
  crow.classList.add('hop');
}

function show(event) {
  clearTimeout(autoHide);
  if (event.type === 'thinking') {
    setPose('suspicious');
    if (bubble.hidden) {
      text.textContent = '';
      reply.hidden = true;
      bubble.hidden = false;
    }
    text.classList.add('dots');
    input.disabled = send.disabled = true;
  } else if (event.type === 'speak') {
    chip.hidden = true;
    talk(event.text);
    text.classList.remove('dots');
    text.textContent = event.text;
    text.scrollTop = 0;
    reply.hidden = !!event.noReply;
    input.disabled = send.disabled = false;
    bubble.hidden = false;
    hop();
    if (event.noReply) autoHide = setTimeout(hideBubble, 12000);
    else if (document.hasFocus()) input.focus();
  } else if (event.type === 'hide') {
    hideBubble();
  } else if (event.type === 'stashed') {
    chip.textContent = 'Tucked away: ' + event.names.join(', ');
    chip.hidden = false;
    setPose('delighted', 3500);
    hop();
    clearTimeout(chipTimer);
    chipTimer = setTimeout(() => { chip.hidden = true; }, 6000);
  } else if (event.type === 'notice') {
    chip.textContent = event.text;
    chip.hidden = false;
    clearTimeout(chipTimer);
    chipTimer = setTimeout(() => { chip.hidden = true; }, 7000);
  } else if (event.type === 'away') {
    if (event.on) hideBubble();
    setPose(event.on ? 'startled' : 'interested');
    crow.classList.toggle('away', event.on);
  }
}

window.trinket.onEvent(show);

crow.addEventListener('mouseenter', wake);

crow.addEventListener('click', () => {
  if (bubble.hidden) window.trinket.poke();
  else input.focus();
});

$('close').addEventListener('click', () => {
  hideBubble();
  window.trinket.dismiss();
});

reply.addEventListener('submit', (e) => {
  e.preventDefault();
  const value = input.value.trim();
  if (!value || input.disabled) return;
  input.value = '';
  window.trinket.say(value);
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('close').click();
});

window.trinket.ready().then((state) => {
  if (state.away) crow.classList.add('away');
  setPose('interested');
});
