import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { db } from './db.js';
import { config } from './config.js';

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const COOKIE = 'vhs_session';

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(pw, stored) {
  const [alg, N, r, p, saltB64, keyB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(pw, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem,
  });
  return crypto.timingSafeEqual(key, expected);
}

// A fixed hash to compare against when the username does not exist, so that
// login timing does not reveal which usernames are valid.
const dummyHash = await hashPassword(crypto.randomBytes(16).toString('hex'));

export function validateUsername(u) {
  if (typeof u !== 'string' || !/^[A-Za-z0-9_.-]{2,32}$/.test(u)) {
    throw httpError(400, 'Username must be 2–32 characters: letters, numbers, . _ -');
  }
  return u;
}
export function validatePassword(p) {
  if (typeof p !== 'string' || p.length < 8 || p.length > 200) {
    throw httpError(400, 'Password must be at least 8 characters');
  }
  return p;
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

const findUserByName = db.prepare('SELECT * FROM users WHERE username = ?');
const insertSession = db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)');
const findSession = db.prepare(`
  SELECT u.id, u.username, u.role, u.hide_explicit, s.expires_at
  FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.token_hash = ?`);
const touchSession = db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?');
const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
const purgeSessions = db.prepare('DELETE FROM sessions WHERE expires_at < ?');

export async function login(username, password) {
  const user = typeof username === 'string' ? findUserByName.get(username) : undefined;
  const ok = await verifyPassword(String(password ?? ''), user ? user.password_hash : dummyHash);
  if (!user || !ok) return null;
  return user;
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  insertSession.run(sha256(token), userId, Date.now() + config.sessionDays * 86400_000);
  return token;
}

export function destroySession(token) {
  if (token) deleteSession.run(sha256(token));
}

export function cookieOptions(req) {
  const secure = config.cookieSecure === 'auto' ? req.secure : config.cookieSecure === 'true';
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    maxAge: config.sessionDays * 86400_000,
  };
}

/** Attaches req.user when a valid session cookie is present. */
export function sessionMiddleware(req, res, next) {
  const token = req.cookies?.[COOKIE];
  if (token) {
    const h = sha256(token);
    const row = findSession.get(h);
    if (row && row.expires_at > Date.now()) {
      req.user = { id: row.id, username: row.username, role: row.role, hideExplicit: !!row.hide_explicit };
      req.sessionToken = token;
      // Sliding expiry, refreshed at most once a day.
      const fresh = Date.now() + config.sessionDays * 86400_000;
      if (fresh - row.expires_at > 86400_000) {
        touchSession.run(fresh, h);
        res.cookie(COOKIE, token, cookieOptions(req));
      }
    } else if (row) {
      deleteSession.run(h);
    }
  }
  next();
}

export function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admins only' });
  next();
}

setInterval(() => purgeSessions.run(Date.now()), 3600_000).unref();
