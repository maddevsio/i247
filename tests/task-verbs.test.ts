import { execFileSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { runTaskVerb } from '../src/task-verbs.js';
import { githubFixture, canonicalState } from './github-fixture.js';
import { actors, candidateSha, previousSha } from './fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
let comments: { body: string; user: { login: string } }[];
let uncertain = '';
let readback = true;
function run(command: string, fields = {}, actor = actors.implementer) {
  return runTaskVerb(f.config, actor, { command, projectId: 'sample', issue: 8, ...fields });
}
const assign = (role = 'reviewer', session = role) => run('task-assign', { targetRole: role, targetSession: session }, actors.coordinator);
const review = (verdict = 'approve') => run('review', { pr: 17, verdict, notes: 'Independent evidence' }, actors.reviewer);
beforeEach(() => {
  vi.mocked(execFileSync).mockReset();
  f = githubFixture(); comments = []; uncertain = ''; readback = true;
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (args?.[0] === 'pr') {
      f.pull.merged = true;
      if (uncertain === 'merge') throw new Error('Merge outcome uncertain');
      return '';
    }
    if (args?.[0] === 'issue') { f.issues.get(8)!.state = 'closed'; return ''; }
    if (String(args?.[1]).includes('/issues/17/comments')) {
      if (args?.includes('POST')) {
        comments.push({ body: JSON.parse(String((options as { input: string }).input)).body, user: { login: 'blitz-1306' } });
        if (uncertain === 'comment') throw new Error('Comment outcome uncertain');
      }
      return JSON.stringify(readback ? comments : []);
    }
    return transport(command, args, options);
  });
});

it('runs the synthetic issue → assign → start → result → review → deliver route with durable retries', () => {
  const state = canonicalState(); state.assignment = null; state.binding = null; f.setState(state);
  const assignment = assign('implementer', actors.implementer.sessionId);
  expect(assign('implementer', actors.implementer.sessionId).requestId).toBe(assignment.requestId);
  run('task-start'); run('task-start');
  const result = run('task-result', { pr: 17, summary: 'Verified implementation' });
  expect(f.state().progress?.evidence).toContain('https://github.com/run/42');
  f.checks[0].conclusion = 'failure';
  expect(run('task-result', { pr: 17, summary: 'Verified implementation' }).requestId).toBe(result.requestId);
  expect(f.state().progress?.evidence).toContain('https://github.com/run/42');
  f.checks[0].conclusion = 'success';
  assign(); assign();
  const decision = review(); review();
  expect(f.state().decisions).toHaveLength(1);
  expect(comments).toHaveLength(1);
  expect(comments[0].body.split('\n')[0]).toBe(`Review: APPROVE @ ${candidateSha}`);
  expect(decision.requestId).toBe(f.state().decisions[0].id);
  f.pull.draft = false;
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ merged: true, closed: true });
  expect(run('deliver', { pr: 17 }, actors.coordinator)).toMatchObject({ merged: true });
  expect(vi.mocked(execFileSync).mock.calls.filter(c => c[1]?.[0] === 'pr')).toHaveLength(1);
});

it('retains progress across publication failure and resumes the same command after restart', () => {
  run('task-start');
  f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('Outage'); });
  expect(() => run('task-result', { pr: 17, summary: 'Done' })).toThrow('Publication pending');
  const id = f.state().requests.at(-1)!.id;
  f.hook();
  expect(run('task-result', { pr: 17, summary: 'Done' }).requestId).toBe(id);
  expect(f.state().requests).toHaveLength(2);
});

it('recovers an uncertain comment POST by reading back and writes CHANGES canonically', () => {
  assign(); uncertain = 'comment';
  expect(() => review('changes')).toThrow('uncertain');
  expect(f.state().decisions).toHaveLength(1);
  uncertain = '';
  review('changes');
  expect(comments).toHaveLength(1);
  expect(comments[0].body).toContain(`Review: CHANGES @ ${candidateSha}`);
  expect(f.state().decisions[0].verdict).toBe('failed');
  expect(() => review('invalid')).toThrow();
});

it('requires comment readback and rejects a head change between decision and comment', () => {
  assign(); readback = false;
  expect(() => review()).toThrow('comment readback');
  readback = true; review();
  f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) f.pull.head.sha = previousSha; });
  expect(() => run('review', { pr: 17, verdict: 'changes', notes: 'New finding' }, actors.reviewer)).toThrow(/candidate changed|Confirmed candidate|Publication pending/);
});

it('releases primary and decision ownership and assigns fresh identities without changing storage', () => {
  assign();
  const release = () => run('task-release', { targetRole: 'reviewer' }, actors.coordinator);
  const first = release(); expect(release().requestId).toBe(first.requestId);
  const old = f.state().decisionAssignments[0].id;
  assign(); expect(f.state().decisionAssignments[1].id).not.toBe(old);
  run('task-release', { targetRole: 'implementer' }, actors.coordinator);
  assign('implementer', actors.implementer.sessionId);
  expect(f.state().assignment?.workCycle).toBe(2);
  expect(f.state().schemaVersion).toBe(1);
});

it('enforces roles, ownership, configured contracts, response identity and unambiguous releases', () => {
  expect(() => assign('reviewer', actors.implementer.sessionId)).toThrow('independent');
  expect(() => run('task-start', {}, actors.coordinator)).toThrow('Forbidden');
  expect(() => run('task-start', {}, { ...actors.implementer, sessionId: 'foreign' })).toThrow('owned');
  for (const command of ['task-assign', 'task-release', 'deliver']) {
    const fields = command === 'deliver' ? { pr: 17 } : { targetRole: 'implementer', ...(command === 'task-assign' ? { targetSession: 'other' } : {}) };
    expect(() => run(command, fields)).toThrow('Only coordinator');
  }
  expect(() => run('review', { pr: 17, verdict: 'approve', notes: 'Own review' })).toThrow('Forbidden');
  expect(() => review()).toThrow('owned');
  expect(() => run('task-release', { targetRole: 'missing' }, actors.coordinator)).toThrow('Exactly one');
  f.pull.number = 99;
  expect(() => run('task-result', { pr: 17, summary: 'Done' })).toThrow('another PR');
  f.issues.get(8)!.number = 99;
  expect(() => run('task-start')).toThrow('another issue');
  delete f.config.projects.sample.githubReadiness;
  expect(() => run('task-start')).toThrow('BODY contract');
});

it('handles absent metadata, result without green CI and coordinator decision role assignment', () => {
  f.issues.get(8)!.body = '## New task\n';
  assign('implementer', actors.implementer.sessionId);
  assign('acceptor');
  expect(f.state().decisionAssignments[0].role).toBe('acceptor');
  f.checks[0].conclusion = 'failure';
  run('task-result', { pr: 17, summary: 'Implemented, CI needs investigation' });
  expect(f.state().progress?.evidence).toHaveLength(1);
});

it('blocks delivery before readiness and recovers merge/closure failures without a duplicate merge', () => {
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('published candidate');
  run('task-result', { pr: 17, summary: 'Done' });
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('open, ready');
  f.pull.draft = false;
  f.config.projects.sample.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'Fix CI', requiredForDelivery: true });
  f.checks[0].conclusion = 'failure';
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('Delivery blocked');
  f.checks[0].conclusion = 'success';
  uncertain = 'merge';
  expect(() => run('deliver', { pr: 17 }, actors.coordinator)).toThrow('uncertain');
  uncertain = '';
  run('deliver', { pr: 17 }, actors.coordinator);
});
