import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { db } from './db.js';
import {
  COOKIE, cookieOptions, createSession, destroySession, hashPassword, httpError, login,
  requireAdmin, requireUser, sessionMiddleware, validatePassword, validateUsername, verifyPassword,
} from './auth.js';
import { getSettings, updateSettings } from './settings.js';
import { status as libStatus, scan, songsForUser, getSong, canUserPlay, resolveInMedia, startLibrary } from './library.js';
import { prepare, stream, cacheStats, clearCache, libraryHealth, startMedia } from './media.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', /^\d+$/.test(config.trustProxy) ? Number(config.trustProxy) : config.trustProxy);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(sessionMiddleware);
if (config.logRequests) app.use((req, _res, next) => (console.log(req.method, req.url), next()));

const api = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const userCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role, hideExplicit: !!(u.hideExplicit ?? u.hide_explicit) });

// ------------------------------------------------------------ setup / auth

api.get('/status', (req, res) => {
  res.json({ needsSetup: userCount() === 0, siteName: getSettings().siteName, user: req.user ? publicUser(req.user) : null });
});

api.post('/setup', wrap(async (req, res) => {
  if (userCount() > 0) throw httpError(409, 'Setup has already been completed');
  const username = validateUsername(req.body?.username);
  const password = validatePassword(req.body?.password);
  const info = db.prepare("INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'admin')").run(username, await hashPassword(password));
  res.cookie(COOKIE, createSession(Number(info.lastInsertRowid)), cookieOptions(req));
  res.json({ ok: true });
}));

// Simple in-memory brute-force protection: 10 failed logins per IP per 15 minutes.
const failures = new Map();
api.post('/auth/login', wrap(async (req, res) => {
  const key = req.ip;
  const now = Date.now();
  const f = failures.get(key);
  if (f && f.until > now && f.count >= 10) throw httpError(429, 'Too many attempts. Try again in a few minutes.');
  const user = await login(req.body?.username, req.body?.password);
  if (!user) {
    const cur = f && f.until > now ? f : { count: 0, until: now + 15 * 60_000 };
    cur.count++;
    failures.set(key, cur);
    throw httpError(401, 'Wrong username or password');
  }
  failures.delete(key);
  res.cookie(COOKIE, createSession(user.id), cookieOptions(req));
  res.json({ user: publicUser(user) });
}));

api.post('/auth/logout', (req, res) => {
  destroySession(req.sessionToken);
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

api.post('/auth/password', requireUser, wrap(async (req, res) => {
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!(await verifyPassword(String(req.body?.currentPassword ?? ''), row.password_hash))) throw httpError(400, 'Current password is wrong');
  const pw = validatePassword(req.body?.newPassword);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(pw), req.user.id);
  // Sign out other devices.
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
    req.user.id,
    (await import('node:crypto')).createHash('sha256').update(req.sessionToken).digest('hex')
  );
  res.json({ ok: true });
}));

// ------------------------------------------------------------ library & playback

api.get('/library', requireUser, (req, res) => {
  res.json({ songs: songsForUser(req.user), scanning: libStatus.scanning });
});

api.put('/favorites/:id', requireUser, (req, res) => {
  const song = getSong(req.params.id);
  if (!song || !canUserPlay(req.user, song)) return res.status(404).json({ error: 'Not found' });
  db.prepare('INSERT OR IGNORE INTO favorites (user_id, song_id) VALUES (?, ?)').run(req.user.id, song.id);
  res.json({ ok: true });
});

api.delete('/favorites/:id', requireUser, (req, res) => {
  db.prepare('DELETE FROM favorites WHERE user_id = ? AND song_id = ?').run(req.user.id, req.params.id);
  res.json({ ok: true });
});

api.get('/songs/:id/prepare', requireUser, wrap(async (req, res) => {
  const song = getSong(req.params.id);
  // Explicit songs are reported as missing to filtered users, never just hidden in the UI.
  if (!song || !canUserPlay(req.user, song)) return res.status(404).json({ error: 'Not found' });
  res.json(await prepare(song));
}));

api.get('/stream/:id', requireUser, wrap(async (req, res) => {
  const song = getSong(req.params.id);
  if (!song || !canUserPlay(req.user, song)) return res.status(404).json({ error: 'Not found' });
  await stream(req, res, song);
}));

// ------------------------------------------------------------ admin

api.get('/admin/users', requireAdmin, (req, res) => {
  res.json({
    users: db.prepare('SELECT id, username, role, hide_explicit, created_at FROM users ORDER BY username COLLATE NOCASE').all()
      .map((u) => ({ ...publicUser(u), createdAt: u.created_at })),
  });
});

api.post('/admin/users', requireAdmin, wrap(async (req, res) => {
  const username = validateUsername(req.body?.username);
  const password = validatePassword(req.body?.password);
  const role = req.body?.role === 'admin' ? 'admin' : 'user';
  try {
    db.prepare('INSERT INTO users (username, password_hash, role, hide_explicit) VALUES (?, ?, ?, ?)').run(
      username, await hashPassword(password), role, req.body?.hideExplicit ? 1 : 0
    );
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw httpError(409, 'That username is taken');
    throw e;
  }
  res.json({ ok: true });
}));

const adminCount = () => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;

api.patch('/admin/users/:id', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!user) throw httpError(404, 'User not found');
  const b = req.body || {};
  if (b.role !== undefined) {
    const role = b.role === 'admin' ? 'admin' : 'user';
    if (user.role === 'admin' && role === 'user' && adminCount() <= 1) throw httpError(400, 'There must be at least one admin');
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
  }
  if (b.hideExplicit !== undefined) db.prepare('UPDATE users SET hide_explicit = ? WHERE id = ?').run(b.hideExplicit ? 1 : 0, id);
  if (b.username !== undefined) {
    try {
      db.prepare('UPDATE users SET username = ? WHERE id = ?').run(validateUsername(b.username), id);
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) throw httpError(409, 'That username is taken');
      throw e;
    }
  }
  if (b.password !== undefined) {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(validatePassword(b.password)), id);
    if (id !== req.user.id) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }
  res.json({ ok: true });
}));

api.delete('/admin/users/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) throw httpError(400, "You can't delete your own account");
  const user = db.prepare('SELECT role FROM users WHERE id = ?').get(id);
  if (!user) throw httpError(404, 'User not found');
  if (user.role === 'admin' && adminCount() <= 1) throw httpError(400, 'There must be at least one admin');
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true });
});

api.get('/admin/settings', requireAdmin, (req, res) => {
  res.json({ settings: getSettings(), mediaRoot: config.mediaRoot });
});

api.put('/admin/settings', requireAdmin, (req, res) => {
  try {
    res.json({ settings: updateSettings(req.body) });
  } catch (e) {
    throw httpError(400, e.message);
  }
});

/** List sub-folders of MEDIA_ROOT so the admin can pick the library folder. */
api.get('/admin/browse', requireAdmin, wrap(async (req, res) => {
  const rel = String(req.query.path || '').replace(/^\/+|\/+$/g, '');
  const abs = resolveInMedia(rel);
  let entries;
  try {
    entries = await fsp.readdir(abs, { withFileTypes: true });
  } catch (e) {
    throw httpError(400, `Cannot read folder: ${e.code || e.message}`);
  }
  const dirs = [];
  let videos = 0;
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    let isDir = e.isDirectory();
    if (e.isSymbolicLink()) isDir = (await fsp.stat(path.join(abs, e.name)).catch(() => null))?.isDirectory() ?? false;
    if (isDir) dirs.push(e.name);
    else if (/\.(mp4|m4v|mkv|webm|mov)$/i.test(e.name)) videos++;
  }
  dirs.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  res.json({ path: rel, dirs, videos });
}));

api.get('/admin/library', requireAdmin, wrap(async (req, res) => {
  res.json({ status: libStatus, cache: await cacheStats(), health: libraryHealth() });
}));

api.post('/admin/library/rescan', requireAdmin, wrap(async (req, res) => {
  try {
    res.json({ ok: true, result: await scan({ reason: 'manual' }) });
  } catch (e) {
    throw httpError(500, e.message);
  }
}));

api.post('/admin/cache/clear', requireAdmin, wrap(async (req, res) => {
  await clearCache();
  res.json({ ok: true });
}));

api.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use('/api', api);

app.get('/healthz', (req, res) => res.json({ ok: true }));

// ------------------------------------------------------------ frontend

if (fs.existsSync(config.webDir)) {
  app.use(express.static(config.webDir, {
    index: false,
    setHeaders(res, file) {
      if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else res.setHeader('Cache-Control', 'no-cache');
    },
  }));
  app.get(/^(?!\/api\/).*/, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(config.webDir, 'index.html'));
  });
} else {
  console.warn(`[web] no frontend build at ${config.webDir}`);
}

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 && !err.status ? 'Server error' : err.message });
});

startMedia();
startLibrary();
app.listen(config.port, () => {
  console.log(`VHS Jukebox listening on :${config.port} (media: ${config.mediaRoot}, data: ${config.dataDir})`);
});
