import { expect, it } from 'vitest';
import { refusePendingPublication } from '../src/github-body.js';
import { canonicalState } from './github-fixture.js';
import { actors, candidateSha } from './fixture.js';

it('identifies the decision owner and distinguishes an exact retry from a new request', () => {
  const state = canonicalState();
  refusePendingPublication(null);
  refusePendingPublication(state);
  state.decisionAssignments.push({ ...state.assignment!, id: 'review-assignment', role: 'reviewer', sessionId: actors.reviewer.sessionId });
  state.decisions.push({ id: 'review', assignmentId: 'review-assignment', purpose: 'review', role: 'reviewer', sessionId: actors.reviewer.sessionId,
    pr: 17, sha: candidateSha, requirementsHash: state.requirements.hash, workCycle: 1, scope: ['SCOPE'], verdict: 'passed',
    evidence: [state.issue], reason: 'Reviewed', at: state.updatedAt, revokedAt: null });
  state.requests.push({ id: 'review', digest: 'a'.repeat(64), publication: { pr: 17, sha: candidateSha, workCycle: 1, status: 'pending', error: null } });
  expect(() => refusePendingPublication(state, 'other')).toThrow(/review.*reviewer/);
  refusePendingPublication(state, 'review');
  state.requests[0].id = 'comment-review';
  expect(() => refusePendingPublication(state)).toThrow(/comment-review.*reviewer/);
  state.requests[0].publication!.status = 'published';
  refusePendingPublication(state);
});
