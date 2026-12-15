// Keeps the conversation between a computer and the Nest private.
//
// The flock password itself never travels over the network. Both sides turn it into a
// key, mix in two random numbers they exchange when a connection opens, and then encrypt
// every message with AES-256-GCM. Someone listening in sees only scrambled bytes, a
// changed message is rejected, and a recorded message cannot be played back later.
const crypto = require('crypto');

const cache = new Map();

// Deliberately slow (about a tenth of a second), so guessing passwords is expensive.
function flockKey(password) {
  const p = String(password || '');
  if (!cache.has(p)) {
    if (cache.size > 20) cache.clear();
    cache.set(p, crypto.scryptSync(p, 'trinket-flock-v2', 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }));
  }
  return cache.get(p);
}

const newNonce = () => crypto.randomBytes(16).toString('base64');
const validNonce = (n) => typeof n === 'string' && n.length === 24 && Buffer.from(n, 'base64').length === 16;

// One direction of an encrypted line. Messages are numbered, and must arrive in order.
function channel(key) {
  let count = 0n;
  const iv = () => {
    const b = Buffer.alloc(12);
    b.writeBigUInt64BE(count, 4);
    count += 1n;
    return b;
  };
  return {
    seal(message) {
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv());
      return Buffer.concat([cipher.update(JSON.stringify(message), 'utf8'), cipher.final(), cipher.getAuthTag()]);
    },
    // Returns the message, or null if it was not written by someone who knows the password.
    open(data) {
      try {
        const raw = Buffer.isBuffer(data) ? data : Buffer.concat(data);
        if (raw.length < 17) return null;
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv());
        decipher.setAuthTag(raw.subarray(raw.length - 16));
        const text = Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]).toString('utf8');
        const message = JSON.parse(text);
        return message && typeof message === 'object' ? message : null;
      } catch {
        return null;
      }
    },
  };
}

// side is 'nest' or 'perch'. Returns { seal, open } for that side of one connection.
function session(password, nestNonce, perchNonce, side) {
  const derive = (label) => crypto.createHmac('sha256', flockKey(password)).update(`${label}|${nestNonce}|${perchNonce}`).digest();
  const toNest = channel(derive('to-nest'));
  const toPerch = channel(derive('to-perch'));
  return side === 'nest' ? { seal: toPerch.seal, open: toNest.open } : { seal: toNest.seal, open: toPerch.open };
}

module.exports = { session, newNonce, validNonce };
