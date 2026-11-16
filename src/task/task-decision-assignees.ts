import type { projectTaskStatus } from './task-status.js';

type Status = Pick<ReturnType<typeof projectTaskStatus>, 'issue' | 'cycle' | 'decisionAssignments'>;

/** Retain current ownership aliases, including replacement ordinals. */
export function decisionAssignees(status: Status, scope?: string) {
  return status.decisionAssignments.filter(assignment => assignment.active && assignment.workCycle === status.cycle
    && (scope === undefined || assignment.scope.includes(scope))).map(assignment => assignment.owner);
}

/** An assigned decision waits for its owner rather than another assignment. */
export function awaitingDecision(status: Status, scope: string) {
  const aliases = decisionAssignees(status, scope);
  return aliases.length ? `awaiting ${aliases.join(', ')} decision` : undefined;
}
