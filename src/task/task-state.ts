import { defaultPolicy, taskLabelEqual } from '../config/policy.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** State is an enumeration; omitted requests retain dependency-derived admission. */
export function taskState(value: string | boolean | undefined): 'auto' | 'backlog' {
  if (value === undefined) return 'auto';
  if (value !== 'auto' && value !== 'backlog') throw new VerbRefusal('STATE must be auto or backlog');
  return value;
}

/** Shared assignment and status gate; native labels never prove execution. */
export function admissionRefusal(labels: string[], policy = defaultPolicy): string | null {
  if (labels.some(name => taskLabelEqual(name, policy.taskBacklogLabel))) return 'backlog blocks assignment; only supervisor may leave backlog with task-edit STATE=auto';
  if (labels.some(name => taskLabelEqual(name, policy.taskWaitingLabel))) return 'waiting blocks assignment; coordinator may run task-ready after dependencies close';
  if (!labels.some(name => taskLabelEqual(name, policy.taskReadyLabel))) return 'ready label required; coordinator may run task-ready after checking dependencies';
  return null;
}

/** An in-progress label without local ownership warrants operator reconciliation. */
export function unknownOwnership(labels: string[], inProgress: string | undefined, active: boolean | undefined) {
  return !active && inProgress !== undefined && labels.some(name => taskLabelEqual(name, inProgress));
}

export const ownershipDiagnosis = 'GitHub marks this Issue in progress. The supervisor reconciles existing ownership before reassignment.';
