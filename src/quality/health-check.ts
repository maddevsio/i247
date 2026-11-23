import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { enforceHealth, healthAssessment, healthText } from './health.ts';

const baselinePath = 'contracts/health-baseline.json';
function previousBaseline(): unknown {
  const base = execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' }).trim();
  const entry = execFileSync('git', ['ls-tree', base, '--', baselinePath], { encoding: 'utf8' });
  return entry.trim() ? JSON.parse(execFileSync('git', ['show', `${base}:${baselinePath}`], { encoding: 'utf8' })) : null;
}

export function runHealthCheck(check: boolean) {
  try {
    const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
    const directory = process.env.I247_HEALTH_DIRECTORY || 'dist/code-quality';
    const assessment = healthAssessment(read(join(directory, 'health/jscpd-dashboard.json')), read(join(directory, 'complexity/jscpd-complexity.json')), read(baselinePath),
      read(join(directory, 'health-duplicates/jscpd-report.json')));
    console.log(healthText(assessment));
    if (check) enforceHealth(assessment, previousBaseline());
  } catch (error) {
    console.error((error as Error).message.replaceAll(/\s+/g, ' '));
    process.exitCode = 1;
  }
}
