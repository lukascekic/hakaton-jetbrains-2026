#!/bin/sh
# Local dry run of deploy, rollback and the automatic way back.
#
#   sh deploy/test/dry-run.sh
#
# No server and no Docker daemon: HAKATON_SSH=local runs the server-side
# script on this machine, and a test double stands in for docker. The probe
# app is the "version" that gets deployed. The check of the existing services
# is the real one and reads the real sites (three GET requests per check).
# This proves the logic of the tools, not the server.
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
W=$(mktemp -d)
export HAKATON_SSH=local HAKATON_HOST=unused HAKATON_DIR="$W/srv" HAKATON_BASE_URL=http://127.0.0.1:18090
export HAKATON_ALLOW_UNKNOWN_MEMORY=1
export FAKE_DOCKER_STATE="$W/docker" FAKE_PORT=18090 FAKE_PROBE="$ROOT/deploy/probe/server.js"
export PATH="$ROOT/deploy/test/fake-docker:$PATH"
cd "$ROOT"
passed=0; failed=0
ok()  { passed=$((passed+1)); echo "ok    $1"; }
bad() { failed=$((failed+1)); echo "FAIL  $1"; [ -f "$W/out" ] && sed 's/^/        /' "$W/out"; }
expect() { # expect "name" <wanted exit> <actual exit> "<text that must be in the output>"
  if [ "$2" = "$3" ] && grep -q -- "$4" "$W/out"; then ok "$1"; else bad "$1 (exit $3, wanted $2, text: $4)"; fi
}
state()   { cat "$W/srv/state/$1" 2>/dev/null; }
version() { curl -s -m 3 "$HAKATON_BASE_URL/health" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p'; }
number()  { curl -s -m 3 "$HAKATON_BASE_URL/number" | sed -n 's/.*"value":\([0-9a-z]*\).*/\1/p'; }
deploy()  { HAKATON_TEST_TAG="$1" node deploy/deploy.mjs ${2:-} > "$W/out" 2>&1; }

deploy aaa1111; expect "first deploy is accepted" 0 $? "DEPLOYED aaa1111"
[ "$(state current)" = aaa1111 ] && [ "$(version)" = aaa1111 ] && ok "current and public version are aaa1111" || bad "state after first deploy"

curl -s -m 3 -X POST -H 'X-Probe-Token: test' -d '{"value":777}' "$HAKATON_BASE_URL/number" > /dev/null
DATA_DIR="$W/docker/data" BACKUP_DIR="$W/srv/backups" node deploy/backup/backup.js --once > /dev/null 2>&1

deploy bbb2222; expect "second deploy is accepted and pulls a data copy first" 0 $? "data copy pulled before the change"
[ "$(state current)" = bbb2222 ] && [ "$(state previous)" = aaa1111 ] && ok "current bbb2222, previous aaa1111" || bad "state after second deploy"
[ "$(number)" = 777 ] && ok "the number written before the deploy is still there" || bad "data after deploy"

deploy ccc3333 --drill-broken; expect "a version that exits on start is refused and the last good one comes back" 1 $? "Restored and verified: bbb2222"
[ "$(state current)" = bbb2222 ] && [ "$(version)" = bbb2222 ] && [ ! -d "$W/srv/state/lock" ] && ok "still bbb2222, lock released" || bad "state after broken deploy"

export HAKATON_FORCE_FAIL=existing; deploy ddd4444; code=$?; unset HAKATON_FORCE_FAIL
expect "right version but a failing existing-services check is refused" 1 $code "Restored and verified: bbb2222"
grep -q "NOT ACCEPTED: ddd4444 failed existing" "$W/out" && [ "$(state current)" = bbb2222 ] && [ "$(version)" = bbb2222 ] && ok "only the existing-services check failed; back on bbb2222" || bad "state after forced failure"

HAKATON_DIR="$W/srv" sh deploy/remote.sh lock "someone else, test" > /dev/null
deploy eee5555; expect "a second deploy at the same time stops" 3 $? "holds the lock"
[ "$(state current)" = bbb2222 ] && [ "$(version)" = bbb2222 ] && ok "nothing changed while the lock was held" || bad "state under lock"
HAKATON_DIR="$W/srv" sh deploy/remote.sh unlock > /dev/null

export HAKATON_FORCE_FAIL=existing; node deploy/rollback.mjs > "$W/out" 2>&1; code=$?; unset HAKATON_FORCE_FAIL
expect "a rollback whose check fails returns to the current version" 1 $code "Restored and verified: bbb2222"
[ "$(state current)" = bbb2222 ] && [ "$(state previous)" = aaa1111 ] && [ "$(version)" = bbb2222 ] && ok "current and previous unchanged after the refused rollback" || bad "state after refused rollback"

node deploy/rollback.mjs > "$W/out" 2>&1; expect "rollback goes to the previous version without a build" 0 $? "ROLLED BACK to aaa1111"
[ "$(state current)" = aaa1111 ] && [ "$(state previous)" = bbb2222 ] && [ "$(version)" = aaa1111 ] && ok "current aaa1111, previous bbb2222" || bad "state after rollback"
[ "$(number)" = 777 ] && ok "the number is still there after the rollback" || bad "data after rollback"

HAKATON_DIR="$W/srv" sh deploy/remote.sh reserve 999999 0 > "$W/out" 2>&1; expect "below the disk reserve is refused" 4 $? "BELOW RESERVE"
node deploy/status.mjs > "$W/out" 2>&1; expect "status shows current, previous and a free lock" 0 $? "lock:      free"

[ -f "$W/docker/pid" ] && kill -9 "$(cat "$W/docker/pid")" 2>/dev/null
rm -rf "$W" "$ROOT/deploy/.state/backups"
echo "dry run: $passed passed, $failed failed"
[ "$failed" = 0 ]
