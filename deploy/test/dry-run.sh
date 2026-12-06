#!/bin/sh
# Local dry run of deploy, rollback and the automatic way back.
#
#   sh deploy/test/dry-run.sh
#
# No server and no Docker daemon: HAKATON_SSH=local runs the server-side
# script on this machine, and a test double stands in for docker. The probe
# app is the "version" that gets deployed. The check of the existing services
# is the real one and reads the real sites (three GET requests per check), so
# this needs the network and a saved baseline (deploy/.state).
# This proves the logic of the tools, not the server.
#
# The invariant every case checks: when a run ends, either the lock is free
# and the server runs exactly the recorded current version, which passes its
# checks; or the lock is held and the run said why.
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
W=$(mktemp -d)
export HAKATON_SSH=local HAKATON_HOST=unused HAKATON_DIR="$W/srv" HAKATON_BASE_URL=http://127.0.0.1:18090
export HAKATON_ALLOW_UNKNOWN_MEMORY=1
export FAKE_DOCKER_STATE="$W/docker" FAKE_PORT=18090 FAKE_PROBE="$ROOT/deploy/probe/server.js" FAKE_INSPECT="$ROOT/deploy/backup/inspect.js"
export PATH="$ROOT/deploy/test/fake-docker:$PATH"
cd "$ROOT"
passed=0; failed=0
ok()  { passed=$((passed+1)); echo "ok    $1"; }
bad() { failed=$((failed+1)); echo "FAIL  $1"; [ -f "$W/out" ] && sed 's/^/        /' "$W/out"; }
expect() { # expect "name" <wanted exit> <actual exit> "<text that must be in the output>"
  if [ "$2" = "$3" ] && grep -q -- "$4" "$W/out"; then ok "$1"; else bad "$1 (exit $3, wanted $2, text: $4)"; fi
}
state()   { sed -n "s/^$1=//p" "$W/srv/state/release" 2>/dev/null; }
version() { curl -s -m 3 "$HAKATON_BASE_URL/health" | sed -n 's/.*"version":"\([^"]*\)".*/\1/p'; }
number()  { curl -s -m 3 "$HAKATON_BASE_URL/number" | sed -n 's/.*"value":\([0-9a-z]*\).*/\1/p'; }
deploy()  { HAKATON_TEST_TAG="$1" node deploy/deploy.mjs ${2:-} > "$W/out" 2>&1; }
remote()  { HAKATON_DIR="$W/srv" sh "$W/srv/remote.sh" "$@"; }
locked()  { [ -d "$W/srv/state/lock" ]; }
# consistent <current> <previous>: lock free, record and running version agree
is()      { [ "$(state current)" = "$1" ] && [ "$(state previous)" = "$2" ] && [ "$(version)" = "$1" ] && ! locked; }
sum()     { shasum -a 256 "$1" | cut -d' ' -f1; }

deploy aaa1111; expect "first deploy is accepted" 0 $? "DEPLOYED aaa1111"
is aaa1111 "" && ok "current and public version are aaa1111" || bad "state after first deploy"
[ -f "$W/srv/remote.sh" ] && [ ! -e /srv/hakaton/remote.sh ] && ok "the dry run wrote only into its own temporary folder" || bad "where the dry run wrote"
[ -f "$W/srv/tools/backup.js" ] && [ -f "$W/srv/tools/inspect.js" ] && grep -q "./tools:/tools:ro" "$W/srv/compose.yml" && ! grep -q "backup.js:/" "$W/srv/compose.yml" \
  && ok "scripts live in a mounted folder; no single file is mounted" || bad "tools folder on the server"

curl -s -m 3 -X POST -H 'X-Probe-Token: test' -d '{"value":777}' "$HAKATON_BASE_URL/number" > /dev/null
DATA_DIR="$W/docker/data" BACKUP_DIR="$W/srv/backups" node deploy/backup/backup.js --once > /dev/null 2>&1

deploy bbb2222; expect "second deploy is accepted and pulls a data copy first" 0 $? "data copy pulled before the change"
is bbb2222 aaa1111 && ok "current bbb2222, previous aaa1111" || bad "state after second deploy"
[ "$(number)" = 777 ] && ok "the number written before the deploy is still there" || bad "data after deploy"

deploy ccc3333 --drill-broken; expect "a version that exits on start is refused and the last good one comes back" 1 $? "Restored and verified: bbb2222"
is bbb2222 aaa1111 && ok "still bbb2222, lock released" || bad "state after broken deploy"

deploy ddd4444 --drill-existing; expect "right version but a failing existing-services check is refused" 1 $? "Restored and verified: bbb2222"
grep -q "NOT ACCEPTED: ddd4444-drill failed existing" "$W/out" && is bbb2222 aaa1111 && ok "only the existing-services check failed; back on bbb2222" || bad "state after forced failure"

deploy ggg7777 --drill-health-path; expect "a version checked on a path it does not serve is refused; the old one is checked on its own path" 1 $? "Restored and verified: bbb2222"
grep -q "NOT ACCEPTED: ggg7777-path failed health" "$W/out" && is bbb2222 aaa1111 && ok "way back across a change of the health path" || bad "state after health-path drill"

export HAKATON_TEST_FAIL_ACCEPT=fff6666; deploy fff6666; code=$?; unset HAKATON_TEST_FAIL_ACCEPT
expect "a version the server did not record is not reported as deployed" 1 $code "passed its checks but the server could not record it"
grep -q "Restored and verified: bbb2222" "$W/out" && ! grep -q "DEPLOYED" "$W/out" && is bbb2222 aaa1111 && ok "current still bbb2222 and that is what runs" || bad "state after failed record"

# Confirm round 2, C1: the record is written, the confirmation is lost.
export HAKATON_TEST_FAIL_AFTER_ACCEPT=iii9999; deploy iii9999; code=$?; unset HAKATON_TEST_FAIL_AFTER_ACCEPT
expect "a record whose confirmation is lost is read again and counts" 0 $code "it did record iii9999"
grep -q "DEPLOYED iii9999" "$W/out" && is iii9999 bbb2222 && ok "current iii9999 and that is what runs, lock free" || bad "state after lost confirmation"

# C2, first part: an unexpected error after the switch.
export HAKATON_TEST_THROW_AFTER_UP=1; deploy jjj0000; code=$?; unset HAKATON_TEST_THROW_AFTER_UP
expect "an error after the switch brings back the accepted version" 1 $code "Restored and verified: iii9999"
is iii9999 bbb2222 && ok "current iii9999 and that is what runs, lock free" || bad "state after error after the switch"

# The record may or may not have been written, and it cannot be read either.
export HAKATON_TEST_FAIL_AFTER_ACCEPT=kkk1111 HAKATON_TEST_REREAD_FAIL=1; deploy kkk1111; code=$?; unset HAKATON_TEST_FAIL_AFTER_ACCEPT HAKATON_TEST_REREAD_FAIL
expect "when it is unknown what the server recorded, the lock stays held" 2 $code "it is not known whether the server recorded it"
locked && ok "lock held" || bad "lock after unknown record"
node deploy/unlock.mjs --i-checked > /dev/null 2>&1
deploy kkk1111; expect "the same deploy again finds out and finishes" 0 $? "already the current version and passes its checks"
is kkk1111 iii9999 && ok "current kkk1111 and that is what runs" || bad "state after finishing the unknown record"

# C3: a transfer cut short leaves the tools in use as they were.
before=$(sum "$W/srv/remote.sh")
echo "# marker: must survive" >> "$W/srv/compose.yml"
export HAKATON_TEST_SHIP_TRUNCATE=compose.yml; deploy lll2222; code=$?; unset HAKATON_TEST_SHIP_TRUNCATE
expect "a file that does not arrive whole stops the deploy before anything changes" 1 $code "did not arrive intact"
[ "$(sum "$W/srv/remote.sh")" = "$before" ] && grep -q "marker: must survive" "$W/srv/compose.yml" && ! ls "$W/srv"/*.new > /dev/null 2>&1 \
  && ok "files in use untouched, nothing half-sent left behind" || bad "files after a cut transfer"
node deploy/status.mjs > "$W/out" 2>&1; expect "status still works after a cut transfer" 0 $? "current:   kkk1111"
is kkk1111 iii9999 && ok "versions unchanged after a cut transfer" || bad "state after a cut transfer"

# Confirm round 3, D2: the connection drops between the renames that put the files in place.
export HAKATON_TEST_FAIL_INSTALL_AFTER_FIRST=1; deploy mmm3333; code=$?; unset HAKATON_TEST_FAIL_INSTALL_AFTER_FIRST
expect "a stop between the renames is reported and changes no version" 1 $code "could not put all new files in place"
sh -n "$W/srv/remote.sh" && node --check "$W/srv/tools/backup.js" && node --check "$W/srv/tools/inspect.js" && ! ls "$W/srv"/*.new "$W/srv"/tools/*.new > /dev/null 2>&1 \
  && ok "every file in use is complete, and nothing half-placed is left" || bad "files after a stop between renames"
is kkk1111 iii9999 && ok "versions unchanged after a stop between renames" || bad "state after a stop between renames"
node deploy/status.mjs > "$W/out" 2>&1; expect "status works after a stop between renames" 0 $? "current:   kkk1111"

remote lock "someone else, test" > /dev/null
deploy eee5555; expect "a second deploy at the same time stops" 3 $? "holds the lock"
grep -q "marker: must survive" "$W/srv/compose.yml" && [ "$(state current)" = kkk1111 ] && ok "the refused deploy changed no byte on the server" || bad "refused deploy wrote to the server"
node deploy/status.mjs > "$W/out" 2>&1; expect "status works while the lock is held and reports it" 0 $? "HELD by someone else"
grep -q "marker: must survive" "$W/srv/compose.yml" && ok "status only reads" || bad "status wrote to the server"
node deploy/unlock.mjs > "$W/out" 2>&1; expect "a lock is never released without confirmation" 3 $? "Not released"
node deploy/unlock.mjs --i-checked > "$W/out" 2>&1; expect "unlock with confirmation releases the lock and changes no version" 0 $? "No version was changed"
is kkk1111 iii9999 && ok "versions unchanged after unlock" || bad "state after unlock"

# A deploy that dies after the switch (laptop or connection lost).
export HAKATON_TEST_DIE_AFTER_UP=1; deploy hhh8888; code=$?; unset HAKATON_TEST_DIE_AFTER_UP
[ "$code" != 0 ] && locked && [ "$(state current)" = kkk1111 ] && ok "a deploy that dies after the switch leaves the lock held and current unchanged" || bad "state after interrupted deploy (exit $code)"
node deploy/status.mjs > "$W/out" 2>&1; expect "status shows the mismatch after an interrupted deploy" 0 $? "MISMATCH"
node deploy/unlock.mjs --i-checked > /dev/null 2>&1
# C2, second part: recovery by sending the accepted version again.
# Confirm round 3, D1: while the server runs another image, the first check stops with an error.
export HAKATON_TEST_THROW_IN_CHECK_ONCE=1; deploy kkk1111; code=$?; unset HAKATON_TEST_THROW_IN_CHECK_ONCE
expect "deploying the accepted version again repairs the server, even when a check stops with an error" 0 $code "RECONCILED: the server runs kkk1111 again"
grep -q "stopped with an error: the check was made to stop" "$W/out" && ok "the error in the check was reported as a failed check" || bad "error in the check"
is kkk1111 iii9999 && ok "current kkk1111 and that is what runs" || bad "state after reconciling"
deploy hhh8888; expect "the interrupted version can then be deployed normally" 0 $? "DEPLOYED hhh8888"
is hhh8888 kkk1111 && ok "current hhh8888, previous kkk1111" || bad "state after deploying the interrupted version"

export HAKATON_FORCE_FAIL=existing; node deploy/rollback.mjs > "$W/out" 2>&1; code=$?; unset HAKATON_FORCE_FAIL
expect "a rollback whose check fails returns to the current version" 1 $code "Restored and verified: hhh8888"
is hhh8888 kkk1111 && ok "current and previous unchanged after the refused rollback" || bad "state after refused rollback"

export HAKATON_TEST_FAIL_AFTER_ACCEPT=kkk1111; node deploy/rollback.mjs > "$W/out" 2>&1; code=$?; unset HAKATON_TEST_FAIL_AFTER_ACCEPT
expect "a rollback whose confirmation is lost is read again and counts" 0 $code "ROLLED BACK to kkk1111"
is kkk1111 hhh8888 && ok "current kkk1111, previous hhh8888" || bad "state after rollback with lost confirmation"

node deploy/rollback.mjs > "$W/out" 2>&1; expect "rollback goes to the previous version without a build" 0 $? "ROLLED BACK to hhh8888"
is hhh8888 kkk1111 && ok "current hhh8888, previous kkk1111" || bad "state after rollback"
[ "$(number)" = 777 ] && ok "the number is still there after all of it" || bad "data after rollback"

node deploy/restore-test.mjs > "$W/out" 2>&1; expect "restore test reads a good data copy" 0 $? "restore test: pass"
mkdir -p "$W/srv/backups/20990101T000000Z" && printf '{"value":' > "$W/srv/backups/20990101T000000Z/number.json"
node deploy/restore-test.mjs > "$W/out" 2>&1; expect "restore test fails on a damaged data copy" 1 $? "restore test: FAIL"

remote reserve 999999 0 > "$W/out" 2>&1; expect "below the disk reserve is refused" 4 $? "BELOW RESERVE"
node deploy/status.mjs > "$W/out" 2>&1; expect "status shows a free lock and how each version is checked" 0 $? "checks:    kkk1111 healthPath=/health"

[ -f "$W/docker/pid" ] && kill -9 "$(cat "$W/docker/pid")" 2>/dev/null
rm -rf "$W" "$ROOT/deploy/.state/backups"
echo "dry run: $passed passed, $failed failed"
[ "$failed" = 0 ]
