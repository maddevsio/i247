#!/usr/bin/env bash
set -euo pipefail

# The release packer replaces these pins before publishing the asset.
read -r version sha digest <<< '@I247_RELEASE_PINS@'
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
node --input-type=module - "$scratch" "$version" "$sha" "$digest" <<'JS'
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , scratch, version, sha, digest] = process.argv;
const load = name => import(pathToFileURL(join(scratch, 'package/dist/runtime', name + '.js')));
const { runtimeRoot } = await load('verified-runtime');
const { updatePackage } = await load('package-runtime');
const root = runtimeRoot();
updatePackage(root, undefined, { version, sha, digest, artifact: join(scratch, 'i247.tgz') }, console.log);
console.log(`Launcher: ${resolve(root, 'bin/i247')}`);
JS
