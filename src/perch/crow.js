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
  crow.classList.remove('curious', 'thinking');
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
    crow.classList.add('thinking');
    if (bubble.hidden) {
      text.textContent = '';
      reply.hidden = true;
      bubble.hidden = false;
    }
    text.classList.add('dots');
    input.disabled = send.disabled = true;
  } else if (event.type === 'speak') {
    chip.hidden = true;
    crow.classList.remove('thinking');
    crow.classList.add('curious');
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
    hop();
    clearTimeout(chipTimer);
    chipTimer = setTimeout(() => { chip.hidden = true; }, 6000);
  } else if (event.type === 'away') {
    if (event.on) hideBubble();
    crow.classList.toggle('away', event.on);
  }
}

window.trinket.onEvent(show);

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
});
