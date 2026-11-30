import { writeT3WorkflowJournal } from '../fixtures/workflow-implementation/journal.js';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import * as observations from '../../src/pr/pr-observation.js';
import * as readiness from '../../src/sensors/flow-ready.js';
import * as native from '../../src/native/native-read.js';
import { replaceBodyState } from '../../src/publication/github-body.js';
import { canonicalState } from '../fixtures/github-fixture.js';
import { nativeIssueSchema } from '../../src/native/native-schema.js';
import { recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { readManagementQueueIssue, recordManagementTaskOutcome } from '../../src/runtime/management-observation.js';
import { implementationRoute } from '../../src/task/workflow-implementation.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import { assignWorkflowTask, claimManagementQueuePage, claimWorkflowTask, managementQueueCapacity, managementRoute, observeWorkflowClaim, releaseManagementQueueSlot } from '../../src/task/workflow-task-admission.js';
import { managementKey, readWorkflowTaskState, recordManagementRun, recordWorkflowAssignment, stopManagement } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

vi.mock('../../src/native/native-read.js', async original => ({
  ...await original<typeof import('../../src/native/native-read.js')>(), readNativeIssue: vi.fn(),
}));

const owner = { threadId: 'coordinator', environment: 'fixture' };
const fields = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };
const url = 'https://github.com/team/target/issues/878';
const issue = { number: 878, html_url: url, state: 'open', body: 'Approved work', labels: [{ name: 'ready' }] };

function nativeTask(blockedBy: unknown = fields) {
  return nativeIssueSchema.parse({
    id: 'issue', number: 878, state: 'OPEN', url, parent: null, issueType: { id: 'task', name: 'Task' },
    blockedBy, blocking: fields, subIssues: fields, issueFieldValues: fields,
  });
}

it('requires confirmed startup and creates one durable assignment for unchanged approved scope', async () => {
  await withStartupFixture(async ({ config, path }) => {
    await expect(managementRoute(path)).rejects.toThrow('requires a T3 project and a GitHub repository');
    config.t3 = { environmentId: 'fixture', management: {
      ref: 'i247-management', params: { project: 'fixture', issue: 878 },
    } };
    writeFileSync(path, stringify(config));
    await expect(assignWorkflowTask(path, 879)).rejects.toThrow('not selected');
    await expect(assignWorkflowTask(path, 878)).rejects.toThrow('no confirmed launch');
    const clock = vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValueOnce(30_001);
    try {
      await expect(managementRoute(path)).rejects.toThrow('no confirmed launch');
    } finally {
      clock.mockRestore();
    }
    await recordManagementRun(config, managementKey(path), () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));

    await expect(assignWorkflowTask(path, 878)).rejects.toThrow('No coordinator assignment');
    await expect(managementRoute(path)).rejects.toThrow('must have supervision.read');
    config.roles.dispatcher.permissions.push('supervision.read');
    writeFileSync(path, stringify(config));
    await expect(managementRoute(path)).rejects.toThrow('one configured role with task.assign');
    config.roles.dispatcher.permissions.push('task.assign');
    writeFileSync(path, stringify(config));
    await expect(managementRoute(path)).resolves.toMatchObject({ coordinator: { role: 'dispatcher' } });
    config.t3.management!.intervals = { supervisorWaitMs: 1000, coordinatorWaitMs: 2000 };
    writeFileSync(path, stringify(config));
    await expect(managementRoute(path)).rejects.toThrow('requires distinct supervisor and coordinator roles');
    delete config.t3.management!.intervals;
    writeFileSync(path, stringify(config));
    const coordinator = { threadId: 'coordinator', environment: 'fixture' };
    await expect(claimWorkflowTask(path, 878, { ...coordinator, environment: 'another' })).rejects.toThrow('another environment');
    const authorizeChoice = vi.spyOn(receipts, 'verifyManagementAgentReceipt').mockResolvedValue({ issue: 879 });
    await expect(claimWorkflowTask(path, 878, coordinator)).rejects.toThrow('owner-approved workflow issue');
    authorizeChoice.mockResolvedValue({ issue: 878 });
    const readIssue = vi.spyOn(observations, 'github').mockReturnValue({ ...issue, labels: [] });
    await expect(claimWorkflowTask(path, 878, coordinator)).rejects.toThrow('ready label required');
    readIssue.mockReturnValueOnce({ ...issue, state: 'closed' });
    await expect(claimWorkflowTask(path, 878, coordinator)).rejects.toThrow('Only an open GitHub issue');
    readIssue.mockReturnValueOnce({ ...issue, pull_request: {} });
    await expect(claimWorkflowTask(path, 878, coordinator)).rejects.toThrow('Only an open GitHub issue');
    readIssue.mockReturnValueOnce({ ...issue, body: replaceBodyState(issue.body, { ...canonicalState(878), issue: url }) });
    await expect(claimWorkflowTask(path, 878, coordinator)).rejects.toThrow('already has an active assignment');
    readIssue.mockReturnValue(issue);
    vi.mocked(native.readNativeIssue).mockReturnValue(nativeTask());
    const assignment = await claimWorkflowTask(path, 878, coordinator);
    expect(assignment).toMatchObject({ run: 'run', issue: 878 });
    await expect(recordWorkflowAssignment(config, managementKey(path), 878, () => assignment.requirements, { ...coordinator, run: 'stale-run' })).rejects.toThrow('Coordinator receipt no longer belongs');
    await expect(claimWorkflowTask(path, 878, { ...coordinator, threadId: 'foreign' })).rejects.toThrow('another coordinator');
    expect(assignment.requirements).toMatch(/^[a-f0-9]{64}$/);
    await expect(assignWorkflowTask(path, 878)).resolves.toEqual(assignment);

    readIssue.mockReturnValue({ ...issue, body: 'Changed scope' });
    await expect(assignWorkflowTask(path, 878)).rejects.toThrow('approved requirements changed');
  });
});

it('leaves an unfulfilled coordinator choice unassigned when current admission blocks it', async () => {
  await withStartupFixture(async ({ config, path }) => {
    config.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture', issue: 878 } } };
    config.roles.dispatcher.permissions.push('task.assign');
    writeFileSync(path, stringify(config));
    await recordManagementRun(config, managementKey(path), () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));
    vi.spyOn(receipts, 'verifyManagementAgentReceipt').mockResolvedValue({ issue: 878 });
    const live = vi.spyOn(observations, 'github').mockReturnValue({ ...issue, labels: [] });
    await expect(observeWorkflowClaim(path, 878, owner)).resolves.toMatchObject({
      assignment: null, blocked: expect.stringContaining('ready label required') as unknown,
    });
    live.mockReturnValue({ ...issue, body: replaceBodyState(issue.body, { ...canonicalState(878), issue: url }) });
    await expect(observeWorkflowClaim(path, 878, owner)).resolves.toEqual({
      assignment: null, blocked: 'The GitHub issue already has an active assignment.',
    });
    live.mockReturnValue(issue);
    vi.mocked(native.readNativeIssue).mockReturnValue(nativeTask({ ...fields, nodes: [{ id: 'blocker', number: 99, state: 'OPEN', url: 'https://github.com/team/target/issues/99' }] }));
    await expect(observeWorkflowClaim(path, 878, owner)).resolves.toMatchObject({
      assignment: null, blocked: expect.stringContaining('Open native dependencies') as unknown,
    });
    await expect(assignWorkflowTask(path, 878)).rejects.toThrow('No coordinator assignment');
    live.mockImplementationOnce(() => { throw new Error('GitHub transport disconnected'); });
    await expect(observeWorkflowClaim(path, 878, owner)).rejects.toThrow('GitHub transport disconnected');
    await expect(observeWorkflowClaim(path, 878, { ...owner, environment: 'other' })).rejects.toThrow('another environment');
    vi.mocked(native.readNativeIssue).mockReturnValue(nativeTask());
    await expect(observeWorkflowClaim(path, 878, owner)).resolves.toMatchObject({ assignment: { issue: 878 }, blocked: null });
  });
});


it('waits without blocking on a locked receipt store and returns the authorized run', async () => {
  await withStartupFixture(async ({ config, path }) => {
    prepareContinuousRoute(config, path);
    const key = managementKey(path);
    let releaseReceipt!: () => void;
    const pendingReceipt = new Promise<void>(resolve => { releaseReceipt = resolve; });
    let announceLaunch!: () => void;
    const launching = new Promise<void>(resolve => { announceLaunch = resolve; });
    const launched = recordManagementRun(config, key, async () => {
      announceLaunch();
      await pendingReceipt;
      return { runId: 'authorized-run', workflow: 'i247-management', status: 'running' };
    });
    await launching;
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(`${config.state.directory}/workflow.sqlite`);
    database.exec('BEGIN EXCLUSIVE');
    const routeWhileLocked = managementRoute(path);
    try {
      await new Promise(resolve => setImmediate(resolve));
    } finally {
      database.close();
      releaseReceipt();
    }
    await launched;
    await expect(routeWhileLocked).resolves.toMatchObject({ run: 'authorized-run' });
  });
});

it('refuses STOP set while the launch receipt is pending', async () => {
  await withStartupFixture(async ({ config, path }) => {
    prepareContinuousRoute(config, path);
    const result = expect(managementRoute(path)).rejects.toThrow('STOP is active');
    await stopManagement(config, managementKey(path));
    await result;
  });
});

function prepareContinuousRoute(config: Parameters<typeof recordManagementRun>[0], path: string) {
  config.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture', issue: 878 } } };
  config.roles.dispatcher.permissions.push('supervision.read', 'task.assign');
  writeFileSync(path, stringify(config));
}

it('admits independent work with a large history and revisits a dependency under the same management run', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    const { key, receipt } = await prepareQueue(config, path);
    await expect(recordManagementRun(config, key, () => ({ ...receipt, runId: 'duplicate' }))).rejects.toThrow('different run');
    const observe = vi.spyOn(readiness, 'observeReadyWork').mockImplementation((_config, _active, page) => ({
      states: page?.waiting ? [[879, true]] : [[878, true]], external: [], complete: true, cursor: null,
    }));
    vi.stubEnv('T3CODE_HOME', root);
    writeT3WorkflowJournal(root, [{
      run: { ...receipt, parentRunId: null },
      steps: [{ name: 'coordinator-briefing', kind: 'agent', status: 'completed',
        threadId: owner.threadId, environmentId: owner.environment, result: { briefingRead: true } }],
    }], receipt.runId);
    const delayedUrl = 'https://github.com/team/target/issues/879';
    vi.spyOn(observations, 'github').mockImplementation(resource => resource.endsWith('/879')
      ? { ...issue, number: 879, html_url: delayedUrl, labels: [{ name: 'waiting' }] } : issue);
    let blocker = 'OPEN';
    vi.mocked(native.readNativeIssue).mockImplementation((_repository, number) => number === 878 ? nativeTask() : {
      ...nativeTask({ ...fields, nodes: [{ id: '878', number: 878, state: blocker, url }] }), number: 879, url: delayedUrl,
    });
    const claim = (checkpoint: string, cursor: string | null = null, parent = receipt.runId) =>
      claimManagementQueuePage(path, { parent, checkpoint, cursor, coordinator: owner });
    await expect(claim('other', null, 'duplicate')).rejects.toThrow('another management run');
    expect(managementQueueCapacity(path)).toBe(1);
    const [first, duplicate] = await Promise.all([claim('first'), claim('parallel')]);
    expect([first, duplicate].filter(result => result.assignment)).toHaveLength(1);
    const winner = first.assignment ? first : duplicate;
    expect(readManagementQueueIssue(path, receipt.runId)).toBe(878);
    expect(readManagementQueueIssue(path, 'another-run')).toBeNull();
    expect(winner.assignment).toMatchObject({ run: 'queue-run/issue-878', issue: 878 });
    await expect(claim(first.assignment ? 'first' : 'parallel')).resolves.toEqual(winner);
    await expect(claim('next')).resolves.toMatchObject({ assignment: null, cursor: 'waiting:' });
    await expect(claim('blocked', 'waiting:')).resolves.toMatchObject({ assignment: null, cursor: null });
    blocker = 'CLOSED';
    await expect(claim('still-full', 'waiting:')).resolves.toMatchObject({ assignment: null });
    await releaseManagementQueueSlot(path, winner.assignment!);
    expect(readManagementQueueIssue(path, receipt.runId)).toBeNull();
    const second = await claim('after-close', 'waiting:');
    expect(second.assignment).toMatchObject({ run: 'queue-run/issue-879', issue: 879 });
    await expect(assignWorkflowTask(path, 879)).resolves.toEqual(second.assignment);
    expect(readWorkflowTaskState(config, path, 879)?.assignment).toEqual(second.assignment);
    const readIssue = vi.mocked(observations.github);
    readIssue.mockReturnValueOnce({ ...issue, number: 879, html_url: delayedUrl, body: 'Scope changed' });
    await expect(assignWorkflowTask(path, 879)).rejects.toThrow('approved requirements changed');
    await stopManagement(config, key);
    expect(readManagementQueueIssue(path, receipt.runId)).toBeNull();
    observe.mockClear();
    await expect(claim('stop')).resolves.toMatchObject({ stopped: true });
    expect(observe).not.toHaveBeenCalled();
  });
});

async function prepareQueue(config: Parameters<typeof recordManagementRun>[0], path: string) {
  config.t3 = { environmentId: 'fixture', management: {
    ref: 'i247-management', exclusiveAssignmentAuthority: true, params: { project: 'fixture', taskBase: 'main' },
  } };
  config.roles.dispatcher.permissions.push('task.assign');
  config.tasks.maxActive = 1;
  writeFileSync(path, stringify(config));
  const key = managementKey(path);
  const receipt = { runId: 'queue-run', workflow: 'i247-management', status: 'running' };
  await recordManagementRun(config, key, () => receipt);
  return { key, receipt };
}

it('bounds queue reads and verifies scope, capacity and the selected coordinator on replay', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const claim = (checkpoint: string, cursor: string | null = null) =>
      claimManagementQueuePage(path, { parent: 'queue-run', checkpoint, cursor, coordinator: owner });
    expect(readManagementQueueIssue(path, 'queue-run')).toBeNull();
    await expect(claim('disabled')).rejects.toThrow('Configure exclusive management');
    const { key, receipt } = await prepareQueue(config, path);
    delete config.tasks.maxActive;
    writeFileSync(path, stringify(config));
    expect(managementQueueCapacity(path)).toBeNull();
    config.tasks.maxActive = 1;
    writeFileSync(path, stringify(config));
    const observe = vi.spyOn(readiness, 'observeReadyWork').mockReturnValue(null);
    await expect(claim('busy')).resolves.toMatchObject({ assignment: null, cursor: null });
    for (const [cursor, next, expected] of [
      [null, 'ready-more', 'ready-more'], ['ready-more', 'ready-more', null],
      ['waiting:', 'wait-more', 'waiting:wait-more'], ['waiting:wait-more', null, null],
    ] as const) {
      observe.mockReturnValueOnce({ states: [[878, false]], external: [], complete: false, cursor: next });
      await expect(claim('page', cursor)).resolves.toMatchObject({ cursor: expected });
    }
    observe.mockReturnValue({ states: [[878, true]], external: [], complete: true, cursor: null });
    await expect(claimManagementQueuePage(path, {
      parent: receipt.runId, checkpoint: 'wrong-environment', cursor: null, coordinator: { ...owner, environment: 'foreign' },
    })).rejects.toThrow('another environment');
    vi.spyOn(receipts, 'verifyManagementQueueCoordinator').mockReturnValue({ briefingRead: true });
    vi.spyOn(observations, 'github').mockImplementationOnce(() => { throw new Error('GitHub unavailable'); });
    await expect(claim('transport')).rejects.toThrow('GitHub unavailable');
    const admitted = { parent: receipt.runId, checkpoint: 'persisted', coordinator: owner, issue: 878, requirements: 'retained', external: [] };
    await expect(recordQueueAssignment(config, key, { ...admitted, parent: 'other-run' })).rejects.toThrow('current exclusive management');
    const assignment = await recordQueueAssignment(config, key, admitted);
    await expect(recordQueueAssignment(config, key, { ...admitted, issue: 879 })).resolves.toEqual(assignment);
    await expect(recordManagementTaskOutcome(path, { ...assignment!, issue: 879 }, { reason: 'Unknown task' })).rejects.toThrow('owner-selected issue');
    await expect(recordManagementTaskOutcome(path, { ...assignment!, run: 'other-run/issue-878' }, { reason: 'Wrong run' })).rejects.toThrow('owner-selected issue');
    await expect(recordManagementTaskOutcome(path, assignment!, { reason: 'Blocked task' })).resolves.toBe(true);
    config.roles.dispatcher.permissions.push('work.submit');
    writeFileSync(path, stringify(config));
    expect(implementationRoute(path, 878).branch).toBe('i247/issue-878');
    expect(() => implementationRoute(path, 879)).toThrow('No authorized implementer');
  });
});

afterEach(() => vi.unstubAllEnvs());
