import * as ownerGithubUpdateFixture from '../fixtures/github-update-fixture.js';
import { expect, it } from 'vitest';



it('denies coordinator evidence and self/unknown role assignment, and scopes new ownership without duplicate claims', () => {
  const assignment = { ...ownerGithubUpdateFixture.base('assign', 'assign-decision'), purpose: 'review', targetId: 'review', targetOwner: 'reviewer', targetRole: 'reviewer', targetSession: ownerGithubUpdateFixture.actors.implementer.sessionId, targetReference: 't3-thread://v2/env/thread', scope: ['SCOPE'] };
  expect(() => ownerGithubUpdateFixture.update(assignment, ownerGithubUpdateFixture.actors.coordinator)).toThrow('non-independent');
  expect(() => ownerGithubUpdateFixture.update({ ...assignment, targetRole: 'unknown', targetSession: 'other' }, ownerGithubUpdateFixture.actors.coordinator)).toThrow('Unknown');
  expect(() => ownerGithubUpdateFixture.update(assignment)).toThrow('Forbidden: task.assign');
  const state = ownerGithubUpdateFixture.updateState.f.state(); state.assignment!.active = false; ownerGithubUpdateFixture.updateState.f.setState(state);
  expect(() => ownerGithubUpdateFixture.update(assignment, ownerGithubUpdateFixture.actors.coordinator)).toThrow('Active primary');
  const newAssignment = { projectId: 'example', issue: 18, expectedVersion: 0, requestId: 'cache-assignment', action: 'assign', targetId: 'ci18-owner', targetOwner: 'ci07', targetRole: 'implementer', targetSession: 'actual-ci-thread', targetReference: 't3-thread://v2/env/ci', scope: ['SCOPE'] };
  expect(() => ownerGithubUpdateFixture.update({ ...newAssignment, scope: ['FOREIGN'] }, ownerGithubUpdateFixture.actors.coordinator)).toThrow('outside configured');
  expect(ownerGithubUpdateFixture.update(newAssignment, ownerGithubUpdateFixture.actors.coordinator).status).toBe('recorded');
  expect(ownerGithubUpdateFixture.updateState.f.state(18).assignment).toMatchObject({ owner: 'ci07', workCycle: 1 });
  expect(() => ownerGithubUpdateFixture.update({ ...newAssignment, expectedVersion: ownerGithubUpdateFixture.updateState.f.state(18).version, requestId: 'duplicate' }, ownerGithubUpdateFixture.actors.coordinator)).toThrow('no duplicate');
  expect(() => ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.base('own-assign', 'assign'), ...newAssignment, issue: 8, expectedVersion: ownerGithubUpdateFixture.updateState.f.state().version, requestId: 'own-assign' })).toThrow('Forbidden: task.assign');
});



it('rejects overlapping decision scopes even when assignment identifiers differ', () => {
  ownerGithubUpdateFixture.assign();
  expect(() => ownerGithubUpdateFixture.assign('another-assignment')).toThrow('Decision scope already assigned');
});
