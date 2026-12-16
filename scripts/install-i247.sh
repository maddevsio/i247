#!/usr/bin/env bash
set -euo pipefail

# The release packer replaces these pins before publishing the asset.
read -r version sha digest <<< '@I247_RELEASE_PINS@'
runtime=''
config=''
format=manual
case ${1-} in
    --protocol)
        if [[ $# != 6 || $2 != 1 ]]; then
            echo 'Unsupported i247 installer protocol; expected v1 arguments' >&2
            exit 2
        fi
        format=json
        runtime=$3
        config=$4
        if [[ $runtime != /* || $config != /* || $5 != "$version" || $6 != "$sha" ]]; then
            echo 'i247 installer target or absolute paths do not match protocol v1' >&2
            exit 2
        fi
        ;;
    --config)
        if [[ $# != 2 ]]; then
            echo 'Usage: install-i247.sh [--config PATH]' >&2
            exit 2
        fi
        config=$2
        ;;
    '')
        ;;
    *)
        echo 'Usage: install-i247.sh [--config PATH]' >&2
        exit 2
        ;;
esac

release="https://github.com/maddevsio/i247/releases/download/v${version}"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

for asset in release.json i247.tgz.sha256 i247.tgz; do
    curl --disable --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
        --max-time 120 --output "$scratch/$asset" "$release/$asset"
done

node --input-type=module - "$scratch" "$version" "$sha" "$digest" <<'JS'
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [, , root, version, sha, digest] = process.argv;
const archive = 'i247.tgz';
const metadata = JSON.parse(readFileSync(join(root, 'release.json'), 'utf8'));
if (metadata.version !== version || metadata.sha !== sha || metadata.sha256 !== digest || metadata.artifact !== archive
    || readFileSync(join(root, archive + '.sha256'), 'utf8') !== `${digest}  ${archive}\n`
    || createHash('sha256').update(readFileSync(join(root, archive))).digest('hex') !== digest) {
    throw new Error('i247 release assets do not match the installer pins');
}
JS

tar -xzf "$scratch/i247.tgz" -C "$scratch"
node "$scratch/package/dist/runtime/package-install-main.js" "$scratch/i247.tgz" "$sha" "$digest" "$version" "$runtime" "$config" "$format"
