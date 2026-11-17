import { expect, it } from 'vitest';
import { boardState, issue, owned } from '../fixtures/board-fixture.js';
import { throttleNow, throttlePolicy, throttleSnapshot } from '../fixtures/throttle-fixture.js';
import { projectBoard } from '../../src/board/board.js';
import { projectTaskFacts } from '../../src/task/task-status.js';
import { taskFromIssue } from '../../src/task/task-observation.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { evaluateTeamAdvice } from '../../src/sensors/team-advice.js';
import { projectThreadObservation } from '../../src/sensors/thread-observation/observation.js';
import { snapshot } from './thread-observation/fixtures.js';
import type { CoreState } from '../../src/config/state/state-schema.js';

type Input = Parameters<typeof evaluateTeamAdvice>[0];
const at = new Date(throttleNow).toISOString();

function setup(numbers = [1]): Input {
  const config = boardState.config;
  delete config.tasks.maxActive;
  config.roles.builder = { ...config.roles.implementer, candidates: [{ provider: 'codex', model: 'gpt-6.1-sol' }] };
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
  const facts = projectTaskFacts(readinessForIssue(input.config.githubReadiness!, number), taskFromIssue(source),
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

it('uses the same acquired board with zero incremental GitHub requests and no hidden fallback', () => {
  const input = setup([1, 2, 3, 4]);
  const before = [...boardState.calls];
  const result = evaluateTeamAdvice(input);
  expect(result.advice).toEqual([{ condition: 'uncertain-opportunity', kind: 'check-applicability', role: 'dispatcher',
    issues: [1, 2, 3], message: 'Check dependencies, capacity and resource ownership for #1, #2, #3 before assignment.' }]);
  expect(evaluateTeamAdvice({ ...input, board: null })).toMatchObject({ productive: null, waiting: null, unknown: null, advice: [] });
  expect(evaluateTeamAdvice({ ...input, capacity: undefined, facts: null, runtime: null }).advice).toEqual(result.advice);
  expect(boardState.calls).toEqual(before);
  expect(before.length).toBeGreaterThan(0);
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

it('does not upgrade actual unassigned resource-unknown projections to action advice', () => {
  const input = setup();
  const facts = projectTaskFacts(readinessForIssue(input.config.githubReadiness!, 1), taskFromIssue(issue(1)),
    { complete: true, items: [] }, input.now, () => null);
  input.facts = [facts];
  expect(facts.advisory.conflicts.state).toBe('unknown');
  expect(evaluateTeamAdvice(input).advice[0].kind).toBe('check-applicability');
  input.board!.tasks[0].dependencies.complete = false;
  expect(evaluateTeamAdvice(input).advice[0].kind).toBe('check-applicability');
});

it('requires every positive observation before offering one named action or concrete deferral', () => {
  const input = setup([1, 2]);
  const facts = projectTaskFacts(readinessForIssue(input.config.githubReadiness!, 1), taskFromIssue(issue(1)),
    { complete: true, items: [] }, input.now, () => null);
  // Controlled known-resource observation at the owning projection boundary; the current bulk adapter leaves it unknown.
  facts.advisory.conflicts = { state: 'no', reason: 'resources_disjoint', references: [], next: 'Clear', matches: [] };
  input.facts = [facts];
  input.capacity!.throttling = { [input.config.id]: { mode: 'normal', maxImplementers: null, reasons: [], unknown: [] } };
  expect(evaluateTeamAdvice(input).advice).toEqual([{ condition: 'confirmed-opportunity', kind: 'action-or-reason',
    role: 'dispatcher', issues: [1], message: 'Assign #1 or record a concrete deferral.' }]);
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
