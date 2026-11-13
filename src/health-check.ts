import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { enforceHealth, healthAssessment, healthText } from './health.ts';

const baselinePath = 'contracts/health-baseline.json';
function previousBaseline() {
  // Compare with the candidate's main ancestor: feature commits cannot lower main's floor.
  // Full CI history is required; missing refs/history must refuse rather than reset the floor.
  const base = execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' }).trim();
  const entry = execFileSync('git', ['ls-tree', base, '--', baselinePath], { encoding: 'utf8' });
  return entry.trim() ? JSON.parse(execFileSync('git', ['show', `${base}:${baselinePath}`], { encoding: 'utf8' })) : null;
}

export function runHealthCheck(check: boolean) {
  try {
    const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
    const assessment = healthAssessment(read('dist/code-quality/health/jscpd-health.json'),
      read('dist/code-quality/complexity/jscpd-complexity.json'), read(baselinePath));
    console.log(healthText(assessment));
    if (check) enforceHealth(assessment, previousBaseline());
  } catch (error) {
    console.error((error as Error).message.replaceAll(/\s+/g, ' '));
    process.exitCode = 1;
  }
}
