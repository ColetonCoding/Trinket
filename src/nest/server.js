// Lets other computers on the network connect to the Nest.
// Each computer sends a hello with the flock password, then talks in small JSON messages.
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const DEFAULT_PORT = 4717;

function samePassword(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

const text = (value, max) => String(value == null ? '' : value).slice(0, max);

function serveNest({ nest, password, port = DEFAULT_PORT, onError }) {
  const wss = new WebSocketServer({ port, maxPayload: 16 * 1024 });
  wss.on('error', (e) => onError && onError(e));

  wss.on('connection', (socket) => {
    let handle = null;
    const send = (event) => socket.readyState === 1 && socket.send(JSON.stringify(event));
    const helloTimer = setTimeout(() => !handle && socket.close(), 8000);

    socket.on('message', (raw) => {
      let m;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;

      if (!handle) {
        if (m.type !== 'hello') return;
        if (!password || !samePassword(m.password, password)) {
          send({ type: 'denied' });
          return socket.close();
        }
        const id = text(m.id, 64);
        if (!id) return socket.close();
        handle = nest.join({ id, name: text(m.name, 40), send });
        send({ type: 'welcome' });
        return;
      }

      if (m.type === 'focus') handle.focus({ exe: text(m.exe, 120), title: text(m.title, 300), desc: text(m.desc, 120) });
      else if (m.type === 'active') handle.active();
      else if (m.type === 'say') handle.say(text(m.text, 500));
      else if (m.type === 'typing') handle.typing();
      else if (m.type === 'dismiss') handle.dismiss();
      else if (m.type === 'poke') handle.poke();
      else if (m.type === 'shoo') handle.shoo(Math.max(0, Math.min(24 * 60, Number(m.minutes) || 0)));
      else if (m.type === 'rename') handle.rename(text(m.name, 40));
      else if (m.type === 'compose') handle.compose(!!m.on);
      else if (m.type === 'note') handle.note({ to: text(m.to, 64), text: text(m.text, 500) });
      else if (m.type === 'noteRead') handle.noteRead(text(m.id, 64));
    });

    socket.on('close', () => {
      clearTimeout(helloTimer);
      if (handle) handle.leave();
    });
    socket.on('error', () => {});
  });

  return {
    address: () => wss.address(),
    close: () => new Promise((resolve) => {
      for (const client of wss.clients) client.terminate();
      wss.close(() => resolve());
    }),
  };
}

module.exports = { serveNest, DEFAULT_PORT };
