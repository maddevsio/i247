import { z } from 'zod';
import { ciCollection } from './collection.js';
import { ciApi } from './api.js';
import { ciRunsSchema, ciResult, sha, type CiEvidence, type CiInput, type CiRun } from './evidence.js';

const freshnessPullSchema = z.object({ head: z.object({ sha }), base: z.object({ ref: z.string() }), mergeable: z.boolean().nullable() });
const ancestryComparisonSchema = z.object({ behind_by: z.int().nonnegative() });

/** Observe live ancestry on the GitHub boundary, never the worker's cached main. */
export function headFreshness(root: string, input: CiInput, evidence: CiEvidence) {
  const pull = freshnessPullSchema.parse(ciApi(`${root}/pulls/${input.pr}`));
  if (pull.head.sha !== input.sha) return 'pr_identity_changed';
  if (pull.mergeable === false) {
    evidence.base_ref = pull.base.ref;
    return 'pr_conflicts';
  }
  if (evidence.strategy !== 'head-contains-base') return null;
  const comparison = ancestryComparisonSchema.parse(ciApi(`${root}/compare/${encodeURIComponent(pull.base.ref)}...${input.sha}`));
  return comparison.behind_by > 0 ? 'head_behind_main' : null;
}

/** GitHub does not expose who cancelled a run; only newer-run evidence proves supersession. */
export function cancelledRecovery(root: string, evidence: CiEvidence) {
  const run = evidence.run!;
  const supersedes = (candidate: CiRun) => candidate.id > run.id && candidate.head_branch === run.head_branch
    && candidate.path === run.path && ['push', 'workflow_dispatch'].includes(candidate.event);
  const runs = ciCollection(`${root}/actions/workflows/${evidence.workflow}/runs?branch=${encodeURIComponent(run.head_branch)}&created=${encodeURIComponent('>=' + run.created_at)}&per_page=100`, 'workflow_runs', ciRunsSchema, page => page.some(supersedes));
  if (!runs) return ciResult(evidence, 'unavailable', 'incomplete_runs');
  const newer = runs.filter(supersedes).sort((a, b) => b.id - a.id)[0];
  return newer ? { ...ciResult(evidence, 'stale', 'superseded_by_newer_run'), superseding_run: newer }
    : ciResult(evidence, 'cancelled', 'cancellation_cause_unknown');
}
