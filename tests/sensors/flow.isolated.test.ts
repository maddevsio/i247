import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { withDeliveryMarker } from '../../src/delivery/delivery-marker.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardState, issue, owned, pull } from '../fixtures/board-fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as tracked from '../../src/config/tracked-config.js';
import { flowFacts, flowBrief } from '../../src/sensors/flow.js';
import * as flow from '../../src/sensors/flow.js';
import { observeCoordinatorFlow } from '../../src/runtime/management-observation.js';
import { managementKey, recordManagementRun, recordWorkflowAssignment } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import * as boards from '../../src/board/board.js';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import * as schedules from '../../src/schedules/schedule-run.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { mockSharedSensorWorker } from '../fixtures/schedule-fixture.js';
import { applyOperational } from '../../src/config/operational-values.js';

function setup() {
  const alternative = tracked.readTrackedConfig('tests/fixtures/workflow-no-acceptor.yaml');
  const config = boardState.config, project = config;
  Object.assign(project.githubReadiness!, { decisions: alternative.githubReadiness!.decisions, taskDefaults: alternative.githubReadiness!.taskDefaults });
  project.workflow = alternative.workflow;
  Object.assign(config.roles, alternative.roles);
  config.topology.actors = { ...config.topology.actors, ...alternative.topology.actors };
  project.tasks.maxActive = 4;
  project.supervision = { featureFreeze: false };
  project.ci.runners = 4;
  project.sensors = { flow: sensorConfigSchema.parse({ thresholds: ['greenWaiting', 'decidedWaiting', 'readyWaiting'].map(path => ({ path, above: 0 })) }) };
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
  return config;
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('names recently readied unassigned sub-issues and excludes ineligible rows', async () => {
  const config = setup();
  config.policy.taskReadyLabel = 'Ready';
  const parent = issue(536), child = issue(633), unblocked = issue(634);
  child.native.parent = parent.native;
  unblocked.native.parent = parent.native;
  child.updated_at = unblocked.updated_at = new Date().toISOString();
  parent.labels = [{ name: 'epic' }];
  const backlog = issue(635), waiting = issue(642);
  const blocked = issue(643), dependency = issue(644);
  backlog.labels = [{ name: 'backlog' }]; waiting.labels = [{ name: 'waiting' }];
  blocked.native.blockedBy.nodes = [dependency.native];
  boardState.issues = [parent, child, unblocked, backlog, waiting, blocked, issue(636, owned(636)), issue(637, null, undefined, 'closed')];
  const board = boards.projectBoard(config, 'example');
  expect(board.tasks.find(task => task.issue === 634)!.dependencies).toEqual({ complete: true, items: [] });
  expect(flowFacts(config, board)).toMatchObject({ readyWaiting: 2, readyIssues: [633, 634], freeSlots: 3 });
  expect(flowFacts(config, board, Date.now(), [], new Set([633]))).toMatchObject({ readyIssues: [634], freeSlots: 2 });
  expect(renderSense(await sense(config, 'example', 'flow'))).toContain('2 ready unassigned (#633 #634) · 3 implementer slots free · Check write conflicts before assignment. · act-now=yes');
});

it('delivers ready issue IDs to the coordinator on the existing threshold schedule', async () => {
  mockSharedSensorWorker();
  const config = setup(), directory = temporaryDirectory('flow-');
  config.root = directory.path;
  config.scheduling = schedulingSchema.parse({ command: ['t3'], threads: { coordinator: 'thread-c' }, schedules: {
    flow: { backend: 'i247', owner: 'coordinator', timing: { kind: 'interval', intervalSeconds: 10 },
      audience: ['coordinator'], contents: { kind: 'sensors', sensors: ['flow'], condition: 'threshold' } },
  } });
  boardState.issues = [issue(1, owned(1, 1)), issue(2)]; boardState.pulls = [pull(1)];
  const send = vi.fn();
  try {
    const messages = await schedules.runSchedules(config, 'example', false, { driver: { send }, now: () => 0 });
    expect(messages.messages).toHaveLength(1);
    expect(messages.messages[0].message).toContain('1 PRs green >20m without decision assignee (#101)');
    expect(messages.messages[0].message).toContain('4/4 runner slots idle (board)');
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ role: 'coordinator', threadId: 'thread-c',
      message: asymmetric.stringContaining('1 ready unassigned (#2); 3 implementer slots free; Check write conflicts before assignment.') }));
    expect((await schedules.runSchedules(config, 'example', false, { driver: { send }, now: () => 10000 })).messages).toEqual([]);
    boardState.issues = []; boardState.pulls = [];
    expect((await schedules.runSchedules(config, 'example', false, { driver: { send }, now: () => 20000 })).messages).toEqual([]);
    expect(send).toHaveBeenCalledOnce();
    boardState.issues = [issue(1, owned(1, 1))]; boardState.pulls = [pull(1)];
    const greenOnly = await schedules.runSchedules(config, 'example', false, { driver: { send }, now: () => 30000 });
    expect(greenOnly.messages).toHaveLength(1);
    expect(greenOnly.messages[0].message).not.toContain('Check write conflicts');
  } finally { directory.remove(); }
});

it('counts decided waits and deduplicates running jobs, respecting decision owners and occupied slots', () => {
  const config = setup();
  const decided = owned(1, 2);
  decided.decisionAssignments[0].role = 'inspector';
  decided.decisions[0].role = 'inspector';
  const assigned = owned(2, 1);
  assigned.decisionAssignments.push({ ...assigned.assignment!, id: 'review', role: 'inspector', scope: ['TASK-REVIEW'] });
  boardState.issues = [issue(1, decided), issue(2, assigned), issue(3)]; boardState.pulls = [pull(1), pull(2)];
  const board = boards.projectBoard(config, 'example');
  const job = { id: 1, status: 'in_progress' } as NonNullable<typeof board.tasks[0]['ci']>['jobs'][number];
  board.tasks.forEach(task => { if (task.ci) task.ci.jobs = [job]; });
  expect(flowFacts(config, board)).toMatchObject({ decidedPrs: [101], greenWaiting: 0, idleRunners: 3, readyWaiting: 1 });
  config.tasks.maxActive = 1;
  const full = flowFacts(config, board);
  expect(full).toMatchObject({ freeSlots: 0, readyWaiting: 0, readyIssues: [] });
  expect(flowBrief(full)).not.toContain('Check write conflicts');
  delete config.tasks.maxActive;
  const unknown = flowFacts(config, board);
  expect(unknown).toMatchObject({ freeSlots: null, readyWaiting: 0, readyIssues: [] });
  expect(flowBrief(unknown)).toContain('unknown implementer slots');
  expect(flowBrief(unknown)).not.toContain('Check write conflicts');
});

it('keeps recent, unknown, non-green and unconfigured decision observations quiet', () => {
  const config = setup();
  boardState.issues = [issue(1, owned(1, 1)), issue(2), issue(3, owned(3))]; boardState.pulls = [pull(1), pull(3)];
  const board = boards.projectBoard(config, 'example');
  const task = board.tasks[0];
  task.readiness!.rows[0].requiredForDelivery = false;
  delete config.workflow;
  expect(flowFacts(config, board).decidedWaiting).toBe(0);
  task.ci!.run!.updated_at = new Date().toISOString();
  board.tasks[1].updatedAt = 'unknown';
  expect(flowFacts(config, board).greenWaiting).toBe(0);
  task.ci!.run = null;
  expect(flowFacts(config, board).greenWaiting).toBe(0);
  task.ci = null;
  expect(flowFacts(config, board).greenWaiting).toBe(0);
  task.readiness = null;
  expect(flowFacts(config, board).greenWaiting).toBe(0);
  delete config.workflow;
  delete config.sensors;
  expect(flowFacts(config, board).greenWaiting).toBe(0);
});

it('validates operational waiting age and count thresholds', () => {
  const config = setup();
  const changed = applyOperational(config, 'example', { 'sensors.flow.waitingMinutes': 5, 'sensors.flow.thresholds': [{ path: 'greenWaiting', above: 2 }] });
  expect(changed.sensors!.flow.waitingMinutes).toBe(5);
  expect(() => applyOperational(config, 'example', { 'sensors.flow.waitingMinutes': -1 })).toThrow();
});


it('reports only deliver-owned markers as delivering, leaving standalone CI actionable', async () => {
  const config = setup(), directory = temporaryDirectory('flow-delivery-');
  const project = config;
  project.root = directory.path;
  const state = join(directory.path, project.delivery.queue.stateDirectory);
  mkdirSync(state, { recursive: true });
  const decided = owned(1, 2);
  decided.decisionAssignments[0].role = 'inspector'; decided.decisions[0].role = 'inspector';
  boardState.issues = [issue(1, decided)]; boardState.pulls = [pull(1)];
  const board = boards.projectBoard(config, 'example'), head = board.tasks[0].pr!.head;
  const digest = async () => renderSense(await sense(config, 'example', 'flow'));
  try {
    for (const extension of ['dispatch', 'merge-result', 'json']) {
      writeFileSync(join(state, 'ci.' + extension), JSON.stringify({ pr: 101, head, sha: head }));
    }
    expect(await digest()).toContain('act-now=yes');
    await withDeliveryMarker(project, 101, 'b'.repeat(40), async () => {
      expect(await digest()).toContain('act-now=yes');
    });
    await withDeliveryMarker(project, 101, head, async () => {
      expect(await digest()).toContain('1 delivering (#101)');
      expect(await digest()).toContain('act-now=no');
    });
    expect(await digest()).toContain('1 decided not delivering (#101)');
    expect(await digest()).toContain('act-now=yes');
  } finally { directory.remove(); }
});

it('keeps the slot available when the open board contains issues with historical workflow receipts', async () => {
  const config = setup();
  config.tasks.maxActive = 1;
  boardState.issues = [issue(901), issue(902), issue(903)];
  const board = boards.projectBoard(config, config.id);

  await withStartupFixture(async ({ config: installation, path }) => {
    const run = 'current-run', key = managementKey(path);
    await recordManagementRun(installation, key, () => ({ runId: run, workflow: 'i247-management', status: 'running' }));
    await recordWorkflowAssignment(installation, key, 902, () => 'current requirements');
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const database = new DatabaseSync(join(installation.state.directory, 'workflow.sqlite'));
    try {
      database.prepare('INSERT INTO workflow_assignment VALUES (?, ?, ?)').run('ended-run', 901, 'old requirements');
      const observe = vi.spyOn(flow, 'observeFlow').mockImplementation((_config, _project, active) => flowFacts(config, board, Date.now(), [], active));
      expect(observeCoordinatorFlow(path, run, [])?.wouldWake).toEqual([]);
      expect(observe.mock.lastCall?.[2]).toEqual(new Set([902]));

      database.prepare('INSERT INTO workflow_delivery VALUES (?, ?, ?, ?, ?, ?, ?, 1)')
        .run(run, 'maddevsio/i247', 904, 'head', 'main', 'base', 'tested');
      expect(observeCoordinatorFlow(path, run, [])?.wouldWake).toEqual([901, 902, 903]);
      expect(observe.mock.lastCall?.[2]).toEqual(new Set());
    } finally {
      database.close();
    }
  });
});
