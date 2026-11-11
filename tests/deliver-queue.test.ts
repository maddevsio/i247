import { beforeEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { deliverQueue, renderDeliveryQueue } from '../src/deliver-queue.js';
import { GithubRateLimit } from '../src/github-process.js';
import { parseConfig } from '../src/config.js';
import { runCli } from '../src/cli.js';
import { replaceBodyState, readBodyState, type BodyState } from '../src/github-body.js';
import { canonicalState, canonicalText, taskUrl, bodyTime } from './github-fixture.js';
import { configuration, actors, candidateSha, nativeCiEvidence } from './fixture.js';
import * as ci from '../src/ci.js';
import { temporaryDirectory } from './temp-directory.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let config: ReturnType<typeof configuration>;
let issues: Map<number, { number: number; body: string; html_url: string; state: string; labels: { name: string }[] }>;
let pulls: Map<number, { number: number; head: { sha: string; ref?: string; repo: { full_name: string } }; base: { sha: string }; state: string; draft: boolean; merged: boolean; merge_commit_sha: string | null; html_url: string; body: string; user: { login: string } }>;
let behind: Set<number>;
let merged: number[];
let failure: string;
let cleanBaseMerge: boolean;
let prepareMerge: boolean;
let rejectPush: boolean;
let behindAfterPush: boolean;
let observedBase: string;
const root = 'repos/maddevsio/project-24-7';
function add(number: number, labels: string[] = [], at = bodyTime) {
  const state = canonicalState(number);
  const outcomes = config.projects.sample.githubReadiness!.taskDefaults!.outcomes;
  state.assignment!.scope = outcomes.map(row => row.id);
  state.progress = { sha: candidateSha, reason: 'Done', next: 'Decide', trigger: 'Review', evidence: [taskUrl(number)], slices: [], at,
    requirementsHash: state.requirements.hash, role: 'implementer', sessionId: 'builder', assignmentId: state.assignment!.id, operationId: 'result', workCycle: 1,
    outcomes: [{ id: 'TASK-RESULT', verdict: 'passed', summary: 'Done', evidence: [taskUrl(number)] }] };
  for (const [role, purpose, scope] of [['reviewer', 'review', 'TASK-REVIEW'], ['acceptor', 'acceptance', 'TASK-ACCEPTANCE']]) {
    state.decisionAssignments.push({ ...state.assignment!, id: role, owner: role, role, sessionId: role, scope: [scope] });
    state.decisions.push({ id: role, pr: number, assignmentId: role, purpose, role, sessionId: role, sha: candidateSha, requirementsHash: state.requirements.hash, workCycle: 1, scope: [scope], verdict: 'passed', evidence: [taskUrl(number)], reason: 'Independent proof', at, revokedAt: null });
  }
  state.requests = ['result', 'reviewer', 'acceptor'].map(id => ({ id, digest: 'a'.repeat(64), publication: { pr: number, sha: candidateSha, workCycle: 1, status: 'published', error: null } }));
  issues.set(number, { number, body: replaceBodyState(canonicalText, state), html_url: taskUrl(number), state: 'open', labels: labels.map(name => ({ name })) });
  pulls.set(number, { number, head: { sha: candidateSha, ref: 'feature', repo: { full_name: 'maddevsio/project-24-7' } }, base: { sha: 'b'.repeat(40) }, state: 'open', draft: false, merged: false, merge_commit_sha: null, html_url: `https://github.com/maddevsio/project-24-7/pull/${number}`, body: '', user: { login: 'author' } });
}
function edit(number: number, change: (state: BodyState) => void) {
  const issue = issues.get(number)!;
  const state = readBodyState(issue.body, issue.html_url)!; change(state);
  issue.body = replaceBodyState(canonicalText, state);
}
const run = (max?: number) => deliverQueue(config, 'sample', actors.coordinator, max);
beforeEach(() => {
  config = configuration(); issues = new Map(); pulls = new Map(); behind = new Set(); merged = []; failure = ''; cleanBaseMerge = false; prepareMerge = false; rejectPush = false; behindAfterPush = false; observedBase = 'b'.repeat(40);
  vi.spyOn(ci, 'ciSnapshot').mockImplementation(() => nativeCiEvidence());
  vi.mocked(execFileSync).mockImplementation((_command, args, options) => {
    if (_command === 'git') {
      if (['check-ref-format', 'fetch'].includes(String(args?.[0]))) return '';
      if (args?.[0] === 'merge-tree') {
        if (!prepareMerge) throw Object.assign(new Error('Conflict'), { status: 1 });
        return 'd'.repeat(40);
      }
      if (args?.[0] === 'commit-tree') return 'c'.repeat(40);
      if (args?.[0] === 'push') { if (rejectPush) { behind.clear(); throw Object.assign(new Error('stale info'), { status: 1 }); } pulls.get(1)!.head.sha = 'c'.repeat(40); behind.clear(); return ''; }
      if (!cleanBaseMerge) throw new Error('Git evidence unavailable');
      if (args?.includes('--remerge-diff')) return '';
      return args?.[0] === 'show' ? `${candidateSha} ${'b'.repeat(40)}` : 'b'.repeat(40);
    }
    if (args?.[0] === 'pr') {
      const number = Number(args[2]); merged.push(number); pulls.get(number)!.merged = true;
      if (failure === 'merge') throw new Error('uncertain');
      return '';
    }
    if (args?.[0] === 'issue') { issues.get(Number(args[2]))!.state = 'closed'; return ''; }
    const endpoint = String(args?.[1]);
    if (failure === endpoint) throw new Error('unavailable');
    let result: unknown;
    if (endpoint === 'user') result = { login: 'blitz-1306' };
    else if (endpoint === root) result = { default_branch: 'main' };
    else if (endpoint.includes('/branches/')) result = { commit: { sha: observedBase } };
    else if (endpoint.includes('/compare/')) result = { behind_by: behind.has(pulls.size) || behindAfterPush && pulls.get(1)?.head.sha === 'c'.repeat(40) ? 1 : 0 };
    else if (endpoint.includes('/issues?')) result = [...issues.values()].filter(issue => issue.state === 'open');
    else if (endpoint.includes('/check-runs')) result = { total_count: 0, check_runs: [] };
    else if (endpoint.includes('/reviews')) result = [];
    else {
      const number = Number(endpoint.split('/').at(-1));
      const entry = endpoint.includes('/pulls/') ? pulls.get(number)! : issues.get(number)!;
      if (args?.includes('PATCH')) entry.body = JSON.parse(String((options as { input: string }).input)).body;
      result = entry;
    }
    return JSON.stringify(result);
  });
});

it('delivers in configured priority, then oldest approval and issue order; reruns are empty', () => {
  add(1, [], '2026-11-01T00:00:00Z'); add(2, ['priority:high']); add(3, ['unrelated', 'priority:urgent', 'priority:low']); add(4, [], '2026-11-01T00:00:00Z');
  const result = run();
  expect(merged).toEqual([3, 2, 1, 4]); expect(result.delivered).toBe(4);
  expect(renderDeliveryQueue(result).split('\n')).toHaveLength(6);
  expect(run().entries).toEqual([]);
});
it('bounds candidate attempts and reads configured priority names', () => {
  config.projects.sample.deliveryQueue.priorityLabels = ['first'];
  add(1); add(2, ['first']);
  expect(run(1)).toMatchObject({ delivered: 1, remaining: 1 }); expect(merged).toEqual([2]);
  expect(run().delivered).toBe(1);
});
it('reports pending publications with exact owner retry JSON and continues', () => {
  add(1); add(2); add(3);
  edit(1, state => { state.requests[0].publication!.status = 'pending'; });
  edit(2, state => { state.requests[1].publication!.status = 'pending'; state.requests[1].tool = 'github.decision'; });
  expect(run()).toMatchObject({ delivered: 1, entries: [
    { next: expect.stringContaining('task-update PROJECT=sample ROLE=implementer SESSION=builder') },
    { next: expect.stringMatching(/task-decision PROJECT=sample ROLE=reviewer SESSION=reviewer.*"requestId":"reviewer","action":"retry"/) },
    { status: 'delivered' },
  ] });
});
it('ignores unmanaged, inactive, unapproved and resultless issues and PR list entries', () => {
  add(1); add(2); add(3); add(4); add(5);
  issues.get(1)!.body = canonicalText;
  edit(2, state => { state.assignment!.active = false; });
  edit(3, state => { state.progress = null; });
  edit(4, state => { state.decisions[0].verdict = 'failed'; });
  Object.assign(issues.get(5)!, { pull_request: {} });
  expect(run().entries).toEqual([]);
});
it('requires configured decision purposes rather than selecting unreviewed scopes', () => {
  add(1); config.projects.sample.githubReadiness!.taskDefaults!.outcomes = config.projects.sample.githubReadiness!.taskDefaults!.outcomes.filter(row => row.source === 'result');
  expect(run().entries).toEqual([]);
});
it('skips behind-main and stale decisions with named owners without stalling', () => {
  add(1); behind.add(1); expect(run().entries[0].next).toContain('worker: merge conflict; git fetch origin; git switch feature; git merge '); behind.clear();
  pulls.get(1)!.head.sha = 'c'.repeat(40);
  add(2);
  expect(run()).toMatchObject({ skipped: 1, delivered: 1, entries: [
    { next: expect.stringMatching(/ROLE=reviewer SESSION=reviewer.*VERDICT=approve/) },
    { status: 'delivered' },
  ] });
});
it('refuses drafts and closed unmerged PRs, then continues on the next candidate', () => {
  add(1); add(2); add(3); pulls.get(1)!.draft = true; pulls.get(2)!.state = 'closed';
  expect(run()).toMatchObject({ delivered: 1, skipped: 2 });
});
it('shows exact CI dispatch or wait guidance without dispatching', () => {
  add(1);
  const evidence = nativeCiEvidence();
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...evidence, status: 'no-run', run: null });
  expect(run().entries[0].next).toContain('gh workflow run');
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...evidence, status: 'pending' });
  delete pulls.get(1)!.head.ref;
  expect(run().entries[0].next).toContain('Wait for this existing run'); expect(merged).toEqual([]);
});
it('recovers uncertain merges without repeating the external merge', () => {
  add(1); failure = 'merge'; expect(run().skipped).toBe(1); expect(merged).toEqual([1]);
  failure = ''; expect(run().delivered).toBe(1); expect(merged).toEqual([1]); expect(run().entries).toEqual([]);
});
it('reports uncertain observation and keeps later items moving', () => {
  add(1); add(2); failure = root + '/pulls/1'; expect(run()).toMatchObject({ delivered: 1, skipped: 1 });
});
it('enforces trusted coordinator identity, project contract and positive bounds', () => {
  expect(() => deliverQueue(config, 'sample', actors.implementer)).toThrow('coordinator');
  expect(() => deliverQueue(config, 'missing', actors.coordinator)).toThrow('readiness');
  expect(() => run(0)).toThrow();
  delete config.projects.sample.githubReadiness;
  expect(() => run()).toThrow('readiness');
});
it('routes CLI text and JSON and refuses extraneous selectors', () => {
  const temp = temporaryDirectory('queue-');
  try {
    const path = temp.path + '/config.yaml'; writeFileSync(path, stringify(config));
    const args = ['deliver-queue', '--config', path, '--project', 'sample', '--role', 'coordinator', '--session', 'bound'];
    const write = vi.fn();
    runCli(args, write); expect(write.mock.calls[0][0]).toContain('delivered 0; skipped 0');
    runCli([...args, '--max', '2', '--format', 'json'], write); expect(JSON.parse(write.mock.calls[1][0]).entries).toEqual([]);
    const invalid = [args.concat('extra'), args.concat('--db', 'x'),
      ...['--config', '--project', '--role', '--session'].map(flag => args.filter((_, index) => ![args.indexOf(flag), args.indexOf(flag) + 1].includes(index)))];
    invalid.forEach(selectors => expect(() => runCli(selectors, write)).toThrow('requires'));
    expect(() => runCli([...args, '--max', '0'], write)).toThrow('positive');
    expect(renderDeliveryQueue({ kind: 'deliver-queue', project: 'sample', entries: [{ issue: 1, pr: null, status: 'skipped', next: 'a\nb' }], delivered: 0, skipped: 1, remaining: 0 })).toContain('PR unknown skipped: a b');
  } finally { temp.remove(); }
});

it('preserves rate-limit refusals and validates priority configuration', () => {
  add(1);
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (args?.[1] === root + '/pulls/1') throw new GithubRateLimit('rate limited');
    return transport(command, args, options);
  });
  expect(() => run()).toThrow('rate limited');
  config.projects.sample.deliveryQueue.priorityLabels = ['same', 'same'];
  expect(() => parseConfig(config)).toThrow('Priority labels must be unique');
});
it('refuses stale requirements even when old approvals remain published', () => {
  add(1); issues.get(1)!.body += '\nChanged scope\n';
  expect(run().entries[0].next).toContain('Owner records evidence'); expect(merged).toEqual([]);
});

it.each([false, true])('retains earlier approvals after a new task-result and resolves clean base carry-over %s', carry => {
  add(1); add(2);
  const head = 'c'.repeat(40);
  pulls.get(1)!.head.sha = head;
  edit(1, state => {
    state.progress!.sha = head;
    state.requests[0].publication!.sha = head;
  });
  cleanBaseMerge = carry;
  vi.mocked(ci.ciSnapshot).mockImplementation((_config, request) => {
    const evidence = nativeCiEvidence();
    evidence.candidate_sha = request.sha!; evidence.tested_sha = request.sha!;
    evidence.run.head_sha = request.sha!; evidence.jobs[0].head_sha = request.sha!;
    return evidence;
  });
  const result = run();
  expect(result.entries.map(entry => entry.issue)).toEqual([1, 2]);
  if (carry) {
    expect(result.delivered).toBe(2);
    expect(merged).toEqual([1, 2]);
    expect(run().entries).toEqual([]);
  } else {
    const next = result.entries[0].next;
    for (const [role, verdict] of [['reviewer', 'approve'], ['acceptor', 'accept']]) {
      expect(next).toContain(`${role}: re-check ${head}; make decide PROJECT=sample ROLE=${role} SESSION=${role} ISSUE=1 PR=1 VERDICT=${verdict} NOTES=decision.txt`);
    }
    expect(result).toMatchObject({ skipped: 1, delivered: 1 });
    expect(merged).toEqual([2]);
    expect(run().entries).toMatchObject([{ issue: 1, status: 'skipped' }]);
  }
});

it('prepares a behind head once, re-observes carry-over and reports exact merged-head CI guidance on rerun', () => {
  const temp = temporaryDirectory('queue-preparation-');
  try {
    config.projects.sample.root = temp.path;
    add(1); behind.add(1); prepareMerge = true; cleanBaseMerge = true;
    vi.mocked(ci.ciSnapshot).mockImplementation((_config, request) => ({ ...nativeCiEvidence(), candidate_sha: request.sha!, tested_sha: request.sha!, status: 'no-run', run: null }));
    const first = run();
    expect(first).toMatchObject({ delivered: 0, skipped: 1 });
    expect(first.entries[0].next).toContain('expected_sha=' + "'" + 'c'.repeat(40));
    expect(run().entries).toEqual(first.entries);
    const commands = vi.mocked(execFileSync).mock.calls.filter(call => call[0] === 'git').map(call => call[1]?.[0]);
    for (const operation of ['merge-tree', 'commit-tree', 'push']) expect(commands.filter(command => command === operation)).toHaveLength(1);
    expect(merged).toEqual([]);
  } finally { temp.remove(); }
});
it('refuses preparation when the live branch is unknown', () => {
  add(1); behind.add(1); delete pulls.get(1)!.head.ref;
  expect(run().entries[0].next).toContain('worker: PR branch unknown');
});

it('reports the assigned owner and exact task-status command on lease rejection while later items proceed', () => {
  const temp = temporaryDirectory('queue-lease-rejection-');
  try {
    config.projects.sample.root = temp.path;
    add(1); add(2); behind.add(2); prepareMerge = true; cleanBaseMerge = true; rejectPush = true;
    const result = run();
    expect(result).toMatchObject({ skipped: 1, delivered: 1 });
    expect(result.entries[0].next).toContain('worker:');
    expect(result.entries[0].next).toContain('PR #1');
    expect(result.entries[0].next).toContain('make -s task-status PROJECT=sample ISSUE=1');
    expect(merged).toEqual([2]);
  } finally { temp.remove(); }
});

it('reuses the interrupted plan after main moves and requires reconciliation before delivery of the older base', () => {
  const temp = temporaryDirectory('queue-base-movement-');
  try {
    config.projects.sample.root = temp.path;
    add(1); behind.add(1); prepareMerge = true; cleanBaseMerge = true; rejectPush = true;
    expect(run().skipped).toBe(1);
    observedBase = 'e'.repeat(40); rejectPush = false; behind.add(1); behindAfterPush = true;
    const resumed = run();
    expect(resumed.entries[0].next).toContain('worker: retained merge for PR #1 does not contain the observed default branch; make -s task-status PROJECT=sample ISSUE=1');
    expect(vi.mocked(execFileSync).mock.calls.filter(call => call[0] === 'git' && call[1]?.[0] === 'commit-tree')).toHaveLength(1);
    expect(resumed.delivered).toBe(0);
  } finally { temp.remove(); }
});
