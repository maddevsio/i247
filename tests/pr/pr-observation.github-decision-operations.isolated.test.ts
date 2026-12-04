import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import * as ownerGithubUpdateFixture from '../fixtures/github-update-fixture.js';
import { expect, it } from 'vitest';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';
import * as ownerPrStatus from '../../src/pr/pr-status.js';
import { projectTaskStatus } from '../../src/task/task-status.js';


it('records own scoped decision, shares it with task/PR views, revokes without duplication and rejects actor/owner/scope errors', () => {
  ownerGithubUpdateFixture.settings().outcomes[0].source = 'decision';
  ownerGithubUpdateFixture.assign();
  expect(() => ownerGithubUpdateFixture.assign('accept-assignment', 'acceptance', 'duplicate-assignment')).toThrow('already assigned');
  expect(ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision())).toMatchObject({ ready: true });
  expect(ownerGithubUpdateFixture.decide({ projectId: 'example', issue: 8, requestId: 'decision', action: 'retry' })).toMatchObject({ changed: false });
  const status = ownerPrStatus.prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17));
  expect(status.rows[0]).toMatchObject({ verdict: 'passed', owner: asymmetric.stringContaining('acceptor') });
  const state = ownerGithubUpdateFixture.updateState.f.state(); state.progress = { sha: ownerGithubUpdateFixture.candidateSha, reason: 'Worker handoff', next: 'Observe', trigger: 'Event', evidence: [], slices: [], at: ownerGithubUpdateFixture.bodyTime }; ownerGithubUpdateFixture.updateState.f.setState(state);
  expect(projectTaskStatus(ownerGithubUpdateFixture.settings(), 8).decisions[0].decision?.verdict).toBe('passed');
  expect(projectTaskStatus(ownerGithubUpdateFixture.settings(), 8).decisions).toEqual(expect.arrayContaining([expect.objectContaining({ decision: asymmetric.objectContaining({ verdict: 'passed' }) })]));
  expect(ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.base('revoke-own', 'revoke'), decisionId: 'decision' }).ready).toBe(false);
  expect(ownerGithubUpdateFixture.updateState.f.state().decisions).toHaveLength(1);
  expect(ownerGithubUpdateFixture.updateState.f.state().decisions[0].revokedAt).not.toBeNull();
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.base('revoke-foreign', 'revoke'), decisionId: 'absent' })).toThrow('Own decision');
  expect(() => ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision('bad-owner'), { role: 'acceptor', sessionId: 'foreign' })).toThrow('assignment/cycle/scope');
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('wrong-scope'), scope: ['OTHER'] })).toThrow('assignment/cycle/scope');
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('wrong-cycle'), workCycle: 2 })).toThrow('assignment/cycle/scope');
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('wrong-head'), sha: ownerGithubUpdateFixture.previousSha })).toThrow('actual PR head');
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('wrong-cap'), purpose: 'review' })).toThrow('Forbidden');
  expect(() => ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('role-spoof'), sessionId: 'forged' })).toThrow();
});


it('marks an old decision unknown when upgrading its receipt after requirements change', () => {
  ownerGithubUpdateFixture.settings().outcomes[0].source = 'decision';
  ownerGithubUpdateFixture.assign();
  const input = ownerGithubUpdateFixture.decision(); ownerGithubUpdateFixture.decide(input);
  const state = ownerGithubUpdateFixture.updateState.f.state();
  const receipt = state.requests.find(r => r.id === input.requestId)!;
  receipt.operation = undefined; receipt.tool = undefined;
  ownerGithubUpdateFixture.updateState.f.setState(state);
  ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body += '\nNew requirement.\n';
  expect(() => ownerGithubUpdateFixture.decide(input)).toThrow('Publication pending');
  const settings = ownerGithubUpdateFixture.settings();
  expect(projectTaskStatus(settings, 8).requirements).toBe('Changed — reconciliation required');
  expect(ownerPrStatus.prStatus(settings, ownerPrObservation.observePr(settings, 17)).rows[0].verdict).toBe('unknown');
  expect(ownerGithubUpdateFixture.updateState.f.issues.get(8)!.body).toBe(ownerGithubUpdateFixture.canonicalText + '\nNew requirement.\n');
});


it('invalidates same-SHA acceptance on rework, retains old decisions, and allows fresh independent cycle evidence', () => {
  ownerGithubUpdateFixture.settings().outcomes[0].source = 'decision'; ownerGithubUpdateFixture.assign(); ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision());
  expect(() => ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.base('bad-rework', 'rework'), pr: 17, workCycle: 2 }, ownerGithubUpdateFixture.actors.coordinator)).toThrow('Stale work cycle');
  expect(ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.base('rework', 'rework'), pr: 17, workCycle: 1 }, ownerGithubUpdateFixture.actors.coordinator)).toMatchObject({ ready: false });
  expect(ownerGithubUpdateFixture.updateState.f.state().assignment?.workCycle).toBe(2); expect(ownerGithubUpdateFixture.updateState.f.state().decisions).toHaveLength(1);
  expect(ownerPrStatus.prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17)).rows[0].verdict).toBe('unknown');
  ownerGithubUpdateFixture.assign('cycle2');
  expect(ownerGithubUpdateFixture.decide({ ...ownerGithubUpdateFixture.decision('cycle2-decision'), assignmentId: 'cycle2', workCycle: 2 }).ready).toBe(true);
  expect(ownerGithubUpdateFixture.updateState.f.state().decisions).toHaveLength(2);
});
