#!/usr/bin/env bash
# Tests scripts/migrate-safe.sh with stub psql, pg_dump and migrate commands.
set -uo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd); t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
mkdir -p "$t/bin" "$t/snaps"
cat > "$t/bin/psql" <<'S'
#!/usr/bin/env bash
case "${FAKE_SCHEMA:-t}" in error) exit 2;; *) echo "${FAKE_SCHEMA:-t}";; esac
S
cat > "$t/bin/pg_dump" <<'S'
#!/usr/bin/env bash
for a in "$@"; do case "$a" in --file=*) f="${a#--file=}";; esac; done
[ "${FAKE_DUMP_FAIL:-0}" = 1 ] && exit 1
[ "${FAKE_DUMP_EMPTY:-0}" = 1 ] && : > "$f" || printf 'PGDUMP\n' > "$f"
S
chmod +x "$t/bin/"*
export NODE_ENV=production CONFIRM_REMOTE_RESTORE=yes
export PATH="$t/bin:$PATH" DATABASE_URL=postgres://x/y SNAPSHOT_DIR="$t/snaps"
pass=0; fail=0
ok() { if [ "$2" = 0 ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "FAIL: $1"; fi; }
run() { bash "$root/scripts/migrate-safe.sh" >"$t/out" 2>&1; }

MIGRATE_CMD="echo ran >> $t/migrated" run; ok "succeeds" $?
[ "$(ls "$t/snaps"/*.dump | wc -l)" = 1 ]; ok "one snapshot written" $?
( cd "$t/snaps" && sha256sum -c ./*.sha256 >/dev/null 2>&1 ); ok "checksum verifies" $?
[ -f "$t/migrated" ]; ok "migration ran after the snapshot" $?
[ "$(stat -c '%a' "$t/snaps"/*.dump)" = 600 ]; ok "snapshot is private (0600)" $?

rm -f "$t/migrated"; FAKE_DUMP_FAIL=1 MIGRATE_CMD="echo ran >> $t/migrated" run; r=$?
[ $r != 0 ] && [ ! -f "$t/migrated" ]; ok "dump failure blocks migration" $?

FAKE_DUMP_EMPTY=1 MIGRATE_CMD="echo ran >> $t/migrated" run; r=$?
[ $r != 0 ] && [ ! -f "$t/migrated" ] && ! ls "$t/snaps"/*.part >/dev/null 2>&1; ok "empty snapshot blocks migration and leaves no partial file" $?

FAKE_SCHEMA=error MIGRATE_CMD="echo ran >> $t/migrated" run; r=$?
[ $r != 0 ] && [ ! -f "$t/migrated" ]; ok "unreadable database blocks migration" $?

rm -f "$t/snaps"/*; FAKE_SCHEMA=f MIGRATE_CMD="echo ran >> $t/migrated" run; r=$?
[ $r = 0 ] && [ -f "$t/migrated" ] && [ -z "$(ls "$t/snaps")" ]; ok "new database skips snapshot and migrates" $?

MIGRATE_CMD="exit 3" run; r=$?
[ $r != 0 ] && grep -q "pg_restore" "$t/out" && ls "$t/snaps"/*.dump >/dev/null; ok "failed migration keeps snapshot and prints restore command" $?

rm -f "$t/snaps"/*; for i in 1 2 3 4 5 6 7; do touch -d "2026-01-0$i" "$t/snaps/pre-migrate-2026010${i}T000000Z.dump" "$t/snaps/pre-migrate-2026010${i}T000000Z.dump.sha256"; done
SNAPSHOT_KEEP=3 MIGRATE_CMD=true run
[ "$(ls "$t/snaps"/*.dump | wc -l)" = 3 ] && [ "$(ls "$t/snaps"/*.sha256 | wc -l)" = 3 ]; ok "prunes to SNAPSHOT_KEEP, with checksums" $?
ls "$t/snaps"/*20260101* >/dev/null 2>&1; [ $? != 0 ]; ok "oldest snapshots removed first" $?

SNAPSHOT_KEEP=0 MIGRATE_CMD=true run; [ $? = 2 ]; ok "rejects SNAPSHOT_KEEP=0" $?
SNAPSHOT_KEEP=abc MIGRATE_CMD=true run; [ $? = 2 ]; ok "rejects non-numeric SNAPSHOT_KEEP" $?
echo "migrate-safe: $pass passed, $fail failed"; [ "$fail" = 0 ]
