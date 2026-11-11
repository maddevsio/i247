import type { BodyState } from './github-body.js';
import { VerbRefusal } from './verb-refusal.js';

/** Remove oldest eligible entries only; live evidence and recovery receipts are roots. */
export function boundHistory(state: BodyState, requestId = state.requests.at(-1)?.id, heads: ReadonlyMap<number, string> = new Map(state.decisions.map(d => [d.pr, d.sha])), pruneOne = false) {
  const eligible: { at: string; remove: () => void }[] = [];
  function trim<T>(name: string, entries: T[], limit: number, keep: (entry: T) => boolean) {
    let excess = entries.length - limit;
    const retained = entries.filter(entry => {
      if (excess <= 0 || keep(entry)) return true;
      excess--;
      return false;
    });
    if (excess > 0) throw new VerbRefusal(`Metadata ${name} limit ${limit}: all remaining entries are pending or referenced`);
    if (pruneOne) for (const entry of retained) {
      if (keep(entry)) continue;
      const timed = entry as { at?: string; command?: { startedAt: string }; assignment?: { at: string }; startedAt?: string | null };
      eligible.push({ at: timed.at ?? timed.command?.startedAt ?? timed.assignment?.at ?? timed.startedAt ?? '', remove: () => { retained.splice(retained.indexOf(entry), 1); } });
    }
    return retained;
  }
  const pendingIds = new Set(state.requests.filter(r => r.publication?.status === 'pending' || r.command?.finishedAt === null).map(r => r.id));
  const histories = new Set(['requests', 'decisions', 'decisionAssignments', 'assignmentHistory', 'executionHistory', 'requirementsHistory']);
  // New live-state fields automatically become reference roots, including in-flight receipts.
  const roots = [JSON.stringify(Object.fromEntries(Object.entries(state).filter(([key]) => !histories.has(key)))),
    ...state.requests.filter(r => pendingIds.has(r.id)).flatMap(r => [JSON.stringify(r), r.operation]),
    ...state.requests.flatMap(r => r.command?.assignmentId ? [JSON.stringify(r.command.assignmentId)] : [])];
  const referenced = (value: string) => roots.some(root => root?.includes(JSON.stringify(value)));
  const currentAssignments = new Set(state.decisionAssignments.filter(a => a.active).map(a => a.id));
  state.decisions = trim('decisions', state.decisions, 30, d => pendingIds.has(d.id) || d.id === requestId || referenced(d.id) || heads.get(d.pr) === d.sha || d.sha === state.progress?.sha
    || (currentAssignments.has(d.assignmentId) && d.workCycle === state.assignment?.workCycle && d.requirementsHash === state.requirements.hash && d.revokedAt === null));
  for (const decision of state.decisions) {
    if (decision.evidence.length > 20) throw new VerbRefusal('Metadata decisions.evidence limit 20: all entries are referenced');
  }
  const decisionAssignments = new Set(state.decisions.map(d => d.assignmentId));
  state.decisionAssignments = trim('decisionAssignments', state.decisionAssignments, 10, a => a.active || decisionAssignments.has(a.id) || referenced(a.id));
  const receipts = new Set(state.decisions.flatMap(d => [d.id, `comment-${d.id}`]));
  state.requests = trim('requests', state.requests, 30, r => r.id === requestId || pendingIds.has(r.id) || receipts.has(r.id) || referenced(r.id));
  const assignments = new Set([state.assignment?.id, state.progress?.assignmentId, state.execution?.assignmentId,
    ...state.decisionAssignments.map(a => a.id), ...decisionAssignments]);
  if (state.assignmentHistory) state.assignmentHistory = trim('assignmentHistory', state.assignmentHistory, 30, h => assignments.has(h.assignment.id) || referenced(h.assignment.id));
  if (state.executionHistory) state.executionHistory = trim('executionHistory', state.executionHistory, 30, e => e.assignmentId === state.execution?.assignmentId && e.workCycle === state.execution.workCycle);
  const hashes = new Set([state.requirements.hash, state.progress?.requirementsHash, ...state.decisions.map(d => d.requirementsHash)]);
  state.requirementsHistory = trim('requirementsHistory', state.requirementsHistory, 8, h => hashes.has(h.requirements.hash) || referenced(h.requirements.hash));
  const oldest = eligible.sort((a, b) => a.at.localeCompare(b.at))[0];
  oldest?.remove();
  return oldest !== undefined;
}
