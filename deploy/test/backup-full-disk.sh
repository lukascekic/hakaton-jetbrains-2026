#!/bin/sh
# Failure path asked for in the review: the disk fills up while a data copy is
# being written.
#
#   sh deploy/test/backup-full-disk.sh        (macOS only: it uses hdiutil)
#
# A 12 MB disk image is mounted as the backups folder. One good copy is made,
# then the data grows past the free space. Expected, for both a refusal before
# the copy starts and a failure in the middle of it: the earlier copy stays
# and is readable, no half-written copy is left under a real name, and the
# error is recorded where status shows it.
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
command -v hdiutil >/dev/null || { echo "skipped: hdiutil not found (this test needs macOS)"; exit 0; }
W=$(mktemp -d)
mkdir -p "$W/data" "$W/mnt"
hdiutil create -size 12m -fs HFS+ -volname hkfull "$W/vol.dmg" >/dev/null || { echo "could not create the disk image"; exit 2; }
hdiutil attach -nobrowse -mountpoint "$W/mnt" "$W/vol.dmg" >/dev/null || { echo "could not mount the disk image"; exit 2; }
trap 'hdiutil detach "$W/mnt" -quiet; rm -rf "$W"' EXIT
B="$W/mnt/backups"; mkdir -p "$B"
run() { DATA_DIR="$W/data" BACKUP_DIR="$B" node "$ROOT/deploy/backup/backup.js" --once "$@" > "$W/out" 2>&1; }
copies() { ls -1 "$B" | grep -c -E '^[0-9]{8}T[0-9]{6}Z$'; }
passed=0; failed=0
ok()  { passed=$((passed+1)); echo "ok    $1"; }
bad() { failed=$((failed+1)); echo "FAIL  $1"; sed 's/^/        /' "$W/out"; ls -la "$B" | sed 's/^/        /'; }

echo '{"value":424242}' > "$W/data/number.json"
head -c 1000000 /dev/urandom > "$W/data/blob.bin"
BACKUP_TEST_MARGIN_BYTES=0 run && [ "$(copies)" = 1 ] && ok "a first copy is written while there is room" || bad "first copy"
first=$(ls -1 "$B" | grep -E '^[0-9]{8}T' | head -1)
sleep 1.1

head -c 20000000 /dev/urandom > "$W/data/blob.bin"
run; code=$?
[ "$code" != 0 ] && grep -q "not enough free space" "$B/LAST_ERROR" && [ "$(copies)" = 1 ] && ok "a copy that would not fit is refused before it starts, and the error is recorded" || bad "refusal before the copy (exit $code)"

BACKUP_TEST_SKIP_SPACE_CHECK=1 run; code=$?
[ "$code" != 0 ] && [ -f "$B/LAST_ERROR" ] && ok "the disk filling up in the middle of a copy is reported as a failure" || bad "failure in the middle (exit $code)"
grep -q -i -E "ENOSPC|no space" "$B/LAST_ERROR" && ok "the recorded error names the cause: $(cut -c26-80 "$B/LAST_ERROR")" || bad "recorded error"
[ "$(copies)" = 1 ] && [ -z "$(ls -1 "$B" | grep '^tmp-')" ] && ok "no half-written copy is left, under a real name or a temporary one" || bad "leftovers after the failure"
grep -q "^$first " "$B/LAST_OK" && ok "LAST_OK still names the earlier good copy, so the copy ages and turns unhealthy" || bad "LAST_OK after the failure"
DATA_DIR="$B/$first" node "$ROOT/deploy/backup/inspect.js" > "$W/out" 2>&1 && grep -q "424242" "$W/out" && ok "the earlier copy is still readable and holds the value" || bad "earlier copy"

echo "full-disk test: $passed passed, $failed failed"
[ "$failed" = 0 ]
