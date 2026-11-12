import { VerbRefusal } from './verb-refusal.js';

/** State is an enumeration; omitted requests retain dependency-derived admission. */
export function taskState(value: string | boolean | undefined): 'auto' | 'backlog' {
  if (value === undefined) return 'auto';
  if (value !== 'auto' && value !== 'backlog') throw new VerbRefusal('STATE must be auto or backlog');
  return value;
}

/** Shared assignment and status gate; native labels never prove execution. */
export function admissionRefusal(labels: string[]): string | null {
  if (labels.includes('backlog')) return 'backlog blocks assignment; only root may leave backlog with task-edit STATE=auto';
  if (labels.includes('waiting')) return 'waiting blocks assignment; coordinator may run task-ready after dependencies close';
  if (!labels.includes('ready')) return 'ready label required; coordinator may run task-ready after checking dependencies';
  return null;
}
