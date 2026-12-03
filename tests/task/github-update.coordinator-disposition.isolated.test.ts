import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { updateGithubTask } from '../../src/task/github-update.js';
import { observePr, readinessForIssue } from '../../src/pr/pr-observation.js';
import { prStatus } from '../../src/pr/pr-status.js';
import { currentResult } from '../../src/publication/github-body.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { githubFixture, canonicalState, bodyTime, taskUrl } from '../fixtures/github-fixture.js';
import { actors, candidateSha } from '../fixtures/fixture.js';
import { applyOwnership } from '../../src/task/github-update-ownership.js';
import type { Update } from '../../src/task/github-update-input.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
beforeEach(() => {
  vi.mocked(execFileSync).mockReset(); vi.useFakeTimers(); vi.setSystemTime(new Date(bodyTime)); f = githubFixture();
});
afterEach(() => { vi.useRealTimers(); });
const release = () => ({ projectId: 'example', issue: 8, expectedVersion: f.state().version, requestId: 'release-old-owner', action: 'release',
  assignmentId: 'owned-work', workCycle: 1, disposition: 'stopped', reason: 'Actual top-level worker stopped; preserve its report', reference: 't3-thread://v2/environment/worker' });

it.each(['assign', 'assign-decision', 'rework', 'release'] as const)('enforces %s authority in the actual ownership mutator independently of publication', action => {
  const state = f.state(), original = structuredClone(state);
  f.config.roles.coordinator.permissions = ['github.update'];
  const base = { projectId: 'example', issue: 8, expectedVersion: state.version, requestId: 'direct-operation' };
  const target = { targetId: 'independent', targetOwner: 'review-owner', targetRole: 'reviewer', targetSession: 'review-session', targetReference: 't3-thread://v2/environment/reviewer', scope: ['SCOPE'] };
  let input: Update;
  switch (action) {
    case 'release':
      input = { ...release(), action, disposition: 'stopped' };
      break;
    case 'rework':
      input = { ...base, action, pr: 17, workCycle: 1 };
      break;
    case 'assign-decision':
      input = { ...base, ...target, action, purpose: 'review' };
      break;
    case 'assign':
      input = { ...base, ...target, action };
      break;
  }
  expect(() => applyOwnership(f.config, actors.coordinator, input, state, readinessForIssue(f.config.githubReadiness!, 8), bodyTime))
    .toThrow(`Forbidden: ${action === 'release' ? 'task.release' : 'task.assign'}`);
  expect(state).toEqual(original);
});

it.each(['coordinator', 'entrypoint', 'parent'] as const)('does not derive publisher authority from %s', position => {
  const role = position === 'coordinator' ? 'coordinator' : 'dispatcher';
  f.config.roles[role] = { ...f.config.roles.coordinator, permissions: ['github.update'] };
  if (position === 'entrypoint') f.config.topology.entrypoint = role;
  if (position === 'parent') f.config.topology.actors = { ...f.config.topology.actors, implementer: { placement: 'delegate', parent: role } };
  const actor = { role, sessionId: 'actual-dispatcher' }, original = structuredClone(f.issues.get(8));
  expect(() => updateGithubTask(f.config, actor, release())).toThrow('Forbidden: task.release');
  expect(() => updateGithubTask(f.config, actor, { projectId: 'example', issue: 8, expectedVersion: f.state().version,
    requestId: 'rework-without-authority', action: 'rework', pr: 17, workCycle: 1 })).toThrow('Forbidden: task.assign');
  expect(f.issues.get(8)).toEqual(original);
  expect(f.calls.filter(call => call.patch)).toEqual([]);
});

it('retains independent decision session checks for an authorized alternative assignment role', () => {
  f.config.roles.planner = { ...f.config.roles.coordinator, permissions: ['github.update', 'task.assign'] };
  const state = f.state(), original = structuredClone(state);
  expect(() => applyOwnership(f.config, { role: 'planner', sessionId: 'planning-session' }, {
    projectId: 'example', issue: 8, expectedVersion: state.version, requestId: 'self-review-assignment', action: 'assign-decision',
    purpose: 'review', targetId: 'self-review', targetOwner: 'reviewer', targetRole: 'reviewer', targetSession: state.assignment!.sessionId,
    targetReference: 't3-thread://v2/environment/worker', scope: ['SCOPE'],
  }, state, readinessForIssue(f.config.githubReadiness!, 8), bodyTime)).toThrow('non-independent decision role/session');
  expect(state).toEqual(original);
});

it('supports split assignment and release roles while rechecking authority on fresh and retained retries', () => {
  f.config.roles.planner = { ...f.config.roles.coordinator, permissions: ['github.update', 'task.assign'] };
  f.config.roles.releaser = { ...f.config.roles.coordinator, permissions: ['github.update', 'task.release'] };
  const planner = { role: 'planner', sessionId: 'planning-session' }, releaser = { role: 'releaser', sessionId: 'release-session' };
  expect(() => updateGithubTask(f.config, planner, release())).toThrow('Forbidden: task.release');
  updateGithubTask(f.config, releaser, release());
  const input = { projectId: 'example', issue: 8, expectedVersion: f.state().version, requestId: 'planned-owner', action: 'assign',
    targetId: 'planned-owner', targetOwner: 'next-worker', targetRole: 'implementer', targetSession: 'next-session',
    targetReference: 't3-thread://v2/environment/next', scope: ['SCOPE'] };
  expect(() => updateGithubTask(f.config, releaser, input)).toThrow('Forbidden: task.assign');
  f.config.roles.planner.permissions = ['task.assign'];
  expect(() => updateGithubTask(f.config, planner, input)).toThrow('Forbidden: github.update');
  f.config.roles.planner.permissions.push('github.update');
  updateGithubTask(f.config, planner, input);
  expect(f.state().assignment).toMatchObject({ active: true, role: 'implementer', sessionId: 'next-session', workCycle: 2 });
  const original = f.issues.get(8)!.body;
  f.config.roles.planner.permissions = ['github.update'];
  f.config.roles.releaser.permissions = ['github.update'];
  for (const [actor, previous, permission] of [[planner, input, 'task.assign'], [releaser, release(), 'task.release']] as const) {
    expect(() => updateGithubTask(f.config, actor, previous)).toThrow(`Forbidden: ${permission}`);
    expect(() => updateGithubTask(f.config, actor, { projectId: 'example', issue: 8, action: 'retry', requestId: previous.requestId })).toThrow(`Forbidden: ${permission}`);
  }
  expect(f.issues.get(8)!.body).toBe(original);
});

it('observes a selected pilot child instead of its old parent and exposes valid task criteria', () => {
  const config = readinessForIssue(f.config.githubReadiness!, 11);
  f.setState(canonicalState(11));
  expect(observePr(config, 17).metadata?.issue).toBe(taskUrl(11));
  expect(f.calls.some(call => call.endpoint.endsWith('/issues/8'))).toBe(false);
  expect(projectTaskStatus(config, 11).criteria).toEqual(config.outcomes.map(({ id, meaning, source, requiredForDelivery }) => ({ id, meaning, source, requiredForDelivery })));
});

it('retains failed old operations as history without assigning impossible retries to the next owner', () => {
  f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('Publication unavailable'); });
  expect(() => updateGithubTask(f.config, actors.implementer, { projectId: 'example', issue: 8, expectedVersion: f.state().version,
    requestId: 'old-pending-result', action: 'progress', pr: 17, workCycle: 1, progress: { sha: candidateSha, reason: 'Actual first result',
      next: 'Review', trigger: 'Reply', evidence: [taskUrl()], slices: [] } })).toThrow('Publication pending');
  const config = readinessForIssue(f.config.githubReadiness!, 8);
  expect(projectTaskStatus(config, 8).publication).toHaveLength(1);
  f.hook();
  expect(() => updateGithubTask(f.config, actors.coordinator, release())).toThrow('wait for worker task-impl old-pending-result to finish');
  updateGithubTask(f.config, actors.implementer, { projectId: 'example', issue: 8, action: 'retry', requestId: 'old-pending-result' });
  updateGithubTask(f.config, actors.coordinator, release());
  expect(projectTaskStatus(config, 8).publication).toEqual([]);
  updateGithubTask(f.config, actors.coordinator, { projectId: 'example', issue: 8, expectedVersion: f.state().version,
    requestId: 'next-cycle-owner', action: 'assign', targetId: 'next-owner', targetOwner: 'next-worker', targetRole: 'implementer',
    targetSession: 'next-session', targetReference: 't3-thread://v2/environment/next', scope: ['SCOPE'] });
  expect(f.state().requests.find(request => request.id === 'old-pending-result')?.publication?.status).toBe('published');
  expect(projectTaskStatus(config, 8)).toMatchObject({ owner: 'next-worker', cycle: 2, publication: [] });
  const execution = f.issues.get(8)!.body.split('<!-- project-24-7:execution:start -->')[1].split('<!-- project-24-7:execution:end -->')[0];
  expect(execution).not.toContain('old-pending-result');
});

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
  const pr = prStatus(readinessForIssue(f.config.githubReadiness!, 8), observePr(readinessForIssue(f.config.githubReadiness!, 8), 17));
  expect(pr.owner).toContain('Unknown');
  expect(pr.wait).not.toBe(original.progress.reason);
  expect(projectTaskStatus(readinessForIssue(f.config.githubReadiness!, 8), 8).owner).toBe('Unassigned');
  expect(updateGithubTask(f.config, actors.coordinator, input)).toMatchObject({ status: 'recorded', changed: false });
  expect(f.state().assignmentHistory).toHaveLength(1);
  const assign = { projectId: 'example', issue: 8, expectedVersion: released.version, requestId: 'fresh-owner', action: 'assign', targetId: 'new-work',
    targetOwner: 'new-worker', targetRole: 'implementer', targetSession: 'new-session', targetReference: 't3-thread://v2/environment/new', scope: ['SCOPE'] };
  expect(() => updateGithubTask(f.config, actors.coordinator, { ...assign, targetId: 'owned-work' })).toThrow('already used');
  updateGithubTask(f.config, actors.coordinator, assign);
  expect(f.state().assignment).toMatchObject({ id: 'new-work', workCycle: 2, active: true });
  expect(f.state().progress).toBeNull();
  expect(f.state().assignmentHistory).toHaveLength(1);
});

it('rejects foreign, stale, duplicate and unauthorized release without changing canonical BODY', () => {
  const original = f.issues.get(8)!.body;
  for (const extra of [{ assignmentId: 'foreign' }, { workCycle: 2 }, { expectedVersion: 0 }]) {
    expect(() => updateGithubTask(f.config, actors.coordinator, { ...release(), ...extra })).toThrow();
  }
  expect(() => updateGithubTask(f.config, actors.implementer, release())).toThrow('Forbidden: task.release');
  expect(f.issues.get(8)!.body).toBe(original);
  updateGithubTask(f.config, actors.coordinator, release());
  expect(() => updateGithubTask(f.config, actors.coordinator, { ...release(), requestId: 'duplicate-release' })).toThrow('Current primary');
  const state = f.state(); state.assignment = null; f.setState(state);
  expect(() => updateGithubTask(f.config, actors.coordinator, { ...release(), requestId: 'no-primary' })).toThrow('Current primary');
});

it('shows native closure for unassigned and assigned issues while keeping independent decisions unknown', () => {
  for (const number of [8, 18]) {
    f.issues.get(number)!.state = 'closed';
    const status = projectTaskStatus(readinessForIssue(f.config.githubReadiness!, 8), number);
    expect(status).toMatchObject({ nativeState: 'closed', phase: 'Closed — native GitHub issue', sourceTimestamp: bodyTime });
    expect(status.reason).toContain('closure alone does not prove');
    expect(status.decisions.every(row => row.decision === null)).toBe(true);
    expect(status.executionPhase).toContain(number === 8 ? 'assigned' : 'unknown');
  }
});

it.each(['stopped', 'completed'])('releases a %s decision owner without changing the primary result or cycle, then replaces it', disposition => {
  const assign = (id: string) => ({ projectId: 'example', issue: 8, expectedVersion: f.state().version,
    requestId: 'assign-'+id, action: 'assign-decision', purpose: 'review', targetId: id, targetOwner: 'independent-reviewer',
    targetRole: 'reviewer', targetSession: actors.reviewer.sessionId, targetReference: 't3-thread://v2/environment/reviewer', scope: ['SCOPE'] });
  updateGithubTask(f.config, actors.coordinator, assign('review-old'));
  const original = f.state();
  original.progress = { sha: candidateSha, at: bodyTime, reason: 'Worker result preserved', next: 'Review', trigger: 'Reply', evidence: [taskUrl()], slices: [] };
  original.decisions.push({ id: 'past-review', assignmentId: 'review-old', purpose: 'review', role: 'reviewer', sessionId: actors.reviewer.sessionId,
    pr: 17, sha: candidateSha, requirementsHash: original.requirements.hash, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [taskUrl()], reason: 'Historical review', at: bodyTime, revokedAt: null });
  f.setState(original);
  const input = { ...release(), assignmentId: 'review-old', disposition };
  expect(() => updateGithubTask(f.config, actors.implementer, input)).toThrow('Forbidden: task.release');
  expect(() => updateGithubTask(f.config, actors.coordinator, { ...input, workCycle: 2 })).toThrow('Current decision');
  const stale = f.state(); stale.assignment!.workCycle = 2; f.setState(stale);
  expect(() => updateGithubTask(f.config, actors.coordinator, input)).toThrow('Current decision');
  stale.assignment = null; f.setState(stale);
  expect(() => updateGithubTask(f.config, actors.coordinator, input)).toThrow('Current decision');
  f.setState(original);
  updateGithubTask(f.config, actors.coordinator, input);
  const released = f.state();
  expect(released.decisionAssignments[0].active).toBe(false);
  expect(released).toMatchObject({ assignment: original.assignment, binding: original.binding, progress: original.progress, decisions: original.decisions });
  expect(released.requests.at(-1)?.operation).toBe(JSON.stringify(input));
  expect(updateGithubTask(f.config, actors.coordinator, { projectId: 'example', issue: 8, requestId: input.requestId, action: 'retry' })).toMatchObject({ changed: false });
  expect(f.state()).toEqual(released);
  expect(() => updateGithubTask(f.config, actors.coordinator, { ...input, expectedVersion: released.version, requestId: 'duplicate-decision-release' })).toThrow('Current decision');
  updateGithubTask(f.config, actors.coordinator, assign('review-new'));
  expect(f.state().decisionAssignments.map(a => [a.id, a.active])).toEqual([['review-old', false], ['review-new', true]]);
  expect(f.state().assignment).toEqual(original.assignment);
});

it('verifies optional trusted READY at the canonical assignment boundary', async () => {
  const graphql = await import('../../src/github/github-graphql.js');
  f.config.githubReadiness!.trustedApprovers = ['trusted'];
  updateGithubTask(f.config, actors.coordinator, release());
  const body = f.issues.get(8)!.body;
  const input = {
    projectId: 'example', issue: 8, expectedVersion: f.state().version, requestId: 'trusted-assignment', action: 'assign',
    targetId: 'trusted-assignment', targetOwner: 'next-worker', targetRole: 'implementer', targetSession: 'next-session',
    targetReference: 't3-thread://v2/environment/next', scope: ['SCOPE'],
  };
  const response = (login: string) => ({ repository: { issue: { body, state: 'OPEN', lastEditedAt: null, timelineItems: {
    nodes: [{ __typename: 'LabeledEvent', createdAt: bodyTime, label: { name: f.config.policy.taskReadyLabel }, actor: { login } }],
    pageInfo: { hasPreviousPage: false, startCursor: null },
  } } } });
  const history = vi.spyOn(graphql, 'githubGraphqlRequest').mockReturnValueOnce(response('external'))
    .mockReturnValueOnce(response('trusted'));
  try {
    const observedIssue = f.issues.get(8)!;
    observedIssue.state = 'closed';
    expect(() => updateGithubTask(f.config, actors.coordinator, input)).toThrow('Only open tasks may be assigned');
    observedIssue.state = 'open';
    observedIssue.labels.push({ name: f.config.policy.taskBacklogLabel });
    expect(() => updateGithubTask(f.config, actors.coordinator, input)).toThrow('backlog blocks assignment');
    observedIssue.labels.pop();
    expect(() => updateGithubTask(f.config, actors.coordinator, input)).toThrow('untrusted GitHub user external');
    expect(f.issues.get(8)!.body).toBe(body);
    updateGithubTask(f.config, actors.coordinator, input);
    expect(f.state().assignment).toMatchObject({ id: input.targetId, active: true, workCycle: 2 });
    updateGithubTask(f.config, actors.coordinator, input);
    expect(history.mock.calls.filter(([query]) => query.includes('timelineItems'))).toHaveLength(2);
  } finally {
    history.mockRestore();
  }
});
