import { fileURLToPath } from 'node:url';
import { commandPhase, withPhaseProgress } from '../cli/command-progress.ts';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { waitForLock } from './node-lock.ts';

export function installDependencies(mode: string, pid = process.pid): number {
  return withPhaseProgress('setup', () => install(mode, pid));
}

function install(mode: string, pid: number): number {
  mkdirSync('.state', { recursive: true });
  const { release, waited } = waitForLock('.state/dependencies.lock.d', pid);
  const holder = '.state/dependencies.holder';
  const marker = 'node_modules/.package-lock.json';
  try {
    if (existsSync(holder)) {
      console.error(`Dependency install holder ${readFileSync(holder, 'utf8').trim()} stopped; recovering stale install; retry make setup if installation fails.`);
    }
    if (existsSync(marker) && ['package.json', 'package-lock.json'].every(file => statSync(file).mtimeMs <= statSync(marker).mtimeMs)
      && (mode !== 'setup' || waited)) {
      rmSync(holder, { force: true });
      return 0;
    }
    writeFileSync(holder, String(process.pid));
    try {
      if (mode !== 'setup') console.error('Installing locked dependencies (missing or stale node_modules).');
      rmSync(marker, { force: true });
      commandPhase('npm install');
      const result = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', fileURLToPath(new URL('./progress-process-main.ts', import.meta.url)), 'npm', 'ci'], { stdio: [0, 2, 2] });
      if (result.status !== 0) {
        console.error(`Dependency install holder ${process.pid} failed; run make setup to retry.`);
        return 1;
      }
      appendFileSync(marker, '');
      const now = new Date();
      utimesSync(marker, now, now);
      return 0;
    } finally { rmSync(holder, { force: true }); }
  } finally { release(); }
}
