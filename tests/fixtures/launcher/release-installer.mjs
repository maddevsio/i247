import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const api = 'https://api.github.com/repos/maddevsio/i247';
const releases = 'https://github.com/maddevsio/i247/releases';

function installTransport(version) {
  return `#!/bin/sh
set -eu
output=
while [ "$#" -gt 1 ]; do
  if [ "$1" = --output ]; then output=$2; shift; fi
  shift
done
case "$1" in
  ${api}/releases\\?per_page=100\\&page=1) name=release-list.json ;;
  ${api}/git/ref/tags/v${version}) name=release-tag.json ;;
  ${releases}/latest/download/install-i247.sh) name=install-i247.sh ;;
  ${releases}/download/v${version}/install-i247.sh) name=install-i247.sh ;;
  ${releases}/download/v${version}/release.json) name=release.json ;;
  ${releases}/download/v${version}/i247.tgz.sha256) name=i247.tgz.sha256 ;;
  ${releases}/download/v${version}/i247.tgz) name=i247.tgz ;;
  *) echo "Unexpected release asset: $1" >&2; exit 1 ;;
esac
if [ -n "$output" ]; then cp "$I247_SMOKE_ASSETS/$name" "$output"; else cat "$I247_SMOKE_ASSETS/$name"; fi
`;
}

export function verifyInstaller(execute, temp, assets, version, sha) {
  const env = transportEnvironment(temp, assets, version);
  for (const route of ['latest/download', `download/v${version}`]) {
    const runtime = join(temp, route.replace('/', '-'));
    const runtimeEnv = { ...env, I247_RUNTIME: runtime };
    execute('bash', ['-e', '-o', 'pipefail', '-c', 'curl -fsSL "$1" | bash', 'bootstrap', `${releases}/${route}/install-i247.sh`], temp, runtimeEnv);
    if (JSON.parse(execute(join(runtime, 'bin/i247'), ['version', '--format', 'json'], temp, runtimeEnv)).sha !== sha) {
      throw new Error(`Installer from ${route} activated the wrong source SHA`);
    }
  }
}

function transportEnvironment(temp, assets, version) {
  const bin = join(temp, 'release-transport');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'curl'), installTransport(version), { mode: 0o755 });
  return { PATH: `${bin}:${process.env.PATH}`, I247_SMOKE_ASSETS: assets };
}

export function verifyPublishedUpdate(execute, binary, temp, assets, version, sha, config, body) {
  const env = transportEnvironment(temp, assets, version);
  const required = ['release.json', 'i247.tgz.sha256', 'i247.tgz', 'install-i247.sh'];
  const release = { tag_name: `v${version}`, draft: false, body, assets: required.map(name => ({ name })) };
  writeFileSync(join(assets, 'release-list.json'), JSON.stringify([release]));
  writeFileSync(join(assets, 'release-tag.json'), JSON.stringify({ object: { type: 'commit', sha } }));
  for (const selector of [version, sha]) {
    const runtime = join(temp, `update-${selector}`);
    execute(binary, ['update', '--runtime', runtime, '--config', config, '--release', selector], temp, env);
    if (JSON.parse(execute(join(runtime, 'bin/i247'), ['version', '--format', 'json'], temp, env)).sha !== sha) {
      throw new Error(`Release selector ${selector} activated the wrong source SHA`);
    }
  }
}
