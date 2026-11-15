import type { BodyState } from './github-body.js';

// Follow-up #524: delete this one-off migration once no open issue stores TASK-RESULT.
export function upgradeImplementationScope(state: BodyState): void {
  const rename = (id: string) => id === 'TASK-RESULT' ? 'TASK-IMPL' : id;
  if (state.assignment) state.assignment.scope = state.assignment.scope.map(rename);
  for (const assignment of state.decisionAssignments) assignment.scope = assignment.scope.map(rename);
  for (const outcome of state.progress?.outcomes ?? []) outcome.id = rename(outcome.id);
}
