#!/bin/sh
# Runs as root just long enough to make /data writable, then drops to PUID:PGID.
set -e

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "${DATA_DIR:-/data}"
  chown -R "$PUID:$PGID" "${DATA_DIR:-/data}"
  if ! setpriv --reuid="$PUID" --regid="$PGID" --clear-groups test -r "${MEDIA_ROOT:-/media}" 2>/dev/null; then
    echo "WARNING: user $PUID:$PGID cannot read ${MEDIA_ROOT:-/media}. Check the SMB mount's uid/gid/file_mode options or set PUID/PGID." >&2
  fi
  exec setpriv --reuid="$PUID" --regid="$PGID" --clear-groups "$@"
fi

exec "$@"
