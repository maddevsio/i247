import * as ownerGithubUpdateFixture from '../fixtures/github-update/scenario.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { requirementsText } from '../../src/cli/markdown-source.js';
import * as ownerGithubBody from '../../src/publication/github-body.js';
import { approveFixtureIssue } from '../fixtures/github-fixture.js';



beforeEach(() => {
  ownerGithubUpdateFixture.updateState.f = ownerGithubUpdateFixture.githubFixture('test-spy');
});
afterEach(() => vi.restoreAllMocks());

it.each(['## Outcome and problem\n\nCurrent child requirements after manual refinement.\n', '## Цель\nНазначить задачу.\n## Сделать\nПроверить результат.\n', 'Plain child requirements.', readFileSync('.github/ISSUE_TEMPLATE/task.md', 'utf8')])('assigns changed child requirements atomically: %s', text => {
  const state = ownerGithubUpdateFixture.unassignedIssue12();
  const parent = ownerGithubUpdateFixture.updateState.f.state(); parent.assignment!.active = false; ownerGithubUpdateFixture.updateState.f.setState(parent);
  const issue = ownerGithubUpdateFixture.updateState.f.issues.get(12)!;
  issue.body = ownerGithubBody.replaceBodyState(text, state);
  approveFixtureIssue(ownerGithubUpdateFixture.updateState.f.config, issue);
  const untouched = issue.body;
  const input = { projectId: 'example', issue: 12, expectedVersion: state.version, requestId: 'fresh-child-owner', action: 'assign',
    targetId: 'child-implementation', targetOwner: 'fresh-worker', targetRole: 'implementer', targetSession: ownerGithubUpdateFixture.actors.implementer.sessionId,
    targetReference: 't3-thread://v2/environment/fresh-worker', scope: ['TASK-IMPL'] };
  expect(() => ownerGithubUpdateFixture.update(input)).toThrow('Forbidden: task.assign');
  expect(() => ownerGithubUpdateFixture.update({ ...input, scope: ['FOREIGN'] }, ownerGithubUpdateFixture.actors.coordinator)).toThrow('outside configured');
  expect(() => ownerGithubUpdateFixture.update({ ...input, expectedVersion: 0 }, ownerGithubUpdateFixture.actors.coordinator)).toThrow('Stale BODY version');
  expect(issue.body).toBe(untouched);
  expect(ownerGithubUpdateFixture.update(input, ownerGithubUpdateFixture.actors.coordinator)).toMatchObject({ status: 'recorded', version: 3 });
  const requests = ownerGithubUpdateFixture.updateState.f.calls;
  expect(requests.some(call => !call.patch && call.endpoint.endsWith('/issues/12'))).toBe(true);
  expect(requests.some(call => call.patch && call.endpoint.endsWith('/issues/12'))).toBe(true);
  const assigned = ownerGithubUpdateFixture.updateState.f.state(12);
  expect(assigned.requirements.snapshot).toBe(requirementsText(text));
  expect(assigned.requirements.hash).toBe(createHash('sha256').update(assigned.requirements.snapshot).digest('hex'));
  expect(assigned.requirementsHistory).toEqual([{ requirements: state.requirements, reference: ownerGithubUpdateFixture.taskUrl(12), at: state.updatedAt }]);
  expect(assigned.assignment).toMatchObject({ id: input.targetId, sessionId: ownerGithubUpdateFixture.actors.implementer.sessionId, workCycle: 1, scope: input.scope });
  expect(assigned.binding?.link).toBe(input.targetReference);
  expect(assigned.progress).toBeNull(); expect(assigned.decisions).toEqual([]);
  expect(ownerGithubUpdateFixture.update(input, ownerGithubUpdateFixture.actors.coordinator)).toMatchObject({ changed: false, version: 3 });
  expect(ownerGithubUpdateFixture.updateState.f.state(12)).toEqual(assigned);
  expect(() => ownerGithubUpdateFixture.update({ ...input, requestId: 'duplicate-child-owner', expectedVersion: assigned.version }, ownerGithubUpdateFixture.actors.coordinator)).toThrow('no duplicate ownership');
  const progress = { ...ownerGithubUpdateFixture.result('fresh-child-result'), issue: 12, expectedVersion: assigned.version,
    progress: { ...ownerGithubUpdateFixture.result().progress, outcomes: [{ id: 'TASK-IMPL', verdict: 'passed', summary: 'Own current result', evidence: [ownerGithubUpdateFixture.taskUrl(12)] }] } };
  expect(ownerGithubUpdateFixture.update(progress)).toMatchObject({ status: 'published' });
  expect(ownerGithubUpdateFixture.updateState.f.state(12).progress).toMatchObject({ assignmentId: input.targetId, requirementsHash: assigned.requirements.hash, sessionId: ownerGithubUpdateFixture.actors.implementer.sessionId });
  expect(ownerGithubUpdateFixture.updateState.f.state().assignment?.active).toBe(false);
});



it('does not assign a child when requirements change between observation and write', () => {
  const state = ownerGithubUpdateFixture.unassignedIssue12();
  const issue = ownerGithubUpdateFixture.updateState.f.issues.get(12)!;
  issue.body += '\nCurrent human requirements before assignment.\n';
  approveFixtureIssue(ownerGithubUpdateFixture.updateState.f.config, issue);
  let reads = 0;
  ownerGithubUpdateFixture.updateState.f.hook((endpoint, patch) => {
    if (!patch && endpoint.endsWith('/issues/12') && ++reads === 2) issue.body += '\nConcurrent human requirement.\n';
  });
  expect(() => ownerGithubUpdateFixture.update({ projectId: 'example', issue: 12, expectedVersion: state.version, requestId: 'racing-child-owner', action: 'assign',
    targetId: 'child-owner', targetOwner: 'worker', targetRole: 'implementer', targetSession: ownerGithubUpdateFixture.actors.implementer.sessionId,
    targetReference: 't3-thread://v2/environment/worker', scope: ['TASK-IMPL'] }, ownerGithubUpdateFixture.actors.coordinator)).toThrow('Canonical write failed or uncertain');
  expect(ownerGithubUpdateFixture.updateState.f.calls.some(call => call.patch)).toBe(false);
  expect(ownerGithubUpdateFixture.updateState.f.state(12)).toEqual(state);
  expect(issue.body).toContain('Concurrent human requirement.');
});
