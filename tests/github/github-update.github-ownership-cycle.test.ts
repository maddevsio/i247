import * as ownerGithubUpdateFixture from '../fixtures/github-update-fixture.js';
import { expect, it } from 'vitest';
import * as ownerGithubUpdate from '../../src/github/github-update.js';
import * as ownerPrObservation from '../../src/pr/pr-observation.js';
import * as ownerPrStatus from '../../src/pr/pr-status.js';



it('starts a later cycle for replacement ownership without reviving old results or independent decisions', () => {
  ownerGithubUpdateFixture.update(ownerGithubUpdateFixture.result());
  ownerGithubUpdateFixture.settings().outcomes[0].source = 'decision'; ownerGithubUpdateFixture.assign(); ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision());
  expect(ownerPrStatus.prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17)).rows[0].verdict).toBe('passed');
  const retired = ownerGithubUpdateFixture.updateState.f.state(); retired.assignment!.active = false; ownerGithubUpdateFixture.updateState.f.setState(retired);
  ownerGithubUpdateFixture.update({ ...ownerGithubUpdateFixture.base('replacement-owner', 'assign'), targetId: 'replacement', targetOwner: 'replacement-worker', targetRole: 'implementer',
    targetSession: 'replacement-session', targetReference: 't3-thread://v2/environment/replacement', scope: ['SCOPE'] }, ownerGithubUpdateFixture.actors.coordinator);
  const replaced = ownerGithubUpdateFixture.updateState.f.state();
  expect(replaced.assignment).toMatchObject({ id: 'replacement', workCycle: retired.assignment!.workCycle + 1 });
  expect(replaced.progress).toBeNull();
  expect(replaced.decisionAssignments.every(assignment => !assignment.active)).toBe(true);
  expect(replaced.decisions).toEqual(retired.decisions);
  expect(replaced.requirementsHistory).toEqual(retired.requirementsHistory);
  expect(ownerPrStatus.prStatus(ownerGithubUpdateFixture.settings(), ownerPrObservation.observePr(ownerGithubUpdateFixture.settings(), 17)).rows[0].verdict).toBe('unknown');
  expect(() => ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision('retired-decision'))).toThrow('assignment/cycle/scope');
});



it('fails closed on malformed/current requirements and context configuration rather than guessing role or source', () => {
  const issue = ownerGithubUpdateFixture.updateState.f.issues.get(8)!;
  const previous = issue.body;
  issue.body += '\nnew requirements';
  expect(() => ownerGithubUpdateFixture.decide(ownerGithubUpdateFixture.decision())).toThrow('requirements changed');
  issue.body = previous;
  expect(() => ownerGithubUpdate.recordGithubDecision(ownerGithubUpdateFixture.updateState.f.config, ownerGithubUpdateFixture.actors.coordinator, ownerGithubUpdateFixture.decision())).toThrow('Forbidden');
  expect(() => ownerGithubUpdateFixture.update({ projectId: 'example', issue: 18, expectedVersion: 0, requestId: 'no-migrate', action: 'rework', pr: 17, workCycle: 1 }, ownerGithubUpdateFixture.actors.coordinator)).toThrow();
});
