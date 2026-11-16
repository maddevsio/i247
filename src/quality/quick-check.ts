import { checkDocumentation } from '../ci/ci-documentation.js';
import { computeCiPlan, selectedPhase } from '../ci/ci-plan.js';
import { spawnSync } from 'node:child_process';

/** Shared conservative phase plan; local code checks retain related tests without coverage. */
export function quickCheck(execute = (command: string, args: string[]) => spawnSync(command, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }), env = process.env) {
  const plan = computeCiPlan(env, true, execute);
  process.stdout.write(`CI plan: ${plan.reason}\n`);
  const files = plan.files;
  if (plan.selective) checkDocumentation(files);
  const commands = ['organisation', 'adr', 'typecheck', 'lint', 'duplicates', 'deadcode', 'healthgate'].filter(name => selectedPhase(plan, name)).map(name => ['run', name]);
  if (!plan.selective) commands.push(['run', 'build'], files.length
    ? ['exec', '--', 'vitest', 'related', '--run', '--coverage=false', '--passWithNoTests', ...files, 'tests/quality/quick-check.npm-cache.test.ts']
    : ['exec', '--', 'vitest', 'run', '--coverage=false']);
  for (const args of commands) {
    const result = execute('npm', args);
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    if (result.status !== 0) return false;
  }
  return true;
}
