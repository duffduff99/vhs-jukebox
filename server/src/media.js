import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { db } from './db.js';
import { getSettings } from './settings.js';
import { libraryRoot, getSong, probeFile, on as onLibrary } from './library.js';

// Bump when the conversion recipe changes, so old cache entries are rebuilt.
const PIPELINE_VERSION = 2;

const CACHE_DIR = path.join(config.dataDir, 'cache');
fs.mkdirSync(CACHE_DIR, { recursive: true });

// What browsers can generally decode inside an MP4/WebM.
const SAFE_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1']);
const PARTIAL_VIDEO = new Set(['hevc']); // Safari, Edge/Chrome with hardware support; not everywhere
const SAFE_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
const DIRECT_EXT = new Set(['.mp4', '.m4v', '.webm', '.mov']);

/**
 * Decide how a song is delivered to the browser.
 *  direct  - stream the original file
 *  remux   - copy the video into an MP4 container (fast, no quality loss), re-encode audio if needed
 *  transcode - re-encode the video to H.264 (slow, only for codecs browsers can't play)
 */
export function plan(song) {
  const v = song.video_codec;
  const a = song.audio_codec;
  const audioOk = !a || SAFE_AUDIO.has(a);
  const videoKnown = !!v;
  const videoOk = !v || SAFE_VIDEO.has(v) || PARTIAL_VIDEO.has(v);
  let mode;
  if (!videoKnown && DIRECT_EXT.has(song.ext)) mode = 'direct';
  else if (!videoOk) mode = 'transcode';
  else if (DIRECT_EXT.has(song.ext) && audioOk) mode = 'direct';
  else mode = 'remux';
  const warnings = [];
  if (v && PARTIAL_VIDEO.has(v)) warnings.push('HEVC/H.265 video: plays in Safari and most Chromium browsers with hardware decoding, not everywhere');
  if (mode === 'transcode') warnings.push(`${v} video is converted to H.264 on first play (CPU heavy, cached afterwards)`);
  return { mode, warnings };
}

function cachePath(song) {
  const sig = crypto.createHash('sha1').update(`${song.id}:${song.size}:${song.mtime}:${PIPELINE_VERSION}`).digest('hex').slice(0, 12);
  return path.join(CACHE_DIR, `${song.id}-${sig}.mp4`);
}

// ---------------------------------------------------------------- conversion queue

const jobs = new Map(); // songId -> { promise, progress, priority, started }
const queue = []; // songIds waiting
let running = 0;
const MAX_PARALLEL = 1;

function ffmpegArgs(song, src, out) {
  const args = ['-hide_banner', '-nostdin', '-y', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn'];
  const { mode } = plan(song);
  if (mode === 'transcode') {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p');
  } else {
    args.push('-c:v', 'copy');
    if (song.video_codec === 'hevc') args.push('-tag:v', 'hvc1');
  }
  if (song.audio_codec && ['aac', 'mp3'].includes(song.audio_codec)) args.push('-c:a', 'copy');
  else args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
  args.push('-movflags', '+faststart', '-f', 'mp4', '-progress', 'pipe:1', '-nostats', out);
  return args;
}

function runJob(job) {
  running++;
  job.started = true;
  (async () => {
    let song = getSong(job.id);
    if (!song) throw new Error('Song no longer exists');
    const src = path.join(libraryRoot(), song.rel_path);
    if (!song.video_codec) {
      const info = await probeFile(src);
      db.prepare('UPDATE songs SET video_codec = ?, audio_codec = ?, duration = ?, probed_sig = ? WHERE id = ?').run(
        info.video_codec, info.audio_codec, info.duration, `${song.size}:${song.mtime}`, song.id
      );
      song = getSong(job.id);
    }
    const out = cachePath(song);
    const tmp = `${out}.part`;
    await new Promise((resolve, reject) => {
      const ff = spawn(config.ffmpeg, ffmpegArgs(song, src, tmp), { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      ff.stderr.on('data', (d) => {
        stderr = (stderr + d).slice(-4000);
      });
      ff.stdout.on('data', (d) => {
        const m = String(d).match(/out_time_us=(\d+)/g);
        if (m && song.duration) {
          const us = Number(m[m.length - 1].split('=')[1]);
          job.progress = Math.min(0.99, us / 1e6 / song.duration);
        }
      });
      ff.on('error', reject);
      ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.trim().split('\n').slice(-3).join(' | ')}`))));
    });
    await fsp.rename(tmp, out);
    job.progress = 1;
    console.log(`[convert] ${plan(song).mode} done: ${song.rel_path}`);
    enforceCacheLimit().catch(() => {});
    return out;
  })()
    .then(job.resolve, (e) => {
      console.error(`[convert] ${job.id}: ${e.message}`);
      fsp.rm(`${cachePath(getSong(job.id) || { id: job.id, size: 0, mtime: 0 })}.part`, { force: true }).catch(() => {});
      job.reject(e);
    })
    .finally(() => {
      running--;
      jobs.delete(job.id);
      pump();
    });
}

function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const id = queue.shift();
    const job = jobs.get(id);
    if (job && !job.started) runJob(job);
  }
}

/** Ensure a converted copy exists. Urgent requests (someone pressed play) jump the queue. */
function ensureConverted(song, { urgent = false } = {}) {
  let job = jobs.get(song.id);
  if (!job) {
    job = { id: song.id, progress: 0, started: false };
    job.promise = new Promise((res, rej) => {
      job.resolve = res;
      job.reject = rej;
    });
    job.promise.catch(() => {});
    jobs.set(song.id, job);
    if (urgent) queue.unshift(song.id);
    else queue.push(song.id);
  } else if (urgent && !job.started) {
    const i = queue.indexOf(song.id);
    if (i > 0) {
      queue.splice(i, 1);
      queue.unshift(song.id);
    }
  }
  pump();
  return job;
}

/**
 * Called by the player before playing. Returns {ready:true} when the stream URL can be
 * played right away, otherwise {ready:false, progress} and starts converting.
 */
export async function prepare(song) {
  const p = plan(song);
  if (p.mode === 'direct') return { ready: true, mode: p.mode };
  const out = cachePath(song);
  if (fs.existsSync(out)) return { ready: true, mode: p.mode };
  const job = ensureConverted(song, { urgent: true });
  try {
    // Remuxing is usually quick; give it a moment so the player can skip the "preparing" screen.
    await Promise.race([job.promise, new Promise((r) => setTimeout(r, 1500))]);
  } catch (e) {
    return { ready: false, error: e.message, mode: p.mode };
  }
  if (fs.existsSync(out)) return { ready: true, mode: p.mode };
  return { ready: false, progress: job.progress, queued: !job.started, mode: p.mode };
}

/** Serve the playable file with HTTP range support. */
export async function stream(req, res, song) {
  const p = plan(song);
  let file;
  if (p.mode === 'direct') {
    file = path.join(libraryRoot(), song.rel_path);
  } else {
    file = cachePath(song);
    if (!fs.existsSync(file)) {
      // Not converted yet: wait for it (the player normally calls prepare() first).
      try {
        await ensureConverted(song, { urgent: true }).promise;
      } catch (e) {
        return res.status(500).json({ error: `Could not convert video: ${e.message}` });
      }
    }
    fsp.utimes(file, new Date(), new Date()).catch(() => {}); // LRU bookkeeping
  }
  const type = file.endsWith('.webm') ? 'video/webm' : file.endsWith('.mov') ? 'video/quicktime' : 'video/mp4';
  res.sendFile(file, {
    headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=3600' },
    acceptRanges: true,
    dotfiles: 'allow',
  }, (err) => {
    if (err && !res.headersSent) res.status(err.status || 500).end();
  });
}

// ---------------------------------------------------------------- cache housekeeping

async function enforceCacheLimit() {
  const maxBytes = getSettings().cacheMaxGb * 1024 ** 3;
  if (!maxBytes) return;
  const files = [];
  for (const name of await fsp.readdir(CACHE_DIR)) {
    if (!name.endsWith('.mp4')) continue;
    const st = await fsp.stat(path.join(CACHE_DIR, name)).catch(() => null);
    if (st) files.push({ name, size: st.size, t: st.mtimeMs });
  }
  let total = files.reduce((a, f) => a + f.size, 0);
  files.sort((a, b) => a.t - b.t);
  while (total > maxBytes && files.length > 1) {
    const f = files.shift();
    await fsp.rm(path.join(CACHE_DIR, f.name), { force: true });
    total -= f.size;
  }
}

/** Remove cache entries that no longer match a song in the library. */
async function pruneCache() {
  const valid = new Set(db.prepare('SELECT id, size, mtime FROM songs').all().map((s) => path.basename(cachePath(s))));
  for (const name of await fsp.readdir(CACHE_DIR)) {
    if (name.endsWith('.part') ? !jobs.size : !valid.has(name)) await fsp.rm(path.join(CACHE_DIR, name), { force: true });
  }
}

export async function cacheStats() {
  let bytes = 0;
  let count = 0;
  for (const name of await fsp.readdir(CACHE_DIR)) {
    if (!name.endsWith('.mp4')) continue;
    const st = await fsp.stat(path.join(CACHE_DIR, name)).catch(() => null);
    if (st) {
      bytes += st.size;
      count++;
    }
  }
  return { bytes, count, queued: queue.length, converting: running };
}

export async function clearCache() {
  for (const name of await fsp.readdir(CACHE_DIR)) {
    if (name.endsWith('.mp4')) await fsp.rm(path.join(CACHE_DIR, name), { force: true });
  }
}

/** Library health for the admin page. */
export function libraryHealth() {
  const rows = db.prepare('SELECT id, rel_path, ext, video_codec, audio_codec, size, mtime FROM songs').all();
  const counts = { direct: 0, remux: 0, transcode: 0, unprobed: 0, cached: 0 };
  const issues = [];
  for (const s of rows) {
    if (!s.video_codec) counts.unprobed++;
    const p = plan(s);
    counts[p.mode]++;
    if (p.mode !== 'direct' && fs.existsSync(cachePath(s))) counts.cached++;
    if (p.warnings.length) issues.push({ path: s.rel_path, video: s.video_codec, audio: s.audio_codec, mode: p.mode, warnings: p.warnings });
  }
  return { counts, issues: issues.slice(0, 500) };
}

export function startMedia() {
  onLibrary('scanned', () => pruneCache().catch((e) => console.warn(`[cache] prune: ${e.message}`)));
  onLibrary('probed', () => {
    if (!getSettings().prewarmMkv) return;
    let n = 0;
    for (const s of db.prepare('SELECT * FROM songs').all()) {
      if (plan(s).mode !== 'direct' && !fs.existsSync(cachePath(s))) {
        ensureConverted(s);
        n++;
      }
    }
    if (n) console.log(`[convert] queued ${n} videos for background conversion`);
  });
}
