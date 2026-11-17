import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { enforceHealth, healthAssessment, healthText } from './health.ts';
import { classifyDuplicates } from './duplicate-policy.ts';

const baselinePath = 'contracts/health-baseline.json';
function previousBaseline() {
  const base = execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' }).trim();
  const entry = execFileSync('git', ['ls-tree', base, '--', baselinePath], { encoding: 'utf8' });
  return entry.trim() ? JSON.parse(execFileSync('git', ['show', `${base}:${baselinePath}`], { encoding: 'utf8' })) : null;
}

export function runHealthCheck(check: boolean) {
  try {
    const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
    const assessment = healthAssessment(read('dist/code-quality/health/jscpd-dashboard.json'), read('dist/code-quality/complexity/jscpd-complexity.json'), read(baselinePath),
      classifyDuplicates(read('dist/code-quality/health-duplicates/jscpd-report.json')));
    console.log(healthText(assessment));
    if (check) enforceHealth(assessment, previousBaseline());
  } catch (error) {
    console.error((error as Error).message.replaceAll(/\s+/g, ' '));
    process.exitCode = 1;
  }
}
