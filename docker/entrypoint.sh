#!/bin/sh
# Runs as root just long enough to make /data writable, then drops to PUID:PGID.
set -e

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
MEDIA="${MEDIA_ROOT:-/media}"
DATA="${DATA_DIR:-/data}"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA"
  # Never fatal: a failing chown (e.g. /data on a network share) must not put the container in a restart loop.
  chown -R "$PUID:$PGID" "$DATA" 2>/dev/null || echo "WARNING: could not change the owner of $DATA to $PUID:$PGID." >&2

  # Listing the folder also triggers a systemd automount on the host (up to its mount timeout).
  # Problems are only reported here; the app starts either way and keeps its existing library.
  if ! setpriv --reuid="$PUID" --regid="$PGID" --clear-groups ls -A "$MEDIA" >/dev/null 2>&1; then
    echo "WARNING: user $PUID:$PGID cannot read $MEDIA. Check that the share is mounted on the host and that its uid/gid/file_mode options allow reading." >&2
  elif [ -z "$(ls -A "$MEDIA" 2>/dev/null)" ]; then
    echo "WARNING: $MEDIA is empty. If it is a network share, it is probably not mounted on the host (check with findmnt)." >&2
  fi

  exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups "$@"
fi

exec "$@"
