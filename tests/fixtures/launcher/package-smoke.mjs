import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = process.cwd();
const temp = mkdtempSync(join(tmpdir(), 'i247-package-'));
let retained = false;
function execute(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, npm_config_offline: 'true' } });
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr}`);
  return result.stdout;
}
try {
  const source = execute(resolve('bin/i247'), ['--version']).trim();
  const packed = JSON.parse(execute('npm', ['pack', '--json', '--pack-destination', temp]));
  const archive = join(temp, packed[0].filename);
  const entries = execute('tar', ['-tzf', archive], temp).split('\n');
  if (entries.includes('package/i247.yaml') || !entries.includes('package/i247.bootstrap.yaml')) throw new Error('Package config assets incorrect');
  if (entries.some(entry => entry.startsWith('package/tests/'))) throw new Error('Client package contains the project test tree');
  const prefix = join(temp, 'prefix');
  mkdirSync(prefix);
  execute('npm', ['install', '--offline', '--ignore-scripts', '--omit=dev', '--prefix', prefix, archive], temp);
  const binary = join(prefix, 'node_modules/.bin/i247');
  if (!execute(binary, ['--help'], temp).includes('i247')) throw new Error('Package help missing');
  if (execute(binary, ['--version'], temp).trim() !== source) throw new Error('Package source SHA differs from build checkout');
  if (!execute(binary, ['config', 'reference', '--format', 'text'], temp)) throw new Error('Package read returned no output');
  const target = join(temp, 'target');
  const fakeBin = join(temp, 'fake-bin');
  mkdirSync(target);
  mkdirSync(fakeBin);
  execute('git', ['init', '--quiet'], target);
  writeFileSync(join(target, '.gitignore'), '/.i247/\n');
  writeFileSync(join(target, 'README.md'), '# Target\n');
  writeFileSync(join(fakeBin, 'gh'), `#!/bin/sh
case "$1 $2" in
  "repo view") echo '{"nameWithOwner":"outside/target","defaultBranchRef":{"name":"main"},"primaryLanguage":null}' ;;
  "api user") echo publisher ;;
  *) echo '{"workflows":[]}' ;;
esac
`, { mode: 0o755 });
  process.env.T3CODE_HOME = join(temp, 't3');
  process.env.PATH = `${fakeBin}:${process.env.PATH}`;
  execute(binary, ['init', '--defaults', '--t3-project', 'consumer-project', '--t3-environment', 'consumer-environment'], target);
  const nested = join(target, 'nested'); mkdirSync(nested);
  if (!execute(binary, ['config', 'check'], nested).includes(join(target, 'i247.yaml'))) throw new Error('Installed target config discovery failed');
  const runtime = join(temp, 'runtime');
  const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
  const bootstrapRoot = join(temp, 'bootstrap');
  mkdirSync(bootstrapRoot);
  execute('git', ['init', '--quiet'], bootstrapRoot);
  writeFileSync(join(bootstrapRoot, '.gitignore'), '/.i247/\n');
  const bootstrap = join(bootstrapRoot, 'i247.yaml');
  copyFileSync(resolve('i247.bootstrap.yaml'), bootstrap);
  copyFileSync(resolve('README.md'), join(bootstrapRoot, 'README.md'));
  execute(binary, ['update', '--runtime', runtime, '--artifact', archive, '--sha', source, '--digest', digest, '--config', bootstrap], temp);
  if (execute(join(runtime, 'bin/i247'), ['--version'], temp).trim() !== source) throw new Error('Activated launcher did not report the package SHA');
  if (!execute(join(runtime, 'bin/i247'), ['config', 'check'], nested).includes(join(target, 'i247.yaml'))) throw new Error('Runtime target config discovery failed');
  execute(binary, ['update', '--runtime', runtime, '--artifact', archive, '--sha', source, '--digest', digest, '--config', join(target, 'i247.yaml')], target);
  if (!execute(join(runtime, 'bin/i247'), ['config', 'check'], nested).includes(join(target, 'i247.yaml'))) throw new Error('Runtime repair did not preserve target config');
  if (!existsSync(join(temp, 't3/workflows/i247-management.43.ts'))) throw new Error('Package update did not mount the management workflow');
  if (process.env.GITHUB_ENV) {
    const adapter = join(temp, 'i247-conformance');
    writeFileSync(adapter, `#!/bin/sh\nset -eu\nroot=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)\nexec "$I247_CONFORMANCE_NODE" "$root/prefix/node_modules/i247/bin/i247.mjs" "$@"\n`, { mode: 0o755 });
    appendFileSync(process.env.GITHUB_ENV, `I247_PACKAGE_TEMP=${temp}\nI247_CONFORMANCE_BINARY=${adapter}\n`);
    retained = true; // The following CI matrix owns this job-scoped package.
  }
  console.log('Packed offline installation: exact source SHA, help and config reference passed.');
} finally {
  if (!retained) rmSync(temp, { recursive: true, force: true });
}
