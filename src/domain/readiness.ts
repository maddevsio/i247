import type { EvidenceKind } from '../config.js';
import type { Task } from './types.js';

/** Pure projection also accepts legacy persisted records without mutating them. */
export function evidenceReadiness(task: Task, transition: { requires: EvidenceKind[] }): EvidenceKind[] {
  return transition.requires.filter(kind => !task.evidence.findLast(item => item.kind === kind
    && item.revision === task.revision && (item.workCycle ?? 1) === (task.workCycle ?? 1))?.passed);
}
