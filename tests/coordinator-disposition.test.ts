import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { updateGithubTask } from '../src/github-update.js';
import { observePr } from '../src/pr-observation.js';
import { prStatus } from '../src/pr-status.js';
import { currentResult } from '../src/github-body.js';
import { projectTaskStatus } from '../src/task-status.js';
import { githubFixture, bodyTime, taskUrl } from './github-fixture.js';
import { actors, candidateSha } from './fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
beforeEach(() => { vi.mocked(execFileSync).mockReset(); vi.useFakeTimers(); vi.setSystemTime(new Date(bodyTime)); f = githubFixture(); });
afterEach(() => { vi.useRealTimers(); });
const release = () => ({ projectId: 'sample', issue: 8, expectedVersion: f.state().version, requestId: 'release-old-owner', action: 'release',
  assignmentId: 'owned-work', workCycle: 1, disposition: 'stopped', reason: 'Actual top-level worker stopped; preserve its report', reference: 't3-thread://v2/environment/worker' });

it.each(['stopped', 'completed'])('releases a %s primary, retains history and invalidates evidence before a fresh assignment', disposition => {
  const original = f.state();
  original.progress = { sha: candidateSha, at: bodyTime, reason: 'Historical result', next: 'Review', trigger: 'Reply', evidence: [taskUrl()], slices: [] };
  original.decisionAssignments.push({ ...original.assignment!, id: 'independent', role: 'reviewer', sessionId: 'reviewer' });
  f.setState(original);
  const input = { ...release(), disposition };
  const result = updateGithubTask(f.config, actors.coordinator, input);
  expect(result).toMatchObject({ status: 'recorded', changed: true });
  const released = f.state();
  expect(released.assignment?.active).toBe(false);
  expect(released.assignmentHistory?.[0]).toMatchObject({ assignment: original.assignment, progress: original.progress, disposition, at: bodyTime.replace('Z', '.000Z') });
  expect(released.decisionAssignments[0].active).toBe(false);
  expect(released.binding).toBeNull();
  expect(released.progress).toBeNull();
  expect(currentResult(released, 'SCOPE', candidateSha)).toBeNull();
  const pr = prStatus(f.config.projects.sample.githubReadiness!, observePr(f.config.projects.sample.githubReadiness!, 17));
  expect(pr.owner).toContain('Unknown');
  expect(pr.wait).not.toBe(original.progress.reason);
  expect(projectTaskStatus(f.config.projects.sample.githubReadiness!, 8).owner).toBe('Unassigned');
  expect(updateGithubTask(f.config, actors.coordinator, input)).toMatchObject({ status: 'recorded', changed: false });
  expect(f.state().assignmentHistory).toHaveLength(1);
  const assign = { projectId: 'sample', issue: 8, expectedVersion: released.version, requestId: 'fresh-owner', action: 'assign', targetId: 'new-work',
    targetOwner: 'new-worker', targetRole: 'implementer', targetSession: 'new-session', targetReference: 't3-thread://v2/environment/new', scope: ['SCOPE'] };
  expect(() => updateGithubTask(f.config, actors.coordinator, { ...assign, targetId: 'owned-work' })).toThrow('already used');
  updateGithubTask(f.config, actors.coordinator, assign);
  expect(f.state().assignment).toMatchObject({ id: 'new-work', workCycle: 2, active: true });
  expect(f.state().progress).toBeNull();
  expect(f.state().assignmentHistory).toHaveLength(1);
});

it('rejects foreign, stale, duplicate and noncoordinator release without changing canonical BODY', () => {
  const original = f.issues.get(8)!.body;
  for (const extra of [{ assignmentId: 'foreign' }, { workCycle: 2 }, { expectedVersion: 0 }]) {
    expect(() => updateGithubTask(f.config, actors.coordinator, { ...release(), ...extra })).toThrow();
  }
  expect(() => updateGithubTask(f.config, actors.implementer, release())).toThrow('Only coordinator');
  expect(f.issues.get(8)!.body).toBe(original);
  updateGithubTask(f.config, actors.coordinator, release());
  expect(() => updateGithubTask(f.config, actors.coordinator, { ...release(), requestId: 'duplicate-release' })).toThrow('Current primary');
  const state = f.state(); state.assignment = null; f.setState(state);
  expect(() => updateGithubTask(f.config, actors.coordinator, { ...release(), requestId: 'no-primary' })).toThrow('Current primary');
});

it('shows native closure for unassigned and assigned issues while keeping independent decisions unknown', () => {
  for (const number of [8, 18]) {
    f.issues.get(number)!.state = 'closed';
    const status = projectTaskStatus(f.config.projects.sample.githubReadiness!, number);
    expect(status).toMatchObject({ nativeState: 'closed', phase: 'Closed — native GitHub issue', sourceTimestamp: bodyTime });
    expect(status.reason).toContain('closure alone does not prove');
    expect(status.decisions.every(row => row.decision === null)).toBe(true);
    expect(status.executionPhase).toContain(number === 8 ? 'assigned' : 'unknown');
  }
});
