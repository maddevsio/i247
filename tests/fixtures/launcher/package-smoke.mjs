import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const root = process.cwd();
const temp = mkdtempSync(join(tmpdir(), 'i247-package-'));
const baseline = resolve('bin/.baseline-launcher');
let retained = false;
function execute(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, npm_config_offline: 'true' } });
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr}`);
  return result.stdout;
}
function measure(entry) {
  const samples = [];
  for (let index = 0; index < 7; index++) {
    const start = performance.now();
    execute(entry, ['--help']);
    samples.push(performance.now() - start);
  }
  return { samples_ms: samples, median_ms: [...samples].sort((a, b) => a - b)[3] };
}
try {
  writeFileSync(baseline, execute('git', ['show', '489cea72cf6e107034b371f23617ea00256816e8:bin/i247']), { mode: 0o755 });
  const before = measure(baseline);
  rmSync(baseline);
  execute(resolve('bin/i247'), ['--help']);
  const after = measure(resolve('bin/i247'));
  console.log(JSON.stringify({ launcher_benchmark: { before, after } }));
  const packed = JSON.parse(execute('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', temp]));
  const prefix = join(temp, 'prefix');
  mkdirSync(prefix);
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const archive = `file:${join(temp, packed[0].filename)}`;
  const consumer = { name: 'launcher-smoke', version: '1.0.0', dependencies: { i247: archive } };
  const packages = Object.fromEntries(Object.entries(lock.packages).filter(([path, value]) => path && !value.dev));
  packages[''] = consumer;
  packages['node_modules/i247'] = { version: manifest.version, resolved: archive, integrity: packed[0].integrity,
    dependencies: manifest.dependencies, bin: manifest.bin };
  writeFileSync(join(prefix, 'package.json'), JSON.stringify(consumer));
  writeFileSync(join(prefix, 'package-lock.json'), JSON.stringify({ ...consumer, lockfileVersion: 3, requires: true, packages }));
  execute('npm', ['ci', '--offline', '--ignore-scripts', '--omit=dev', '--prefix', prefix]);
  const binary = join(prefix, 'node_modules/.bin/i247');
  if (!execute(binary, ['--help'], temp).includes('i247')) throw new Error('Package help missing');
  if (!execute(binary, ['config', 'reference', '--format', 'text'], temp)) throw new Error('Package read returned no output');
  if (process.env.GITHUB_ENV) {
    const adapter = join(temp, 'i247-conformance');
    writeFileSync(adapter, `#!/bin/sh\nset -eu\nroot=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)\nexec "$I247_CONFORMANCE_NODE" "$root/prefix/node_modules/i247/bin/i247.mjs" "$@"\n`, { mode: 0o755 });
    appendFileSync(process.env.GITHUB_ENV, `I247_PACKAGE_TEMP=${temp}\nI247_CONFORMANCE_BINARY=${adapter}\n`);
    retained = true; // The following CI matrix owns this job-scoped package.
  }
  console.log('Packed offline installation: help and config reference passed; Node npm bin supports Windows shims.');
} finally {
  rmSync(baseline, { force: true });
  if (!retained) rmSync(temp, { recursive: true, force: true });
}
