#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${DATABASE_URL:?DATABASE_URL is required}"
. "$(dirname "${BASH_SOURCE[0]}")/db-guard.sh"
require_db_environment "$DATABASE_URL"
: "${BACKUP_DIR:?BACKUP_DIR is required}"
: "${BACKUP_PASSPHRASE_FILE:?BACKUP_PASSPHRASE_FILE is required}"
MEDIA_DIR="${MEDIA_DIR:-/var/lib/hamxell/media}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
BACKUP_ALERT_WEBHOOK="${BACKUP_ALERT_WEBHOOK:-}"

alert() {
  echo "BACKUP FAILED: $1" >&2
  if [ -n "$BACKUP_ALERT_WEBHOOK" ]; then
    curl -fsS -m 15 -X POST -H 'content-type: application/json' -d "{\"text\":\"HAMXELL backup failed: $1\"}" "$BACKUP_ALERT_WEBHOOK" >/dev/null 2>&1 || true
  fi
}
work=""
cleanup() { [ -n "$work" ] && rm -rf "$work"; }
on_error() { alert "line $1"; cleanup; exit 1; }
trap 'on_error $LINENO' ERR
trap cleanup EXIT

[ -f "$BACKUP_PASSPHRASE_FILE" ] || { alert "passphrase file missing"; exit 1; }
perm=$(stat -c '%a' "$BACKUP_PASSPHRASE_FILE" 2>/dev/null || stat -f '%Lp' "$BACKUP_PASSPHRASE_FILE")
case "$perm" in 400|600) ;; *) alert "passphrase file must be mode 400 or 600"; exit 1;; esac
[ "$(wc -c < "$BACKUP_PASSPHRASE_FILE")" -ge 24 ] || { alert "passphrase must be at least 24 characters"; exit 1; }
if [ "${STORAGE_DRIVER:-local}" = "s3" ]; then media_src=""; else media_src="$MEDIA_DIR"; [ -d "$MEDIA_DIR" ] || { alert "media directory missing: $MEDIA_DIR"; exit 1; }; fi
mkdir -p "$BACKUP_DIR"

stamp=$(date -u +%Y%m%dT%H%M%SZ)
work=$(mktemp -d "$BACKUP_DIR/.work.XXXXXX")
pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$work/db.dump"
if [ -z "$media_src" ]; then mkdir "$work/empty-media"; media_src="$work/empty-media"; echo "media is in object storage (STORAGE_DRIVER=s3); not included in this backup"; fi
tar -C "$media_src" -czf "$work/media.tar.gz" .
( cd "$work" && sha256sum db.dump media.tar.gz > manifest.sha256 )
printf 'created=%s\nformat=1\n' "$stamp" > "$work/info.txt"
tar -C "$work" -cf "$work/bundle.tar" db.dump media.tar.gz manifest.sha256 info.txt
out="$BACKUP_DIR/hamxell-$stamp.tar.enc"
openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass "file:$BACKUP_PASSPHRASE_FILE" -in "$work/bundle.tar" -out "$out.part"
mv "$out.part" "$out"
( cd "$BACKUP_DIR" && sha256sum "$(basename "$out")" > "$(basename "$out").sha256" )
find "$BACKUP_DIR" -maxdepth 1 -name 'hamxell-*.tar.enc*' -mtime +"$BACKUP_KEEP_DAYS" -delete
echo "backup written: $out"
# Off-site copy: BACKUP_REMOTE is an rclone target such as offsite:hamxell. Only encrypted files are sent.
if [ -n "${BACKUP_REMOTE:-}" ]; then
  for f in "$out" "$out.sha256"; do rclone copy "$f" "$BACKUP_REMOTE" || { alert "off-site copy failed"; exit 1; }; done
  rclone check "$BACKUP_DIR" "$BACKUP_REMOTE" --one-way --include "$(basename "$out")" || { alert "off-site verification failed"; exit 1; }
  echo "off-site copy verified"
fi
