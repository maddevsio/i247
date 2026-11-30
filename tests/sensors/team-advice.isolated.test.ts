import { expect, it } from 'vitest';
import { boardState, issue, owned } from '../fixtures/board-fixture.js';
import { throttleNow, throttlePolicy, throttleSnapshot } from '../fixtures/throttle-fixture.js';
import { projectBoard } from '../../src/board/board.js';
import { projectTaskFacts } from '../../src/task/task-status.js';
import { taskFromIssue } from '../../src/task/task-observation.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { evaluateTeamAdvice, scheduledTeamAdvice } from '../../src/sensors/team-advice.js';
import { projectThreadObservation } from '../../src/sensors/thread-observation/observation.js';
import { snapshot } from './thread-observation/fixtures.js';
import type { CoreState } from '../../src/config/state/state-schema.js';
import { sensorConfigSchema, teamAdviceSettings } from '../../src/config/sensor-config.js';
import { augmentSenseReport, sense } from '../../src/sensors/sense.js';
import { scheduleComparison } from '../../src/schedules/schedule-comparison.js';
import { renderBoard } from '../../src/board/render-board.js';
import { parseConfig } from '../../src/config/config.js';
import { validateConfigReferences } from '../../src/config/config-validation.js';

type Input = Parameters<typeof evaluateTeamAdvice>[0];
const at = new Date(throttleNow).toISOString();

function setup(numbers = [1]): Input {
  const config = boardState.config;
  delete config.tasks.maxActive;
  config.roles.builder = { ...config.roles.implementer, candidates: ['default'] };
  config.capacity.throttle = throttlePolicy();
  boardState.issues = numbers.map(number => issue(number));
  return { config, now: throttleNow, board: projectBoard(config, config.id, throttleNow), capacity: throttleSnapshot(80),
    core: { lifecycle: 'initialized', recovery: { hold: false }, stop: null } as CoreState,
    runtime: [], facts: [], settings: { desiredProductive: 2, workerRoles: ['builder'], routes: [
      { condition: 'confirmed-opportunity', advice: 'action-or-reason', enabled: true, recipients: ['dispatcher'] },
      { condition: 'uncertain-opportunity', advice: 'check-applicability', enabled: true, recipients: ['dispatcher'] },
      { condition: 'planning-need', advice: 'plan-independent-work', enabled: true, recipients: ['planner'] },
    ] } };
}

function worker(input: Input, number: number, progress: string | null = null) {
  const state = owned(number);
  state.assignment!.role = 'builder';
  state.assignment!.sessionId = `worker-${number}`;
  state.execution = { assignmentId: state.assignment!.id, workCycle: 1, startedAt: at, progressedAt: at, progress,
    input: 'Task', output: 'Result', resources: [`file-${number}`], checkpointDue: null, wait: null, next: 'Implement' };
  const source = issue(number, state);
  const facts = projectTaskFacts(readinessForIssue(input.config.githubReadiness!, number), taskFromIssue({ ...source, state: 'open' }),
    { complete: true, items: [] }, input.now, () => null);
  boardState.issues.push(source);
  input.board = projectBoard(input.config, input.config.id, input.now);
  input.facts = [...input.facts!, facts];
  const raw = snapshot();
  raw.now = at; raw.context = null; raw.queue = null; raw.questions = null;
  raw.subject = { role: 'builder', instance: `instance-${number}`, threadId: state.assignment!.sessionId, bindingSource: 'runtime-registered' };
  raw.runtime!.observedAt = at;
  raw.runtime!.thread.threadId = state.assignment!.sessionId;
  raw.runtime!.thread.activeRunId = `run-${number}`;
  const runtime = projectThreadObservation(raw);
  input.runtime = [...input.runtime!, runtime];
  return { facts, runtime, row: input.board.tasks.find(row => row.issue === number)! };
}

function configure(input: Input) {
  for (const role of ['dispatcher', 'planner']) {
    input.config.roles[role] = { ...input.config.roles.coordinator };
    input.config.topology.actors = { ...input.config.topology.actors, [role]: { placement: 'standalone' } };
  }
  input.config.topology.actors = { ...input.config.topology.actors, builder: { placement: 'delegate', parent: 'coordinator' } };
  input.config.sensors = { ...input.config.sensors, board: sensorConfigSchema.parse({ teamAdvice: input.settings }) };
}

it('uses the same acquired board with zero incremental GitHub requests and no hidden fallback', () => {
  const input = setup([1, 2, 3, 4]);
  const before = [...boardState.calls];
  const result = evaluateTeamAdvice(input);
  expect(result.advice).toMatchObject([{ condition: 'uncertain-opportunity', kind: 'check-applicability', role: 'dispatcher', issues: [1, 2, 3] }]);
  expect(result.advice[0].message).toContain('#1: fresh eligible worker capacity is unconfirmed, resource conflicts are unverified, admission is unconfirmed.');
  expect(result.advice[0].message).toMatch(/Decide using the available evidence\.$/);
  expect(evaluateTeamAdvice({ ...input, board: null })).toMatchObject({ productive: null, waiting: null, unknown: null, advice: [] });
  expect(evaluateTeamAdvice({ ...input, capacity: undefined, facts: null, runtime: null }).advice).toEqual(result.advice);
  const partial = { ...input, facts: null };
  const team = evaluateTeamAdvice(partial);
  const first = scheduledTeamAdvice(partial, team, undefined, 'dispatcher');
  expect(first.memory).toMatchObject({ response: null, emitted: 'initial' });
  const receipt = { at: partial.now, data: '', active: true, failed: false, teamAdvice: first.memory };
  expect(scheduledTeamAdvice(partial, team, receipt, 'dispatcher')).toMatchObject({
    evaluation: { advice: [] }, memory: { emitted: 'none' }, freshAdvice: false,
  });
  expect(boardState.calls).toEqual(before);
  expect(before.length).toBeGreaterThan(0);
});

it('does not propose active workflow issues or assignments with unknown occupancy', () => {
  const input = setup([1, 2]);
  input.board!.workflowAssignments = [1];
  expect(evaluateTeamAdvice(input).advice).toMatchObject([{ issues: [2] }]);
  input.board!.workflowAssignments = null;
  expect(evaluateTeamAdvice(input).advice).toEqual([]);
});

it('requires fresh substantive checkpoints plus runtime evidence and counts a worker session once', () => {
  const input = setup();
  const active = worker(input, 10, 'Implemented evaluator');
  const waiting = worker(input, 11, 'Awaiting review');
  waiting.facts.execution!.wait = 'Waiting for independent decision';
  worker(input, 12);
  input.board!.tasks.push(active.row);
  expect(evaluateTeamAdvice(input)).toMatchObject({ productive: 1, waiting: 1, unknown: 1, workers: [
    { issue: 10, role: 'builder', state: 'productive' }, { issue: 11, state: 'wait' }, { issue: 12, state: 'unknown' },
  ] });
  active.runtime.queue.runtime!.observedAt = 'invalid';
  expect(evaluateTeamAdvice(input).productive).toBe(0);
  active.runtime.queue.runtime!.observedAt = at;
  active.facts.execution!.progressedAt = new Date(input.now + 1).toISOString();
  expect(evaluateTeamAdvice(input).productive).toBe(0);
  active.facts.execution!.progressedAt = new Date(input.now - input.config.policy.capacityFreshMs - 1).toISOString();
  expect(evaluateTeamAdvice(input).productive).toBe(0);
});

it('keeps assignment and active-run existence unknown without current owning evidence', () => {
  const input = setup();
  const { facts, runtime } = worker(input, 10, 'Implemented');
  facts.execution!.assignmentId = 'old-assignment';
  expect(evaluateTeamAdvice(input)).toMatchObject({ productive: 0, unknown: 1 });
  runtime.queue.runtime!.execution = 'thread-wait';
  expect(evaluateTeamAdvice(input).waiting).toBe(1);
  runtime.queue.runtime!.execution = 'runtime-request-wait-unclassified';
  expect(evaluateTeamAdvice(input).unknown).toBe(1);
  input.runtime = null;
  expect(evaluateTeamAdvice(input).unknown).toBe(1);
  input.facts = null;
  expect(evaluateTeamAdvice(input).unknown).toBe(1);
});

it('keeps productive target distinct from the assignment ceiling and honors STOP and recovery', () => {
  const input = setup();
  worker(input, 10, 'Implemented');
  input.settings.desiredProductive = 1;
  expect(evaluateTeamAdvice(input)).toMatchObject({ productive: 1, hardLimit: null, advice: [] });
  input.settings.desiredProductive = 3;
  input.config.tasks.maxActive = 1;
  expect(evaluateTeamAdvice(input)).toMatchObject({ desiredProductive: 3, hardLimit: 1, advice: [] });
  delete input.config.tasks.maxActive;
  input.core!.stop = { active: true, source: 'Owner STOP' };
  expect(evaluateTeamAdvice(input).advice).toEqual([]);
  input.core!.stop.active = false;
  input.core!.recovery.hold = true;
  expect(evaluateTeamAdvice(input).advice).toEqual([]);
});

it('routes blocked-queue planning to configured roles and disables routes explicitly', () => {
  const input = setup([1, 2]);
  input.board!.tasks[0].dependencies = { complete: true, items: [{ number: 9, state: 'open', satisfied: false, reference: 'https://github.com/maddevsio/i247/issues/9' }] };
  input.board!.tasks[1].labels = ['backlog'];
  expect(evaluateTeamAdvice(input).advice).toMatchObject([{ condition: 'planning-need', kind: 'plan-independent-work', role: 'planner', issues: [] }]);
  input.settings.routes[2].enabled = false;
  expect(evaluateTeamAdvice(input).advice).toEqual([]);
});

it('does not prescribe planning when unclassified workers could already meet the target', () => {
  const input = setup([]);
  input.settings.desiredProductive = 1;
  worker(input, 10);
  expect(evaluateTeamAdvice(input)).toMatchObject({ productive: 0, unknown: 1, opportunity: null, advice: [] });
});

it('does not upgrade actual unassigned resource-unknown projections to action advice', () => {
  const input = setup();
  const facts = projectTaskFacts(readinessForIssue(input.config.githubReadiness!, 1), taskFromIssue({ ...issue(1), state: 'open' }),
    { complete: true, items: [] }, input.now, () => null);
  input.facts = [facts];
  expect(facts.advisory.conflicts.state).toBe('unknown');
  expect(evaluateTeamAdvice(input).advice[0].kind).toBe('check-applicability');
  input.board!.tasks[0].dependencies.complete = false;
  expect(evaluateTeamAdvice(input).advice[0].kind).toBe('check-applicability');
});

it('requires every positive observation before offering one named action or concrete deferral', () => {
  const input = setup([1, 2]);
  const facts = projectTaskFacts(readinessForIssue(input.config.githubReadiness!, 1), taskFromIssue({ ...issue(1), state: 'open' }),
    { complete: true, items: [] }, input.now, () => null);
  // Controlled known-resource observation at the owning projection boundary; the current bulk adapter leaves it unknown.
  facts.advisory.conflicts = { state: 'no', reason: 'resources_disjoint', references: [], next: 'Clear', matches: [] };
  input.facts = [facts];
  input.capacity!.throttling = { [input.config.id]: { mode: 'normal', maxImplementers: null, reasons: [], unknown: [] } };
  const confirmed = evaluateTeamAdvice(input);
  expect(confirmed.advice).toEqual([{ condition: 'confirmed-opportunity', kind: 'action-or-reason',
    role: 'dispatcher', issues: [1], message: 'Assign #1 or record a concrete deferral.' }]);
  expect(renderBoard({ ...input.board!, teamAdvice: confirmed })).toContain('dispatcher: Assign #1 or record a concrete deferral.');
  input.core = undefined;
  expect(evaluateTeamAdvice(input).advice[0].kind).toBe('check-applicability');
  input.core = { lifecycle: 'initialized', recovery: { hold: false }, stop: null } as CoreState;
  input.capacity!.throttling![input.config.id]!.mode = 'stop';
  expect(evaluateTeamAdvice(input).advice[0].kind).toBe('check-applicability');
  input.capacity!.throttling![input.config.id]!.mode = 'normal';
  input.capacity!.throttling![input.config.id]!.maxImplementers = 0;
  expect(evaluateTeamAdvice(input).advice[0].kind).toBe('check-applicability');
  input.capacity!.throttling![input.config.id]!.maxImplementers = null;
  input.board!.tasks[0].dependencies.items = [{ number: 9, state: 'closed', satisfied: true, reference: 'https://github.com/maddevsio/i247/issues/9' }];
  expect(evaluateTeamAdvice(input).advice[0].kind).toBe('action-or-reason');
  facts.advisory.conflicts.state = 'yes';
  input.board!.tasks[1].labels = ['backlog'];
  expect(evaluateTeamAdvice(input).advice[0].kind).toBe('plan-independent-work');
  facts.advisory.conflicts.state = 'no';
  input.capacity!.freshness = 'stale';
  expect(evaluateTeamAdvice(input).advice[0].kind).toBe('check-applicability');
  input.capacity!.freshness = 'fresh';
  input.settings.routes[0].enabled = false;
  expect(evaluateTeamAdvice(input).advice).toEqual([]);
});

async function configuredBoardReport() {
  const input = setup();
  configure(input);
  const report = await sense(input.config, input.config.id, 'board');
  return { input, report };
}

it('composes configured role-routed advice onto an acquired report without another request', async () => {
  const { input, report: original } = await configuredBoardReport();
  const calls = [...boardState.calls];
  const composed = augmentSenseReport(input.config, original, input, 'dispatcher');
  expect(composed.sensors).toBe(original.sensors);
  expect(composed.observedAt).toBe(original.observedAt);
  expect(composed.teamAdvice?.advice).toMatchObject([{ role: 'dispatcher', kind: 'check-applicability', issues: [1] }]);
  expect(augmentSenseReport(input.config, original, input, 'planner').teamAdvice?.advice).toEqual([]);
  expect(augmentSenseReport(input.config, original)).toBe(original);
  input.config.sensors!.board.teamAdvice!.routes[1].enabled = false;
  expect(augmentSenseReport(input.config, original, input).teamAdvice?.advice).toEqual([]);
  expect(boardState.calls).toEqual(calls);
});

it('integrates the supplied report and cycle through sense without invoking any collector', async () => {
  const input = setup();
  configure(input);
  boardState.calls = [];
  const acquired = await sense(input.config, input.config.id, 'board');
  boardState.calls = [];
  const report = await sense(input.config, input.config.id, 'board', 'dispatcher', { report: acquired, snapshots: input });
  expect(boardState.calls).toEqual([]);
  expect(report.sensors[0]).toBe(acquired.sensors[0]);
  expect(report.teamAdvice?.advice[0].issues).toEqual([1]);
  const comparison = scheduleComparison(report, undefined, input.now, 300000);
  const repeated = { ...report, observedAt: new Date(input.now + 1).toISOString() };
  expect(scheduleComparison(repeated, undefined, input.now + 1, 300000).data).toBe(comparison.data);
  repeated.teamAdvice = { ...report.teamAdvice!, advice: [] };
  expect(scheduleComparison(repeated, undefined, input.now, 300000).data).not.toBe(comparison.data);
});

it('validates condition/advice pairs and configured role references before acquisition', async () => {
  const input = setup();
  configure(input);
  const invalid = { ...input.settings, routes: [{ condition: 'planning-need', advice: 'action-or-reason', recipients: ['planner'] }] };
  expect(sensorConfigSchema.safeParse({ teamAdvice: invalid }).success).toBe(false);
  expect(sensorConfigSchema.safeParse({ teamAdvice: { ...input.settings, desiredProductive: -1 } }).success).toBe(false);
  input.config.sensors!.board.teamAdvice!.routes[0].enabled = false;
  input.config.sensors!.board.teamAdvice!.routes[0].recipients = ['unbound-role'];
  const calls = [...boardState.calls];
  await expect(sense(input.config, input.config.id, 'board')).rejects.toThrow('Unknown team-advice role');
  expect(() => parseConfig(input.config)).toThrow('Unknown team-advice role');
  expect(boardState.calls).toEqual(calls);
  configure(input);
  const actors = { ...input.config.topology.actors };
  delete actors.builder;
  input.config.topology.actors = actors;
  expect(() => teamAdviceSettings(input.config)).toThrow('Unknown team-advice role');
  expect(() => validateConfigReferences(input.config, input.config.root)).toThrow('Unknown team-advice role');
  configure(input);
  input.config.sensors!.board.enabled = false;
  expect(teamAdviceSettings(input.config)).toBeUndefined();
});

it('adds observed team states and routed advice to board output while preserving existing facts', () => {
  const input = setup();
  worker(input, 10, 'Implemented evaluator');
  const original = renderBoard(input.board!);
  const evaluation = evaluateTeamAdvice(input);
  const rendered = renderBoard({ ...input.board!, teamAdvice: evaluation });
  expect(rendered).toContain('Team: productive=1 waiting=0 unknown=0 desired=2 hard-limit=unknown');
  expect(rendered).toContain('implementer-10 · builder · #10: productive');
  expect(rendered).toContain('#1: fresh eligible worker capacity is unconfirmed');
  expect(rendered.split('\n').filter(line => !line.startsWith('Team:') && !line.startsWith('implementer-10 ·') && !line.startsWith('#1:')).join('\n')).toBe(original);
  expect(renderBoard({ ...input.board!, teamAdvice: evaluateTeamAdvice({ ...input, board: null }) })).toContain('Team: productive=unknown waiting=unknown unknown=unknown');
});

it('preserves subject routing and source time when reusing one cycle across audiences', async () => {
  const { input, report } = await configuredBoardReport();
  input.config.sensors!['thread-observation'] = sensorConfigSchema.parse({ audience: ['dispatcher', 'planner'],
    thresholds: [{ path: 'subjects.0.observation.queue.runtime.pendingRuntimeRequests', above: 0 }] });
  const subjects = ['dispatcher', 'planner'].map(recipientRole => {
    const raw = snapshot();
    raw.runtime!.thread.pendingRequestCount = recipientRole === 'dispatcher' ? 1 : 0;
    return { worker: true, actionable: true, recipientRole, brief: recipientRole, observation: projectThreadObservation(raw) };
  });
  const thread = { ...report.sensors[0], id: 'thread-observation', audience: ['dispatcher', 'planner'], data: { subjects, brief: 'both' } };
  report.sensors.push(thread);
  const calls = [...boardState.calls];
  const cycle = { report, snapshots: input };
  const first = await sense(input.config, input.config.id, undefined, 'dispatcher', cycle);
  const second = await sense(input.config, input.config.id, undefined, 'planner', cycle);
  expect(first.sensors[1].data).toMatchObject({ subjects: [subjects[0]], brief: 'dispatcher' });
  expect(second.sensors[1].data).toMatchObject({ subjects: [subjects[1]], brief: 'planner' });
  expect(first.sensors[1].actNow).toBe(true);
  expect(second.sensors[1].actNow).toBeNull();
  expect(report.sensors[1].data).toMatchObject({ subjects, brief: 'both' });
  expect(first.observedAt).toBe(report.observedAt);
  expect((await sense(input.config, input.config.id, undefined, undefined, cycle)).sensors).toBe(report.sensors);
  await expect(sense(input.config, input.config.id, undefined, undefined, { ...cycle, report: { ...report, project: 'foreign' } })).rejects.toThrow('Unknown project');
  expect(boardState.calls).toEqual(calls);
});
