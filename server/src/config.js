import path from 'node:path';

const env = process.env;

function bool(v, dflt) {
  if (v === undefined || v === '') return dflt;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}

export const config = {
  port: Number(env.PORT || 8080),
  // Where the media share is mounted *inside the container*. The admin UI can pick
  // a sub-folder of this as the library root, but can never escape it.
  mediaRoot: path.resolve(env.MEDIA_ROOT || '/media'),
  // Writable directory for the database and the MKV remux cache.
  dataDir: path.resolve(env.DATA_DIR || '/data'),
  // Static frontend build (set by the Docker image).
  webDir: path.resolve(env.WEB_DIR || path.join(import.meta.dirname, '../../web/dist')),
  // 'auto' = Secure cookie when the request arrived over HTTPS (X-Forwarded-Proto from the proxy).
  cookieSecure: env.COOKIE_SECURE || 'auto',
  // Number of reverse-proxy hops to trust for X-Forwarded-* headers.
  trustProxy: env.TRUST_PROXY ?? '1',
  sessionDays: Number(env.SESSION_DAYS || 30),
  ffmpeg: env.FFMPEG_PATH || 'ffmpeg',
  ffprobe: env.FFPROBE_PATH || 'ffprobe',
  logRequests: bool(env.LOG_REQUESTS, false),
};

export const VIDEO_EXTENSIONS = ['.mp4', '.m4v', '.mkv', '.webm', '.mov'];
