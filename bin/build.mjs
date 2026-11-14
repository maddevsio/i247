import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, sourceStamp, currentBuild } from './launcher-state.mjs';

export function build(root) {
  const lock = join(root, '.state/build.lock');
  mkdirSync(join(root, '.state'), { recursive: true });
  mkdirSync(lock); // Competing/crashed builders refuse; no stale output is executed.
  const stage = join(root, '.i247-build-output');
  try {
    const before = sourceStamp(root);
    if (currentBuild(root, before)) return;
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

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) build(process.cwd());
