import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { publishedNotes } from '../../../tools/release/notes.ts';
import { verifyInstaller, verifyPublishedUpdate } from './release-installer.mjs';
import { verifyPackagedStartup } from './startup-smoke.mjs';

const root = process.cwd();
const temp = mkdtempSync(join(tmpdir(), 'i247-package-'));
let retained = false;
function execute(command, args, cwd = root, env = {}) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, npm_config_offline: 'true', ...env }, shell: false });
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr}`);
  return result.stdout;
}
try {
  const launcher = resolve('bin/i247');
  const { sha: source, version, origin } = JSON.parse(execute(launcher, ['version', '--format', 'json']));
  if (origin !== 'source' || version !== JSON.parse(readFileSync('package.json', 'utf8')).version) throw new Error('Checkout version metadata differs');
  if (execute(launcher, ['--version']) !== source + '\n') throw new Error('Checkout SHA-only output differs');
  const assets = join(temp, 'assets');
  execute(process.execPath, ['tools/release/pack.ts', root, assets, source, version], root, { npm_config_offline: 'false' });
  const archive = join(assets, 'i247.tgz');
  const prefix = join(temp, 'prefix');
  mkdirSync(prefix);
  // npm install of a tarball resolves dependencies through registry metadata, even if npm ci has cached their tarballs.
  const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const pinned = Object.entries(packages).filter(([path, entry]) => path.startsWith('node_modules/') && !entry.dev)
    .map(([path, entry]) => `${path.split('node_modules/').at(-1)}@${entry.version}`);
  execute('npm', ['cache', 'add', ...pinned], temp, { npm_config_offline: 'false' });
  execute('npm', ['install', '--offline', '--ignore-scripts', '--omit=dev', '--prefix', prefix, archive], temp);
  const binary = join(prefix, 'node_modules/.bin/i247');
  if (!execute(binary, ['--help'], temp).includes('i247')) throw new Error('Package help missing');
  const installed = JSON.parse(execute(binary, ['version', '--format', 'json'], temp));
  if (installed.sha !== source || installed.version !== version || installed.origin !== 'release') throw new Error('Release package version metadata differs');
  if (execute(binary, ['version'], temp) !== `i247 ${version} (release, ${source})\n`) throw new Error('Release package version text differs');
  if (execute(binary, ['--version'], temp) !== source + '\n') throw new Error('Package SHA-only output differs');
  if (!execute(binary, ['config', 'reference', '--format', 'text'], temp)) throw new Error('Package read returned no output');
  const target = join(temp, 'target');
  const fakeBin = join(temp, 'fake-bin');
  mkdirSync(target);
  mkdirSync(fakeBin);
  writeFileSync(join(target, 'README.md'), '# Target\n');
  writeFileSync(join(fakeBin, 'gh'), `#!/bin/sh
case "$1 $2" in
  "repo view") echo '{"nameWithOwner":"outside/target","defaultBranchRef":{"name":"main"},"primaryLanguage":null}' ;;
  "api user") echo publisher ;;
  *) echo '{"workflows":[]}' ;;
esac
`, { mode: 0o755 });
  process.env.PATH = `${fakeBin}:${process.env.PATH}`;
  execute('git', ['init', '-q'], target);
  for (const flag of ['help', '--help']) {
    const help = execute(binary, [flag], target).split('\n');
    if (!help[1].includes('Run i247 hello')) throw new Error('Installed help did not lead with hello');
  }
  const hello = JSON.parse(execute(binary, ['hello', '--format', 'json'], target));
  if (hello.route !== 'setup' || !hello.next.includes('i247 setup')) throw new Error('Installed hello did not offer setup');
  if (!execute(binary, ['setup', '--config', hello.config], target).includes('i247 init --draft')) throw new Error('Installed setup did not offer a draft');
  for (const verb of ['setup', 'startup']) {
    JSON.parse(execute(binary, [verb, '--schema'], target));
    if (!execute(binary, [verb, '--help'], target).startsWith(`i247 ${verb}`)) throw new Error(`Missing help for ${verb}`);
  }
  verifyPackagedStartup(execute, binary, target, fakeBin);
  if (!execute(binary, ['init', '--draft'], target).includes('outside/target')) throw new Error('Installed init draft did not resolve the target');
  execute(binary, ['init', '--defaults'], target);
  const nested = join(target, 'nested'); mkdirSync(nested);
  if (!execute(binary, ['config', 'check'], nested).includes(join(target, 'i247.yaml'))) throw new Error('Installed target config discovery failed');
  const runtime = join(temp, 'runtime');
  const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
  execute(binary, ['update', '--runtime', runtime, '--artifact', archive, '--sha', source, '--digest', digest, '--config', resolve('i247.bootstrap.yaml')], temp);
  if (JSON.parse(execute(join(runtime, 'bin/i247'), ['version', '--format', 'json'], temp)).sha !== source) throw new Error('Activated launcher did not report the package SHA');
  if (!execute(join(runtime, 'bin/i247'), ['config', 'check'], nested).includes(join(target, 'i247.yaml'))) throw new Error('Runtime target config discovery failed');
  execute(binary, ['update', '--runtime', runtime, '--artifact', archive, '--sha', source, '--digest', digest, '--config', join(target, 'i247.yaml')], target);
  if (!execute(join(runtime, 'bin/i247'), ['config', 'check'], nested).includes(join(target, 'i247.yaml'))) throw new Error('Runtime repair did not preserve target config');
  verifyInstaller(execute, temp, assets, version, source);
  const config = join(target, 'i247.yaml');
  const notes = publishedNotes(`Source SHA: ${source}\nIntegration SHA: ${source}\n`, source);
  verifyPublishedUpdate(execute, binary, temp, assets, version, source, config, notes);
  if (process.env.GITHUB_ENV) {
    const adapter = join(temp, 'i247-conformance');
    writeFileSync(adapter, `#!/bin/sh\nset -eu\nroot=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)\nexec "$I247_CONFORMANCE_NODE" "$root/prefix/node_modules/i247/bin/i247.mjs" "$@"\n`, { mode: 0o755 });
    appendFileSync(process.env.GITHUB_ENV, `I247_PACKAGE_TEMP=${temp}\nI247_CONFORMANCE_BINARY=${adapter}\n`);
    retained = true; // The following CI matrix owns this job-scoped package.
  }
  console.log('Packed offline installation: version, hello, draft, config check, pinned update and both installer URLs passed.');
} finally {
  if (!retained) rmSync(temp, { recursive: true, force: true });
}
