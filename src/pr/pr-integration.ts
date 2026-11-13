import { z } from 'zod';

/** REST equivalents of GitHub mergeable/mergeStateStatus, from the existing PR read. */
export const integrationFields = {
  mergeable: z.boolean().nullable().optional(),
  mergeable_state: z.string().optional(),
};

/** Shared conservative projection; UNKNOWN is an observation, never permission to merge. */
export function prIntegration(pull: { mergeable?: boolean | null; mergeable_state?: string; base?: { ref?: string } }, behind: number | null, owner = 'Implementer', strategy = 'merge-result') {
  const base = pull.base?.ref ?? 'main';
  const conflict = pull.mergeable === false || pull.mergeable_state === 'dirty';
  const update = behind !== null && behind > 0 || pull.mergeable_state === 'behind';
  if (conflict || update && strategy === 'head-contains-base') return { criterion: conflict ? `⚠ conflicts with ${base}` : `behind ${base}`, owner,
    next: `merge origin/${base} and resolve conflicts; rerun CI, task-result` };
  if (pull.mergeable !== true || pull.mergeable_state === 'unknown') return { criterion: '❔ mergeability unknown', owner,
    next: 'Observe PR mergeability again before delivery' };
  return null;
}
