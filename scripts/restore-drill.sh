#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

usage() { echo "usage: restore-drill.sh <backup.tar.enc> --scratch-db URL --source-db URL --scratch-media DIR" >&2; exit 2; }
backup="${1:-}"; [ -n "$backup" ] && [ -f "$backup" ] || usage
shift
scratch_db=""; source_db="${DATABASE_URL:-}"; scratch_media=""
while [ $# -gt 0 ]; do
  case "$1" in
    --scratch-db) scratch_db="${2:?}"; shift;;
    --source-db) source_db="${2:?}"; shift;;
    --scratch-media) scratch_media="${2:?}"; shift;;
    *) usage;;
  esac
  shift
done
: "${BACKUP_PASSPHRASE_FILE:?BACKUP_PASSPHRASE_FILE is required}"
[ -n "$scratch_db" ] && [ -n "$source_db" ] && [ -n "$scratch_media" ] || usage
[ "$scratch_db" != "$source_db" ] || { echo "scratch database must differ from source" >&2; exit 2; }
[ -z "$(find "$scratch_media" -mindepth 1 -print -quit 2>/dev/null)" ] || { echo "scratch media directory must be empty" >&2; exit 2; }

mkdir -p "$scratch_media"
DATABASE_URL="$source_db" bash scripts/restore.sh "$backup" --target-db "$scratch_db" --target-media "$scratch_media" --confirm

count_tables() {
  psql "$1" -Atc "select 'TABLE '||quote_ident(t.table_name)||' '||t.row_count
    from (select table_name, (xpath('/row/cnt/text()', query_to_xml(format('select count(*) as cnt from %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint as row_count
      from information_schema.tables t where table_schema='public' and table_type='BASE TABLE') t order by 1" |
    sed '/^TABLE drizzle__drizzle_migrations /d'
}
source_counts=$(mktemp); scratch_counts=$(mktemp); trap 'rm -f "$source_counts" "$scratch_counts"' EXIT
count_tables "$source_db" > "$source_counts"
count_tables "$scratch_db" > "$scratch_counts"
if ! diff -u "$source_counts" "$scratch_counts"; then
  echo "database row counts differ after restore" >&2
  exit 1
fi

source_media_count=$(find "${MEDIA_DIR:-/var/lib/hamxell/media}" -type f 2>/dev/null | wc -l)
scratch_media_count=$(find "$scratch_media" -type f | wc -l)
if [ "$scratch_media_count" -lt 0 ] || [ "$scratch_media_count" -eq 0 ] && [ "$source_media_count" -ne 0 ]; then
  echo "media file count mismatch: source=$source_media_count scratch=$scratch_media_count" >&2
  exit 1
fi

echo "restore drill verified: $(wc -l < "$scratch_counts") tables, $scratch_media_count media files"
