import * as graph from '../../src/github/github-graphql.js';
import * as observations from '../../src/pr/pr-observation.js';
import * as native from '../../src/native/native-read.js';
import { nativeIssueSchema } from '../../src/native/native-schema.js';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import { runVerbCommand } from '../../src/cli/verb-cli.js';
import * as admission from '../../src/task/workflow-task-admission.js';
import { observeRequirementsChange, reconcileWorkflowRequirements, workflowReconciliationStopped } from '../../src/task/workflow-requirements.js';
import { bindWorkflowImplementer, managementKey, readWorkflowTaskState, recordManagementRun, recordWorkflowAssignment,
  recordWorkflowCandidate, requireWorkflowCandidate } from '../../src/runtime/management-state.js';
import { TaskAdmissionBlocked } from '../../src/model/verb-refusal.js';
import { recordConcurrentStop, withStartupFixture } from '../fixtures/onboarding/startup.js';

const actor = { role: 'dispatcher', sessionId: 'worker' };
const worker = { threadId: actor.sessionId, environment: 'fixture' };
const issue = 878;
const candidate = { repository: 'team/target', pr: 17, head: 'a'.repeat(40) };
const revised = 'b'.repeat(64);

afterEach(() => vi.restoreAllMocks());

vi.mock('../../src/native/native-read.js', async original => ({
  ...await original<typeof import('../../src/native/native-read.js')>(), readNativeIssue: vi.fn(),
}));

async function bindAssignment(config: Parameters<typeof recordManagementRun>[0], path: string) {
  const key = managementKey(path);
  await recordManagementRun(config, key, () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));
  const assignment = await recordWorkflowAssignment(config, key, issue, () => 'current');
  await bindWorkflowImplementer(config, key, assignment, worker);
  return { key, assignment };
}

function configureReconciliation(config: Parameters<typeof recordManagementRun>[0], path: string) {
  config.roles.dispatcher.permissions.push('work.submit');
  config.t3 = { environmentId: worker.environment, management: {
    ref: 'i247-management', params: { project: 'fixture', issue },
  } };
  writeFileSync(path, stringify(config));
}

it('updates the bound T3 snapshot through task-reconcile and guards its prior candidate', async () => {
  await withStartupFixture(async ({ config, path }) => {
    configureReconciliation(config, path);
    expect(await reconcileWorkflowRequirements(config, path, actor, issue)).toBeNull();
    await expect(runVerbCommand('task-reconcile', { config: path, project: config.id, role: 'unknown', session: actor.sessionId,
      issue: String(issue) }, ['task-reconcile'], vi.fn())).rejects.toThrow('Forbidden: github.update');
    const { key, assignment } = await bindAssignment(config, path);
    await recordWorkflowCandidate(config, key, assignment, worker, candidate);
    const approve = vi.spyOn(admission, 'approvedWorkflowRequirements').mockReturnValue(revised);
    await expect(reconcileWorkflowRequirements(config, path, { ...actor, sessionId: 'another' }, issue)).rejects.toThrow('assigned T3 implementer');
    approve.mockImplementationOnce(() => { throw new TaskAdmissionBlocked('Maintainer must reapply READY'); });
    expect(observeRequirementsChange(path, assignment)).toEqual({ blocked: 'Maintainer must reapply READY' });
    expect(observeRequirementsChange(path, assignment)).toEqual({ requirements: revised });
    const output = vi.fn<(value: string) => void>();
    await runVerbCommand('task-reconcile', { config: path, project: config.id, role: actor.role, session: actor.sessionId,
      issue: String(issue), format: 'json' }, ['task-reconcile'], output);
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ changed: true, requirements: revised });
    const reconciled = { ...assignment, requirements: revised };
    expect(readWorkflowTaskState(config, path, issue)).toMatchObject({ assignment: reconciled, threadId: worker.threadId, candidate });
    await expect(recordWorkflowCandidate(config, key, assignment, worker, candidate)).rejects.toThrow('no longer matches');
    await expect(requireWorkflowCandidate(config, key, reconciled, candidate)).rejects.toThrow('earlier requirements');
    const fresh = { ...candidate, head: 'c'.repeat(40) };
    await expect(recordWorkflowCandidate(config, key, reconciled, worker, fresh, candidate)).resolves.toEqual(fresh);
    await expect(reconcileWorkflowRequirements(config, path, actor, issue)).resolves.toMatchObject({ changed: false });
    expect(workflowReconciliationStopped(path)).toBe(false);
    approve.mockImplementationOnce(() => { throw new Error('GitHub unavailable'); });
    expect(() => observeRequirementsChange(path, reconciled)).toThrow('GitHub unavailable');
    approve.mockImplementationOnce(() => {
      recordConcurrentStop(config);
      return revised;
    });
    expect(observeRequirementsChange(path, reconciled)).toEqual({ stopped: true });
    expect(workflowReconciliationStopped(path)).toBe(true);
    expect(observeRequirementsChange(path, reconciled)).toEqual({ stopped: true });
    await expect(reconcileWorkflowRequirements(config, path, actor, issue)).rejects.toThrow('STOP is active');
  });
});

it('requires a READY event after the edit before changing an ordinary-policy assignment', async () => {
  await withStartupFixture(async ({ config, path }) => {
    configureReconciliation(config, path);
    const task = { number: issue, html_url: `https://github.com/team/target/issues/${issue}`, state: 'open', body: 'Changed scope',
      labels: [{ name: 'ready' }], user: { type: 'User', node_id: 'author' } };
    const { assignment } = await bindAssignment(config, path);
    expect(() => admission.approvedWorkflowRequirements({ ...config, githubReadiness: undefined }, issue, assignment.requirements))
      .toThrow('configured GitHub repository');
    vi.spyOn(observations, 'github').mockReturnValue(task);
    const empty = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };
    vi.mocked(native.readNativeIssue).mockReturnValue(nativeIssueSchema.parse({
      id: 'issue', number: issue, state: 'OPEN', url: task.html_url, parent: null, issueType: { id: 'task', name: 'Task' },
      blockedBy: empty, blocking: empty, subIssues: empty, issueFieldValues: empty,
    }));
    const timeline = vi.spyOn(graph, 'githubGraphqlRequest');
    const edited = '2026-12-01T12:00:00Z';
    const history = (createdAt: string) => ({ repository: { issue: {
      body: task.body, lastEditedAt: edited, timelineItems: {
        pageInfo: { hasPreviousPage: false, startCursor: null },
        nodes: [{ createdAt, label: task.labels[0], actor: { login: 'maintainer' } }],
      },
    } } });
    timeline.mockReturnValue(history('2026-12-01T11:59:00Z'));
    const blocked = observeRequirementsChange(path, assignment);
    expect('blocked' in blocked && blocked.blocked).toContain('after the latest issue edit');
    await expect(reconcileWorkflowRequirements(config, path, actor, issue)).rejects.toThrow('after the latest issue edit');
    expect(readWorkflowTaskState(config, path, issue)).toMatchObject({ assignment, threadId: worker.threadId });

    timeline.mockReturnValue(history('2026-12-01T12:01:00Z'));
    const observation = observeRequirementsChange(path, assignment);
    expect('requirements' in observation && observation.requirements).toMatch(/^[a-f0-9]{64}$/);
    await expect(reconcileWorkflowRequirements(config, path, actor, issue)).resolves.toMatchObject({ changed: true, ...observation });
    timeline.mockClear();
    await expect(reconcileWorkflowRequirements(config, path, actor, issue)).resolves.toMatchObject({ changed: false });
    expect(timeline).not.toHaveBeenCalled();
  });
});
