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
  poseTimer = thenRestAfter ? setTimeout(() => setPose('interested'), thenRestAfter) : null;
  clearTimeout(fidgetTimer);
  clearTimeout(sleepTimer);
  if (!asleep) sleepTimer = setTimeout(() => { if (bubble.hidden && !carried) setPose('sleepy'); }, SLEEP_AFTER);
}

// He talks with his beak, and wears his mood between the words and for a while after.
function talk(words, mood) {
  const shut = ['delighted', 'suspicious', 'startled'].includes(mood) ? mood : 'interested';
  setPose('talking');
  let open = true;
  talkTimer = setInterval(() => { open = !open; face(open ? 'talking' : shut); }, 170);
  poseTimer = setTimeout(() => (shut === 'interested' ? setPose('interested') : setPose(shut, 4000)), Math.min(3200, 700 + words.length * 30));
}

// ---- little signs of life while nothing is happening ----
// Now and then he hops, squints at something, or looks pleased with himself. These do
// not count as being awake: left alone long enough he still dozes off.
let fidgetTimer = null;
function idleNow() {
  return view === 'none' && !asleep && !carried && !inFlight && !arriving && !hasLetter && !jumping && !walking
    && !crow.classList.contains('away') && !crow.matches(':hover') && !poseTimer;
}
// Asleep, with nothing else going on.
function dozing() {
  return asleep && view === 'none' && !carried && !inFlight && !arriving && !hasLetter && !jumping && !walking
    && !crow.classList.contains('away') && !crow.matches(':hover');
}
// He wakes, shakes himself, and goes for a walk. Left alone afterwards he dozes off again.
function wakeForWalk() {
  if (asleep) setPose('startled', 600);
  setTimeout(() => { if (idleNow()) stroll(); }, asleep || poseTimer ? 900 : 0);
}
function fidget() {
  if (dozing() && Math.random() < 0.2) wakeForWalk(); // about once every four minutes of sleep
  else if (idleNow()) {
    const roll = Math.random();
    if (roll < 0.3) stroll();
    else if (roll < 0.55) hop();
    else {
      const glance = roll < 0.82 ? 'suspicious' : 'delighted';
      face(glance);
      fidgetTimer = setTimeout(() => {
        // Only put his usual face back if nothing else has happened to it meanwhile.
        if (pose.src.endsWith(`/${glance}.png`) && view === 'none' && !asleep) face('interested');
      }, 1100);
    }
  }
  setTimeout(fidget, 25000 + Math.random() * 40000);
}
setTimeout(fidget, 30000);

// ---- action frames: flying, holding mail, jumping onto the pointer, riding it ----
const action = $('action');
const WALK_FRAMES = Array.from({ length: 16 }, (_, i) => `walk-${String(i).padStart(2, '0')}`);
const ACTIONS = [...WALK_FRAMES, 'fly1', 'fly2', 'fly3', 'fly4', 'mail-fly1', 'mail-fly2', 'mail-fly3', 'mail-fly4', 'crouch', 'jump', 'ride', 'stand-mail'];
for (const name of ACTIONS) new Image().src = `../../assets/crow/${name}.png`;
const FLAP_MS = 90;
let flapTimer = null;
let arriving = false; // he is in the air on his way in
let waiting = []; // things to show once he has landed
let hasLetter = false; // there is a note in his beak

// Show one action frame instead of his standing face, or go back to the face with null.
// `facing` ('left' or 'right') overrides the way he normally faces.
function setAction(name, facing) {
  clearInterval(flapTimer);
  action.classList.remove('face-left', 'face-right', 'walking');
  if (!name) {
    action.hidden = true;
    pose.hidden = false;
    return;
  }
  action.src = `../../assets/crow/${name}.png`;
  if (facing) action.classList.add(`face-${facing}`);
  action.hidden = false;
  pose.hidden = true;
}

// Flap through the four flight frames.
function flap(facing) {
  let frame = 0;
  setAction(`${hasLetter ? 'mail-fly' : 'fly'}1`, facing);
  flapTimer = setInterval(() => {
    frame = (frame + 1) % 4;
    action.src = `../../assets/crow/${hasLetter ? 'mail-fly' : 'fly'}${frame + 1}.png`;
  }, FLAP_MS);
}

// ---- strolling along the bottom of the screen ----
const STEP_MS = 50;
let walking = false;

async function stroll() {
  const plan = await window.trinket.walkPlan();
  if (!plan) return;
  if (!idleNow()) return window.trinket.walkStop(); // something came up while he was deciding
  walking = true;
  if (plan.turn) {
    // His window turns around so his bubble will have room where he is going. He vanishes
    // for an instant while it does, so he is never seen in the wrong place.
    crow.classList.add('turning');
    await window.trinket.walkTurn();
    document.body.classList.toggle('flip', plan.flip);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    crow.classList.remove('turning');
    if (!walking) return;
  }
  let frame = 0;
  setAction(WALK_FRAMES[0], plan.right ? 'right' : 'left');
  action.classList.add('walking');
  crow.classList.add('strolling');
  flapTimer = setInterval(() => {
    frame = (frame + 1) % WALK_FRAMES.length;
    action.src = `../../assets/crow/${WALK_FRAMES[frame]}.png`;
  }, STEP_MS);
  await window.trinket.walkGo();
  if (!walking) return; // interrupted: whoever stopped him has already tidied up
  walking = false;
  crow.classList.remove('strolling');
  rest();
}

// Anything that needs him stops him where he stands.
function stopWalking() {
  if (!walking) return;
  walking = false;
  crow.classList.remove('strolling');
  window.trinket.walkStop();
  rest();
}

function rest() {
  setAction(hasLetter ? 'stand-mail' : null);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let wantHere = false; // where the nest says he should be
let wantName = null; // who he is flying to or from
let inFlight = false;
let notices = []; // remarks that arrived mid-flight, shown once his window is back in place

// Make what is on screen match where the nest says he is, one flight at a time.
async function settle() {
  if (inFlight) return;
  const isHere = !crow.classList.contains('away');
  if (wantHere === isHere) return;
  inFlight = true;
  try {
    if (wantHere) {
      arriving = true;
      const plan = await window.trinket.flyPrepare('in', wantName);
      crow.classList.add('flying');
      crow.classList.remove('away');
      flap(plan.right ? 'right' : 'left');
      await window.trinket.flyGo();
      crow.classList.remove('flying');
      arriving = false;
      rest();
      setPose('interested');
      hop();
      const queue = waiting;
      waiting = [];
      for (const event of queue) show(event);
    } else {
      waiting = [];
      // With a note in his beak he stands a moment so you can see he has it.
      if (hasLetter) {
        setAction('stand-mail');
        await pause(550);
      }
      const plan = await window.trinket.flyPrepare('out', wantName);
      crow.classList.add('flying');
      flap(plan.right ? 'right' : 'left');
      await window.trinket.flyGo();
      crow.classList.add('away');
      crow.classList.remove('flying');
      hasLetter = false;
      setAction(null);
      window.trinket.flyEnd();
    }
  } finally {
    inFlight = false;
    arriving = false;
  }
  const held = notices;
  notices = [];
  for (const event of held) show(event);
  settle(); // he may have been called back, or sent off again, in the meantime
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
  fitInput();
}

function showChip(words, ms) {
  chip.textContent = words;
  chip.hidden = false;
  clearTimeout(chipTimer);
  chipTimer = setTimeout(() => { chip.hidden = true; }, ms);
}

async function refreshPeople() {
  return window.trinket.people();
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
  hasLetter = false;
  rest();
  hideBubble();
  if (andReplyTo) openComposer(andReplyTo);
}
$('letterDone').addEventListener('click', () => finishLetter());
$('letterReply').addEventListener('click', () => finishLetter(openLetter && openLetter.fromId));

// ---- what the nest tells us ----
// ---- how much he likes you ----
let likeShown = null;
let pulseTimer = null;
function showLike(value) {
  const box = $('like');
  if (!Number.isFinite(value)) {
    box.hidden = true;
    likeShown = null;
    return;
  }
  box.querySelectorAll('.bar i').forEach((cell, i) => cell.classList.toggle('on', value >= (i + 1) * 10 - 5));
  box.hidden = false;
  if (likeShown !== null && value > likeShown) {
    box.classList.remove('pulse');
    void box.offsetWidth; // start the beat again
    box.classList.add('pulse');
    clearTimeout(pulseTimer);
    pulseTimer = setTimeout(() => box.classList.remove('pulse'), 800);
  }
  likeShown = value;
}

function show(event) {
  if (event.type === 'people') return refreshPeople();
  if (event.type === 'like') return showLike(event.value);
  if (event.type === 'flip') return document.body.classList.toggle('flip', !!event.on);
  stopWalking();
  if (event.type === 'letter') {
    hasLetter = !!event.on;
    if (!arriving && !crow.classList.contains('away') && !carried) rest();
    return;
  }
  if (event.type === 'notice') {
    if (inFlight && !arriving) return notices.push(event); // his window is off across the screen
    return showChip(event.text, 7000);
  }
  if (event.type === 'compose') return openComposer();
  if (event.type === 'walk') return (dozing() || idleNow() || (view === 'none' && poseTimer)) ? wakeForWalk() : undefined;
  if (event.type === 'stashed') {
    showChip('Tucked away: ' + event.names.join(', '), 6000);
    setPose('delighted', 3500);
    return hop();
  }
  if (event.type === 'away') {
    if (event.on) {
      if (carried) putDown();
      if (view !== 'none') hideBubble();
      openLetter = null;
      wantHere = false;
      wantName = event.toward || null;
    } else {
      refreshPeople();
      wantHere = true;
      wantName = event.from || null;
    }
    settle();
    return;
  }
  if (arriving && ['note', 'speak', 'thinking', 'hide'].includes(event.type)) {
    // He is still in the air: show it when he lands. A note means he flies in carrying it.
    if (event.type === 'note') hasLetter = true;
    return waiting.push(event);
  }
  if (event.type === 'note') {
    openLetter = event;
    hasLetter = true;
    rest();
    $('letterFrom').textContent = !event.reminder ? `A note from ${event.from}:` : event.own ? 'You asked me to remind you:' : `${event.from} asked me to remind you:`;
    $('letterReply').hidden = !!event.own;
    $('letterText').textContent = event.text;
    clearTimeout(autoHide);
    chip.hidden = true;
    showView('letter');
    setPose('delighted', 2500);
    return hop();
  }
  if (view === 'composer') return; // he waits quietly while a note is being written

  clearTimeout(autoHide);
  if (!carried && !hasLetter) setAction(null);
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
    talk(event.text, event.mood);
    text.classList.remove('dots');
    text.textContent = event.text;
    text.scrollTop = 0;
    reply.hidden = !!event.noReply;
    input.disabled = send.disabled = false;
    showView('speech');
    fitInput();
    hop();
    if (event.noReply) autoHide = setTimeout(hideBubble, 12000);
    else if (document.hasFocus()) input.focus();
  } else if (event.type === 'hide') {
    if (openLetter) {
      openLetter = null;
      hasLetter = false;
      rest();
    }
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

let jumping = false;

// He crouches, jumps, and lands on the pointer.
function pickUp() {
  if (view !== 'none' || crow.classList.contains('away') || inFlight || hasLetter || jumping) return;
  jumping = true;
  setAction('crouch');
  setTimeout(() => {
    if (!jumping) return;
    setAction('jump');
    crow.classList.add('leap');
  }, 320);
  setTimeout(() => {
    crow.classList.remove('leap');
    if (!jumping) return;
    jumping = false;
    if (view !== 'none' || crow.classList.contains('away') || inFlight) return inFlight ? undefined : setAction(null);
    carried = true;
    setCapture(true);
    crow.classList.add('carried');
    setAction('ride');
    window.trinket.carry(true);
  }, 320 + 480);
}

function putDown() {
  carried = false;
  crow.classList.remove('carried');
  window.trinket.carry(false);
  setAction(null);
  setPose('interested');
  hop();
}

crow.addEventListener('mouseenter', () => {
  if (carried) return;
  stopWalking();
  if (asleep) setPose('startled', 500);
  stopHoverTimers();
  if (view !== 'none') return;
  eyeTimer = setTimeout(() => { if (view === 'none' && !carried) setPose('suspicious'); }, EYE_AFTER);
  hopOnTimer = setTimeout(pickUp, HOP_ON_AFTER);
});

crow.addEventListener('mouseleave', () => {
  if (carried || jumping) return;
  stopHoverTimers();
  if (view === 'none' && !asleep) setPose('interested');
});

crow.addEventListener('click', () => {
  stopHoverTimers();
  if (carried) return putDown();
  if (jumping) return;
  // Clicking him while he mutters to himself (no reply box) starts a conversation.
  if (view === 'none' || (view === 'speech' && reply.hidden)) window.trinket.poke();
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
  fitInput();
  window.trinket.say(value);
});

// The reply box grows with what is typed, up to about four lines, then scrolls.
function fitInput() {
  input.style.height = 'auto';
  const full = input.scrollHeight + 3; // its border
  input.style.height = `${Math.max(36, Math.min(96, full))}px`;
  input.style.overflowY = full > 96 ? 'auto' : 'hidden';
}

// Enter sends; Shift+Enter starts a new line.
input.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return $('close').click();
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    reply.requestSubmit();
  }
});

// While someone is writing, he keeps waiting instead of putting the bubble away.
let lastTyping = 0;
input.addEventListener('input', () => {
  fitInput();
  if (Date.now() - lastTyping < 3000) return;
  lastTyping = Date.now();
  window.trinket.typing();
});

window.trinket.ready().then((state) => {
  if (state.away) crow.classList.add('away');
  else wantHere = true;
  document.body.classList.toggle('flip', !!state.flip);
  setPose('interested');
  refreshPeople();
});
