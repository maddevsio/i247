import { withDeliveryMarker } from '../../src/delivery/delivery-marker.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardState, issue, owned, pull } from '../fixtures/board-fixture.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as tracked from '../../src/config/tracked-config.js';
import { flowFacts, flowBrief } from '../../src/sensors/flow.js';
import * as boards from '../../src/board/board.js';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { sensorConfigSchema } from '../../src/sensors/sensor-config.js';
import * as schedules from '../../src/schedules/schedule-run.js';
import { schedulingSchema } from '../../src/schedules/schedule-config.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { applyOperational } from '../../src/config/operational-values.js';

function setup() {
  const alternative = tracked.readTrackedConfig('tests/fixtures/workflow-no-acceptor.yaml');
  const config = boardState.config, project = config.projects.example;
  Object.assign(project.githubReadiness!, { decisions: alternative.projects.compact.githubReadiness!.decisions, taskDefaults: alternative.projects.compact.githubReadiness!.taskDefaults });
  project.workflow = alternative.projects.compact.workflow;
  Object.assign(config.roles, alternative.roles);
  project.supervision = { maxActiveImplementers: 4, featureFreeze: false };
  project.ci.runners = 4;
  project.sensors = { flow: sensorConfigSchema.parse({ thresholds: ['greenWaiting', 'decidedWaiting', 'readyWaiting'].map(path => ({ path, above: 0 })) }) };
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
  return config;
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('counts recently readied unassigned sub-issues and tasks with removed dependencies', async () => {
  const config = setup();
  config.projects.example.policy.taskReadyLabel = 'Ready';
  const parent = issue(536), child = issue(633), unblocked = issue(634);
  child.native.parent = parent.native;
  unblocked.native.parent = parent.native;
  child.updated_at = unblocked.updated_at = new Date().toISOString();
  parent.labels = [{ name: 'epic' }];
  const backlog = issue(635), waiting = issue(642);
  backlog.labels = [{ name: 'backlog' }]; waiting.labels = [{ name: 'waiting' }];
  boardState.issues = [parent, child, unblocked, backlog, waiting, issue(636, owned(636)), issue(637, null, undefined, 'closed')];
  const board = boards.projectBoard(config, 'example');
  expect(board.tasks.find(task => task.issue === 634)!.dependencies).toEqual({ complete: true, items: [] });
  expect(flowFacts(config, 'example', board)).toMatchObject({ readyWaiting: 2, freeSlots: 3 });
  expect(renderSense(await sense(config, 'example', 'flow'))).toContain('2 ready unassigned · 3 implementer slots free · act-now=yes');
});

it('delivers a threshold digest from a green undecided board and stays quiet without waiting work', async () => {
  const config = setup(), directory = temporaryDirectory('flow-');
  config.projects.example.root = directory.path;
  config.projects.example.scheduling = schedulingSchema.parse({ command: ['t3'], threads: { coordinator: 'thread-c' }, schedules: {
    flow: { sensors: ['flow'], audience: ['coordinator'], condition: 'threshold', intervalSeconds: 10 },
  } });
  boardState.issues = [issue(1, owned(1, 1)), issue(2)]; boardState.pulls = [pull(1)];
  const send = vi.fn();
  try {
    const line = renderSense(await sense(config, 'example', 'flow'));
    expect(line).toContain('1 PRs green >20m without decision assignee (#101)');
    expect(line).toContain('4/4 runner slots idle (board)');
    expect(line).toContain('1 ready unassigned · 3 implementer slots free · act-now=yes');
    const messages = await schedules.runSchedules(config, 'example', false, { driver: { send }, now: () => 0 });
    expect(messages.messages).toHaveLength(1);
    expect(send).toHaveBeenCalledOnce();
    boardState.issues = []; boardState.pulls = [];
    expect((await schedules.runSchedules(config, 'example', false, { driver: { send }, now: () => 10000 })).messages).toEqual([]);
    expect(send).toHaveBeenCalledOnce();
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
  expect(flowFacts(config, 'example', board)).toMatchObject({ decidedPrs: [101], greenWaiting: 0, idleRunners: 3, readyWaiting: 1 });
  config.projects.example.supervision!.maxActiveImplementers = 1;
  expect(flowFacts(config, 'example', board)).toMatchObject({ freeSlots: 0, readyWaiting: 0 });
  delete config.projects.example.supervision;
  expect(flowBrief(flowFacts(config, 'example', board))).toContain('unknown implementer slots');
});

it('keeps recent, unknown, non-green and unconfigured decision observations quiet', () => {
  const config = setup();
  boardState.issues = [issue(1, owned(1, 1)), issue(2), issue(3, owned(3))]; boardState.pulls = [pull(1), pull(3)];
  const board = boards.projectBoard(config, 'example');
  const task = board.tasks[0];
  task.readiness!.rows[0].requiredForDelivery = false;
  delete config.projects.example.workflow;
  expect(flowFacts(config, 'example', board).decidedWaiting).toBe(0);
  task.ci!.run!.updated_at = new Date().toISOString();
  board.tasks[1].updatedAt = 'unknown';
  expect(flowFacts(config, 'example', board).greenWaiting).toBe(0);
  task.ci!.run = null;
  expect(flowFacts(config, 'example', board).greenWaiting).toBe(0);
  task.ci = null;
  expect(flowFacts(config, 'example', board).greenWaiting).toBe(0);
  task.readiness = null;
  expect(flowFacts(config, 'example', board).greenWaiting).toBe(0);
  delete config.projects.example.workflow;
  delete config.projects.example.sensors;
  expect(flowFacts(config, 'example', board).greenWaiting).toBe(0);
});

it('validates operational waiting age and count thresholds', () => {
  const config = setup();
  const changed = applyOperational(config, 'example', { 'sensors.flow.waitingMinutes': 5, 'sensors.flow.thresholds': [{ path: 'greenWaiting', above: 2 }] });
  expect(changed.projects.example.sensors!.flow.waitingMinutes).toBe(5);
  expect(() => applyOperational(config, 'example', { 'sensors.flow.waitingMinutes': -1 })).toThrow();
});


it('reports only deliver-owned markers as delivering, leaving standalone CI actionable', async () => {
  const config = setup(), directory = temporaryDirectory('flow-delivery-');
  const project = config.projects.example;
  project.root = directory.path;
  const state = join(directory.path, project.deliveryQueue.stateDirectory);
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
