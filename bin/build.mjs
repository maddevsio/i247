import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, sourceStamp, currentBuild, requireCleanPrimary } from './launcher-state.mjs';

function acquireBuildLock(lock) {
  const deadline = Date.now() + 180000;
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  let waited = false;
  for (;;) {
    try {
      mkdirSync(lock);
      return waited;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for build lock ${lock}; inspect the holder before removing an abandoned lock and retrying`);
      if (!waited && process.env.I247_QUIET_PROGRESS !== '1') process.stderr.write(`build: waiting on ${lock} (up to 3 minutes)\n`);
      waited = true;
      Atomics.wait(sleeper, 0, 0, 100);
    }
  }
}

export function build(root) {
  const lock = join(root, '.state/build.lock');
  mkdirSync(join(root, '.state'), { recursive: true });
  acquireBuildLock(lock);
  const stage = join(root, '.i247-build-output');
  try {
    const before = sourceStamp(root);
    if (currentBuild(root, before)) return;
    requireCleanPrimary(root);
    rmSync(stage, { recursive: true, force: true });
    run(root, process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json', '--outDir', stage], { stdio: ['ignore', 2, 2] });
    const after = sourceStamp(root);
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Sources changed during build; retry');
    const dist = join(root, 'dist');
    mkdirSync(dist, { recursive: true });
    rmSync(join(dist, '.build-stamp.json'), { force: true });
    for (const file of readdirSync(dist).filter(file => !['code-quality', 'npm-cache-scenarios.json'].includes(file))) rmSync(join(dist, file), { recursive: true, force: true });
    for (const file of readdirSync(stage)) renameSync(join(stage, file), join(dist, file));
    writeFileSync(join(dist, '.build-stamp.json'), JSON.stringify(after));
  } finally {
    rmSync(stage, { recursive: true, force: true });
    rmSync(lock, { recursive: true });
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  if (process.argv[2] === '--package') {
    const stamp = sourceStamp(root);
    if (run(root, 'git', ['status', '--porcelain']).trim()) throw new Error('Package requires a clean source checkout');
    build(root);
    if (!currentBuild(root, stamp) || JSON.stringify(sourceStamp(root)) !== JSON.stringify(stamp)) throw new Error('Source revision changed during packaging');
    writeFileSync(join(root, 'dist/release.json'), JSON.stringify({ sha: stamp.sha }));
  } else build(root);
}
