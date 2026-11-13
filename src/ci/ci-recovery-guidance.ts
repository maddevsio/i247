import type { ciSnapshot } from './ci.js';

export function recoveryNext(evidence: ReturnType<typeof ciSnapshot>) {
  if (evidence.reason === 'superseded_by_newer_run') return { state: 'superseded', command: null, inspect: evidence.superseding_run ? `gh run view ${evidence.superseding_run.id} --repo '${evidence.repository}'` : null, next: 'Wait for the newer run; observe the live PR head before requesting CI' };
  if (['head_behind_main', 'pr_conflicts'].includes(evidence.reason)) return { state: 'behind-main', command: 'git fetch origin && git merge origin/main', inspect: null, next: `Resolve the base integration, run make ${evidence.local_check ?? 'check'} locally, push and dispatch the new head` };
  if (evidence.reason === 'pr_identity_changed') return { state: 'stale-head', command: null, inspect: null, next: 'Observe the live PR head; never dispatch this stale SHA' };
  return null;
}
