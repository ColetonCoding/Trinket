// The Perch's line to a Nest on another computer. It offers the same handle a local
// nest gives (focus, active, say, dismiss, poke, shoo) and keeps reconnecting if the
// line drops.
const WebSocket = require('ws');
const { DEFAULT_PORT } = require('../nest/server');
const { session, newNonce, validNonce } = require('../nest/seal');

function parseAddress(address) {
  let a = String(address || '').trim().replace(/^wss?:\/\//i, '').replace(/\/+$/, '');
  if (!a) return null;
  if (!/:\d+$/.test(a)) a += `:${DEFAULT_PORT}`;
  return `ws://${a}`;
}

// onEvent(event) receives everything the nest sends, plus
//   { type: 'link', state: 'connected' | 'lost' | 'denied' | 'locked' | 'unset' }
// Everything except the opening knock is encrypted with the flock password (see seal.js).
function connectToNest({ address, password, id, name, onEvent, heartbeatMs = 30 * 1000 }) {
  const url = parseAddress(address);
  let socket = null;
  let stopped = false;
  let lastFocus = null;
  let retry = null;
  let state = '';
  let line = null; // the encrypted line, once both sides have knocked
  let asked = 0;
  const answers = new Map(); // questions about his stash that are waiting for their answer

  // Ask the nest something and wait for the reply (or give up after a few seconds).
  const ask = (what, extra, fallback) => new Promise((resolve) => {
    if (state !== 'connected') return resolve(fallback);
    const req = ++asked;
    const timer = setTimeout(() => {
      answers.delete(req);
      resolve(fallback);
    }, 8000);
    answers.set(req, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
    send({ type: 'ask', req, what, ...extra });
  });

  const setState = (next) => {
    if (next === state) return;
    state = next;
    onEvent({ type: 'link', state });
  };

  const send = (message) => {
    if (line && socket && socket.readyState === WebSocket.OPEN) socket.send(line.seal(message));
  };

  // A line that died without closing (the nest computer went to sleep, Wi-Fi dropped, the
  // laptop woke up somewhere else) would otherwise look connected forever. Ping the nest
  // now and then, and start again if it has not answered since the last ping.
  let alive = true;
  let quick = false; // reconnect() asked for a new try straight away
  const heartbeat = setInterval(() => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    if (!alive) return socket.terminate();
    alive = false;
    try {
      socket.ping();
    } catch {
      /* closing anyway */
    }
  }, heartbeatMs);
  if (heartbeat.unref) heartbeat.unref();

  const open = () => {
    if (stopped) return;
    if (!url) return setState('unset');
    alive = true;
    try {
      socket = new WebSocket(url, { handshakeTimeout: 8000 });
    } catch {
      // A malformed address: try again later rather than stop for good.
      setState('lost');
      retry = setTimeout(open, 30000);
      return;
    }
    const mine = socket;
    line = null;
    socket.on('pong', () => { if (socket === mine) alive = true; });
    socket.on('message', (raw, isBinary) => {
      if (socket !== mine) return;
      alive = true;
      if (!isBinary) {
        // Only the opening knock and a refusal ever arrive unencrypted.
        let m = null;
        try {
          m = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (!m) return;
        if (m.type === 'knock' && !line && validNonce(m.nonce)) {
          const nonce = newNonce();
          socket.send(JSON.stringify({ type: 'knock', nonce }));
          line = session(password, m.nonce, nonce, 'perch');
          send({ type: 'hello', id, name });
        } else if ((m.type === 'denied' || m.type === 'locked') && state !== 'connected') {
          setState(m.type);
        }
        return;
      }
      const event = line && line.open(raw);
      if (!event) return socket.terminate(); // not from our nest, or tampered with
      if (event.type === 'welcome') {
        setState('connected');
        if (lastFocus) send({ type: 'focus', ...lastFocus });
      } else if (event.type === 'answer') {
        const done = answers.get(event.req);
        answers.delete(event.req);
        if (done) done(event.data);
      } else {
        onEvent(event);
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      if (stopped || socket !== mine) return;
      if (state === 'connected') {
        // He cannot be here if we cannot reach him.
        onEvent({ type: 'hide' });
        onEvent({ type: 'away', on: true });
        onEvent({ type: 'where', here: false, at: null, shooUntil: 0, people: [] });
      }
      const refused = state === 'denied' || state === 'locked';
      if (!refused) setState('lost');
      retry = setTimeout(open, quick ? 300 : state === 'locked' ? 120000 : refused ? 30000 : 5000);
      quick = false;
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
    carried: (on) => send({ type: 'carried', on }),
    note: ({ to, text }) => send({ type: 'note', to, text }),
    noteRead: (noteId) => send({ type: 'noteRead', id: noteId }),
    knowledge: () => ask('knowledge', {}, []),
    notesOn: (slug) => ask('notes', { slug }, []),
    forget: ({ slug, day, fact }) => ask('forget', { slug, day, fact }, false),
    // The computer woke up, or its network came back: check the line now instead of
    // waiting for the next heartbeat, and if there is no line, try again straight away.
    reconnect: () => {
      if (stopped || !url) return;
      if (socket && socket.readyState === WebSocket.OPEN) {
        const checking = socket;
        alive = false;
        try {
          checking.ping();
        } catch {
          /* the heartbeat will see to it */
        }
        setTimeout(() => {
          if (socket === checking && !alive && checking.readyState === WebSocket.OPEN) {
            quick = true;
            checking.terminate();
          }
        }, 5000);
        return;
      }
      if (socket && socket.readyState === WebSocket.CONNECTING) return;
      clearTimeout(retry);
      open();
    },
    leave: () => {
      stopped = true;
      clearInterval(heartbeat);
      clearTimeout(retry);
      if (socket) socket.terminate();
    },
  };
}

// One try at reaching a nest, for the "Test the connection" button. Resolves to
//   'ok' | 'denied' | 'locked' | 'old' (something answered, but not a current Trinket) |
//   'unreachable' | 'unset'
function testNest({ address, password, timeoutMs = 6000 }) {
  return new Promise((resolve) => {
    const url = parseAddress(address);
    if (!url) return resolve('unset');
    let result = 'unreachable';
    let line = null;
    const socket = new WebSocket(url, { handshakeTimeout: timeoutMs });
    const timer = setTimeout(() => socket.terminate(), timeoutMs);
    socket.on('open', () => { result = 'old'; });
    socket.on('message', (raw, isBinary) => {
      if (isBinary) {
        const m = line && line.open(raw);
        if (m && m.type === 'welcome') result = 'ok';
        return socket.close();
      }
      let m = null;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (m && m.type === 'knock' && !line && validNonce(m.nonce)) {
        const nonce = newNonce();
        socket.send(JSON.stringify({ type: 'knock', nonce }));
        line = session(password, m.nonce, nonce, 'perch');
        socket.send(line.seal({ type: 'hello', id: 'test', name: 'connection test', probe: true }));
      } else if (m && (m.type === 'denied' || m.type === 'locked')) {
        result = m.type;
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      clearTimeout(timer);
      resolve(result);
    });
  });
}

module.exports = { connectToNest, parseAddress, testNest };
