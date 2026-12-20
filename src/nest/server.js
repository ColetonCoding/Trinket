// Lets other computers on the network connect to the Nest.
//
// A connection starts with each side sending a random number (a "knock"). Everything
// after that is encrypted with a key made from the flock password and those numbers
// (see seal.js). A computer that does not know the password cannot produce a readable
// first message, and after a few failed tries its address is locked out for a while.
const { WebSocketServer } = require('ws');
const { session, newNonce, validNonce } = require('./seal');

const DEFAULT_PORT = 4717;
const MINUTE = 60 * 1000;

const text = (value, max) => String(value == null ? '' : value).slice(0, max);

const MAX_SAY = 2000; // longest message a person can type to him
const MAX_NOTE = 500;

// onLog(line, key) receives connection troubles for the chat log (never a password or
// address); key marks lines worth rate-limiting.
function serveNest({ nest, password, port = DEFAULT_PORT, onError, onLog = () => {}, maxTries = 5, lockMs = 10 * MINUTE, maxWaiting = 30, heartbeatMs = 30 * 1000 }) {
  const wss = new WebSocketServer({ port, maxPayload: 32 * 1024 });
  wss.on('error', (e) => onError && onError(e));

  // A computer that went to sleep or lost its network without saying goodbye still looks
  // connected. Ping everyone now and then; whoever has not answered since the last ping is
  // let go, so he stops counting on a computer that is not there.
  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      if (client.alive === false) {
        client.terminate();
        continue;
      }
      client.alive = false;
      try {
        client.ping();
      } catch {
        /* closing anyway */
      }
    }
  }, heartbeatMs);
  if (heartbeat.unref) heartbeat.unref();

  const strikes = new Map(); // address -> { count, since, lockedUntil }
  const isLocked = (ip) => (strikes.get(ip) || {}).lockedUntil > Date.now();
  const strike = (ip) => {
    const now = Date.now();
    let s = strikes.get(ip);
    if (!s || now - s.since > lockMs) s = { count: 0, since: now, lockedUntil: 0 };
    s.count += 1;
    if (s.count >= maxTries) s.lockedUntil = now + lockMs;
    strikes.set(ip, s);
    if (strikes.size > 500) for (const [key, v] of strikes) if (v.lockedUntil < now && now - v.since > lockMs) strikes.delete(key);
  };
  let waiting = 0; // connections that have not proved they know the password yet

  wss.on('connection', (socket, request) => {
    socket.alive = true;
    socket.on('pong', () => { socket.alive = true; });
    const ip = (request && request.socket && request.socket.remoteAddress) || 'unknown';
    const plain = (event) => socket.readyState === 1 && socket.send(JSON.stringify(event));
    if (!password || isLocked(ip)) {
      plain({ type: isLocked(ip) ? 'locked' : 'denied' });
      return socket.close();
    }
    if (waiting >= maxWaiting) return socket.close();
    waiting += 1;
    let counted = true;
    const admitted = () => {
      if (counted) waiting -= 1;
      counted = false;
    };

    let handle = null;
    let line = null;
    const nonce = newNonce();
    const send = (event) => line && socket.readyState === 1 && socket.send(line.seal(event));
    const helloTimer = setTimeout(() => !handle && socket.close(), 8000);
    plain({ type: 'knock', nonce });

    socket.on('message', (raw, isBinary) => {
      socket.alive = true;
      if (!line) {
        // The other side's knock is the only thing accepted in the clear.
        let knock = null;
        try {
          knock = isBinary ? null : JSON.parse(raw.toString());
        } catch {
          /* not a knock */
        }
        if (!knock || knock.type !== 'knock' || !validNonce(knock.nonce)) return socket.close();
        line = session(password, nonce, knock.nonce, 'nest');
        return;
      }

      const m = isBinary ? line.open(raw) : null;
      if (!m) {
        // Unreadable: the wrong password, or someone meddling with the connection.
        if (!handle) {
          strike(ip);
          const locked = isLocked(ip);
          if (locked) onLog('a computer used the wrong flock password too many times: it is locked out for 10 minutes', 'locked');
          else onLog('a computer tried to connect with the wrong flock password', 'wrong-password');
          plain({ type: locked ? 'locked' : 'denied' });
        }
        return socket.close();
      }

      if (!handle) {
        if (m.type !== 'hello') return socket.close();
        const id = text(m.id, 64);
        if (!id) return socket.close();
        strikes.delete(ip);
        admitted();
        if (m.probe) {
          // Only checking that the address and password work: answer, and hang up.
          send({ type: 'welcome' });
          return socket.close();
        }
        handle = nest.join({ id, name: text(m.name, 40), send });
        send({ type: 'welcome' });
        return;
      }

      if (m.type === 'focus') handle.focus({ exe: text(m.exe, 120), title: text(m.title, 300), desc: text(m.desc, 120), full: m.full === true });
      else if (m.type === 'active') handle.active();
      else if (m.type === 'say') handle.say(text(m.text, MAX_SAY));
      else if (m.type === 'typing') handle.typing();
      else if (m.type === 'dismiss') handle.dismiss();
      else if (m.type === 'poke') handle.poke();
      else if (m.type === 'shoo') handle.shoo(Math.max(0, Math.min(24 * 60, Number(m.minutes) || 0)));
      else if (m.type === 'rename') handle.rename(text(m.name, 40));
      else if (m.type === 'compose') handle.compose(!!m.on);
      else if (m.type === 'carried') handle.carried(!!m.on);
      else if (m.type === 'note') handle.note({ to: text(m.to, 64), text: text(m.text, MAX_NOTE) });
      else if (m.type === 'noteRead') handle.noteRead(text(m.id, 64));
      else if (m.type === 'ask') {
        // Questions about his stash; each gets one answer carrying the same number.
        const req = Number(m.req) || 0;
        const reply = (data) => send({ type: 'answer', req, data });
        if (m.what === 'knowledge') handle.knowledge().then(reply);
        else if (m.what === 'notes') handle.notesOn(text(m.slug, 80)).then(reply);
        else if (m.what === 'forget') handle.forget({ slug: text(m.slug, 80), day: text(m.day, 40), fact: m.fact ? text(m.fact, 2000) : '' }).then(reply);
      }
    });

    socket.on('close', () => {
      clearTimeout(helloTimer);
      admitted();
      if (handle) handle.leave();
    });
    socket.on('error', () => {});
  });

  return {
    address: () => wss.address(),
    close: () => new Promise((resolve) => {
      clearInterval(heartbeat);
      for (const client of wss.clients) client.terminate();
      wss.close(() => resolve());
    }),
  };
}

module.exports = { serveNest, DEFAULT_PORT, MAX_SAY, MAX_NOTE };
