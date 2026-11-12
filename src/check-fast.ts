import { repositoryDefaultBranch } from './repository-default.js';
import { spawnSync } from 'node:child_process';

/** Local feedback only: the exact-SHA CI run remains the full quality gate. */
export function runCheckFast(base: string): boolean {
  if (!base) base = `origin/${repositoryDefaultBranch()}`;
  console.log(`check-fast: git merge-base HEAD ${base}`);
  const revision = spawnSync('git', ['merge-base', 'HEAD', base], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  if (revision.status !== 0 || !revision.stdout.trim()) return false;
  const commands: [string, string[]][] = [
    ['npm', ['run', 'typecheck']],
    ['npm', ['run', 'lint']],
    [process.execPath, ['node_modules/vitest/vitest.mjs', 'run', `--changed=${revision.stdout.trim()}`, '--passWithNoTests', '--coverage.enabled=false']],
  ];
  for (const [command, args] of commands) {
    console.log(`check-fast: ${[command, ...args].join(' ')}`);
    if (spawnSync(command, args, { stdio: 'inherit' }).status !== 0) return false;
  }
  return true;
}
