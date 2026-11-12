import { writeFileSync } from 'node:fs';
import * as taskProjection from '../src/task-status.js';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { projectBoard } from '../src/board.js';
import * as ci from '../src/ci.js';
import { runCli } from '../src/cli.js';
import { replaceBodyState, type BodyState } from '../src/github-body.js';
import { renderBoard } from '../src/output/board.js';
import * as taskOutput from '../src/output/task-status.js';
import { configuration, fixtureConfigFile, candidateSha, nativeCiEvidence } from './fixture.js';
import { canonicalState, bodyTime, taskUrl } from './github-fixture.js';
import { dependencyHeader } from './dependency-fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let config: ReturnType<typeof configuration>;
let issues: object[];
let pulls: object[];
let calls: string[];
const header = dependencyHeader;
const body = header('—');
function owned(number: number, stage = 0) {
  const state = canonicalState(number);
  state.requirements = { algorithm: 'sha256', hash: createHash('sha256').update(body).digest('hex'), snapshot: body };
  state.assignment!.scope = ['TASK-RESULT'];
  state.assignment!.owner = `implementer-${number}`;
  if (stage > 0) {
    state.progress = { sha: candidateSha, requirementsHash: state.requirements.hash, role: 'implementer', sessionId: state.assignment!.sessionId,
      assignmentId: state.assignment!.id, operationId: 'result', workCycle: 1, at: bodyTime, reason: 'Implemented', next: 'Review', trigger: 'CI', evidence: [taskUrl(number)], slices: [],
      outcomes: [{ id: 'TASK-RESULT', verdict: 'passed', summary: 'Done', evidence: [taskUrl(number)] }] };
    receipt(state, 'result');
  }
  for (const purpose of ['review', 'acceptance'] as const) {
    if (stage < (purpose === 'review' ? 2 : 3)) continue;
    const role = purpose === 'review' ? 'reviewer' : 'acceptor';
    const scope = [purpose === 'review' ? 'TASK-REVIEW' : 'TASK-ACCEPTANCE'];
    state.decisionAssignments.push({ ...state.assignment!, id: purpose, role, sessionId: role, scope });
    state.decisions.push({ id: purpose, pr: number + 100, assignmentId: purpose, purpose, role, sessionId: role, sha: candidateSha, requirementsHash: state.requirements.hash,
      workCycle: 1, scope, verdict: 'passed', evidence: [taskUrl(number)], reason: 'Verified', at: bodyTime, revokedAt: null });
    receipt(state, purpose);
  }
  return state;
}
function receipt(state: BodyState, id: string) {
  state.requests.push({ id, digest: 'b'.repeat(64), publication: { pr: Number(state.issue.split('/').at(-1)) + 100, sha: candidateSha, workCycle: 1, status: 'published', error: null } });
}
function issue(number: number, state: BodyState | null = null, text: string | null = body, native = 'open') {
  return { number, title: `Task ${number}\nTitle`, body: state ? replaceBodyState(text!, state) : text, html_url: taskUrl(number), updated_at: bodyTime, state: native, labels: [{ name: 'ready' }] };
}
function pull(number: number, draft = false) {
  return { number: number + 100, body: `Closes #${number}`, html_url: `https://github.com/maddevsio/project-24-7/pull/${number + 100}`,
    state: 'open', merged: false, draft, mergeable: true as boolean | null, mergeable_state: 'clean', merge_commit_sha: null, head: { sha: candidateSha, ref: 'feature' }, user: { login: 'author' } };
}
beforeEach(() => {
  config = configuration(); issues = []; pulls = []; calls = [];
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue(nativeCiEvidence());
  vi.mocked(execFileSync).mockImplementation((_cmd, args) => {
    const endpoint = args![1]; calls.push(endpoint);
    if (/\/issues\/\d+$/.test(endpoint)) return JSON.stringify(issues.find(row => (row as { number: number }).number === Number(endpoint.split('/').at(-1))));
    if (endpoint.includes('/comments?')) return '[]';
    if (endpoint.includes('/issues?')) return JSON.stringify(issues);
    if (endpoint.includes('/pulls?')) return JSON.stringify(pulls);
    if (/\/pulls\/\d+$/.test(endpoint)) return JSON.stringify(pulls.find(p => (p as { number: number }).number === Number(endpoint.split('/').at(-1))));
    throw new Error(`Unexpected write or per-issue read: ${endpoint}`);
  });
});
it('aggregates the complete workflow with one read per collection and unique CI head', () => {
  const started = owned(2);
  started.execution = { assignmentId: started.assignment!.id, workCycle: 1, startedAt: bodyTime, progressedAt: null, progress: null,
    input: null, output: null, resources: null, checkpointDue: null, wait: null, next: 'Implement candidate' };
  issues = [issue(1), issue(2, started), ...[3, 4, 5, 6].map(n => issue(n, owned(n, n - 3))), issue(7, null, header('#8')), issue(8), issue(9, null, body, 'closed')];
  pulls = [3, 4, 5, 6].map(n => pull(n));
  const board = projectBoard(config, 'sample', Date.parse(bodyTime));
  board.tasks.sort((a, b) => a.issue - b.issue);
  expect(board.tasks.map(t => t.next.action)).toEqual(['Verify admission and assign implementer', 'Implement candidate', 'Publish task-result (CI green)',
    'Obtain independent review', 'Obtain independent acceptance', 'Run guarded deliver', 'Wait for dependencies; inspect task-status', 'Verify admission and assign implementer']);
  expect(board.tasks[6].dependencies.items[0].satisfied).toBe(false);
  expect(board.tasks[5].readiness?.blockers).toContainEqual(expect.objectContaining({ criterion: 'Base ancestry unknown' }));
  expect(calls).toHaveLength(2 + pulls.length);
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(1);
  const text = renderBoard(board);
  expect(text).toContain('(started)'); expect(text).toContain('PR#103@aaaaaaaa');
  expect(text.split('\n').filter(line => line.startsWith('#')).length).toBe(board.tasks.length + board.actionable.length);
});
it('preserves unknown sources, dependencies, conflicts, stale evidence and publication retries', () => {
  const stale = owned(4, 1);
  const retry = owned(5); receipt(retry, 'uncertain'); retry.requests[0].publication!.status = 'pending'; retry.requests[0].publication!.error = 'Uncertain';
  issues = [issue(1, null, null), issue(2, null, header('#99')), issue(3, owned(3)), issue(4, stale, body + '\nChanged'), issue(5, retry),
    issue(6, null, header('#7')), issue(7, null, body, 'closed'), { ...issue(88), pull_request: {} }];
  pulls = [pull(3), { ...pull(3), number: 200 }, pull(4)];
  const board = projectBoard(config, 'sample');
  board.tasks.sort((a, b) => a.issue - b.issue);
  expect(board.tasks).toHaveLength(6);
  expect(board.tasks[0].next.action).toContain('not a factory task'); expect(board.tasks[1].dependencies.items[0].state).toBe('unknown');
  expect(board.tasks[2].next.action).toContain('multiple'); expect(board.tasks[3].next.action).toContain('task-reconcile');
  expect(board.tasks[4].next.action).toContain('retry the same command'); expect(board.tasks[5].actionable).toBe(true);
});
it('routes failed CI, draft delivery and absent owner facts conservatively', () => {
  issues = [issue(1, owned(1)), issue(2, owned(2, 1)), issue(3, owned(3, 3)), issue(4, null)];
  pulls = [pull(1), pull(2), pull(3, true), pull(4)];
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'failure' });
  let board = projectBoard(config, 'sample');
  expect(board.tasks[0].next.action).toContain('after CI'); expect(board.tasks[1].next.action).toContain('CI');
  expect(board.tasks[3].next.actor).toBe('coordinator');
  vi.mocked(ci.ciSnapshot).mockReturnValue(nativeCiEvidence());
  board = projectBoard(config, 'sample'); expect(board.tasks[2].next.action).toContain('draft');
});
it('links canonical candidate evidence even when PR prose is absent', () => {
  const state = owned(1, 1);
  const candidate = { ...pull(1), body: null };
  state.progress!.evidence = [candidate.html_url];
  issues = [issue(1, state), issue(2, null, null)];
  pulls = [candidate, pull(2)];
  const board = projectBoard(config, 'sample');
  expect(board.tasks[0].pr?.number).toBe(candidate.number);
  expect(board.tasks[1].marks['TASK-RESULT']).toBe('unknown');
});
it('respects configured decisions that make an otherwise optional criterion required', () => {
  const settings = config.projects.sample.githubReadiness!;
  settings.taskDefaults!.outcomes.find(row => row.id === 'TASK-REVIEW')!.requiredForDelivery = false;
  settings.decisions = { audit: { roles: ['reviewer'], criterion: 'TASK-REVIEW', marker: 'Audit',
    verdicts: { positive: 'approve', negative: 'changes' }, humanHandoff: false, required: 'any', kind: 'agent', guidance: 'code-review' } };
  issues = [issue(1, owned(1, 1))]; pulls = [pull(1)];
  expect(projectBoard(config, 'sample').tasks[0].next.action).toContain('review');
});
it('supports text and JSON CLI, rejects extra selectors and unavailable projects', async () => {
  for (const args of [[], ['--project', 'sample'], ['--config', 'examples/factory.yaml', '--project', 'sample', '--role', 'coordinator'], ['--config', 'examples/factory.yaml', '--project', 'sample', 'extra']]) {
    expect(() => runCli(['board', ...args], vi.fn())).toThrow('board requires');
  }
  for (const format of ['text', 'json']) {
    const output: string[] = [];
    await runCli(['board', '--config', 'examples/factory.yaml', '--project', 'sample', '--format', format], s => output.push(s));
    expect(output.join('')).toContain(format === 'json' ? '"tasks": []' : 'Actionable:');
  }
  expect(() => projectBoard(config, 'missing')).toThrow('readiness');
  delete config.projects.sample.githubReadiness;
  expect(() => projectBoard(config, 'sample')).toThrow('readiness');
});

it('reads a paginated issue response larger than 1 MiB through the bounded process transport', () => {
  const page = JSON.stringify(Array.from({ length: 100 }, (_, i) => issue(i + 1, null, body + 'x'.repeat(12000), 'closed')));
  expect(Buffer.byteLength(page)).toBeGreaterThan(1024 * 1024);
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    expect(command).toBe('gh');
    const endpoint = args![1]; calls.push(endpoint);
    const response = endpoint.includes('/pulls?') ? '[]' : endpoint.endsWith('page=1') ? page : JSON.stringify([issue(101, null, header('#1'))]);
    const limit = (options as { maxBuffer: number }).maxBuffer;
    expect(limit).toBe(16 * 1024 * 1024);
    if (Buffer.byteLength(response) > limit) throw Object.assign(new Error('spawnSync gh ENOBUFS'), { code: 'ENOBUFS' });
    return response;
  });
  const board = projectBoard(config, 'sample');
  expect(board.tasks.map(task => task.issue)).toEqual([101]);
  expect(board.tasks[0].dependencies.items[0].satisfied).toBe(true);
  expect(calls).toHaveLength(3);
  expect(calls.slice(0, 2)).toEqual([1, 2].map(page => `repos/maddevsio/project-24-7/issues?state=all&per_page=100&page=${page}`));
});
it('refuses an oversized response clearly and preserves unrelated process failures', () => {
  const oversized = 'x'.repeat(16 * 1024 * 1024 + 1);
  vi.mocked(execFileSync).mockImplementation((_command, _args, options) => {
    const limit = (options as { maxBuffer: number }).maxBuffer;
    expect(Buffer.byteLength(oversized)).toBeGreaterThan(limit);
    throw Object.assign(new Error('spawnSync gh ENOBUFS'), { code: 'ENOBUFS', stdout: oversized });
  });
  expect(() => projectBoard(config, 'sample')).toThrow('GitHub response exceeds the 16 MiB request limit; observation incomplete');
  vi.mocked(execFileSync).mockImplementation(() => { throw Object.assign(new Error('Timed out'), { code: 'ETIMEDOUT' }); });
  expect(() => projectBoard(config, 'sample')).toThrow('GitHub unavailable (network timeout); retry the same command');
  for (const failure of [new Error('Denied'), 'process failed']) {
    vi.mocked(execFileSync).mockImplementation(() => { throw failure; });
    try { projectBoard(config, 'sample'); expect.fail('Expected transport failure'); }
    catch (error) { expect(error).toBe(failure); }
  }
});

it('projects superseded receipts from the PR list without extra reads or retrying them', () => {
  const state = owned(1);
  receipt(state, 'old-head');
  state.requests[0].publication = { pr: 101, sha: 'b'.repeat(40), workCycle: 1, status: 'pending', error: 'Head changed' };
  issues = [issue(1, state)]; pulls = [pull(1)];
  const board = projectBoard(config, 'sample');
  expect(board.tasks[0].next.action).toBe('Publish task-result (CI green)');
  expect(board.tasks[0].readiness?.publication).toBe('superseded — old-head; never retry');
  expect(calls).toHaveLength(2 + pulls.length);
});

it('renders live-format findings separately and requires every row to be closed', () => {
  const finding = (number: number, state: string, updated = '2026-11-09T00:00:00Z') => ({
    ...issue(number), title: 'Finding [race]: Race', labels: [{name: 'finding'}], updated_at: updated,
    body: `**Owner:** root.

| # | Problem | Seen | Fix | Status |
| --- | --- | --- | --- | --- |
| 1 | Race | 11-09 | #1 | ${state} |
`,
  });
  issues = [issue(1, null, body, 'closed'), finding(142, 'closed (verified live)'), {...finding(143, 'verifying'),body:finding(143,'verifying').body.replace('| #1 |','| — |')}, finding(144, 'closed', bodyTime)];
  const board = projectBoard(config, 'sample', Date.parse(bodyTime));
  expect(board.tasks).toEqual([]);
  expect(board.actionable).toEqual([]);
  expect(board.findings.map(row => row.suggestClosing)).toEqual([true, false, false]);
  expect(renderBoard(board)).toContain('Findings:\n#142 Finding [race]: Race | race | occurrences: 1 | fixes: #1 | suggest closing');
  expect(renderBoard(board)).toContain('fixes: —');
  expect(board.findings[1].rows[0].state).toBe('verifying');
  expect(calls).toHaveLength(2 + pulls.length);
});

it.each([
  [false, 'dirty', '⚠ conflicts with main'],
  [true, 'behind', 'behind main'],
  [null, 'unknown', 'mergeability unknown'],
] as const)('routes fully approved PR mergeability %s/%s to its implementer', (mergeable, mergeable_state, message) => {
  issues = [issue(1, owned(1, 3))];
  pulls = [{ ...pull(1), mergeable, mergeable_state }];
  const board = projectBoard(config, 'sample');
  expect(board.tasks[0].next).toMatchObject({ actor: 'implementer-1', action: expect.stringContaining(message) });
  expect(board.tasks[0].next.action).not.toContain('Run guarded deliver');
  expect(renderBoard(board)).toContain(message);
  expect(board.tasks[0].readiness?.wait).toContain(message);
  expect(calls).toHaveLength(3);
});

it('shares the bounded detail observation when two task reports reference one PR', () => {
  const shared = pull(1);
  issues = [1, 2].map(number => {
    const state = owned(number, 1);
    state.progress!.evidence = [shared.html_url];
    return issue(number, state);
  });
  pulls = [shared];
  const board = projectBoard(config, 'sample');
  expect(board.tasks.map(task => task.pr?.number)).toEqual([101, 101]);
  expect(calls).toHaveLength(3);
});

it('orders ready tasks by configured priority, dependency readiness and age in board and coordinator briefing', () => {
  const labeled = (number: number, labels: string[], text = body) => ({ ...issue(number, null, text), labels: labels.map(name => ({ name })) });
  issues = [labeled(1, ['ready']), labeled(2, ['ready', 'priority:low']), labeled(3, ['ready', 'priority:high'], header('#99')),
    labeled(4, ['ready', 'Priority:High']), labeled(5, ['ready', 'PRIORITY:HIGH']), labeled(6, ['ready', 'priority:alien']), labeled(7, ['backlog', 'priority:high'])];
  const board = projectBoard(config, 'sample');
  expect(board.tasks.map(task => task.issue)).toEqual([4, 5, 7, 3, 2, 1, 6]);
  expect(board.tasks.map(task => task.priority)).toEqual(['high', 'high', 'high', 'high', 'low', 'unprioritized', 'unprioritized']);
  expect(renderBoard(board)).toContain('priority: unprioritized');
  config.projects.sample.priorities = ['low', 'high'];
  expect(projectBoard(config, 'sample').tasks[0].issue).toBe(2);
  for (const format of ['json', 'text']) {
    const output: string[] = [];
    runCli(['briefing', '--config', 'examples/factory.yaml', '--project', 'sample', '--role', 'coordinator', '--format', format], value => output.push(value));
    if (format === 'json') expect(JSON.parse(output[0]).board.tasks.map((task: { issue: number }) => task.issue)).toEqual([4, 5, 7, 3, 2, 1, 6]);
    else expect(output[0]).toContain(renderBoard(board));
  }
});

it('shows rank order and the priority delivery gate first in board and coordinator briefing', () => {
  config.projects.sample.priorities = [{ name: 'critical', rank: 100, blocksOtherDeliveries: true }, { name: 'custom', rank: 90 }, { name: 'high', rank: 80 }];
  issues = [issue(1, owned(1, 1)), { ...issue(3), labels: [{ name: 'priority:critical' }] }, { ...issue(2), labels: [{ name: 'priority:custom' }] }];
  pulls = [pull(1)];
  const board = projectBoard(config, 'sample');
  expect(board.tasks.map(task => task.issue)).toEqual([3, 2, 1]);
  expect(board.tasks[2].next.action).toContain('Delivery blocked by priority: #3');
  expect(board.tasks[2].readiness!.blockers[0].criterion).toBe('Priority delivery gate');
  const output: string[] = [];
  runCli(['briefing', '--config', 'examples/factory.yaml', '--project', 'sample', '--role', 'coordinator'], text => output.push(text));
  expect(output[0]).toContain('Delivery blocked by priority: #3');
});


it.each([['available', 'available'], ['Ready', 'Ready'], ['Ready', 'ready']])('orders board and coordinator briefing by priority for configured %s and native %s labels', (configured, native) => {
  config.projects.sample.policy.taskReadyLabel = configured;
  issues = [1, 2].map(number => ({ ...issue(number), labels: [{ name: native }, { name: `priority:${number === 1 ? 'low' : 'high'}` }] }));
  const board = projectBoard(config, 'sample');
  expect(board.tasks.map(task => task.issue)).toEqual([2, 1]);
  expect(board.actionable.map(task => task.issue)).toEqual([2, 1]);
  const file = fixtureConfigFile();
  try {
    writeFileSync(file.path, JSON.stringify(config));
    for (const format of ['json', 'text']) {
      const output: string[] = [];
      runCli(['briefing', '--config', file.path, '--project', 'sample', '--role', 'coordinator', '--format', format], value => output.push(value));
      if (format === 'json') {
        const briefing = JSON.parse(output[0]);
        expect(briefing.board.tasks.map((task: { issue: number }) => task.issue)).toEqual([2, 1]);
        expect(briefing.board.actionable.map((task: { issue: number }) => task.issue)).toEqual([2, 1]);
      } else expect(output[0]).toContain(renderBoard(board));
    }
  } finally { file.remove(); }
});

it.each([
  ['plain text', 'plain text', ['ready'], 'not a factory task: Missing task header'],
  ['missing header', body.slice(body.indexOf('##')), ['ready'], 'not a factory task: Missing task header'],
  ['invalid header', body.replace('| Parent |', '| Other |'), ['ready'], 'not a factory task: Expected header row: Parent'],
  ['missing section', body.replace('## In scope', '## Other'), ['ready'], 'not a factory task: Expected section 2'],
  ['priority conflict', body, ['ready', 'priority:high', 'priority:low'], 'Priority label conflict'],
  ['unlabelled', body, [], 'triage: label ready or backlog'],
  ['backlog', body, ['backlog'], 'backlog — root moves to ready'],
  ['waiting', body, ['waiting'], 'waiting blocks assignment'],
] as const)('gives matching board and task-status admission for %s', (_shape, source, labels, expected) => {
  const row = { ...issue(1, null, source), labels: labels.map(name => ({ name })) };
  issues = [row];
  const board = projectBoard(config, 'sample');
  expect(board.tasks[0].next.action).toContain(expected);
  expect(board.tasks[0].actionable).toBe(false);
  expect(board.actionable).toEqual([]);
  const settings = { ...config.projects.sample.githubReadiness!, policy: config.projects.sample.policy };
  const status = taskProjection.projectTaskStatus(settings, 1, Date.parse(bodyTime));
  expect(status.advisory.admission.state).toBe('no');
  expect(status.reason).toContain(expected);
  expect(status.next).toBe(board.tasks[0].next.action);
  expect(taskOutput.renderTask(status, { project: 'sample', config: 'examples/factory.yaml' })).toContain(expected);
  expect(renderBoard(board)).toContain(expected);
});

it('ranks conflicting priorities with unprioritized rows after valid priorities', () => {
  issues = [issue(1), issue(2), issue(3)].map((row, index) => ({ ...row, labels: ['ready', ...[['priority:high', 'priority:low'], ['priority:low'], []][index]].map(name => ({ name })) }));
  const board = projectBoard(config, 'sample');
  expect(board.tasks.map(task => task.issue)).toEqual([2, 1, 3]);
  expect(board.tasks.map(task => task.priority)).toEqual(['low', 'conflict', 'unprioritized']);
  expect(board.actionable.map(task => task.issue)).toEqual([2, 3]);
});

it('preserves dependency uncertainty for an existing canonical assignment', () => {
  issues = [issue(1, owned(1), 'Historical assigned requirements')];
  const board = projectBoard(config, 'sample');
  expect(board.tasks[0].dependencies.complete).toBe(false);
  expect(board.tasks[0].next.action).toBe('Wait for dependencies; inspect task-status');
  expect(board.actionable).toEqual([]);
});
