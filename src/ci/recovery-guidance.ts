import type { ciSnapshot } from './ci.js';

export function recoveryNext(evidence: ReturnType<typeof ciSnapshot>) {
  if (evidence.reason === 'superseded_by_newer_run') return { state: 'superseded', command: null, inspect: evidence.superseding_run ? `gh run view ${evidence.superseding_run.id} --repo '${evidence.repository}'` : null, next: 'Wait for the newer run; observe the live PR head before requesting CI' };
  if (evidence.reason === 'pr_conflicts') return { state: 'behind-main', command: `git fetch origin && git merge 'origin/${(evidence.base_ref ?? 'main').replaceAll("'", "'\\''")}'`, inspect: null, next: `Resolve the base integration, run make ${evidence.local_check ?? 'check'} locally, push, follow ci-status to dispatch once and wait for green exact-SHA CI, then publish task-impl and request a narrow independent re-check of conflict resolutions` };
  if (evidence.reason === 'pr_identity_changed') return { state: 'stale-head', command: null, inspect: null, next: 'Observe the live PR head; never dispatch this stale SHA' };
  return null;
}
