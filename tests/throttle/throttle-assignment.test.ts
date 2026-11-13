import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as observation from '../../src/pr/pr-observation.js';
import { applyOwnership } from '../../src/github/github-update-ownership.js';
import { withOwnershipThrottle } from '../../src/throttle/throttle-assignment.js';
import type { Update } from '../../src/github/github-update-input.js';
import { replaceBodyState } from '../../src/github/github-body.js';
import { withThrottle } from '../../src/throttle/throttle-runtime.js';
import { canonicalState, canonicalText, taskUrl } from '../fixtures/github-fixture.js';
import { actors, candidateSha, configuration } from '../fixtures/fixture.js';
import { throttleNow, throttleScenario, throttleSnapshot } from '../fixtures/throttle-fixture.js';

let config: ReturnType<typeof configuration>;
let rows: { number: number; body: string | null; html_url: string; state: string }[];
let scenario: ReturnType<typeof throttleScenario>;
beforeEach(() => {
  scenario = throttleScenario();
  config = scenario.config; rows = [];
  vi.spyOn(observation, 'githubPages').mockImplementation((_endpoint, schema) => rows.map(row => schema.parse(row)));
});
afterEach(() => { scenario.close(); });

function assign(issue = 12) {
  const state = canonicalState(issue); state.assignment = null; state.binding = null;
  const input: Update = { projectId: 'example', issue, requestId: 'assignment-' + issue, expectedVersion: 1, action: 'assign',
    targetId: 'assignment-' + issue, targetOwner: 'builder', targetRole: 'implementer', targetSession: 'builder', targetReference: 't3-thread://thread/builder', scope: ['TASK-RESULT'] };
  const settings = observation.readinessForIssue(config.projects.example.githubReadiness!, issue);
  return applyOwnership(config, actors.coordinator, input, state, settings, new Date(throttleNow).toISOString());
}

function lane(issue: number) {
  const state = canonicalState(issue); state.assignment!.scope = ['TASK-RESULT'];
  const row = { number: issue, body: replaceBodyState(canonicalText, state), html_url: taskUrl(issue), state: 'open' };
  rows.push(row);
  return { state, row };
}

it('reserves before assignment, survives command restart and refuses another issue at the narrow cap', async () => {
  await withThrottle(config, 'example', () => { expect(assign()).toBe(true); });
  await withThrottle(config, 'example', () => {
    expect(assign()).toBe(true);
    expect(() => assign(13)).toThrow('1/1 implementation lanes');
  });
  rows.push({ number: 12, body: canonicalText, html_url: taskUrl(12), state: 'closed' });
  await withThrottle(config, 'example', () => { expect(assign(13)).toBe(true); });
});

it('counts live ownership and permits completion only with a published matching owned result', async () => {
  const { state, row } = lane(8);
  await withThrottle(config, 'example', () => { expect(() => assign()).toThrow('occupied'); });
  state.progress = { sha: candidateSha, reason: 'done', next: 'review', trigger: 'review', evidence: [], slices: [], at: new Date(throttleNow).toISOString(),
    role: state.assignment!.role, sessionId: state.assignment!.sessionId, assignmentId: state.assignment!.id, operationId: 'result',
    workCycle: 1, requirementsHash: state.requirements.hash, outcomes: [{ id: 'TASK-RESULT', verdict: 'passed', summary: 'done', evidence: [taskUrl(8)] }] };
  state.requests.push({ id: 'result', digest: 'a'.repeat(64), publication: { pr: 17, sha: candidateSha, workCycle: 1, status: 'pending', error: null } });
  row.body = replaceBodyState(canonicalText, state);
  await withThrottle(config, 'example', () => { expect(() => assign()).toThrow('occupied'); });
  state.requests.at(-1)!.publication!.status = 'published';
  row.body = replaceBodyState(canonicalText, state);
  config.projects.example.githubReadiness!.taskDefaults!.outcomes.push({ id: 'EXTRA', meaning: 'Second result', source: 'result', next: 'Finish', requiredForDelivery: true });
  state.assignment!.scope.push('EXTRA'); row.body = replaceBodyState(canonicalText, state);
  await withThrottle(config, 'example', () => { expect(() => assign()).toThrow('occupied'); });
  state.progress.outcomes!.push({ id: 'EXTRA', verdict: 'passed', summary: 'Complete', evidence: [taskUrl(8)] });
  row.body = replaceBodyState(canonicalText, state);
  await withThrottle(config, 'example', () => { expect(assign()).toBe(true); });
});

it.each(['receipt', 'compacted', 'history'])('reconciles a persisted slot with %s evidence after release', async evidence => {
  await withThrottle(config, 'example', () => { assign(); });
  const { state, row } = lane(12);
  if (evidence === 'receipt') state.requests.push({ id: 'assignment-12', digest: 'a'.repeat(64), publication: null });
  else if (evidence === 'compacted') state.assignment!.id = 'assignment-12';
  else state.assignmentHistory = [{ assignment: { ...state.assignment!, id: 'assignment-12' }, binding: state.binding, progress: null, disposition: 'completed', reason: 'Completed', reference: taskUrl(12), at: new Date(throttleNow).toISOString() }];
  row.body = replaceBodyState(canonicalText, state);
  await withThrottle(config, 'example', () => { expect(() => assign(13)).toThrow('occupied'); });
  state.assignment!.active = false; row.body = replaceBodyState(canonicalText, state);
  await withThrottle(config, 'example', () => { expect(assign(13)).toBe(true); });
});

it('stop prevents assignments and rework after ownership validation; spendCredits leaves normal admission', async () => {
  scenario.collect.mockResolvedValue(throttleSnapshot(4));
  await withThrottle(config, 'example', () => { expect(() => assign()).toThrow('stop'); });
  const state = canonicalState(8);
  const rework: Update = { projectId: 'example', issue: 8, action: 'rework', expectedVersion: 1, requestId: 'rework', workCycle: 1, pr: 17 };
  const settings = observation.readinessForIssue(config.projects.example.githubReadiness!, 8);
  await withThrottle(config, 'example', () => { expect(() => applyOwnership(config, actors.coordinator, rework, state, settings, new Date(throttleNow).toISOString())).toThrow('stop'); });
  config.projects.example.capacity.throttle!.providers.codex!.spendCredits = true;
  await withThrottle(config, 'example', () => { expect(assign()).toBe(true); });
  expect(() => applyOwnership(config, actors.implementer, rework, state, settings, new Date(throttleNow).toISOString())).toThrow('Only configured coordinator');
});

it('refuses incomplete observations without persisting an assignment slot', async () => {
  vi.mocked(observation.githubPages).mockImplementation(() => { throw new Error('incomplete'); });
  await withThrottle(config, 'example', () => { expect(() => assign()).toThrow('incomplete'); });
  expect(observation.githubPages).toHaveBeenCalledWith(expect.stringContaining('issues?state=all'), expect.anything());
});

it('permits independent completion assignments in narrow mode and retains an unconfirmed slot on a plain issue', async () => {
  const input: Update = { projectId: 'example', issue: 12, requestId: 'review', expectedVersion: 1, action: 'assign-decision', purpose: 'review',
    targetId: 'review', targetOwner: 'reviewer', targetRole: 'reviewer', targetSession: 'reviewer', targetReference: 't3-thread://thread/reviewer', scope: ['TASK-REVIEW'] };
  await withThrottle(config, 'example', () => {
    expect(withOwnershipThrottle(config, input, () => 'validated')).toBe('validated');
    assign();
  });
  rows.push({ number: 12, body: canonicalText, html_url: taskUrl(12), state: 'open' });
  await withThrottle(config, 'example', () => { expect(() => assign(13)).toThrow('occupied'); });
  rows[0].body = '';
  await withThrottle(config, 'example', () => { expect(() => assign(13)).toThrow('occupied'); });
  rows[0].body = null;
  await withThrottle(config, 'example', () => { expect(() => assign(13)).toThrow('occupied'); });
});

it('reserves rework within its existing implementation lane', async () => {
  const { state } = lane(8);
  const settings = observation.readinessForIssue(config.projects.example.githubReadiness!, 8);
  const input: Update = { projectId: 'example', issue: 8, action: 'rework', expectedVersion: 1, requestId: 'narrow-rework', workCycle: 1, pr: 17 };
  await withThrottle(config, 'example', () => {
    expect(applyOwnership(config, actors.coordinator, input, state, settings, new Date(throttleNow).toISOString())).toBe(true);
    expect(state.assignment!.workCycle).toBe(2);
    expect(() => assign(12)).toThrow('occupied');
  });
});
