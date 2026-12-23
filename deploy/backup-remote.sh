#!/bin/bash
# Nightly Disbigle backup to a remote store with duplicity: a full backup every week, only the
# changes on the other nights, one month kept. Everything is encrypted with GPG before it leaves
# the server: the database holds every account's private keys.
#
# Needs duplicity (and lftp for ftp/ftps targets). Settings in /etc/disbigle/backup-remote.conf
# (mode 600, root), read as shell variables:
#   TARGET       duplicity URL without the password, e.g. lftp+ftps://user@host:990/disbigle
#   FTP_PASSWORD password of the remote store (duplicity reads it from the environment)
#   PASSPHRASE   GPG passphrase: keep a copy off the server, without it nothing can be restored
#   ENV_FILES    instance env files (default /etc/disbigle/env)
#   FULL_EVERY   default 7D        KEEP_FOR   default 1M
#   STAGE        local directory for the database dumps (default /var/lib/disbigle/backup-stage)
#   DUPLICITY_OPTS  extra options, e.g. --ssl-no-check-certificate
set -euo pipefail
umask 077
CONF=${CONF:-/etc/disbigle/backup-remote.conf}
. "$CONF"
: "${TARGET:?TARGET missing in $CONF}" "${PASSPHRASE:?PASSPHRASE missing in $CONF}"
export PASSPHRASE FTP_PASSWORD="${FTP_PASSWORD:-}"
ENV_FILES=${ENV_FILES:-/etc/disbigle/env}
FULL_EVERY=${FULL_EVERY:-7D}
KEEP_FOR=${KEEP_FOR:-1M}
STAGE=${STAGE:-/var/lib/disbigle/backup-stage}
read -r -a EXTRA <<< "${DUPLICITY_OPTS:-}"

# Database dumps and configuration go to the staging directory; media are read in place.
rm -rf "$STAGE"
mkdir -p "$STAGE"
chmod 700 "$STAGE"
cd /tmp
INCLUDE=(--include "$STAGE")
for ENV_FILE in $ENV_FILES; do
  NAME=$(basename "$ENV_FILE" .env)
  if [ "$NAME" = env ]; then P=; else P="$NAME-"; fi
  MEDIA_DIR=$(grep -E '^MEDIA_DIR=' "$ENV_FILE" | cut -d= -f2- | tr -d '"')
  DB_NAME=$(grep -E '^DATABASE_URL=' "$ENV_FILE" | sed -E 's#.*/([^/?]+)(\?.*)?$#\1#')
  sudo -u postgres pg_dump -w -Fc --no-owner "$DB_NAME" > "$STAGE/${P}database.dump"
  cp "$ENV_FILE" "$STAGE/$(basename "$ENV_FILE")"
  INCLUDE+=(--include "$MEDIA_DIR")
done
(cd "$STAGE" && sha256sum -- * > SHA256SUMS)

duplicity backup --full-if-older-than "$FULL_EVERY" "${EXTRA[@]}" "${INCLUDE[@]}" --exclude '**' / "$TARGET"
duplicity remove-older-than "$KEEP_FOR" --force "${EXTRA[@]}" "$TARGET"
duplicity cleanup --force "${EXTRA[@]}" "$TARGET"
echo "backup ok: $TARGET"
