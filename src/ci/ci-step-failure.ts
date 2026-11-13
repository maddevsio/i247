import { githubSpawn } from '../github/github-process.js';
import type { ciSnapshot } from './ci.js';
import { boundedDiagnostic } from '../quality/check-execution.js';

/** Native job steps are visible before the workflow finishes; logs become available after the job. */
export function failedCiStep(evidence: ReturnType<typeof ciSnapshot>) {
  for (const job of evidence.jobs) {
    const step = job.steps?.find(step => step.conclusion === 'failure');
    if (step) return { job, step };
  }
  return null;
}

export function failedStepTail(evidence: ReturnType<typeof ciSnapshot>): string | null {
  const failed = failedCiStep(evidence);
  if (!failed || failed.job.status !== 'completed') return null;
  const result = githubSpawn('gh', ['run', 'view', String(evidence.run!.id), '--repo', evidence.repository!, '--job', String(failed.job.id), '--log-failed'],
    { encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error || result.status !== 0) return null;
  const lines = result.stdout.split('\n').filter(line => line.includes(`\t${failed.step.name}\t`));
  return boundedDiagnostic(lines.join('\n'));
}

export function reportCiFailure(snapshot: ReturnType<typeof ciSnapshot>, progress: (message: string) => void, reported: Set<string>) {
  const failed = failedCiStep(snapshot);
  if (!failed) return;
  if (!reported.has(failed.step.name)) {
    progress(`CI failing step: ${failed.step.name}\n`);
    reported.add(failed.step.name);
  }
  if (failed.job.status === 'completed' && !reported.has(String(failed.job.id))) {
    progress(`${failedStepTail(snapshot) ?? 'Failing step log unavailable'}\n`);
    reported.add(String(failed.job.id));
  }
}
