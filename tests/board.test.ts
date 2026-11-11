import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { projectBoard } from '../src/board.js';
import { renderBoard } from '../src/output/board.js';
import { runCli } from '../src/cli.js';
import { replaceBodyState, type BodyState } from '../src/github-body.js';
import * as ci from '../src/ci.js';
import { configuration, candidateSha, nativeCiEvidence } from './fixture.js';
import { canonicalState, bodyTime, taskUrl } from './github-fixture.js';
import { dependencyHeader } from './dependency-fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let config: ReturnType<typeof configuration>;
let issues: object[];
let pulls: object[];
let calls: string[];
const body = dependencyHeader('—');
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
    state: 'open', draft, merge_commit_sha: null, head: { sha: candidateSha, ref: 'feature' }, user: { login: 'author' } };
}
beforeEach(() => {
  config = configuration(); issues = []; pulls = []; calls = [];
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue(nativeCiEvidence());
  vi.mocked(execFileSync).mockImplementation((_cmd, args) => {
    const endpoint = args![1]; calls.push(endpoint);
    if (endpoint.includes('/issues?')) return JSON.stringify(issues);
    if (endpoint.includes('/pulls?')) return JSON.stringify(pulls);
    throw new Error(`Unexpected write or per-issue read: ${endpoint}`);
  });
});
it('aggregates the complete workflow with one read per collection and unique CI head', () => {
  const started = owned(2);
  started.execution = { assignmentId: started.assignment!.id, workCycle: 1, startedAt: bodyTime, progressedAt: null, progress: null,
    input: null, output: null, resources: null, checkpointDue: null, wait: null, next: 'Implement candidate' };
  issues = [issue(1), issue(2, started), ...[3, 4, 5, 6].map(n => issue(n, owned(n, n - 3))), issue(7, null, dependencyHeader('#8')), issue(8), issue(9, null, body, 'closed')];
  pulls = [3, 4, 5, 6].map(n => pull(n));
  const board = projectBoard(config, 'sample', Date.parse(bodyTime));
  expect(board.tasks.map(t => t.next.action)).toEqual(['Verify admission and assign implementer', 'Implement candidate', 'Publish task-result (CI green)',
    'Obtain independent review', 'Obtain independent acceptance', 'Run guarded deliver', 'Wait for dependencies; inspect task-status', 'Verify admission and assign implementer']);
  expect(board.tasks[6].dependencies.items[0].satisfied).toBe(false);
  expect(calls).toHaveLength(2);
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(1);
  const text = renderBoard(board);
  expect(text).toContain('(started)'); expect(text).toContain('PR#103@aaaaaaaa');
  expect(text.split('\n').filter(line => line.startsWith('#')).length).toBe(board.tasks.length + board.actionable.length);
});
it('preserves unknown sources, dependencies, conflicts, stale evidence and publication retries', () => {
  const stale = owned(4, 1);
  const retry = owned(5); receipt(retry, 'uncertain'); retry.requests[0].publication!.status = 'pending'; retry.requests[0].publication!.error = 'Uncertain';
  issues = [issue(1, null, null), issue(2, null, dependencyHeader('#99')), issue(3, owned(3)), issue(4, stale, body + '\nChanged'), issue(5, retry),
    issue(6, null, dependencyHeader('#7')), issue(7, null, body, 'closed'), { ...issue(88), pull_request: {} }];
  pulls = [pull(3), { ...pull(3), number: 200 }, pull(4)];
  const board = projectBoard(config, 'sample');
  expect(board.tasks).toHaveLength(6);
  expect(board.tasks[0].next.action).toContain('dependencies'); expect(board.tasks[1].dependencies.items[0].state).toBe('unknown');
  expect(board.tasks[2].next.action).toContain('multiple'); expect(board.tasks[3].next.action).toContain('reconciles');
  expect(board.tasks[4].next.action).toContain('retries'); expect(board.tasks[5].actionable).toBe(true);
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
