#!/bin/sh
# Keep this bootstrap dependency-free: node_modules may not exist yet.
set -eu
exec node --experimental-strip-types --disable-warning=ExperimentalWarning "$(dirname "$0")/../src/runtime/install-dependencies-main.ts" "$1"
