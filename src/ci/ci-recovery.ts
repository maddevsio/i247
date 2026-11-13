import { z } from 'zod';
import { ciApi } from './ci-api.js';
import { ciResult, runSchema, sha, type CiEvidence, type CiInput } from './ci-evidence.js';

/** Observe live ancestry on the GitHub boundary, never the worker's cached main. */
export function headFreshness(root: string, input: CiInput, evidence: CiEvidence) {
  const pull = z.object({ head: z.object({ sha }), base: z.object({ ref: z.string() }), mergeable: z.boolean().nullable() }).parse(ciApi(`${root}/pulls/${input.pr}`));
  if (pull.head.sha !== input.sha) return 'pr_identity_changed';
  if (pull.mergeable === false) return 'pr_conflicts';
  if (evidence.strategy !== 'head-contains-base') return null;
  const comparison = z.object({ behind_by: z.number().int().nonnegative() }).parse(ciApi(`${root}/compare/${encodeURIComponent(pull.base.ref)}...${input.sha}`));
  return comparison.behind_by > 0 ? 'head_behind_main' : null;
}

/** GitHub does not expose who cancelled a run; only newer-run evidence proves supersession. */
export function cancelledRecovery(root: string, evidence: CiEvidence) {
  const run = evidence.run!;
  const list = z.object({ total_count: z.number().int().nonnegative(), workflow_runs: z.array(runSchema) })
    .parse(ciApi(`${root}/actions/workflows/${evidence.workflow}/runs?branch=${encodeURIComponent(run.head_branch)}&per_page=100`));
  if (list.total_count !== list.workflow_runs.length) return ciResult(evidence, 'unavailable', 'incomplete_runs');
  const newer = list.workflow_runs.filter(candidate => candidate.id > run.id && candidate.head_branch === run.head_branch
    && candidate.path === run.path && ['push', 'workflow_dispatch'].includes(candidate.event)).sort((a, b) => b.id - a.id)[0];
  return newer ? { ...ciResult(evidence, 'stale', 'superseded_by_newer_run'), superseding_run: newer }
    : ciResult(evidence, 'cancelled', 'cancellation_cause_unknown');
}
