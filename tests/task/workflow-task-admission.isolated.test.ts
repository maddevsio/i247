import { writeT3WorkflowJournal } from '../fixtures/workflow-implementation/journal.js';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import * as observations from '../../src/pr/pr-observation.js';
import * as readiness from '../../src/sensors/flow-ready.js';
import * as native from '../../src/native/native-read.js';
import { replaceBodyState } from '../../src/publication/github-body.js';
import { requirements } from '../../src/publication/github-requirements.js';
import { canonicalState } from '../fixtures/github-fixture.js';
import { nativeIssueSchema } from '../../src/native/native-schema.js';
import { recordQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { readManagementQueueIssue, recordManagementTaskOutcome } from '../../src/runtime/management-observation.js';
import { implementationRoute } from '../../src/task/workflow-implementation.js';
import * as receipts from '../../src/runtime/workflow-receipts.js';
import { admitManagementQueueIssue, recoverManagementQueueIssue, observeManagementQueue, assignWorkflowTask, claimWorkflowTask, managementQueueCapacity, managementRoute, observeWorkflowClaim, releaseManagementQueueSlot } from '../../src/task/workflow-task-admission.js';
import { managementKey, readWorkflowTaskState, recordManagementRun, recordWorkflowAssignment, stopManagement } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

vi.mock('../../src/native/native-read.js', async original => ({
  ...await original<typeof import('../../src/native/native-read.js')>(), readNativeIssue: vi.fn(),
}));

const owner = { threadId: 'coordinator', environment: 'fixture' };
const fields = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };
const url = 'https://github.com/team/target/issues/878';
const issue = { number: 878, html_url: url, state: 'open', body: 'Approved work', labels: [{ name: 'ready' }], user: { type: 'User', node_id: 'author' } };
const approvals = { 878: { authorId: issue.user.node_id, requirements: requirements(issue.body).hash } };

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
    config.githubReadiness!.intakeApprovals = approvals;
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
    readIssue.mockReturnValueOnce({ ...issue, user: { type: 'Bot', node_id: issue.user.node_id } });
    await expect(claimWorkflowTask(path, 878, coordinator)).rejects.toThrow('maintainer for intake triage');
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
    config.githubReadiness!.intakeApprovals = approvals;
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

async function prepareQueue(config: Parameters<typeof recordManagementRun>[0], path: string) {
  config.t3 = { environmentId: 'fixture', management: {
    ref: 'i247-management', exclusiveAssignmentAuthority: true, params: { project: 'fixture', taskBase: 'main' },
  } };
  config.roles.dispatcher.permissions.push('task.assign');
  config.tasks.maxActive = 1;
  config.githubReadiness!.intakeApprovals = approvals;
  writeFileSync(path, stringify(config));
  const key = managementKey(path);
  const receipt = { runId: 'queue-run', workflow: 'i247-management', status: 'running' };
  await recordManagementRun(config, key, () => receipt);
  return { key, receipt };
}

it('bounds queue observation and skips unknown or full occupancy', async () => {
  await withStartupFixture(async ({ config, path }) => {
    expect(managementQueueCapacity(path)).toBeNull();
    await expect(observeManagementQueue(path, 'queue-run', null)).rejects.toThrow('Configure tasks.maxActive');
    const { receipt } = await prepareQueue(config, path);
    delete config.t3!.management!.exclusiveAssignmentAuthority;
    delete config.tasks.maxActive;
    writeFileSync(path, stringify(config));
    expect(managementQueueCapacity(path)).toBeNull();
    expect(readManagementQueueIssue(path, receipt.runId)).toBeNull();
    config.tasks.maxActive = 1;
    writeFileSync(path, stringify(config));
    expect(managementQueueCapacity(path)).toBe(1);
    const observe = vi.spyOn(readiness, 'observeReadyWork').mockReturnValue(null);
    const read = (cursor: string | null = null) => observeManagementQueue(path, receipt.runId, cursor);
    await expect(observeManagementQueue(path, 'other-run', null)).rejects.toThrow('another management run');
    await expect(read()).resolves.toMatchObject({ candidates: [], slots: null, cursor: null });
    for (const [cursor, next, expected] of [
      [null, 'ready-more', 'ready-more'], ['ready-more', 'ready-more', null],
      ['waiting:', 'wait-more', 'waiting:wait-more'], ['waiting:wait-more', null, null],
    ] as const) {
      observe.mockReturnValueOnce({ states: [[878, false]], external: [], complete: false, cursor: next });
      await expect(read(cursor)).resolves.toMatchObject({ cursor: expected });
    }
    observe.mockReturnValueOnce({ states: [[878, true]], external: [901], complete: true, cursor: null });
    await expect(read()).resolves.toMatchObject({ candidates: [], slots: 0 });
    observe.mockReturnValueOnce({ states: [], external: [], complete: true, cursor: null });
    await expect(read('waiting:')).resolves.toMatchObject({ candidates: [], slots: 1, cursor: null });
  });
});

afterEach(() => vi.unstubAllEnvs());

function queueJournal(root: string, receipt: Awaited<ReturnType<typeof prepareQueue>>['receipt'], selection: string) {
  return (issues?: number[], step = selection) => writeT3WorkflowJournal(root, [{
    run: { ...receipt, parentRunId: null }, steps: [
      { name: 'coordinator-briefing', kind: 'agent', status: 'completed', threadId: owner.threadId,
        environmentId: owner.environment, result: { briefingRead: true } },
      ...(issues ? [{ name: step, kind: 'agent' as const, status: 'completed' as const, threadId: owner.threadId,
        environmentId: owner.environment, result: { issues } }] : []),
    ],
  }], receipt.runId);
}

it('admits only recorded selections against current approval, capacity and STOP', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    const { key, receipt } = await prepareQueue(config, path);
    const observe = vi.spyOn(readiness, 'observeReadyWork').mockReturnValue({
      states: [[878, true]], external: [], complete: true, cursor: null,
    });
    const input = { parent: receipt.runId, step: 'queue-1-select', coordinator: owner, candidates: [878], slots: 1, issue: 878 };
    vi.stubEnv('T3CODE_HOME', root);
    const journal = queueJournal(root, receipt, input.step);
    await expect(observeManagementQueue(path, receipt.runId, null)).resolves.toMatchObject({ slots: 1, candidates: [878] });
    expect(readWorkflowTaskState(config, path, 878)).toBeNull();
    journal();
    await expect(admitManagementQueueIssue(path, input)).rejects.toThrow('agent receipt');
    await expect(admitManagementQueueIssue(path, { ...input, step: 'coordinator-briefing' })).rejects.toThrow('checkpoint');
    await expect(admitManagementQueueIssue(path, { ...input, coordinator: { ...owner, environment: 'foreign' } })).rejects.toThrow('another environment');
    journal([878, 878]);
    await expect(admitManagementQueueIssue(path, { ...input, slots: 2 })).resolves.toBeNull();
    await expect(admitManagementQueueIssue(path, input)).resolves.toBeNull();
    journal([879]);
    await expect(admitManagementQueueIssue(path, input)).resolves.toBeNull();
    journal([878]);
    observe.mockReturnValueOnce(null);
    await expect(admitManagementQueueIssue(path, input)).resolves.toBeNull();
    observe.mockReturnValueOnce({ states: [], external: [901], complete: true, cursor: null });
    const live = vi.spyOn(observations, 'github').mockReturnValue(issue);
    vi.mocked(native.readNativeIssue).mockReturnValue(nativeTask());
    await expect(admitManagementQueueIssue(path, input)).resolves.toBeNull();
    live.mockImplementationOnce(() => { throw new Error('GitHub unavailable'); });
    await expect(admitManagementQueueIssue(path, input)).rejects.toThrow('GitHub unavailable');
    live.mockReturnValueOnce({ ...issue, labels: [] });
    await expect(admitManagementQueueIssue(path, input)).resolves.toBeNull();
    vi.mocked(native.readNativeIssue).mockReturnValueOnce(nativeTask({
      ...fields, nodes: [{ id: '901', number: 901, state: 'OPEN', url: 'https://github.com/team/target/issues/901' }],
    }));
    await expect(admitManagementQueueIssue(path, input)).resolves.toBeNull();
    const admitted = await admitManagementQueueIssue(path, input);
    expect(admitted).toMatchObject({ issue: 878, run: 'queue-run/issue-878' });
    await expect(admitManagementQueueIssue(path, input)).resolves.toEqual(admitted);
    await expect(observeManagementQueue(path, receipt.runId, null)).resolves.toMatchObject({ slots: 0, candidates: [] });
    await verifyQueuedAssignment(config, path, receipt.runId, admitted!);
    const duplicate = { ...input, step: 'queue-2-select' };
    journal([878], duplicate.step);
    await expect(admitManagementQueueIssue(path, duplicate)).resolves.toBeNull();
    journal([878]);
    await stopManagement(config, key);
    await expect(admitManagementQueueIssue(path, input)).rejects.toThrow('STOP is active');
    await expect(observeManagementQueue(path, receipt.runId, null)).resolves.toMatchObject({ stopped: true, slots: null });
  });
});

async function verifyQueuedAssignment(config: Parameters<typeof recordManagementRun>[0], path: string, parent: string,
  assignment: Awaited<ReturnType<typeof assignWorkflowTask>>) {
  expect(readManagementQueueIssue(path, parent)).toBe(878);
  expect(readManagementQueueIssue(path, 'other-run')).toBeNull();
  config.roles.dispatcher.permissions.push('work.submit');
  writeFileSync(path, stringify(config));
  expect(implementationRoute(path, 878).branch).toBe('i247/issue-878');
  expect(() => implementationRoute(path, 879)).toThrow('No authorized implementer');
  await expect(assignWorkflowTask(path, 878)).resolves.toEqual(assignment);
  vi.mocked(observations.github).mockReturnValueOnce({ ...issue, body: 'Scope changed' });
  await expect(assignWorkflowTask(path, 878)).rejects.toThrow('approved requirements changed');
  await expect(recordManagementTaskOutcome(path, { ...assignment, issue: 879 }, { reason: 'Unknown task' })).rejects.toThrow('owner-selected issue');
  await expect(recordManagementTaskOutcome(path, assignment, { reason: 'Blocked task' })).resolves.toBe(true);
  await releaseManagementQueueSlot(path, assignment);
  expect(readManagementQueueIssue(path, parent)).toBeNull();
}

it('rechecks local slots under the active management writer lock', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    const input = { parent: 'queue-run', step: 'queue-1-select', coordinator: owner, candidates: [878, 879], slots: 2, issue: 878 };
    await expect(admitManagementQueueIssue(path, input)).rejects.toThrow('Configure GitHub readiness and tasks.maxActive');
    const { key, receipt } = await prepareQueue(config, path);
    vi.stubEnv('T3CODE_HOME', root);
    queueJournal(root, receipt, input.step)([878, 879]);
    vi.spyOn(readiness, 'observeReadyWork').mockReturnValue({ states: [], external: [], complete: true, cursor: null });
    vi.spyOn(observations, 'github').mockReturnValue({ ...issue, labels: [{ name: 'waiting' }] });
    vi.mocked(native.readNativeIssue).mockReturnValue(nativeTask());
    const admitted = await admitManagementQueueIssue(path, input);
    expect(admitted?.issue).toBe(878);
    await expect(admitManagementQueueIssue(path, { ...input, issue: 879 })).resolves.toBeNull();
    queueJournal(root, receipt, input.step)([878]);
    await expect(admitManagementQueueIssue(path, { ...input, issue: 879 })).resolves.toBeNull();
    expect(readWorkflowTaskState(config, path, 879)).toBeNull();
    expect(recoverManagementQueueIssue(path, input)).toEqual(admitted);
    expect(recoverManagementQueueIssue(path, { ...input, issue: 879 })).toBeNull();
    await expect(recordQueueAssignment(config, key, {
      parent: 'stale-run', coordinator: owner, checkpoint: 'stale-selection', issue: 879,
    }, () => null)).rejects.toThrow('current management run');
  });
});
