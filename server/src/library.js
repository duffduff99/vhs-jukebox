import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { db, tx } from './db.js';
import { config, VIDEO_EXTENSIONS } from './config.js';
import { getSettings, onSettingsChange } from './settings.js';

const execFileP = promisify(execFile);

// Folders created by NAS software, OS trash, etc.
const SKIP_DIRS = new Set(['@eadir', '#recycle', '$recycle.bin', 'system volume information', '.trash', 'lost+found']);

export const status = {
  scanning: false,
  lastScanAt: null,
  lastScanMs: null,
  lastError: null,
  lastWarning: null,
  songCount: 0,
  probing: { done: 0, total: 0, running: false },
};

/** Resolve a path relative to MEDIA_ROOT and guarantee it stays inside it. */
export function resolveInMedia(rel = '') {
  const abs = path.resolve(config.mediaRoot, '.' + path.sep + rel);
  if (abs !== config.mediaRoot && !abs.startsWith(config.mediaRoot + path.sep)) {
    throw Object.assign(new Error('Path is outside the media folder'), { status: 400 });
  }
  return abs;
}

export function libraryRoot() {
  return resolveInMedia(getSettings().libraryPath);
}

export function songId(relPath) {
  return crypto.createHash('sha1').update(relPath).digest('hex').slice(0, 16);
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isExplicit(relPath, keywords) {
  const name = path.basename(relPath).toLowerCase();
  return keywords.some((k) => name.includes(k));
}

/** Turn "Artist - Song Name (Explicit).mp4" into "Song Name". */
export function cleanTitle(stem, artist, keywords) {
  let t = stem;
  if (!/\s/.test(t)) t = t.replace(/[_.]+/g, ' ');
  for (const k of keywords) {
    const kw = escapeRe(k);
    // (Explicit) [Explicit Version] {explicit}
    t = t.replace(new RegExp(`\\s*[\\(\\[\\{][^\\)\\]\\}]*${kw}[^\\)\\]\\}]*[\\)\\]\\}]`, 'gi'), '');
    // trailing " - Explicit" / "_explicit"
    t = t.replace(new RegExp(`[\\s_-]+${kw}(\\s+version)?\\s*$`, 'i'), '');
  }
  if (artist) {
    const prefix = new RegExp(`^${escapeRe(artist)}\\s*[-–—:]\\s*`, 'i');
    if (prefix.test(t) && t.replace(prefix, '').trim()) t = t.replace(prefix, '');
  }
  return t.replace(/\s{2,}/g, ' ').trim() || stem;
}

async function walk(dir, relBase, out) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (relBase === '') throw e; // library root itself unreadable: surface it
    console.warn(`[scan] cannot read ${dir}: ${e.message}`);
    return;
  }
  for (const ent of entries) {
    if (ent.name.startsWith('.')) continue;
    const abs = path.join(dir, ent.name);
    const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
    let isDir = ent.isDirectory();
    let isFile = ent.isFile();
    if (ent.isSymbolicLink()) {
      try {
        const st = await fs.stat(abs);
        isDir = st.isDirectory();
        isFile = st.isFile();
      } catch {
        continue;
      }
    }
    if (isDir) {
      if (!SKIP_DIRS.has(ent.name.toLowerCase())) await walk(abs, rel, out);
    } else if (isFile && VIDEO_EXTENSIONS.includes(path.extname(ent.name).toLowerCase())) {
      try {
        const st = await fs.stat(abs);
        out.push({ rel, size: st.size, mtime: Math.floor(st.mtimeMs) });
      } catch {
        /* vanished mid-scan */
      }
    }
  }
}

const listeners = { scanned: new Set(), probed: new Set() };
export function on(evt, fn) {
  listeners[evt].add(fn);
}

let scanPromise = null;
export function scan({ reason = 'manual' } = {}) {
  if (!scanPromise) {
    scanPromise = doScan(reason).finally(() => {
      scanPromise = null;
    });
  }
  return scanPromise;
}

async function doScan(reason) {
  const t0 = Date.now();
  status.scanning = true;
  status.lastError = null;
  const settings = getSettings();
  try {
    const root = libraryRoot();
    const files = [];
    await walk(root, '', files);

    const previousRoot = db.prepare("SELECT value FROM meta WHERE key = 'scanned_root'").get()?.value;
    const existingCount = db.prepare('SELECT COUNT(*) AS n FROM songs').get().n;
    // An SMB share that dropped off often looks like an empty folder. Don't wipe the
    // library (and with it everyone's favorites lookups) because of that.
    if (files.length === 0 && existingCount > 0 && previousRoot === root) {
      throw new Error(
        `No videos found in ${root}, but the library had ${existingCount}. ` +
          'Keeping the existing library; check that the share is mounted.'
      );
    }

    const existing = new Map(db.prepare('SELECT id, size, mtime FROM songs').all().map((r) => [r.id, r]));
    const seen = new Set();
    const upsert = db.prepare(`
      INSERT INTO songs (id, rel_path, artist, title, ext, size, mtime)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET rel_path = excluded.rel_path, artist = excluded.artist,
        title = excluded.title, ext = excluded.ext, size = excluded.size, mtime = excluded.mtime`);
    const del = db.prepare('DELETE FROM songs WHERE id = ?');

    let added = 0;
    let removed = 0;
    tx(() => {
      for (const f of files) {
        const parts = f.rel.split('/');
        const ext = path.extname(f.rel).toLowerCase();
        const stem = path.basename(f.rel, path.extname(f.rel));
        let artist = parts.length > 1 ? parts[0] : null;
        let title = stem;
        if (!artist) {
          // Loose file in the library root: try "Artist - Title".
          const m = stem.match(/^(.+?)\s+[-–—]\s+(.+)$/);
          if (m) [, artist, title] = m;
          else artist = 'Unknown Artist';
        }
        title = cleanTitle(title, artist, settings.explicitKeywords);
        const id = songId(f.rel);
        seen.add(id);
        if (!existing.has(id)) added++;
        upsert.run(id, f.rel, artist.trim(), title, ext, f.size, f.mtime);
      }
      for (const id of existing.keys()) {
        if (!seen.has(id)) {
          del.run(id);
          removed++;
        }
      }
      db.prepare("INSERT INTO meta (key, value) VALUES ('scanned_root', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(root);
    });

    status.lastWarning = files.length === 0
      ? `No videos found in ${root}. If this is a network share, check that it is mounted on the host.`
      : null;
    status.songCount = files.length;
    status.lastScanAt = new Date().toISOString();
    status.lastScanMs = Date.now() - t0;
    console.log(`[scan] (${reason}) ${files.length} videos, +${added} -${removed} in ${status.lastScanMs} ms`);
    for (const fn of listeners.scanned) fn();
    probeAll();
    return { count: files.length, added, removed };
  } catch (e) {
    status.lastError = e.message;
    status.lastScanAt = new Date().toISOString();
    console.error(`[scan] failed: ${e.message}`);
    throw e;
  } finally {
    status.scanning = false;
  }
}

/** Re-derive titles (e.g. after the explicit keyword list changes) without touching the disk. */
export function retitle() {
  const settings = getSettings();
  const upd = db.prepare('UPDATE songs SET title = ? WHERE id = ?');
  tx(() => {
    for (const s of db.prepare('SELECT id, rel_path, artist FROM songs').all()) {
      const parts = s.rel_path.split('/');
      let stem = path.basename(s.rel_path, path.extname(s.rel_path));
      if (parts.length === 1) {
        const m = stem.match(/^(.+?)\s+[-–—]\s+(.+)$/);
        if (m) stem = m[2];
      }
      upd.run(cleanTitle(stem, s.artist, settings.explicitKeywords), s.id);
    }
  });
}

// ---------------------------------------------------------------- probing

export async function probeFile(abs) {
  const { stdout } = await execFileP(
    config.ffprobe,
    ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name:format=duration', '-of', 'json', abs],
    { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }
  );
  const j = JSON.parse(stdout);
  const v = j.streams?.find((s) => s.codec_type === 'video');
  const a = j.streams?.find((s) => s.codec_type === 'audio');
  return {
    video_codec: v?.codec_name ?? null,
    audio_codec: a?.codec_name ?? null,
    duration: j.format?.duration ? Number(j.format.duration) : null,
  };
}

let probing = false;
async function probeAll() {
  if (probing) return;
  probing = true;
  status.probing.running = true;
  try {
    const todo = db
      .prepare("SELECT id, rel_path, size, mtime FROM songs WHERE probed_sig IS NULL OR probed_sig != (size || ':' || mtime)")
      .all();
    status.probing.total = todo.length;
    status.probing.done = 0;
    const upd = db.prepare('UPDATE songs SET video_codec = ?, audio_codec = ?, duration = ?, probed_sig = ? WHERE id = ?');
    const root = libraryRoot();
    const worker = async () => {
      while (todo.length) {
        const s = todo.shift();
        try {
          const info = await probeFile(path.join(root, s.rel_path));
          upd.run(info.video_codec, info.audio_codec, info.duration, `${s.size}:${s.mtime}`, s.id);
        } catch (e) {
          console.warn(`[probe] ${s.rel_path}: ${e.message.split('\n')[0]}`);
          upd.run(null, null, null, `${s.size}:${s.mtime}`, s.id);
        }
        status.probing.done++;
      }
    };
    await Promise.all([worker(), worker()]);
  } finally {
    probing = false;
    status.probing.running = false;
  }
  for (const fn of listeners.probed) fn();
}

// ---------------------------------------------------------------- schedule

let timer = null;
function schedule(settings) {
  clearInterval(timer);
  if (settings.scanIntervalMinutes > 0) {
    timer = setInterval(() => scan({ reason: 'scheduled' }).catch(() => {}), settings.scanIntervalMinutes * 60_000);
    timer.unref();
  }
}

export function startLibrary() {
  status.songCount = db.prepare('SELECT COUNT(*) AS n FROM songs').get().n;
  schedule(getSettings());
  onSettingsChange((after, before) => {
    if (after.scanIntervalMinutes !== before.scanIntervalMinutes) schedule(after);
    if (after.libraryPath !== before.libraryPath) scan({ reason: 'library folder changed' }).catch(() => {});
    else if (JSON.stringify(after.explicitKeywords) !== JSON.stringify(before.explicitKeywords)) retitle();
  });
  scan({ reason: 'startup' }).catch(() => {});
}

// ---------------------------------------------------------------- queries

export function getSong(id) {
  return db.prepare('SELECT * FROM songs WHERE id = ?').get(id);
}

/** Songs visible to this user (explicit ones removed server-side when the user is filtered). */
export function songsForUser(user) {
  const { explicitKeywords } = getSettings();
  const favs = new Set(db.prepare('SELECT song_id FROM favorites WHERE user_id = ?').all(user.id).map((r) => r.song_id));
  const rows = db.prepare('SELECT id, rel_path, artist, title, ext, duration FROM songs ORDER BY artist COLLATE NOCASE, title COLLATE NOCASE').all();
  const out = [];
  for (const r of rows) {
    const explicit = isExplicit(r.rel_path, explicitKeywords);
    if (explicit && user.hideExplicit) continue;
    out.push({ id: r.id, artist: r.artist, title: r.title, explicit, favorite: favs.has(r.id), duration: r.duration });
  }
  return out;
}

export function canUserPlay(user, song) {
  if (!song) return false;
  if (!user.hideExplicit) return true;
  return !isExplicit(song.rel_path, getSettings().explicitKeywords);
}
