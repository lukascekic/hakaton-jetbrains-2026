#!/bin/sh
# Server side of the deploy tools. A deploy or rollback ships this file while
# it holds the lock, then calls it over ssh; do not edit it on the server.
#
# It touches only our own things: the folder $HAKATON_DIR, images named
# hakaton-game:<tag>, and the compose project in that folder. It never prunes,
# never restarts and never inspects anything that was on the server before us.
set -eu

DIR="${HAKATON_DIR:-/srv/hakaton}"
STATE="$DIR/state"
IMAGE=hakaton-game
CONTAINER=hakaton-game
NAME_RE='^[0-9]{8}T[0-9]{6}Z$'

cmd="${1:-}"
[ $# -gt 0 ] && shift

# The accepted versions live in ONE file, replaced whole: a reader sees either
# the old pair or the new pair, never a mix.
#   current=<tag>
#   previous=<tag>
read_release() {
  current=""; previous=""
  if [ -e "$STATE/release" ]; then
    [ -r "$STATE/release" ] || { echo "ERROR: cannot read $STATE/release" >&2; exit 6; }
    current=$(sed -n 's/^current=//p' "$STATE/release")
    previous=$(sed -n 's/^previous=//p' "$STATE/release")
    [ -n "$current" ] || { echo "ERROR: $STATE/release has no current version" >&2; exit 6; }
  elif [ -e "$STATE/current" ]; then
    # Written by the first version of these tools; replaced on the next accept.
    current=$(cat "$STATE/current")
    previous=$(cat "$STATE/previous" 2>/dev/null || true)
  fi
}

latest_backup() {
  ls -1 "$DIR/backups" 2>/dev/null | grep -E "$NAME_RE" | sort | tail -n 1 || true
}

case "$cmd" in
  lock)
    # One deploy or rollback at a time. mkdir is atomic: the second caller fails.
    mkdir -p "$STATE"
    if mkdir "$STATE/lock" 2>/dev/null; then
      printf '%s\n' "$*" > "$STATE/lock/owner"
      echo locked
    else
      echo "BUSY: $(cat "$STATE/lock/owner" 2>/dev/null || echo 'owner unknown')"
      exit 3
    fi
    ;;
  unlock)
    rm -rf "$STATE/lock"
    echo unlocked
    ;;
  lock-info)
    # Prints "free", or the owner and the age of the lock in seconds.
    if [ -d "$STATE/lock" ]; then
      age=$(( $(date +%s) - $(stat -c %Y "$STATE/lock" 2>/dev/null || stat -f %m "$STATE/lock") ))
      echo "held age_sec=$age owner=$(cat "$STATE/lock/owner" 2>/dev/null || echo unknown)"
    else
      echo free
    fi
    ;;
  reserve)
    # reserve <min free disk GB> <min available memory MB>: what must stay free
    # for the services that were here before us.
    disk=$(df -Pk "$DIR" | awk 'NR==2 {print int($4/1048576)}')
    mem=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || true)
    # Only the local dry run, on a laptop without /proc, may skip the memory part.
    if [ -z "$mem" ] && [ "${HAKATON_ALLOW_UNKNOWN_MEMORY:-}" = 1 ]; then mem=999999; fi
    echo "disk_free_gb=$disk mem_available_mb=${mem:-unknown}"
    if [ -z "$mem" ] || [ "$disk" -lt "$1" ] || [ "$mem" -lt "$2" ]; then
      echo "BELOW RESERVE: need ${1} GB disk and ${2} MB memory"
      exit 4
    fi
    ;;
  build)
    # build <tag> <dockerfile> [KEY=VALUE ...]; the build context is a tar on stdin.
    tag="$1"; file="$2"; shift 2
    args=""
    for kv in "$@"; do args="$args --build-arg $kv"; done
    # shellcheck disable=SC2086
    docker build -q -f "$file" -t "$IMAGE:$tag" --build-arg "VERSION=$tag" $args -
    ;;
  up)
    # up <tag>: only our compose project, in our folder.
    cd "$DIR"
    # Keep the exit status of compose itself, not of the pipe that trims its output.
    if out=$(TAG="$1" docker compose up -d 2>&1); then
      printf '%s\n' "$out" | tail -n 6
    else
      printf '%s\n' "$out" | tail -n 6
      exit 1
    fi
    ;;
  running)
    docker inspect --format '{{.Config.Image}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}' "$CONTAINER" 2>/dev/null || echo "none none none"
    ;;
  has-image)
    if docker image inspect "$IMAGE:$1" >/dev/null 2>&1; then echo yes; else echo no; fi
    ;;
  versions)
    read_release
    echo "current=$current"
    echo "previous=$previous"
    ;;
  accept)
    # accept <current> <previous or -> <health path> <version field or ->
    # Records how this version is checked, then replaces the pair of accepted
    # versions in one rename. Any failure leaves the old pair in place.
    new="$1"; old="$2"
    # Fault injection for the local dry run; ssh does not carry this variable.
    [ "${HAKATON_TEST_FAIL_ACCEPT:-}" = "$new" ] && { echo "ERROR: accept made to fail by the dry run" >&2; exit 6; }
    mkdir -p "$STATE/checks"
    printf 'healthPath=%s\nversionField=%s\n' "$3" "$4" > "$STATE/checks/$new.tmp"
    mv "$STATE/checks/$new.tmp" "$STATE/checks/$new"
    [ "$old" = "-" ] && old=""
    printf 'current=%s\nprevious=%s\n' "$new" "$old" > "$STATE/release.tmp"
    # The rename is the moment of acceptance. Nothing after it may fail the
    # command: the caller would take a recorded version for an unrecorded one.
    # If the confirmation below never arrives, the caller reads the file again.
    mv "$STATE/release.tmp" "$STATE/release"
    rm -f "$STATE/current" "$STATE/previous" 2>/dev/null || true
    # Fault injection for the local dry run: lose the confirmation after the write.
    [ "${HAKATON_TEST_FAIL_AFTER_ACCEPT:-}" = "$new" ] && exit 6
    echo "accepted $new"
    ;;
  spec)
    # spec <tag>: how that version is checked; empty when it was never recorded.
    cat "$STATE/checks/$1" 2>/dev/null || true
    ;;
  set-spec)
    # set-spec <tag> <health path> <version field or ->: only when none is recorded yet.
    mkdir -p "$STATE/checks"
    if [ ! -e "$STATE/checks/$1" ]; then
      printf 'healthPath=%s\nversionField=%s\n' "$2" "$3" > "$STATE/checks/$1.tmp"
      mv "$STATE/checks/$1.tmp" "$STATE/checks/$1"
    fi
    ;;
  log)
    mkdir -p "$STATE"
    printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$STATE/releases.log"
    ;;
  prepare-backups)
    # The backup container runs as uid 1000 and writes only here. Nobody else
    # but root needs to read the copies.
    mkdir -p "$DIR/backups"
    chown 1000:1000 "$DIR/backups" 2>/dev/null || [ "$(id -u)" != 0 ]
    chmod 700 "$DIR/backups"
    ;;
  latest-backup)
    latest_backup
    ;;
  restore-test)
    # restore-test [name]: mount one data copy read-only into a throwaway
    # container with no network, and read every file in it. The live data and
    # the running game are not touched.
    name="${1:-$(latest_backup)}"
    [ -n "$name" ] && [ -d "$DIR/backups/$name" ] || { echo "no such data copy: ${name:-none}"; exit 5; }
    echo "data copy: $name"
    # Keep the exit status of the check itself, not of the filter after it.
    status=0
    out=$(docker run --rm --network none --read-only --user 1000:1000 \
      -v "$DIR/backups/$name:/data:ro" -v "$DIR/inspect.js:/inspect.js:ro" \
      node:22.23.5-alpine node /inspect.js 2>&1) || status=$?
    printf '%s\n' "$out" | grep -v -e ExperimentalWarning -e trace-warnings || true
    exit "$status"
    ;;
  restore-data)
    # restore-data <name>: replace the live data with one data copy.
    # Order matters: the copy is proven readable first; the live data is saved
    # aside before it is replaced; the game is started again only if every
    # step before it succeeded. On a failure the game stays stopped and the
    # saved live data is in backups/pre-restore-<time>.
    name="$1"
    [ -d "$DIR/backups/$name" ] || { echo "no such data copy: $name"; exit 5; }
    sh "$0" restore-test "$name"
    saved="pre-restore-$(date -u +%Y%m%dT%H%M%SZ)"
    docker stop "$CONTAINER" hakaton-backup >/dev/null
    echo "game and backup stopped; live data goes to backups/$saved"
    docker run --rm --network none --user 0:0 \
      -v hakaton-data:/data -v "$DIR/backups:/b" node:22.23.5-alpine sh -ec "
        mkdir /b/$saved
        cp -a /data/. /b/$saved/
        echo \"step 1 of 3: the live data is saved in backups/$saved; the live data is not changed yet\"
        find /data -mindepth 1 -delete
        echo \"step 2 of 3: the live data is cleared\"
        cp -a /b/$name/. /data/
        chown -R 1000:1000 /data /b/$saved
        echo \"step 3 of 3: the copy $name is in place\"
      "
    docker start "$CONTAINER" hakaton-backup >/dev/null
    echo "restored $name; the data from before is in backups/$saved"
    ;;
  prune)
    # Keep the five newest of OUR images, plus current and previous. Remove by
    # exact name only; never a general prune.
    read_release
    keep=" $current $previous "
    docker image ls "$IMAGE" --format '{{.Tag}}' | tail -n +6 | while read -r t; do
      case "$keep" in
        *" $t "*) ;;
        *) docker image rm "$IMAGE:$t" >/dev/null 2>&1 && echo "removed $IMAGE:$t" || true ;;
      esac
    done
    ;;
  status)
    read_release
    running=$(docker inspect --format '{{.Config.Image}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}} restarts={{.RestartCount}}' "$CONTAINER" 2>/dev/null || echo none)
    echo "current:   ${current:--}"
    echo "previous:  ${previous:--}"
    # How each would be checked; a version with NO RECORD is checked by the
    # settings of the laptop, which is wrong once the health path has changed.
    for v in "$current" "$previous"; do
      [ -n "$v" ] || continue
      if [ -e "$STATE/checks/$v" ]; then echo "checks:    $v $(tr '\n' ' ' < "$STATE/checks/$v")"; else echo "checks:    $v NO RECORD"; fi
    done
    if [ -d "$STATE/lock" ]; then echo "lock:      HELD by $(cat "$STATE/lock/owner" 2>/dev/null || echo unknown)"; else echo "lock:      free"; fi
    echo "container: $running"
    case "$running" in
      "$IMAGE:$current "*) ;;
      *) echo "MISMATCH:  the running image is not the accepted version. A deploy was interrupted, or is in progress." ;;
    esac
    echo "backup:    $(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}' hakaton-backup 2>/dev/null || echo 'not running')"
    count=$(ls -1 "$DIR/backups" 2>/dev/null | grep -c -E "$NAME_RE" || true)
    echo "backups:   ${count:-0} kept, newest $(latest_backup)"
    [ -f "$DIR/backups/LAST_ERROR" ] && echo "backup error: $(cat "$DIR/backups/LAST_ERROR")"
    # If the proxy container was recreated it is no longer on our network.
    echo "network:   $(docker network inspect hakaton-edge --format '{{range .Containers}}{{.Name}} {{end}}' 2>/dev/null || echo 'hakaton-edge missing')"
    disk=$(df -Pk "$DIR" | awk 'NR==2 {print int($4/1048576)}')
    mem=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo '?')
    echo "reserve:   disk_free_gb=$disk mem_available_mb=$mem"
    echo "releases:"
    tail -n 5 "$STATE/releases.log" 2>/dev/null | sed 's/^/  /' || true
    ;;
  *)
    echo "unknown command: $cmd" >&2
    exit 64
    ;;
esac
