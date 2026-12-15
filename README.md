# VHS Jukebox

A self-hosted music video player with an 80s look. Your videos sit on a rolodex of VHS tapes and play on a CRT TV.
It works on desktop and phones and can be installed as a PWA.

- **Library**: reads `Artist/Song.mp4` (and `.mkv`, `.m4v`, `.webm`, `.mov`) from a mounted share
- **Player**: play/pause, previous/next, seek, mute and volume, full screen, shuffle (on by default, no repeats
  until everything has played), favorites, lock-screen / media-key controls
- **CRT effects**: scanlines, curved glass, glow/flicker, static between tapes, on-screen display, 4:3 or 16:9.
  Each one can be switched off with the **FX** button on the TV. The choice is saved per device.
- **Users**: `Admin` and `User` roles, created by an admin only. **Hide explicit** per user hides any video whose
  file name contains a keyword (default `explicit`). The server enforces this, so filtered users can't reach those files.
- **MKV**: converted to MP4 automatically (repackaged without quality loss, re-encoded only when the
  video codec can't play in browsers) and cached in `/data/cache`
- **Settings**: everything except the share location is configured in the web UI (avatar menu → *Admin settings*)

## Deploying

The GitHub Actions workflow builds the image on every push to `main` and publishes it to
`ghcr.io/duffduff99/vhs-jukebox:latest`.

On the Docker VM:

```bash
git clone https://github.com/duffduff99/vhs-jukebox.git vhs-jukebox
cd vhs-jukebox
cp .env.example .env      # then edit MEDIA_PATH, PUID/PGID, HOST_PORT
docker compose pull
docker compose up -d
```

Open `http://<vm>:8080` (or your reverse-proxy URL). The first visit asks you to create the admin account. Then go to
**Admin settings → Library → Choose folder…** and pick the folder that contains your artist folders.

To update:

```bash
git pull && docker compose pull && docker compose up -d
```

> **If `docker compose pull` is denied:** new GHCR packages can start out private even when the repo is public.
> Make the package public under GitHub → your profile → Packages → *vhs-jukebox* → Package settings, or run
> `docker login ghcr.io -u <github-user>` on the VM with a personal access token that has `read:packages`.
> To skip the registry entirely, edit `docker-compose.yml`: comment out `image:`, uncomment `build: .`, and run
> `docker compose up -d --build`.

### Configuration (`.env`)

| Variable     | Purpose                                                                         | Default   |
|--------------|---------------------------------------------------------------------------------|-----------|
| `MEDIA_PATH` | Host folder where the SMB share is mounted. Mounted read-only at `/media`.      | required  |
| `DATA_PATH`  | Host folder for the database and conversion cache                               | `./data`  |
| `HOST_PORT`  | Port your reverse proxy forwards to                                             | `8080`    |
| `PUID`/`PGID`| User/group the app runs as. It must be able to read the share.                  | `1000`    |
| `TRUST_PROXY`| Number of reverse proxies in front of the app                                   | `1`       |
| `TZ`         | Time zone for logs                                                              | `UTC`     |

### SMB share permissions

The container reads the share as `PUID:PGID` (default `1000:1000`). With a CIFS mount on the host, make sure the mount
options give that user read access, e.g. `uid=1000,gid=1000,file_mode=0664,dir_mode=0775` (or `noperm`). Mount the
share read-only (`ro`) on the host if it shouldn't be writable; the app never writes to it.

**systemd automounts** (`.automount` units that mount on first access and unmount when idle) work as long as the
bind mount uses `rslave` propagation, which `docker-compose.yml` already does. Without it, a share that is mounted or
re-mounted after the container started stays invisible inside the container, and the library looks empty until the
container restarts. Point `MEDIA_PATH` at the automount folder itself.

If the share is not mounted, startup still succeeds. The container log shows `WARNING: /media is empty` (or `cannot
read /media`), and the existing library is kept rather than wiped. The library rescans at startup, every 60 minutes
(configurable) and when you press **Rescan now**, so new files show up at the next scan.

Keep `DATA_PATH` on the VM's local disk. It holds a SQLite database, which needs local file locking and can be
corrupted on an SMB share.

### Reverse proxy

Point your proxy at `http://<vm>:HOST_PORT`. The app relies on `X-Forwarded-Proto` to mark its login cookie as
secure, which every common proxy (Nginx Proxy Manager, Traefik, Caddy, HAProxy) sends by default. HTTPS is required
for the "Install app" option in browsers.

Video seeking uses HTTP range requests. Leave response buffering at its default, and if your proxy has a body or
time limit, make sure it doesn't cut off long video responses.

## Video formats: what to expect

| File | What happens |
|------|--------------|
| MP4 with H.264 + AAC | Plays directly everywhere |
| MKV with H.264 | Repackaged to MP4 in seconds. Audio is converted to AAC if needed (AC-3, DTS…). |
| MKV/MP4 with HEVC (H.265) | Repackaged. Plays in Safari and in Chrome/Edge on hardware with HEVC decoding; not in every browser. |
| MPEG-4 Part 2 / Xvid, MPEG-2, etc. | Re-encoded to H.264 once (uses CPU for about a minute per video), then cached |

**Admin settings → Library** shows how many files fall in each group and lists any with format notes.

## Platform notes

- **iPhone full screen** shows only the video. iOS lets only the video element itself go full screen, so the CRT
  frame and effects are hidden there. Android, iPad and desktop keep the effects in full screen.
- **iPhone background play**: iOS pauses video when the app goes to the background or the screen locks.
- **Keyboard shortcuts** (desktop): `Space`/`K` play/pause · `N` next · `P` previous · `S` shuffle · `M` mute ·
  `F` full screen · `←`/`→` seek 10 s · `/` search · arrow keys + `Enter` in the rolodex.

## Development

```bash
cd server && npm install && MEDIA_ROOT=/path/to/videos DATA_DIR=./data npm run dev
cd web && npm install && API_URL=http://localhost:8080 npm run dev
```

The server is Node 22.13+ (uses the built-in `node:sqlite`) with Express. The frontend is React + Vite. `ffmpeg` and
`ffprobe` must be on the `PATH` for format detection and MKV conversion.
