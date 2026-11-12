import { execFileSync } from 'node:child_process';
import { githubFixture } from './github-fixture.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { projectTaskStatus, taskStatusMarkdown } from '../src/task-status.js';
import { actors, candidateSha } from './fixture.js';
import { updateGithubTask } from '../src/github-update.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
beforeEach(() => { vi.mocked(execFileSync).mockReset(); f = githubFixture(); });
const facts = { input: 'Current BODY', output: 'Candidate PR', resources: ['schema'], checkpointDue: '2026-11-12T00:00:00Z', wait: null, next: 'Implement' };
const request = (id: string, version: number) => ({ projectId: 'project-24-7', issue: 8, expectedVersion: version, requestId: id, action: 'checkpoint', assignmentId: 'owned-work', workCycle: 1, facts, progress: null });
const startRequest = (id: string, version: number) => ({ projectId: 'project-24-7', issue: 8, expectedVersion: version, requestId: id, action: 'start', assignmentId: 'owned-work', workCycle: 1, facts });
const at = (time: string) => () => new Date(time);

it('records owned execution, substantive progress and a wait without refreshing progress on repeat or retry', () => {
  const first = startRequest('start', f.state().version);
  updateGithubTask(f.config, actors.implementer, first, at('2026-11-11T00:00:00Z'));
  expect(f.state().execution).toMatchObject({ startedAt: '2026-11-11T00:00:00.000Z', progressedAt: null, ...facts });
  updateGithubTask(f.config, actors.implementer, request('later-checkpoint', f.state().version), at('2026-11-11T00:30:00Z'));
  const next = { ...request('progress', f.state().version), progress: 'Implemented schema' };
  updateGithubTask(f.config, actors.implementer, next, at('2026-11-11T01:00:00Z'));
  const wait = { ...request('wait', f.state().version), facts: { ...facts, wait: 'Review | owner', next: 'Await <reply>' } };
  updateGithubTask(f.config, actors.implementer, wait, at('2026-11-11T02:00:00Z'));
  expect(projectTaskStatus(f.config.projects['project-24-7'].githubReadiness!, 8).execution).toMatchObject({ wait: 'Review | owner', next: 'Await <reply>', progressedAt: '2026-11-11T01:00:00.000Z' });
  const advisory = projectTaskStatus({ ...f.config.projects['project-24-7'].githubReadiness!, progressLimitMs: 3600000 }, 8, Date.parse('2026-11-11T02:00:00Z')).advisory;
  expect(advisory).toMatchObject({ overdue: { state: 'yes', reason: 'progress_stale' }, wait: { state: 'yes', detail: 'Review | owner' }, conflicts: { state: 'unknown' }, admission: { state: 'unknown' } });
  expect(taskStatusMarkdown(projectTaskStatus(f.config.projects['project-24-7'].githubReadiness!, 8))).toContain('**Owner wait:** Review &#124; owner; **Next:** Await &lt;reply&gt;');
  updateGithubTask(f.config, actors.implementer, { ...request('repeat', f.state().version), progress: 'Implemented schema' }, at('2026-11-11T03:00:00Z'));
  updateGithubTask(f.config, actors.implementer, { projectId: 'project-24-7', issue: 8, requestId: 'repeat', action: 'retry' }, at('2026-11-11T04:00:00Z'));
  expect(projectTaskStatus(f.config.projects['project-24-7'].githubReadiness!, 8).execution).toMatchObject({ startedAt: '2026-11-11T00:00:00.000Z', progressedAt: '2026-11-11T01:00:00.000Z', progress: 'Implemented schema' });
});

it('rejects malformed facts and foreign or stale ownership and projects legacy facts as unknown', () => {
  expect(projectTaskStatus(f.config.projects['project-24-7'].githubReadiness!, 8).execution).toBeNull();
  for (const input of [{ ...request('bad-time', f.state().version), facts: { ...facts, checkpointDue: 'tomorrow' } }, { ...request('bad-cycle', f.state().version), workCycle: 2 }, { ...request('bad-id', f.state().version), assignmentId: 'other' }]) {
    expect(() => updateGithubTask(f.config, actors.implementer, input)).toThrow();
  }
  expect(() => updateGithubTask(f.config, { ...actors.implementer, sessionId: 'other' }, request('foreign', f.state().version))).toThrow('ownership');
  expect(f.state().execution).toBeUndefined();
});

it('preserves facts on release and starts a fresh assigned cycle without inheriting them', () => {
  const start = startRequest('start', f.state().version);
  updateGithubTask(f.config, actors.implementer, start, at('2026-11-11T00:00:00Z'));
  updateGithubTask(f.config, actors.coordinator, { projectId: 'project-24-7', issue: 8, expectedVersion: f.state().version, requestId: 'release', action: 'release',
    assignmentId: 'owned-work', workCycle: 1, disposition: 'stopped', reason: 'Owner stopped', reference: 't3-thread://v2/environment/worker' });
  expect(f.state().assignmentHistory?.[0].execution?.startedAt).toBe('2026-11-11T00:00:00.000Z');
  updateGithubTask(f.config, actors.coordinator, { projectId: 'project-24-7', issue: 8, expectedVersion: f.state().version, requestId: 'assign', action: 'assign',
    targetId: 'new', targetOwner: 'new', targetRole: 'implementer', targetSession: 'new', targetReference: 't3-thread://v2/environment/new', scope: ['SCOPE'] });
  expect(projectTaskStatus(f.config.projects['project-24-7'].githubReadiness!, 8).execution).toBeNull();
  updateGithubTask(f.config, { ...actors.implementer, sessionId: 'new' }, { ...start, requestId: 'new-start', expectedVersion: f.state().version, assignmentId: 'new', workCycle: 2 }, at('2026-11-12T00:00:00Z'));
  expect(f.state().execution).toMatchObject({ startedAt: '2026-11-12T00:00:00.000Z', progressedAt: null, workCycle: 2 });
});

it('keeps an unrecorded start unknown, records candidate progress only when substantive, and retains the cycle on rework', () => {
  updateGithubTask(f.config, actors.implementer, request('late', f.state().version), at('2026-11-11T00:30:00Z'));
  expect(f.state().execution?.startedAt).toBeNull();
  const start = startRequest('late-start', f.state().version);
  expect(() => updateGithubTask(f.config, actors.implementer, start)).toThrow('cannot backdate');
  const result = { projectId: 'project-24-7', issue: 8, expectedVersion: f.state().version, requestId: 'result', action: 'progress', pr: 17, workCycle: 1,
    progress: { sha: candidateSha, reason: 'Candidate', next: 'Review', trigger: 'Reply', evidence: [], slices: [] } };
  updateGithubTask(f.config, actors.implementer, result, at('2026-11-11T01:00:00Z'));
  expect(f.state().execution?.progressedAt).toBe('2026-11-11T01:00:00.000Z');
  updateGithubTask(f.config, actors.implementer, { projectId: 'project-24-7', issue: 8, requestId: 'result', action: 'retry' }, at('2026-11-11T02:00:00Z'));
  updateGithubTask(f.config, actors.implementer, { ...result, requestId: 'same-result', expectedVersion: f.state().version, progress: { ...result.progress, next: 'Still waiting' } }, at('2026-11-11T03:00:00Z'));
  expect(f.state().execution?.progressedAt).toBe('2026-11-11T01:00:00.000Z');
  updateGithubTask(f.config, actors.coordinator, { projectId: 'project-24-7', issue: 8, expectedVersion: f.state().version, requestId: 'rework', action: 'rework', pr: 17, workCycle: 1 });
  expect(f.state().execution).toBeNull();
  expect(projectTaskStatus(f.config.projects['project-24-7'].githubReadiness!, 8).executionHistory[0]).toMatchObject({ workCycle: 1, progressedAt: '2026-11-11T01:00:00.000Z' });
});

it('preserves newer execution and result fields through real checkpoint and candidate updates', () => {
  updateGithubTask(f.config, actors.implementer, startRequest('start', f.state().version));
  const state = f.state();
  state.execution!.futureField = { retained: true };
  state.progress = { sha: candidateSha, reason: 'Old result', next: 'Review', trigger: 'Reply', evidence: [], slices: [], at: '2026-11-11T00:00:00Z', futureField: { retained: true },
    outcomes: [{ id: 'SCOPE', verdict: 'unknown', summary: 'Pending', evidence: [], futureField: { retained: true } }] };
  state.progress.slices = [{ issue: 20, phase: 'implementing', reason: 'Work', next: 'Check', trigger: 'Done', futureField: { retained: true } }];
  f.setState(state);
  updateGithubTask(f.config, actors.implementer, request('checkpoint-newer-fields', f.state().version));
  expect(f.state().execution).toMatchObject({ ...facts, futureField: { retained: true } });
  const result = { projectId: 'project-24-7', issue: 8, expectedVersion: f.state().version, requestId: 'result-newer-fields', action: 'progress', pr: 17, workCycle: 1,
    progress: { sha: candidateSha, reason: 'Updated result', next: 'Review', trigger: 'Reply', evidence: [],
      outcomes: [{ id: 'SCOPE', verdict: 'unknown', summary: 'Updated', evidence: [] }],
      slices: [{ issue: 20, phase: 'reported-complete', reason: 'Done', next: 'Review', trigger: 'Reply' }] } };
  updateGithubTask(f.config, actors.implementer, result);
  expect(f.state().progress).toMatchObject({ reason: 'Updated result', futureField: { retained: true },
    outcomes: [{ summary: 'Updated', futureField: { retained: true } }], slices: [{ phase: 'reported-complete', futureField: { retained: true } }] });
  expect(f.state().execution!.futureField).toEqual({ retained: true });
});
