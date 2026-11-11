import { execFileSync } from 'node:child_process';
import { actors } from './fixture.js';
import { githubFixture } from './github-fixture.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { projectTaskStatus } from '../src/task-status.js';
import { updateGithubTask } from '../src/github-update.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
beforeEach(() => { vi.mocked(execFileSync).mockReset(); f = githubFixture(); });
const facts = { input: 'Current BODY', output: 'Candidate PR', resources: ['schema'], checkpointDue: '2026-11-12T00:00:00Z', wait: null, next: 'Implement' };
const request = (id: string, version: number) => ({ projectId: 'sample', issue: 8, expectedVersion: version, requestId: id, action: 'checkpoint', assignmentId: 'owned-work', workCycle: 1, facts, progress: null });
const at = (time: string) => () => new Date(time);

it('records owned execution, substantive progress and a wait without refreshing progress on repeat or retry', () => {
  const first = request('start', 1);
  updateGithubTask(f.config, actors.implementer, first, at('2026-11-11T00:00:00Z'));
  expect(f.state().execution).toMatchObject({ startedAt: '2026-11-11T00:00:00.000Z', progressedAt: null, ...facts });
  const next = { ...request('progress', 2), progress: 'Implemented schema' };
  updateGithubTask(f.config, actors.implementer, next, at('2026-11-11T01:00:00Z'));
  const wait = { ...request('wait', 3), facts: { ...facts, wait: 'Review', next: null } };
  updateGithubTask(f.config, actors.implementer, wait, at('2026-11-11T02:00:00Z'));
  expect(projectTaskStatus(f.config.projects.sample.githubReadiness!, 8).execution).toMatchObject({ wait: 'Review', next: null, progressedAt: '2026-11-11T01:00:00.000Z' });
  updateGithubTask(f.config, actors.implementer, { ...request('repeat', 4), progress: 'Implemented schema' }, at('2026-11-11T03:00:00Z'));
  updateGithubTask(f.config, actors.implementer, { projectId: 'sample', issue: 8, requestId: 'repeat', action: 'retry' }, at('2026-11-11T04:00:00Z'));
  expect(projectTaskStatus(f.config.projects.sample.githubReadiness!, 8).execution).toMatchObject({ startedAt: '2026-11-11T00:00:00.000Z', progressedAt: '2026-11-11T01:00:00.000Z', progress: 'Implemented schema' });
});

it('rejects malformed facts and foreign or stale ownership and projects legacy facts as unknown', () => {
  expect(projectTaskStatus(f.config.projects.sample.githubReadiness!, 8).execution).toBeNull();
  for (const input of [{ ...request('bad-time', 1), facts: { ...facts, checkpointDue: 'tomorrow' } }, { ...request('bad-cycle', 1), workCycle: 2 }, { ...request('bad-id', 1), assignmentId: 'other' }]) {
    expect(() => updateGithubTask(f.config, actors.implementer, input)).toThrow();
  }
  expect(() => updateGithubTask(f.config, { ...actors.implementer, sessionId: 'other' }, request('foreign', 1))).toThrow('ownership');
  expect(f.state().execution).toBeUndefined();
});

it('preserves facts on release and starts a fresh assigned cycle without inheriting them', () => {
  updateGithubTask(f.config, actors.implementer, request('start', 1), at('2026-11-11T00:00:00Z'));
  updateGithubTask(f.config, actors.coordinator, { projectId: 'sample', issue: 8, expectedVersion: 2, requestId: 'release', action: 'release',
    assignmentId: 'owned-work', workCycle: 1, disposition: 'stopped', reason: 'Owner stopped', reference: 't3-thread://v2/environment/worker' });
  expect(f.state().assignmentHistory?.[0].execution?.startedAt).toBe('2026-11-11T00:00:00.000Z');
  updateGithubTask(f.config, actors.coordinator, { projectId: 'sample', issue: 8, expectedVersion: 3, requestId: 'assign', action: 'assign',
    targetId: 'new', targetOwner: 'new', targetRole: 'implementer', targetSession: 'new', targetReference: 't3-thread://v2/environment/new', scope: ['SCOPE'] });
  expect(projectTaskStatus(f.config.projects.sample.githubReadiness!, 8).execution).toBeNull();
  updateGithubTask(f.config, { ...actors.implementer, sessionId: 'new' }, { ...request('new-start', 4), assignmentId: 'new', workCycle: 2 }, at('2026-11-12T00:00:00Z'));
  expect(f.state().execution).toMatchObject({ startedAt: '2026-11-12T00:00:00.000Z', progressedAt: null, workCycle: 2 });
});
