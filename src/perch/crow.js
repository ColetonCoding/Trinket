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
let view = 'none'; // what the bubble is showing: none | speech | composer | letter
let openLetter = null; // the note he is holding out
let carried = false;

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
  if (!asleep) sleepTimer = setTimeout(() => { if (bubble.hidden && !carried) setPose('sleepy'); }, SLEEP_AFTER);
}

function talk(words) {
  setPose('talking');
  let open = true;
  talkTimer = setInterval(() => { open = !open; face(open ? 'talking' : 'interested'); }, 170);
  poseTimer = setTimeout(() => setPose('interested'), Math.min(3200, 700 + words.length * 30));
}

function hop() {
  crow.classList.remove('hop');
  void crow.getBoundingClientRect();
  crow.classList.add('hop');
}

// ---- clicks fall through the window, except over Trinket and his bubble ----
let captured = false;
function setCapture(on) {
  if (on === captured) return;
  captured = on;
  window.trinket.capture(on);
}
window.addEventListener('mousemove', (e) => {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  setCapture(carried || !!(el && el.closest('.hit')));
});
document.addEventListener('mouseleave', () => !carried && setCapture(false));

// ---- the bubble ----
function showView(name) {
  view = name;
  $('speech').hidden = name !== 'speech';
  $('composer').hidden = name !== 'composer';
  $('letterView').hidden = name !== 'letter';
  bubble.hidden = name === 'none';
}

function hideBubble() {
  clearTimeout(autoHide);
  showView('none');
  setPose('interested');
  input.value = '';
}

function showChip(words, ms) {
  chip.textContent = words;
  chip.hidden = false;
  clearTimeout(chipTimer);
  chipTimer = setTimeout(() => { chip.hidden = true; }, ms);
}

async function refreshPeople() {
  const people = await window.trinket.people();
  $('noteButton').hidden = people.length === 0;
  return people;
}

// ---- writing a note for him to carry ----
async function openComposer(toId) {
  const people = await refreshPeople();
  if (!people.length) return showChip('There is nobody else in the flock yet.', 5000);
  const select = $('noteTo');
  select.textContent = '';
  for (const person of people) {
    const option = document.createElement('option');
    option.value = person.id;
    option.textContent = person.online ? person.name : `${person.name} (away)`;
    select.append(option);
  }
  if (toId && people.some((p) => p.id === toId)) select.value = toId;
  $('noteText').value = '';
  clearTimeout(autoHide);
  window.trinket.compose(true);
  showView('composer');
  setPose('interested');
  $('noteText').focus();
}

function closeComposer() {
  window.trinket.compose(false);
  hideBubble();
}

$('noteButton').addEventListener('click', () => openComposer());
$('noteCancel').addEventListener('click', closeComposer);
$('composer').addEventListener('submit', (e) => {
  e.preventDefault();
  const words = $('noteText').value.trim();
  if (!words) return $('noteText').focus();
  window.trinket.sendNote($('noteTo').value, words);
  hideBubble();
});
$('noteText').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeComposer();
});

// ---- a note he has brought ----
function finishLetter(andReplyTo) {
  if (openLetter) window.trinket.noteRead(openLetter.id);
  openLetter = null;
  $('letter').hidden = true;
  hideBubble();
  if (andReplyTo) openComposer(andReplyTo);
}
$('letterDone').addEventListener('click', () => finishLetter());
$('letterReply').addEventListener('click', () => finishLetter(openLetter && openLetter.fromId));

// ---- what the nest tells us ----
function show(event) {
  if (event.type === 'people') return refreshPeople();
  if (event.type === 'flip') return document.body.classList.toggle('flip', !!event.on);
  if (event.type === 'letter') { $('letter').hidden = !event.on; return; }
  if (event.type === 'notice') return showChip(event.text, 7000);
  if (event.type === 'compose') return openComposer();
  if (event.type === 'stashed') {
    showChip('Tucked away: ' + event.names.join(', '), 6000);
    setPose('delighted', 3500);
    return hop();
  }
  if (event.type === 'away') {
    if (event.on) {
      if (view !== 'none') hideBubble();
      openLetter = null;
      setPose('startled');
    } else {
      $('letter').hidden = true;
      setPose('interested');
      refreshPeople();
    }
    return crow.classList.toggle('away', event.on);
  }
  if (event.type === 'note') {
    openLetter = event;
    $('letter').hidden = false;
    $('letterFrom').textContent = `A note from ${event.from}:`;
    $('letterText').textContent = event.text;
    clearTimeout(autoHide);
    chip.hidden = true;
    showView('letter');
    setPose('delighted', 2500);
    return hop();
  }
  if (view === 'composer') return; // he waits quietly while a note is being written

  clearTimeout(autoHide);
  if (event.type === 'thinking') {
    setPose('suspicious');
    if (view !== 'speech') {
      text.textContent = '';
      reply.hidden = true;
      showView('speech');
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
    showView('speech');
    hop();
    if (event.noReply) autoHide = setTimeout(hideBubble, 12000);
    else if (document.hasFocus()) input.focus();
  } else if (event.type === 'hide') {
    openLetter = null;
    $('letter').hidden = true;
    hideBubble();
  }
}

window.trinket.onEvent(show);

// ---- hovering, carrying and clicking him ----
const EYE_AFTER = 2000; // he notices the pointer lingering
const HOP_ON_AFTER = 5000; // then hops onto it
let eyeTimer = null;
let hopOnTimer = null;

function stopHoverTimers() {
  clearTimeout(eyeTimer);
  clearTimeout(hopOnTimer);
}

function pickUp() {
  if (view !== 'none' || crow.classList.contains('away')) return;
  carried = true;
  setCapture(true);
  crow.classList.add('carried');
  setPose('delighted');
  window.trinket.carry(true);
}

function putDown() {
  carried = false;
  crow.classList.remove('carried');
  window.trinket.carry(false);
  setPose('interested');
  hop();
}

crow.addEventListener('mouseenter', () => {
  if (carried) return;
  if (asleep) setPose('startled', 500);
  stopHoverTimers();
  if (view !== 'none') return;
  eyeTimer = setTimeout(() => { if (view === 'none' && !carried) setPose('suspicious'); }, EYE_AFTER);
  hopOnTimer = setTimeout(pickUp, HOP_ON_AFTER);
});

crow.addEventListener('mouseleave', () => {
  if (carried) return;
  stopHoverTimers();
  if (view === 'none' && !asleep) setPose('interested');
});

crow.addEventListener('click', () => {
  stopHoverTimers();
  if (carried) return putDown();
  if (view === 'none') window.trinket.poke();
  else if (view === 'speech') input.focus();
});

$('close').addEventListener('click', () => {
  if (view === 'composer') return closeComposer();
  if (view === 'letter') return finishLetter();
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
  document.body.classList.toggle('flip', !!state.flip);
  setPose('interested');
  refreshPeople();
});
