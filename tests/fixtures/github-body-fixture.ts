import { actors, candidateSha } from './fixture.js';
import { bodyTime, canonicalState, taskUrl } from './github-fixture.js';


export function decided() {
  const state = canonicalState();
  state.decisionAssignments = [{ ...state.assignment!, id: 'independent', role: 'acceptor', sessionId: actors.acceptor.sessionId }];
  state.decisions = [{ id: 'accept', pr: 17, assignmentId: 'independent', purpose: 'acceptance', role: 'acceptor', sessionId: actors.acceptor.sessionId,
    sha: candidateSha, requirementsHash: state.requirements.hash, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [taskUrl()], reason: 'Independent scoped proof', at: bodyTime, revokedAt: null }];
  state.requests = [{ id: 'accept', digest: 'a'.repeat(64), publication: { pr: 17, sha: candidateSha, workCycle: 1, status: 'published', error: null } }];
  return state;
}
