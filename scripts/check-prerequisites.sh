#!/bin/sh
# Bootstrap must work before node_modules exists, including when Node is absent.
set -eu
set -f

at_least() {
  IFS=. read -r major minor patch extra <<VERSION
$1
VERSION
  IFS=. read -r required_major required_minor required_patch <<VERSION
$2
VERSION
  patch=${patch:-0}
  required_patch=${required_patch:-0}
  case "$major:$minor:$patch" in *[!0-9:]*|:*|*::*|*:) return 1 ;; esac
  [ "$major" -gt "$required_major" ] || {
    [ "$major" -eq "$required_major" ] && {
      [ "$minor" -gt "$required_minor" ] || {
        [ "$minor" -eq "$required_minor" ] && [ "$patch" -ge "$required_patch" ]
      }
    }
  }
}

while IFS='|' read -r tool label minimum; do
  found=missing
  version=
  if command -v "$tool" >/dev/null 2>&1; then
    found=unavailable
    if output=$("$tool" --version 2>/dev/null); then
      # Standard version banners; discard vendor/build text and later lines.
      set -- $output
      case "$tool" in
        node) version=${1-}; version=${version#v} ;;
        git|gh) version=${3-} ;;
        make) if [ "${1-} ${2-}" = 'GNU Make' ]; then version=${3-}; fi ;;
      esac
      found=${version:-unknown}
    fi
  fi
  if ! at_least "$version" "$minimum"; then
    printf '%s: found %s; required >= %s. Run make setup after installing a supported version.\n' "$label" "$found" "$minimum" >&2
    exit 2
  fi
  if [ "$tool" = gh ] && ! node --experimental-strip-types "${0%/*}/../src/github/github-auth-main.ts" >/dev/null 2>&1; then
    printf 'gh: found %s; required >= %s and authenticated access; run gh auth login or set GH_TOKEN, then retry make setup.\n' "$found" "$minimum" >&2
    exit 2
  fi
done <<'TOOLS'
node|Node.js|22.13
git|Git|2.36
make|GNU Make|3.81
gh|gh|2.45.0
TOOLS
