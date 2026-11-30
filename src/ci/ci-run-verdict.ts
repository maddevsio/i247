import { mergeResultTitle } from './ci-merge-result.js';
import type { CiEvidence, CiInput, CiJob, CiRun } from './ci-evidence.js';
import { repositoryAlias } from '../github/repository-alias.js';
import { ciResult } from './ci-evidence.js';

export function runIdentityRefusal(run: CiRun, runId: string, testedSha: string, workflow: string, input: CiInput, base: string | null = null) {
  if (String(run.id) !== runId || !(input.mode === 'merge-result' ? [input.sha, base].includes(run.head_sha) : run.head_sha === testedSha) || run.path !== `.github/workflows/${workflow}`) return 'run_identity_mismatch';
  if (input.mode === 'merge-result' && !matchesMergeRun(run, input, testedSha, base)) return 'merge_result_identity_mismatch';
  if (input.mode === 'head' && run.event === 'pull_request') return 'pr_merge_is_not_exact_head';
  if (input.mode === 'head' && !['push', 'workflow_dispatch'].includes(run.event)) return 'unsupported_head_event';
  if (input.mode === 'pr-merge' && run.event !== 'pull_request') return 'not_pr_merge_run';
  return null;
}

export function requiredJobResult(evidence: CiEvidence, run: CiRun, collection: CiJob[], required: string[]) {
  const finish = (status: Parameters<typeof ciResult>[1], reason: string) => ciResult(evidence, status, reason);
  if (run.status === 'completed' && run.conclusion === 'startup_failure') return finish('failure', 'startup_failure');
  const jobs = collection.filter(job => required.includes(job.name));
  if (!required.every(name => jobs.some(job => job.name === name))) return run.status === 'completed'
    ? finish('unavailable', 'missing_required_jobs') : finish('pending', 'not_terminal');
  if (jobs.some(job => job.status !== 'completed')) return finish('pending', 'not_terminal');
  if (jobs.some(job => job.conclusion === 'timed_out')) return finish('failure', 'timed_out');
  if (jobs.some(job => job.conclusion === 'cancelled')) return finish('cancelled', 'cancelled');
  if (jobs.some(job => job.conclusion !== 'success' || job.completed_at === null)) return finish('failure', 'unsuccessful_conclusion');
  if (factoryMergePlanRequired(evidence) && !jobs.some(job => job.name === 'check' && mergePlanStepsPassed(job.steps ?? []))) return finish('unavailable', 'incompatible_check_plan');
  return finish('success', 'all_jobs_succeeded');
 }

function factoryMergePlanRequired(evidence: CiEvidence) {
  return evidence.identity === 'merge-result' && evidence.workflow === 'check.yml'
    && repositoryAlias(String(evidence.repository)).toLowerCase() === 'maddevsio/i247';
}

/** The factory summary verifies the plan before Actions can certify the job. */
function mergePlanStepsPassed(steps: NonNullable<CiJob['steps']>) {
  return ['Plan required checks', 'Check repository structure', 'Generated check summary'].every(name => {
    const matches = steps.filter(step => step.name === name);
    return matches.length === 1 && matches[0].status === 'completed' && matches[0].conclusion === 'success';
  });
}

function matchesMergeRun(run: CiRun, input: CiInput, tested: string, base: string | null) {
  return base !== null && run.event === 'workflow_dispatch' && [true, false].some(short => run.display_title === mergeResultTitle(input.pr, tested, input.sha, base, short));
}

/** The native step name exposes the full dispatch inputs, independent of title prefixes. */
export function mergeInputRefusal(run: CiRun, jobs: CiJob[], input: CiInput, tested: string, base: string) {
  if (run.display_title === mergeResultTitle(input.pr, tested, input.sha, base, false)) return null;
  const name = `Verify candidate identity · ${mergeResultTitle(input.pr, tested, input.sha, base, false)}`;
  if (jobs.some(job => job.steps?.some(step => step.name === name))) return null;
  if (!jobs.some(job => job.steps?.some(step => step.name.startsWith('Verify candidate identity · ')))) {
    if (run.status !== 'completed') return 'merge_result_inputs_pending';
    if (['cancelled', 'skipped', 'neutral', 'timed_out', 'action_required', 'stale', 'startup_failure'].includes(run.conclusion ?? '')) return 'merge_result_inputs_interrupted';
  }
  return 'merge_result_identity_mismatch';
}
