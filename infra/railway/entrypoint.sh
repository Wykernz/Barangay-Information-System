#!/bin/sh
set -eu
umask 077
# Explicit operator commands (migrations/admin) do not need a mounted volume.
if [ "$#" -gt 0 ]; then
    if [ "$(id -u)" = 0 ]; then exec gosu bims "$@"; fi
    exec "$@"
fi
test "${RAILWAY_VOLUME_MOUNT_PATH:-}" = /data/private-media
if [ "$(id -u)" = 0 ]; then
    test "${PRIVATE_MEDIA_ROOT:-}" = /data/private-media
    test ! -L /data/private-media
    mkdir -p /data/private-media
    chown bims:bims /data/private-media
    chmod 700 /data/private-media
    exec gosu bims "$0"
fi
test -w /data/private-media
python manage.py check --deploy --fail-level ERROR
python manage.py migrate --check
exec python /app/deploy/supervise.py
