import { mergeResultTitle } from './merge-result.js';
import { z } from 'zod';
import { workflowAbsent } from './bootstrap-workflow.js';
import { ciCollection } from './collection.js';
import { ciRunsSchema, ciResult, runSchema } from './evidence.js';
import { inspectRun, type RunObservation } from './run-observation.js';

export function discoverRun(context: RunObservation) {
  const { root, source, testedSha, evidence, input } = context;
  const finish = (status: Parameters<typeof ciResult>[1], reason: string) => ciResult(evidence, status, reason);
  const inspect = (runId: string) => inspectRun(context, runId);
  let runs: ReturnType<typeof workflowRuns>;
  try {
    runs = workflowRuns(root, source.workflow, input.mode === 'merge-result' ? [evidence.base_sha!, input.sha] : [testedSha]);
  } catch (error) {
    return workflowListingFailure(error, evidence);
  }
  if (!runs) return finish('unavailable', 'incomplete_runs');
  const candidates = runs.filter(run => ['push', 'workflow_dispatch'].includes(run.event)).filter(run => input.mode !== 'merge-result' || [true, false].some(short => run.display_title === mergeResultTitle(input.pr, testedSha, input.sha, evidence.base_sha!, short))).sort((a, b) => b.id - a.id);
  if (candidates.length === 0) return finish('no-run', 'no_matching_run');
  // A separate cancellation/pending run does not invalidate verified green at this SHA.
  const successful = candidates.filter(run => run.status === 'completed' && run.conclusion === 'success');
  let prior: ReturnType<typeof finish> | undefined;
  for (const candidate of [...successful, ...candidates.filter(run => !successful.includes(run))]) {
    const result = inspect(String(candidate.id));
    if (result.status === 'stale' && result.reason === 'merge_result_identity_mismatch') continue;
    if (result.status === 'success') return result;
    if (!prior || result.status === 'pending') prior = result;
  }
  if (!prior) return finish('no-run', 'no_matching_run');
  const selected = prior;
  if (selected.status === 'pending' && candidates.some(run => run.conclusion === 'cancelled' && run.id < selected.run!.id && run.head_branch === selected.run!.head_branch)) return { ...selected, reason: 'superseded_by_newer_run', superseding_run: selected.run! };
  return selected;
}

function workflowListingFailure(error: unknown, evidence: RunObservation['evidence']) {
  const workflowEvidence = { ...evidence, base_ref: evidence.base_ref ?? evidence.pr_base_ref };
  if (workflowAbsent(error, workflowEvidence)) return ciResult(workflowEvidence, 'unavailable', 'bootstrap_workflow_absent');
  throw error;
}

function workflowRuns(root: string, workflow: string, revisions: string[]) {
  const found = new Map<number, z.infer<typeof runSchema>>();
  for (const revision of new Set(revisions)) {
    const runs = ciCollection(`${root}/actions/workflows/${workflow}/runs?head_sha=${revision}&per_page=100`, 'workflow_runs', ciRunsSchema);
    if (!runs) return null;
    for (const run of runs) found.set(run.id, run);
  }
  return [...found.values()];
}
