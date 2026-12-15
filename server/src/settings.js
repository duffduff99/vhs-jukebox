import { db } from './db.js';

export const DEFAULT_SETTINGS = {
  siteName: 'VHS Jukebox',
  // Library folder, relative to MEDIA_ROOT ('' = the mount itself).
  libraryPath: '',
  // A file counts as explicit if its file name contains any of these (case-insensitive).
  explicitKeywords: ['explicit'],
  // Automatic rescan interval in minutes (0 = only manual / at startup).
  scanIntervalMinutes: 60,
  // Convert MKV files to browser-friendly MP4 in the background after each scan,
  // instead of only when someone first plays them.
  prewarmMkv: true,
  // Max size of the MKV conversion cache in GB (oldest entries removed first). 0 = unlimited.
  cacheMaxGb: 20,
};

const getStmt = db.prepare('SELECT key, value FROM settings');
const putStmt = db.prepare(
  'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
);

const listeners = new Set();
export function onSettingsChange(fn) {
  listeners.add(fn);
}

export function getSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const row of getStmt.all()) {
    if (row.key in DEFAULT_SETTINGS) {
      try {
        out[row.key] = JSON.parse(row.value);
      } catch {
        /* ignore corrupt value, keep default */
      }
    }
  }
  return out;
}

function validate(key, value) {
  switch (key) {
    case 'siteName':
      if (typeof value !== 'string' || !value.trim() || value.length > 60) throw new Error('Site name must be 1–60 characters');
      return value.trim();
    case 'libraryPath':
      if (typeof value !== 'string') throw new Error('Invalid library path');
      return value.replace(/^\/+|\/+$/g, '');
    case 'explicitKeywords':
      if (!Array.isArray(value)) throw new Error('Keywords must be a list');
      return [...new Set(value.map((k) => String(k).trim().toLowerCase()).filter(Boolean))].slice(0, 50);
    case 'scanIntervalMinutes': {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0 || n > 10080) throw new Error('Scan interval must be 0–10080 minutes');
      return Math.round(n);
    }
    case 'prewarmMkv':
      return Boolean(value);
    case 'cacheMaxGb': {
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0 || n > 10000) throw new Error('Cache size must be 0–10000 GB');
      return n;
    }
    default:
      throw new Error(`Unknown setting: ${key}`);
  }
}

export function updateSettings(patch) {
  const before = getSettings();
  const clean = {};
  for (const [k, v] of Object.entries(patch || {})) clean[k] = validate(k, v);
  for (const [k, v] of Object.entries(clean)) putStmt.run(k, JSON.stringify(v));
  const after = getSettings();
  for (const fn of listeners) fn(after, before);
  return after;
}
