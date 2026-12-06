#!/bin/sh
# Server side of the deploy tools. The laptop ships this file on every run and
# calls it over ssh; do not edit it on the server.
#
# It touches only our own things: the folder $HAKATON_DIR, images named
# hakaton-game:<tag>, and the compose project in that folder. It never prunes,
# never restarts and never inspects anything that was on the server before us.
set -eu

DIR="${HAKATON_DIR:-/srv/hakaton}"
STATE="$DIR/state"
IMAGE=hakaton-game
CONTAINER=hakaton-game
mkdir -p "$STATE"

cmd="${1:-}"
[ $# -gt 0 ] && shift

case "$cmd" in
  lock)
    # One deploy or rollback at a time. mkdir is atomic: the second caller fails.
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
  get)
    cat "$STATE/$1" 2>/dev/null || true
    ;;
  set)
    # set <current|previous> <tag>: written whole or not at all.
    printf '%s\n' "$2" > "$STATE/$1.tmp"
    mv "$STATE/$1.tmp" "$STATE/$1"
    ;;
  log)
    printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$STATE/releases.log"
    ;;
  prepare-backups)
    # The backup container runs as uid 1000 and writes only here.
    mkdir -p "$DIR/backups"
    chown 1000:1000 "$DIR/backups" 2>/dev/null || [ "$(id -u)" != 0 ]
    ;;
  latest-backup)
    ls -1 "$DIR/backups" 2>/dev/null | grep -E '^[0-9]{8}T[0-9]{6}Z$' | sort | tail -n 1
    ;;
  restore-test)
    # restore-test [name]: mount one data copy read-only into a throwaway
    # container with no network, and read every file in it. The live data and
    # the running game are not touched.
    name="${1:-$(ls -1 "$DIR/backups" 2>/dev/null | grep -E '^[0-9]{8}T[0-9]{6}Z$' | sort | tail -n 1)}"
    [ -n "$name" ] && [ -d "$DIR/backups/$name" ] || { echo "no such data copy: ${name:-none}"; exit 5; }
    echo "data copy: $name"
    docker run --rm --network none --read-only --user 1000:1000 \
      -v "$DIR/backups/$name:/data:ro" -v "$DIR/inspect.js:/inspect.js:ro" \
      node:22.23.5-alpine node /inspect.js 2>&1 | grep -v -e ExperimentalWarning -e trace-warnings
    ;;
  prune)
    # Keep the five newest of OUR images, plus current and previous. Remove by
    # exact name only; never a general prune.
    keep=" $(cat "$STATE/current" 2>/dev/null || true) $(cat "$STATE/previous" 2>/dev/null || true) "
    docker image ls "$IMAGE" --format '{{.Tag}}' | tail -n +6 | while read -r t; do
      case "$keep" in
        *" $t "*) ;;
        *) docker image rm "$IMAGE:$t" >/dev/null 2>&1 && echo "removed $IMAGE:$t" || true ;;
      esac
    done
    ;;
  status)
    echo "current:   $(cat "$STATE/current" 2>/dev/null || echo '-')"
    echo "previous:  $(cat "$STATE/previous" 2>/dev/null || echo '-')"
    if [ -d "$STATE/lock" ]; then echo "lock:      HELD by $(cat "$STATE/lock/owner" 2>/dev/null || echo unknown)"; else echo "lock:      free"; fi
    echo "container: $(docker inspect --format '{{.Config.Image}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}} restarts={{.RestartCount}}' "$CONTAINER" 2>/dev/null || echo none)"
    echo "backup:    $(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}' hakaton-backup 2>/dev/null || echo 'not running')"
    last=$(ls -1 "$DIR/backups" 2>/dev/null | grep -E '^[0-9]{8}T[0-9]{6}Z$' | sort | tail -n 1 || true)
    count=$(ls -1 "$DIR/backups" 2>/dev/null | grep -c -E '^[0-9]{8}T[0-9]{6}Z$' || true)
    echo "backups:   ${count:-0} kept, newest ${last:-none}"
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
