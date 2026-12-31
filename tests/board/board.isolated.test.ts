import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { deliveryWorkflowFixture } from '../fixtures/config-fixture.js';
import { expect, it, vi } from 'vitest';
import { boardState, body, header, issue, native, owned, pull, receipt } from '../fixtures/board-fixture.js';
import { projectBoard } from '../../src/board/board.js';
import * as ci from '../../src/ci/ci.js';
import * as output from '../../src/board/render-board.js';
import { nativeCiEvidence, scopedConfigFile } from '../fixtures/fixture.js';
import { bodyTime } from '../fixtures/github-fixture.js';
import { nativeTaskFixture } from '../fixtures/native-fixture.js';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';
import { changeLocalFinding } from '../../src/findings/local-service.js';
import { runCli } from '../../src/cli/cli.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { writeFileSync } from 'node:fs';

it('aggregates the complete workflow with one read per collection and unique CI head', () => {
  const started = owned(2);
  started.execution = { assignmentId: started.assignment!.id, workCycle: 1, startedAt: bodyTime, progressedAt: null, progress: null,
    input: null, output: null, resources: null, checkpointDue: null, wait: null, next: 'Implement candidate' };
  boardState.issues = [issue(1), issue(2, started), ...[3, 4, 5, 6].map(n => issue(n, owned(n, n - 3))), issue(7, null, header('#8')), issue(8), issue(9, null, body, 'closed')];
  native(7).blockedBy.nodes = [nativeTaskFixture(8)];
  boardState.pulls = [3, 4, 5, 6].map(n => pull(n));
  const board = projectBoard(boardState.config, 'example', Date.parse(bodyTime));
  board.tasks.sort((a, b) => a.issue - b.issue);
  expect(board.tasks.map(t => t.next.action)).toEqual(['Verify admission and assign implementer', 'Implement candidate', 'Publish task-impl (CI green)',
    'Obtain independent review (reviewer)', 'Obtain independent acceptance (acceptor)', 'Run guarded deliver', 'Verify closure of #8 (observed open).', 'Verify admission and assign implementer']);
  expect(board.tasks[6].dependencies.items[0].satisfied).toBe(false);
  expect(board.tasks[5].readiness?.blockers).toContainEqual(expect.objectContaining({ criterion: 'Base ancestry unknown' }));
  expect(boardState.calls).toHaveLength(3);
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(1);
  const text = output.renderBoard(board);
  expect(text).toContain('(started)'); expect(text).toContain('PR#103@aaaaaaaa');
  expect(text.split('\n').filter(line => line.startsWith('#')).length).toBe(board.tasks.length + board.actionable.length);
});

it('preserves unknown sources, dependencies, conflicts, stale evidence and publication retries', () => {
  const stale = owned(4, 1);
  const retry = owned(5); receipt(retry, 'uncertain'); retry.requests[0].publication!.status = 'pending'; retry.requests[0].publication!.error = 'Uncertain';
  boardState.issues = [issue(1, null, null), issue(2, null, header('#99')), issue(3, owned(3)), issue(4, stale, body + '\nChanged'), issue(5, retry),
    issue(6, null, header('#7')), issue(7, null, body, 'closed'), { ...issue(88), pull_request: {} }];
  native(2).blockedBy.nodes = [nativeTaskFixture(99)];
  native(6).blockedBy.nodes = [{ ...nativeTaskFixture(7), state: 'CLOSED' }];
  boardState.pulls = [pull(3), { ...pull(3), number: 200 }, pull(4)];
  const board = projectBoard(boardState.config, 'example');
  board.tasks.sort((a, b) => a.issue - b.issue);
  expect(board.tasks).toHaveLength(6);
  expect(board.tasks[0].next.action).toContain('not a factory task'); expect(board.tasks[1].dependencies.items[0].state).toBe('open');
  expect(board.tasks[2].next.action).toContain('multiple'); expect(board.tasks[3].next.action).toContain('task-reconcile');
  expect(board.tasks[4].next.action).toContain('retry the same command'); expect(board.tasks[5].actionable).toBe(true);
});

it('routes failed CI, draft delivery and absent owner facts conservatively', () => {
  boardState.issues = [issue(1, owned(1)), issue(2, owned(2, 1)), issue(3, owned(3, 3)), issue(4, null)];
  boardState.pulls = [pull(1), pull(2), pull(3, true), pull(4)];
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'failure' });
  expect(projectBoard(boardState.config, 'example').tasks[0].next.action).toContain('after CI');
  const declared = readTrackedConfig('i247.bootstrap.yaml');
  boardState.config.workflow = declared.workflow;
  boardState.config.githubReadiness!.decisions = declared.githubReadiness!.decisions;
  let board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].next.action).toContain('Owner records evidence'); expect(board.tasks[1].next.action).toContain('CI');
  expect(board.tasks[3].next.actor).toBe('coordinator');
  vi.mocked(ci.ciSnapshot).mockReturnValue(nativeCiEvidence());
  board = projectBoard(boardState.config, 'example'); expect(board.tasks[2].next.action).toContain('draft');
});

it('links canonical candidate evidence even when PR prose is absent', () => {
  const state = owned(1, 1);
  const candidate = { ...pull(1), body: null };
  state.progress!.evidence = [candidate.html_url];
  boardState.issues = [issue(1, state), issue(2, null, null)];
  boardState.pulls = [candidate, pull(2)];
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].pr?.number).toBe(candidate.number);
  expect(board.tasks[1].marks['TASK-IMPL']).toBe('unknown');
});

it('respects configured decisions that make an otherwise optional criterion required', () => {
  const settings = boardState.config.githubReadiness!;
  settings.taskDefaults!.outcomes.find(row => row.id === 'TASK-REVIEW')!.requiredForDelivery = false;
  settings.decisions = { audit: { roles: ['reviewer'], criterion: 'TASK-REVIEW', marker: 'Audit',
    verdicts: { positive: 'approve', negative: 'changes' }, humanHandoff: false, required: 'any', kind: 'agent', guidance: 'code-review' } };
  boardState.issues = [issue(1, owned(1, 1))]; boardState.pulls = [pull(1)];
  expect(projectBoard(boardState.config, 'example').tasks[0].next.action).toContain('audit');
});

it('routes an otherwise complete conflicting candidate to its implementer before delivery', () => {
  const candidate = pull(1);
  candidate.mergeable = false;
  candidate.mergeable_state = 'dirty';
  boardState.issues = [issue(1, owned(1, 3))];
  boardState.pulls = [candidate];
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].next).toEqual({ actor: 'implementer-1',
    action: '⚠ conflicts with main: merge origin/main and resolve conflicts; rerun CI, task-impl' });
  expect(board.tasks[0].actionable).toBe(true);
});
it('keeps unlinked null PR bodies and novel integration states conservative without CI fanout', () => {
  boardState.issues = [issue(1, owned(1, 1))];
  boardState.pulls = [{ ...pull(1), mergeable_state: 'new_state' }, { ...pull(2), body: null }];
  let board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].readiness?.wait).toContain('mergeability unknown');
  boardState.config.githubReadiness!.taskDefaults!.outcomes = boardState.config.githubReadiness!.taskDefaults!.outcomes.filter(row => row.source !== 'ci');
  vi.mocked(ci.ciSnapshot).mockClear();
  board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].pr?.number).toBe(101);
  expect(ci.ciSnapshot).not.toHaveBeenCalled();
});

it.each(['evidence', 'closing URL'])('discovers legacy repository %s through both board stages without rewriting history', source => {
  const state = owned(1, 1);
  const candidate = { ...pull(1), body: source === 'closing URL' ? 'Closes https://github.com/maddevsio/project-24-7/issues/1' : null };
  state.progress!.evidence = source === 'evidence' ? ['https://github.com/maddevsio/project-24-7/pull/101'] : [];
  const original = issue(1, state);
  const stored = original.body;
  boardState.issues = [original]; boardState.pulls = [candidate];
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].pr?.number).toBe(101);
  expect(board.tasks[0].marks['TASK-CHECK']).toBe(source === 'closing URL' ? 'passed' : 'unknown');
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(source === 'closing URL' ? 1 : 0);
  expect(original.body).toBe(stored);
  expect(candidate.body).toBe(source === 'closing URL' ? 'Closes https://github.com/maddevsio/project-24-7/issues/1' : null);
});

it('rejects unrelated repository evidence and closing URLs without associating or fetching candidate CI', () => {
  const state = owned(1, 1);
  state.progress!.evidence = ['https://github.com/other/project-24-7/pull/101'];
  boardState.issues = [issue(1, state)];
  boardState.pulls = [{ ...pull(1), body: 'Closes https://github.com/other/project-24-7/issues/1' }];
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].pr).toBeNull();
  expect(ci.ciSnapshot).not.toHaveBeenCalled();
});

it('shows merge-result strategy and directs only missing freshness CI to its operator', () => {
  boardState.config.githubReadiness!.delivery = { freshness: 'merge-result' };
  boardState.issues = [issue(1, owned(1, 3))];
  boardState.pulls = [pull(1)];
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), identity: 'merge-result', status: 'no-run', run: null });
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].readiness?.strategy).toBe('merge-result');
  expect(board.tasks[0].next).toMatchObject({ actor: 'CI operator', action: asymmetric.stringContaining('ci-dispatch') });
});

it('keeps retained head green available for decisions and leaves fresh CI to guarded delivery', () => {
  const declared = readTrackedConfig('i247.bootstrap.yaml');
  boardState.config.workflow = declared.workflow;
  boardState.config.githubReadiness!.decisions = declared.githubReadiness!.decisions;
  boardState.config.githubReadiness!.delivery = { freshness: 'merge-result' };
  boardState.issues = [issue(1, owned(1, 1)), issue(2, owned(2, 3))];
  boardState.pulls = [1, 2].map(number => ({ ...pull(number), base: { sha: 'd'.repeat(40), ref: 'main' } }));
  vi.mocked(ci.ciSnapshot).mockImplementation((_config, request) => ({ ...nativeCiEvidence(), identity: 'merge-result', pr: request.pr!, base_sha: 'b'.repeat(40), tested_sha: 'c'.repeat(40) }));
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks.find(task => task.issue === 1)!.next.action).toContain('Obtain independent review');
  expect(board.tasks.find(task => task.issue === 2)!.next).toEqual({ actor: 'coordinator', action: 'Run guarded deliver' });
  expect(ci.ciSnapshot).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sha: asymmetric.any(String), pr: asymmetric.any(String) }));
});

it('explains template adoption and missing native type for an existing issue', () => {
  boardState.config.workflow = deliveryWorkflowFixture();
  boardState.issues = [issue(50, null, null)];
  native(50).issueType = null;
  const task = projectBoard(boardState.config, 'example').tasks[0];
  expect(task.next.actor).toBe('Task editor');
  expect(task.next.action).toContain('repair the task template');
  expect(task.facts.admissionBlockers.map(blocker => blocker.next)).toEqual([
    expect.stringContaining('repair the task template'),
    expect.stringContaining('set a configured GitHub issue type'),
  ]);
  expect(task.actionable).toBe(false);
});

it('excludes archived non-task issues from board tasks and actions', () => {
  boardState.issues = [issue(1), issue(55, null, 'Archived role records', 'closed')];
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks.map(task => task.issue)).toEqual([1]);
  expect(board.actionable.map(task => task.issue)).toEqual([1]);
});

it('shows active decision ownership in the board row and awaits its decision', () => {
  const state = owned(1, 2);
  state.decisions = [];
  state.decisionAssignments[0].owner = 'reviewer-1-2';
  state.decisionAssignments.push({ ...state.decisionAssignments[0], id: 'released', owner: 'reviewer-1', active: false });
  boardState.issues = [issue(1, state)]; boardState.pulls = [pull(1)];
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].decisionAssignees).toEqual(['reviewer-1-2']);
  expect(board.tasks[0].next.action).toBe('awaiting reviewer-1-2 decision');
  expect(board.tasks[0].actionable).toBe(false);
  expect(output.renderBoard(board)).toContain('decisions: reviewer-1-2');
});

it('reports an unavailable local finding registry as unknown without querying GitHub finding tables', () => {
  boardState.issues = [issue(1)];
  boardState.config.state.directory += '-unavailable';
  const board = projectBoard(boardState.config, 'example');
  expect(board.findingState).toMatchObject({ status: 'unknown', counts: null });
  expect(board.findings).toEqual([]);
  expect(output.renderBoard(board)).toContain('Findings: unknown');
  expect(boardState.calls).not.toContainEqual(expect.stringContaining('labels=finding'));
});

it('renders the canonical local query with stable IDs while retaining historical GitHub references as evidence', () => {
  const s = initializedInstallation(), now = Date.parse(bodyTime);
  boardState.config = s.config;
  const record = changeLocalFinding(s.config, { operation: 'create', role: 'coordinator', session: 'actual', class: 'race', title: 'Lost update', source: 'https://github.com/maddevsio/i247/issues/142' }, 'Actual failure', now);
  changeLocalFinding(s.config, { operation: 'occurrence', id: record.id, role: 'coordinator', session: 'actual' }, 'Second occurrence', now);
  const board = projectBoard(boardState.config, s.config.id, now + 86400000);
  expect(board.findingState).toMatchObject({ status: 'observed', counts: { unresolved: 1, repeated: 1, stale: 1 } });
  expect(board.findings[0]).toMatchObject({ id: record.id, sources: record.sources });
  expect(output.renderBoard(board)).toContain(`${record.id} Lost update | race | open | occurrences: 2 | fixes: — | stale`);
  changeLocalFinding(s.config, { operation: 'update', id: record.id, 'fixed-by': '#753' }, 'Recorded fix; runtime verification remains pending', now + 86400000);
  const fresh = projectBoard(s.config, s.config.id, now + 86400000);
  expect(output.renderBoard(fresh)).toContain(`${record.id} Lost update | race | open | occurrences: 2 | fixes: #753\n`);
});

it('uses the acquired CLI board facts for named uncertain advice without additional GitHub requests', async () => {
  const file = scopedConfigFile();
  boardState.issues = [issue(1)];
  const read = async (): Promise<unknown> => {
    writeFileSync(file.path, JSON.stringify(boardState.config));
    const output: string[] = [];
    await runCli(['board', '--config', file.path, '--format', 'json'], text => output.push(text));
    return JSON.parse(output[0]);
  };
  await read();
  const budget = [...boardState.calls];
  boardState.calls = [];
  boardState.config.sensors = { board: sensorConfigSchema.parse({ teamAdvice: { desiredProductive: 2, workerRoles: ['implementer'], routes: [
    { condition: 'uncertain-opportunity', advice: 'check-applicability', recipients: ['coordinator'] },
  ] } }) };
  const advised = await read();
  expect(boardState.calls).toEqual(budget);
  expect(advised).toHaveProperty('tasks.0.facts.advisory.conflicts.state', 'unknown');
  expect(advised).toMatchObject({ teamAdvice: { advice: [{ kind: 'check-applicability', issues: [1], role: 'coordinator' }] } });
});
