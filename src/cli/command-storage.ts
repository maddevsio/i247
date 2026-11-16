import type { BodyState } from '../publication/github-body.js';

/** Assignment references preserve identity without repeating long session strings. */
export function compactCommands(state: BodyState) {
  const assigned = [state.assignment, ...state.decisionAssignments, ...state.assignmentHistory?.map(entry => entry.assignment) ?? []];
  for (const request of state.requests) {
    const command = request.command;
    if (!command) continue;
    const owner = assigned.find(entry => entry?.role === command.role && entry.sessionId === command.sessionId);
    if (owner) {
      command.assignmentId = owner.id;
      delete command.sessionId;
    }
    if (request.publication) {
      delete command.pr;
      delete command.head;
    }
    if (command.finishedAt !== null) delete command.recovery;
  }
}

/** Public command facts resolve the compact assignment and candidate references. */
export function storedCommand(state: BodyState, request: BodyState['requests'][number]) {
  const command = request.command!;
  const assignment = [state.assignment, ...state.decisionAssignments, ...state.assignmentHistory?.map(entry => entry.assignment) ?? []].find(entry => entry?.id === command.assignmentId);
  return { ...command, sessionId: command.sessionId ?? assignment?.sessionId ?? null,
    pr: command.pr ?? request.publication?.pr ?? null, head: command.head ?? request.publication?.sha ?? null,
    recovery: command.recovery ?? `Retry ${command.verb} with requestId=${request.id}` };
}
