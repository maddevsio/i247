#!/bin/sh
# Keep this bootstrap dependency-free: node_modules may not exist yet.
set -eu
if ! command -v flock >/dev/null 2>&1; then
  printf 'Dependency install holder unavailable: flock is missing; install util-linux (Linux) or brew install flock (macOS), then retry make setup.\n' >&2
  exit 2
fi
mkdir -p .state
exec 9>.state/dependencies.lock
waited=0
if ! flock -n 9; then
  waited=1
  flock 9
fi
holder=.state/dependencies.holder
if [ -s "$holder" ]; then
  printf 'Dependency install holder %s stopped; recovering stale install; retry make setup if installation fails.\n' "$(cat "$holder")" >&2
fi
marker=node_modules/.package-lock.json
if [ -f "$marker" ] && [ ! package.json -nt "$marker" ] && [ ! package-lock.json -nt "$marker" ]; then
  if [ "$1" != setup ] || [ "$waited" = 1 ]; then
    rm -f "$holder"
    exit 0
  fi
fi
echo "$$" > "$holder"
trap 'rm -f "$holder"' EXIT
trap 'exit 1' HUP INT TERM
if [ "$1" != setup ]; then
  echo 'Installing locked dependencies (missing or stale node_modules).' >&2
fi
rm -f "$marker"
if ! npm ci >&2; then
  printf 'Dependency install holder %s failed; run make setup to retry.\n' "$$" >&2
  exit 1
fi
touch "$marker"
