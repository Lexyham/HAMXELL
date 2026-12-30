#!/usr/bin/env bash
# Round-trip test of scripts/backup.sh and scripts/restore.sh using stub pg_dump/pg_restore.
# Real PostgreSQL restore drills are still required (docs/OPERATIONS.md).
set -uo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd); t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
mkdir -p "$t/bin" "$t/media/2026" "$t/backups"
cat > "$t/bin/pg_dump" <<'S'
#!/usr/bin/env bash
for a in "$@"; do case "$a" in --file=*) f="${a#--file=}";; esac; done
[ "${FAKE_PGDUMP_FAIL:-0}" = 1 ] && exit 1
printf 'PGDUMP-DATA\n' > "$f"
S
cat > "$t/bin/pg_restore" <<'S'
#!/usr/bin/env bash
if [ "$1" = "--list" ]; then grep -q '^PGDUMP-DATA' "$2"; exit $?; fi
for a in "$@"; do case "$a" in --dbname=*) d="${a#--dbname=}";; esac; done
echo "restored-into:$d" >> "$FAKE_RESTORE_LOG"
S
cat > "$t/bin/curl" <<'S'
#!/usr/bin/env bash
echo "$*" >> "$FAKE_CURL_LOG"
S
chmod +x "$t/bin/"*
export NODE_ENV=production CONFIRM_REMOTE_RESTORE=yes
export PATH="$t/bin:$PATH" FAKE_RESTORE_LOG="$t/restore.log" FAKE_CURL_LOG="$t/curl.log"
echo 'secret image bytes' > "$t/media/2026/a.webp"
printf 'a-long-test-passphrase-0123456789' > "$t/pass"; chmod 600 "$t/pass"
export DATABASE_URL=postgres://live/db MEDIA_DIR="$t/media" BACKUP_DIR="$t/backups" BACKUP_PASSPHRASE_FILE="$t/pass"
fail=0; ok() { echo "ok   - $1"; }; bad() { echo "FAIL - $1"; fail=1; }

bash "$root/scripts/backup.sh" >/dev/null 2>&1 && ok "backup succeeds" || bad "backup succeeds"
f=$(ls "$t/backups"/hamxell-*.tar.enc 2>/dev/null | head -1)
[ -n "$f" ] && [ -f "$f.sha256" ] && ok "encrypted file and checksum written" || bad "files written"
grep -qa 'PGDUMP-DATA\|secret image' "$f" && bad "backup is encrypted (plaintext leaked)" || ok "backup is encrypted"
[ -z "$(ls -A "$t/backups" | grep '^\.work')" ] && ok "work directory cleaned" || bad "work directory cleaned"
bash "$root/scripts/restore.sh" "$f" --verify-only >/dev/null 2>&1 && ok "verify-only passes" || bad "verify-only passes"

mkdir "$t/m2"
bash "$root/scripts/restore.sh" "$f" --target-db postgres://fresh/db --target-media "$t/m2" >/dev/null 2>&1 && bad "refuses without --confirm" || ok "refuses without --confirm"
bash "$root/scripts/restore.sh" "$f" --target-db "$DATABASE_URL" --target-media "$t/m2" --confirm >/dev/null 2>&1 && bad "refuses live database" || ok "refuses live database"
bash "$root/scripts/restore.sh" "$f" --target-db postgres://fresh/db --target-media "$t/m2" --confirm >/dev/null 2>&1 && ok "restore succeeds" || bad "restore succeeds"
grep -q 'restored-into:postgres://fresh/db' "$FAKE_RESTORE_LOG" && ok "database restored to target" || bad "database restored to target"
[ "$(cat "$t/m2/2026/a.webp")" = 'secret image bytes' ] && ok "media restored byte for byte" || bad "media restored"
bash "$root/scripts/restore.sh" "$f" --target-db postgres://fresh/db --target-media "$t/m2" --confirm >/dev/null 2>&1 && bad "refuses non-empty media dir" || ok "refuses non-empty media dir"

printf 'a-different-passphrase-0123456789' > "$t/wrong"; chmod 600 "$t/wrong"
BACKUP_PASSPHRASE_FILE="$t/wrong" bash "$root/scripts/restore.sh" "$f" --verify-only >/dev/null 2>&1 && bad "wrong passphrase rejected" || ok "wrong passphrase rejected"
cp "$f" "$t/tampered.tar.enc"; printf 'X' | dd of="$t/tampered.tar.enc" bs=1 seek=500 conv=notrunc 2>/dev/null
bash "$root/scripts/restore.sh" "$t/tampered.tar.enc" --verify-only >/dev/null 2>&1 && bad "tampered file rejected" || ok "tampered file rejected"
cp "$f" "$t/tampered2.tar.enc"; cp "$f.sha256" "$t/tampered2.tar.enc.sha256"; sed -i 's/tar.enc/tampered2.tar.enc/' "$t/tampered2.tar.enc.sha256"; printf 'X' | dd of="$t/tampered2.tar.enc" bs=1 seek=500 conv=notrunc 2>/dev/null
bash "$root/scripts/restore.sh" "$t/tampered2.tar.enc" --verify-only >/dev/null 2>&1 && bad "tampering detected even with checksum file" || ok "tampering detected even with checksum file"

chmod 644 "$t/pass"; bash "$root/scripts/backup.sh" >/dev/null 2>&1 && bad "loose passphrase permissions rejected" || ok "loose passphrase permissions rejected"; chmod 600 "$t/pass"
printf 'short' > "$t/short"; chmod 600 "$t/short"; BACKUP_PASSPHRASE_FILE="$t/short" bash "$root/scripts/backup.sh" >/dev/null 2>&1 && bad "short passphrase rejected" || ok "short passphrase rejected"
: > "$FAKE_CURL_LOG"; before=$(ls "$t/backups" | wc -l)
FAKE_PGDUMP_FAIL=1 BACKUP_ALERT_WEBHOOK=https://hooks.example/x bash "$root/scripts/backup.sh" >/dev/null 2>&1 && bad "failed dump fails the backup" || ok "failed dump fails the backup"
grep -q 'hooks.example' "$FAKE_CURL_LOG" && ok "failure alert sent" || bad "failure alert sent"
[ "$(ls "$t/backups" | wc -l)" = "$before" ] && ok "failed run leaves no partial files" || bad "failed run leaves no partial files"

touch -d '30 days ago' "$f" "$f.sha256"; sleep 1.1; bash "$root/scripts/backup.sh" >/dev/null 2>&1
[ -f "$f" ] && bad "old backups pruned" || ok "old backups pruned"
[ "$(ls "$t/backups"/hamxell-*.tar.enc | wc -l)" -ge 1 ] && ok "new backup kept" || bad "new backup kept"

sleep 1.1; rm -rf "$t/nomedia"; STORAGE_DRIVER=s3 MEDIA_DIR="$t/nomedia" bash "$root/scripts/backup.sh" >/dev/null 2>&1 && ok "s3 driver: backup works without a media directory" || bad "s3 driver: backup works without a media directory"
s3f=$(ls -t "$t/backups"/hamxell-*.tar.enc | head -1); bash "$root/scripts/restore.sh" "$s3f" --verify-only >/dev/null 2>&1 && ok "s3 driver: backup verifies" || bad "s3 driver: backup verifies"
sleep 1.1; MEDIA_DIR="$t/nomedia" bash "$root/scripts/backup.sh" >/dev/null 2>&1 && bad "local driver still requires the media directory" || ok "local driver still requires the media directory"
exit $fail
