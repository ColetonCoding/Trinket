// The Perch's line to a Nest on another computer. It offers the same handle a local
// nest gives (focus, active, say, dismiss, poke, shoo) and keeps reconnecting if the
// line drops.
const WebSocket = require('ws');
const { DEFAULT_PORT } = require('../nest/server');

function parseAddress(address) {
  let a = String(address || '').trim().replace(/^wss?:\/\//i, '').replace(/\/+$/, '');
  if (!a) return null;
  if (!/:\d+$/.test(a)) a += `:${DEFAULT_PORT}`;
  return `ws://${a}`;
}

// onEvent(event) receives everything the nest sends, plus
//   { type: 'link', state: 'connected' | 'lost' | 'denied' | 'unset' }
function connectToNest({ address, password, id, name, onEvent }) {
  const url = parseAddress(address);
  let socket = null;
  let stopped = false;
  let lastFocus = null;
  let retry = null;
  let state = '';

  const setState = (next) => {
    if (next === state) return;
    state = next;
    onEvent({ type: 'link', state });
  };

  const send = (message) => {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };

  const open = () => {
    if (stopped) return;
    if (!url) return setState('unset');
    socket = new WebSocket(url, { handshakeTimeout: 8000 });
    socket.on('open', () => send({ type: 'hello', id, name, password }));
    socket.on('message', (raw) => {
      let event;
      try {
        event = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (event.type === 'welcome') {
        setState('connected');
        if (lastFocus) send({ type: 'focus', ...lastFocus });
      } else if (event.type === 'denied') {
        setState('denied');
      } else {
        onEvent(event);
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      if (stopped) return;
      if (state === 'connected') {
        // He cannot be here if we cannot reach him.
        onEvent({ type: 'hide' });
        onEvent({ type: 'away', on: true });
        onEvent({ type: 'where', here: false, at: null, shooUntil: 0, people: [] });
      }
      if (state !== 'denied') setState('lost');
      retry = setTimeout(open, state === 'denied' ? 30000 : 5000);
    });
  };
  open();

  return {
    focus: (focus) => {
      lastFocus = focus;
      send({ type: 'focus', ...focus });
    },
    active: () => send({ type: 'active' }),
    rename: (newName) => send({ type: 'rename', name: newName }),
    say: (text) => send({ type: 'say', text }),
    typing: () => send({ type: 'typing' }),
    dismiss: () => send({ type: 'dismiss' }),
    poke: () => send({ type: 'poke' }),
    shoo: (minutes) => send({ type: 'shoo', minutes }),
    compose: (on) => send({ type: 'compose', on }),
    note: ({ to, text }) => send({ type: 'note', to, text }),
    noteRead: (noteId) => send({ type: 'noteRead', id: noteId }),
    leave: () => {
      stopped = true;
      clearTimeout(retry);
      if (socket) socket.terminate();
    },
  };
}

module.exports = { connectToNest, parseAddress };
