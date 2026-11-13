import type { CiEvidence, CiInput, CiJob, CiRun } from './ci-evidence.js';
import { ciResult } from './ci-evidence.js';

export function runIdentityRefusal(run: CiRun, runId: string, testedSha: string, workflow: string, input: CiInput) {
  if (String(run.id) !== runId || run.head_sha !== testedSha || run.path !== `.github/workflows/${workflow}`) return 'run_identity_mismatch';
  if (input.mode === 'head' && run.event === 'pull_request') return 'pr_merge_is_not_exact_head';
  if (input.mode === 'head' && !['push', 'workflow_dispatch'].includes(run.event)) return 'unsupported_head_event';
  if (input.mode === 'pr-merge' && run.event !== 'pull_request') return 'not_pr_merge_run';
  return null;
}

export function requiredJobResult(evidence: CiEvidence, run: CiRun, collection: CiJob[], required: string[]) {
  const finish = (status: Parameters<typeof ciResult>[1], reason: string) => ciResult(evidence, status, reason);
  const jobs = collection.filter(job => required.includes(job.name));
  if (!required.every(name => jobs.some(job => job.name === name))) return run.status === 'completed'
    ? finish('unavailable', 'missing_required_jobs') : finish('pending', 'not_terminal');
  if (jobs.some(job => job.status !== 'completed')) return finish('pending', 'not_terminal');
  if (jobs.some(job => job.conclusion === 'timed_out')) return finish('failure', 'timed_out');
  if (jobs.some(job => job.conclusion === 'cancelled')) return finish('cancelled', 'cancelled');
  if (jobs.some(job => job.conclusion !== 'success' || job.completed_at === null)) return finish('failure', 'unsuccessful_conclusion');
  return finish('success', 'all_jobs_succeeded');
 }
