#!/usr/bin/env bash
# Snapshot the database, then apply migrations. Blueprint: automated pre-migration PostgreSQL snapshots.
set -Eeuo pipefail
umask 077

: "${DATABASE_URL:?DATABASE_URL is required}"
. "$(dirname "${BASH_SOURCE[0]}")/db-guard.sh"
require_db_environment "$DATABASE_URL"
SNAPSHOT_DIR="${SNAPSHOT_DIR:-./.data/snapshots}"
SNAPSHOT_KEEP="${SNAPSHOT_KEEP:-5}"
MIGRATE_CMD="${MIGRATE_CMD:-npm run db:migrate}"
case "$SNAPSHOT_KEEP" in ''|*[!0-9]*) echo "SNAPSHOT_KEEP must be a whole number" >&2; exit 2;; esac
[ "$SNAPSHOT_KEEP" -ge 1 ] || { echo "SNAPSHOT_KEEP must be at least 1" >&2; exit 2; }

mkdir -p "$SNAPSHOT_DIR"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
out="$SNAPSHOT_DIR/pre-migrate-$stamp.dump"

has_schema=$(psql "$DATABASE_URL" -tAc "select to_regclass('drizzle.__drizzle_migrations') is not null" 2>/dev/null || echo error)
case "$has_schema" in
  t) ;;
  f) echo "no migration history yet (new database); skipping snapshot" ;;
  *) echo "cannot read the database; refusing to migrate without a snapshot" >&2; exit 1 ;;
esac

if [ "$has_schema" = "t" ]; then
  pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$out.part"
  [ -s "$out.part" ] || { rm -f "$out.part"; echo "snapshot is empty; refusing to migrate" >&2; exit 1; }
  mv "$out.part" "$out"
  ( cd "$SNAPSHOT_DIR" && sha256sum "$(basename "$out")" > "$(basename "$out").sha256" )
  echo "snapshot written: $out"
  ls -1t "$SNAPSHOT_DIR"/pre-migrate-*.dump 2>/dev/null | tail -n +"$((SNAPSHOT_KEEP + 1))" | while read -r old; do rm -f "$old" "$old.sha256"; done
fi

if ! bash -c "$MIGRATE_CMD"; then
  echo "MIGRATION FAILED." >&2
  [ "$has_schema" = "t" ] && echo "Restore the pre-migration snapshot with: pg_restore --clean --if-exists --no-owner --dbname=<target> $out" >&2
  exit 1
fi
echo "migrations applied"
