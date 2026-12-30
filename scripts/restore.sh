#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

usage() { echo "usage: restore.sh <backup.tar.enc> --verify-only | --target-db URL --target-media DIR [--confirm]" >&2; exit 2; }
file="${1:-}"; [ -n "$file" ] && [ -f "$file" ] || usage
shift
: "${BACKUP_PASSPHRASE_FILE:?BACKUP_PASSPHRASE_FILE is required}"
verify_only=0; target_db=""; target_media=""; confirm=0
while [ $# -gt 0 ]; do
  case "$1" in
    --verify-only) verify_only=1;;
    --target-db) target_db="${2:?}"; shift;;
    --target-media) target_media="${2:?}"; shift;;
    --confirm) confirm=1;;
    *) usage;;
  esac; shift
done
if [ "$verify_only" = 0 ]; then
  [ -n "$target_db" ] && [ -n "$target_media" ] || usage
  [ "$confirm" = 1 ] || { echo "Refusing to overwrite anything without --confirm. Restore into a fresh database first." >&2; exit 2; }
  if [ -n "${DATABASE_URL:-}" ] && [ "$target_db" = "$DATABASE_URL" ]; then echo "target-db equals DATABASE_URL (the live database). Refusing." >&2; exit 2; fi
  . "$(dirname "${BASH_SOURCE[0]}")/db-guard.sh"
  require_db_environment "$target_db"
  if ! db_is_local "$target_db" && [ "${CONFIRM_REMOTE_RESTORE:-}" != yes ]; then
    echo "Restoring into a remote database also needs CONFIRM_REMOTE_RESTORE=yes." >&2; exit 2
  fi
fi

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
if [ -f "$file.sha256" ]; then ( cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256" >/dev/null ) || { echo "Backup file checksum mismatch." >&2; exit 1; }; fi
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$BACKUP_PASSPHRASE_FILE" -in "$file" -out "$work/bundle.tar" 2>/dev/null || { echo "Could not decrypt: wrong passphrase or damaged file." >&2; exit 1; }
tar -C "$work" -xf "$work/bundle.tar" 2>/dev/null || { echo "Decrypted data is not a valid backup." >&2; exit 1; }
( cd "$work" && sha256sum -c manifest.sha256 >/dev/null ) || { echo "Backup contents failed the integrity check." >&2; exit 1; }
pg_restore --list "$work/db.dump" >/dev/null || { echo "Database dump is unreadable." >&2; exit 1; }
tar -tzf "$work/media.tar.gz" >/dev/null || { echo "Media archive is unreadable." >&2; exit 1; }
echo "backup verified: $(grep '^created=' "$work/info.txt")"
[ "$verify_only" = 1 ] && exit 0

mkdir -p "$target_media"
[ -z "$(ls -A "$target_media")" ] || { echo "target media directory is not empty. Refusing." >&2; exit 1; }
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$target_db" "$work/db.dump"
tar -C "$target_media" -xzf "$work/media.tar.gz" --no-same-owner
echo "restored database and $(find "$target_media" -type f | wc -l) media files"
