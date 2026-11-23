import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { commandPhase, withPhaseProgress } from '../platform/command-progress.ts';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { waitForLock } from '../platform/node-lock.ts';

const receipt = '.state/dependencies-installed.json';

function dependencyHash(): string {
  return createHash('sha256').update(readFileSync('package-lock.json')).digest('hex');
}

function currentDependencies(mode: string, waited: boolean, marker: string, hash: string): boolean {
  const proven = existsSync(receipt) && readFileSync(receipt, 'utf8') === JSON.stringify(hash);
  if (mode === 'setup') return waited && proven;
  return proven && ['package.json', 'package-lock.json'].every(file => statSync(file).mtimeMs <= statSync(marker).mtimeMs);
}

export function installDependencies(mode: string, pid = process.pid): number {
  return withPhaseProgress('setup', () => install(mode, pid));
}

function install(mode: string, pid: number): number {
  mkdirSync('.state', { recursive: true });
  const { release, waited } = waitForLock('.state/dependencies.lock.d', pid);
  const holder = '.state/dependencies.holder';
  const marker = 'node_modules/.package-lock.json';
  try {
    const hash = dependencyHash();
    if (existsSync(holder)) {
      console.error(`Dependency install holder ${readFileSync(holder, 'utf8').trim()} stopped; recovering stale install; retry make setup if installation fails.`);
    }
    if (existsSync(marker) && currentDependencies(mode, waited, marker, hash)) {
      rmSync(holder, { force: true });
      return 0;
    }
    writeFileSync(holder, String(process.pid));
    try {
      if (mode !== 'setup') console.error('Installing locked dependencies (missing or stale node_modules).');
      rmSync(marker, { force: true });
      rmSync(receipt, { force: true });
      commandPhase('npm install');
      const result = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', fileURLToPath(new URL('./progress-process-main.ts', import.meta.url)), 'npm', 'ci'], { stdio: ['inherit', process.stderr, 'inherit'] });
      if (result.status !== 0) {
        console.error(`Dependency install holder ${process.pid} failed; run make setup to retry.`);
        return 1;
      }
      if (dependencyHash() !== hash) {
        console.error('Dependency lock changed during npm ci; run make setup to retry.');
        rmSync(marker, { force: true });
        return 1;
      }
      appendFileSync(marker, '');
      writeFileSync(receipt, JSON.stringify(hash));
      return 0;
    } finally { rmSync(holder, { force: true }); }
  } finally { release(); }
}
