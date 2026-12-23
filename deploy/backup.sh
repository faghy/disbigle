#!/bin/bash
# Nightly Disbigle backup: database, media and configuration, the last 14 kept.
# The database holds every account's private keys: keep backups private, and copy them off the
# server (see docs/deploy.md).
#
# Each backup is a dated directory with a full copy of the media, but files that did not change
# since the previous backup are hard links to it, so a night costs only what changed. Put DEST on
# a disk of its own if you can.
#
# Settings (environment, or /etc/disbigle/backup.conf):
#   DEST       where backups go (default /var/backups/disbigle)
#   KEEP       how many to keep (default 14)
#   ENV_FILES  one or more instance env files (default /etc/disbigle/env); the files of an
#              instance whose env file is not named "env" get its name as a prefix, as in
#              prod-database.dump and prod-media/ for prod.env.
set -euo pipefail
umask 077
[ -f /etc/disbigle/backup.conf ] && . /etc/disbigle/backup.conf
DEST=${DEST:-/var/backups/disbigle}
KEEP=${KEEP:-14}
ENV_FILES=${ENV_FILES:-/etc/disbigle/env}

mkdir -p "$DEST"
chmod 700 "$DEST"
rm -rf "$DEST"/*.partial
PREV=$(ls -1d "$DEST"/20* 2>/dev/null | grep -v '\.partial$' | sort | tail -n 1 || true)
DIR="$DEST/$(date +%Y-%m-%d_%H%M)"
WORK="$DIR.partial"
mkdir -p "$WORK"
cd /tmp

for ENV_FILE in $ENV_FILES; do
  NAME=$(basename "$ENV_FILE" .env)
  if [ "$NAME" = env ]; then P=; else P="$NAME-"; fi
  MEDIA_DIR=$(grep -E '^MEDIA_DIR=' "$ENV_FILE" | cut -d= -f2- | tr -d '"')
  DB_NAME=$(grep -E '^DATABASE_URL=' "$ENV_FILE" | sed -E 's#.*/([^/?]+)(\?.*)?$#\1#')
  sudo -u postgres pg_dump -w -Fc --no-owner "$DB_NAME" > "$WORK/${P}database.dump"
  LINK=()
  if [ -n "$PREV" ] && [ -d "$PREV/${P}media" ]; then LINK=(--link-dest="$PREV/${P}media"); fi
  rsync -a --delete "${LINK[@]}" "$MEDIA_DIR/" "$WORK/${P}media/"
  cp "$ENV_FILE" "$WORK/$(basename "$ENV_FILE")"
done

(cd "$WORK" && find . -maxdepth 1 -type f ! -name SHA256SUMS -printf '%P\n' | sort | xargs sha256sum > SHA256SUMS)
mv "$WORK" "$DIR"
ls -1d "$DEST"/20* | grep -v '\.partial$' | sort | head -n -"$KEEP" | xargs -r rm -rf
echo "backup ok: $DIR (all backups: $(du -sh "$DEST" | cut -f1))"
