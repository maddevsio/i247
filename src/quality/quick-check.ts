import { spawnSync } from 'node:child_process';

/** Static gates always run; related tests use the merge base and include uncommitted changes. */
export function quickCheck(execute = (command: string, args: string[]) => spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })) {
  const base = execute('git', ['merge-base', 'HEAD', 'origin/main']);
  if (base.status !== 0) return false;
  const changes = execute('git', ['diff', '--name-only', '-z', base.stdout.trim()]);
  const untracked = execute('git', ['ls-files', '--others', '--exclude-standard', '-z']);
  if (changes.status !== 0 || untracked.status !== 0) return false;
  const files = [...new Set((changes.stdout + untracked.stdout).split('\0').filter(Boolean))];
  const commands = ['organisation', 'adr', 'typecheck', 'lint', 'duplicates', 'deadcode', 'healthgate'].map(name => ['run', name]);
  if (files.length) commands.push(['run', 'build'], ['exec', '--', 'vitest', 'related', '--run', '--coverage=false', '--passWithNoTests', ...files]);
  for (const args of commands) {
    const result = execute('npm', args);
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    if (result.status !== 0) return false;
  }
  return true;
}
