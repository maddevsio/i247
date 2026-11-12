import * as configFile from '../src/config-file.js';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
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
let pulls: Map<number, { number: number; head: { sha: string; ref?: string; repo: { full_name: string } }; base: { sha: string; ref: string }; state: string; draft: boolean; mergeable: boolean; merged: boolean; merge_commit_sha: string | null; html_url: string; body: string; user: { login: string } }>;
let behind: Set<number>;
let branches: Set<string>;
let merged: number[];
let failure: string;
let cleanBaseMerge: boolean;
let prepareMerge: boolean;
let rejectPush: boolean;
let currentPr: number;
let advanceBase: boolean;
let liveBase: string;
let parents: Map<string, string>;
let dispatches: string[];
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
  branches.add(`feature-${number}`);
  pulls.set(number, { number, head: { sha: candidateSha, ref: `feature-${number}`, repo: { full_name: 'maddevsio/project-24-7' } }, base: { sha: 'b'.repeat(40), ref: 'main' }, state: 'open', draft: false, mergeable: true, merged: false, merge_commit_sha: null, html_url: `https://github.com/maddevsio/project-24-7/pull/${number}`, body: '', user: { login: 'author' } });
}
function edit(number: number, change: (state: BodyState) => void) {
  const issue = issues.get(number)!;
  const state = readBodyState(issue.body, issue.html_url)!; change(state);
  issue.body = replaceBodyState(canonicalText, state);
}
const run = (max?: number) => deliverQueue(config, 'sample', actors.coordinator, max);
async function withQueueRoot(action: () => Promise<void>) {
  const temp = temporaryDirectory('queue-state-');
  try { config.projects.sample.root = temp.path; await action(); }
  finally { temp.remove(); }
}

afterEach(() => { vi.useRealTimers(); });
beforeEach(() => {
  config = configuration(); issues = new Map(); pulls = new Map(); behind = new Set(); branches = new Set(); merged = []; failure = ''; cleanBaseMerge = false; prepareMerge = false; rejectPush = false; currentPr = 1; advanceBase = false; liveBase = 'b'.repeat(40); parents = new Map(); dispatches = [];
  vi.spyOn(ci, 'ciSnapshot').mockImplementation(() => nativeCiEvidence());
  vi.mocked(execFileSync).mockImplementation((_command, args, options) => {
    if (_command === 'git') {
      if (['check-ref-format', 'fetch'].includes(String(args?.[0]))) return '';
      if (args?.[0] === 'merge-tree') {
        if (!prepareMerge) throw Object.assign(new Error('Conflict'), { status: 1 });
        return 'd'.repeat(40);
      }
      if (args?.[0] === 'commit-tree') {
        const sha = advanceBase ? 'c'.repeat(39) + String(parents.size + 1) : 'c'.repeat(40);
        parents.set(sha, `${args[3]} ${args[5]}`); return sha;
      }
      if (args?.[0] === 'push') { if (rejectPush) { behind.clear(); throw Object.assign(new Error('stale info'), { status: 1 }); } pulls.get(currentPr)!.head.sha = String(args[args.length - 1]).split(':')[0]; behind.delete(currentPr); return ''; }
      if (!cleanBaseMerge) throw new Error('Git evidence unavailable');
      if (args?.includes('--remerge-diff')) return '';
      if (args?.[0] === 'show') return parents.get(String(args.at(-1))) ?? `${candidateSha} ${'b'.repeat(40)}`;
      return parents.get(String(args?.[1]))?.split(' ')[1] ?? (args?.[1] === candidateSha ? 'b'.repeat(40) : String(args?.[1]));
    }
    if (args?.[0] === 'workflow') { dispatches.push(String(args.find(value => value.startsWith('expected_sha=')))); return ''; }
    if (args?.[0] === 'pr') {
      const number = Number(args[2]); merged.push(number); pulls.get(number)!.merged = true;
      if (advanceBase) { liveBase = 'e'.repeat(39) + String(number); for (const pull of pulls.values()) if (!pull.merged) behind.add(pull.number); }
      if (failure === 'merge') throw new Error('uncertain');
      return '';
    }
    if (args?.[0] === 'issue') { issues.get(Number(args[2]))!.state = 'closed'; return ''; }
    const endpoint = String(args?.[1]);
    const observed = /\/pulls\/(\d+)$/.exec(endpoint);
    if (observed) { currentPr = Number(observed[1]); pulls.get(currentPr)!.base.sha = liveBase; }
    if (failure === endpoint) throw new Error('unavailable');
    let result: unknown;
    if (endpoint === 'user') result = { login: 'blitz-1306' };
    else if (endpoint === root) result = { default_branch: 'main' };
    else if (endpoint.includes('/branches/')) {
      const ref = decodeURIComponent(endpoint.split('/branches/')[1]);
      if (ref === 'main') result = { commit: { sha: liveBase } };
      else {
        if (!branches.has(ref)) throw Object.assign(new Error('Not found'), { stderr: 'gh: Not Found (HTTP 404)' });
        result = { protected: false, commit: { sha: [...pulls.values()].find(pull => pull.head.ref === ref)!.head.sha } };
      }
    } else if (endpoint.includes('/git/refs/heads/')) {
      branches.delete(decodeURIComponent(endpoint.split('/git/refs/heads/')[1])); result = {};
    }
    else if (endpoint.includes('/compare/')) result = { behind_by: behind.has(currentPr) ? 1 : 0 };
    else if (endpoint.includes('/issues?')) result = [...issues.values()].filter(issue => issue.state === 'open');
    else if (endpoint.includes('/check-runs')) result = { total_count: 0, check_runs: [] };
    else if (endpoint.includes('/reviews')) result = [];
    else {
      const number = Number(endpoint.split('/').at(-1));
      const entry = endpoint.includes('/pulls/') ? pulls.get(number)! : issues.get(number)!;
      if (args?.includes('PATCH')) { entry.body = JSON.parse(String((options as { input: string }).input)).body; if (failure === 'carry-publication') throw new Error('publication outcome uncertain'); }
      result = entry;
    }
    return JSON.stringify(result);
  });
});

it('delivers by priority and approval age with conflicting labels unprioritized; reruns are empty', async () => {
  config.projects.sample.priorities = ['urgent', 'high', 'medium', 'low'];
  add(1, [], '2026-11-01T00:00:00Z'); add(2, ['priority:high']); add(3, ['unrelated', 'priority:urgent', 'priority:low']); add(4, [], '2026-11-01T00:00:00Z');
  const result = await run();
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(4);
  expect(merged).toEqual([2, 1, 4, 3]); expect(result.delivered).toBe(4);
  expect(branches.size).toBe(0);
  expect(renderDeliveryQueue(result).split('\n')).toHaveLength(6);
  expect((await run()).entries).toEqual([]);
});
it('bounds candidate attempts and reads configured priority names', async () => {
  config.projects.sample.priorities = ['first'];
  add(1); add(2, ['priority:first']);
  expect(await run(1)).toMatchObject({ delivered: 1, remaining: 1 }); expect(merged).toEqual([2]);
  expect((await run()).delivered).toBe(1);
});
it('reports pending publications with exact owner retry JSON and continues', async () => {
  add(1); add(2); add(3);
  edit(1, state => { state.requests[0].publication!.status = 'pending'; });
  edit(2, state => { state.requests[1].publication!.status = 'pending'; state.requests[1].tool = 'github.decision'; });
  expect(await run()).toMatchObject({ delivered: 1, entries: [
    { next: expect.stringContaining('task-update PROJECT=sample ROLE=implementer SESSION=builder') },
    { next: expect.stringMatching(/task-decision PROJECT=sample ROLE=reviewer SESSION=reviewer.*"requestId":"reviewer","action":"retry"/) },
    { status: 'delivered' },
  ] });
});
it('ignores unmanaged, inactive, unapproved and resultless issues and PR list entries', async () => {
  add(1); add(2); add(3); add(4); add(5);
  issues.get(1)!.body = canonicalText;
  edit(2, state => { state.assignment!.active = false; });
  edit(3, state => { state.progress = null; });
  edit(4, state => { state.decisions[0].verdict = 'failed'; });
  Object.assign(issues.get(5)!, { pull_request: {} });
  expect((await run()).entries).toEqual([]);
});
it('requires configured decision purposes rather than selecting unreviewed scopes', async () => {
  add(1); config.projects.sample.githubReadiness!.taskDefaults!.outcomes = config.projects.sample.githubReadiness!.taskDefaults!.outcomes.filter(row => row.source === 'result');
  expect((await run()).entries).toEqual([]);
});
it('skips behind-main and stale decisions with named owners without stalling', async () => {
  add(1); behind.add(1); expect((await run()).entries[0].next).toContain('worker: merge conflict; git fetch origin; git switch feature-1; git merge '); behind.clear();
  pulls.get(1)!.head.sha = 'c'.repeat(40);
  add(2);
  expect(await run()).toMatchObject({ skipped: 1, delivered: 1, entries: [
    { next: expect.stringMatching(/ROLE=reviewer SESSION=reviewer.*VERDICT=approve/) },
    { status: 'delivered' },
  ] });
});
it('refuses drafts and closed unmerged PRs, then continues on the next candidate', async () => {
  add(1); add(2); add(3); pulls.get(1)!.draft = true; pulls.get(2)!.state = 'closed';
  expect(await run()).toMatchObject({ delivered: 1, skipped: 2 });
});
it('reports exact CI failure and unavailable guidance without dispatching', async () => {
  add(1);
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'failure' });
  expect((await run()).entries[0].next).toContain('make ci-dispatch');
  delete pulls.get(1)!.head.ref;
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'no-run', run: null });
  expect((await run()).entries[0].next).toContain('Reconcile unavailable CI observation');
  expect(merged).toEqual([]);
});
it('recovers uncertain merges without repeating the external merge', async () => {
  add(1); failure = 'merge'; expect((await run()).skipped).toBe(1); expect(merged).toEqual([1]);
  failure = ''; expect((await run()).delivered).toBe(1); expect(merged).toEqual([1]); expect((await run()).entries).toEqual([]);
});
it('reports uncertain observation and keeps later items moving', async () => {
  add(1); add(2); failure = root + '/pulls/1'; expect(await run()).toMatchObject({ delivered: 1, skipped: 1 });
});
it('enforces trusted coordinator identity, project contract and positive bounds', async () => {
  expect(() => deliverQueue(config, 'sample', actors.implementer)).toThrow('coordinator');
  expect(() => deliverQueue(config, 'missing', actors.coordinator)).toThrow('readiness');
  expect(() => run(0)).toThrow();
  delete config.projects.sample.githubReadiness;
  expect(() => run()).toThrow('readiness');
});
it('routes CLI text and JSON and refuses extraneous selectors', async () => {
  const temp = temporaryDirectory('queue-');
  try {
    const path = temp.path + '/config.yaml'; writeFileSync(path, stringify(config));
    const args = ['deliver-queue', '--config', path, '--project', 'sample', '--role', 'coordinator', '--session', 'bound'];
    const write = vi.fn();
    await runCli(args, write); expect(write.mock.calls[0][0]).toContain('delivered 0; skipped 0');
    await runCli([...args, '--max', '2', '--format', 'json'], write); expect(JSON.parse(write.mock.calls[1][0]).entries).toEqual([]);
    const invalid = [args.concat('extra'), args.concat('--db', 'x'),
      ...['--config', '--project', '--role', '--session'].map(flag => args.filter((_, index) => ![args.indexOf(flag), args.indexOf(flag) + 1].includes(index)))];
    invalid.forEach(selectors => expect(() => runCli(selectors, write)).toThrow('requires'));
    expect(() => runCli([...args, '--max', '0'], write)).toThrow('positive');
    expect(renderDeliveryQueue({ kind: 'deliver-queue', project: 'sample', entries: [{ issue: 1, pr: null, status: 'skipped', next: 'a\nb' }], delivered: 0, skipped: 1, remaining: 0 })).toContain('PR unknown skipped: a b');
  } finally { temp.remove(); }
});

it('preserves rate-limit refusals and validates priority configuration', async () => {
  add(1);
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (args?.[1] === root + '/pulls/1') throw new GithubRateLimit('rate limited');
    return transport(command, args, options);
  });
  await expect(run()).rejects.toThrow('rate limited');
  config.projects.sample.deliveryQueue.priorityLabels = ['same', 'same'];
  expect(() => parseConfig(config)).toThrow('Priority labels must be unique');
});
it('refuses stale requirements even when old approvals remain published', async () => {
  add(1); issues.get(1)!.body += '\nChanged scope\n';
  expect((await run()).entries[0].next).toContain('Owner records evidence'); expect(merged).toEqual([]);
});

it.each([false, true])('retains earlier approvals after a new task-result and resolves clean base carry-over %s', async carry => {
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
  const result = await run();
  expect(result.entries.map(entry => entry.issue)).toEqual([1, 2]);
  if (carry) {
    expect(result.delivered).toBe(2);
    expect(merged).toEqual([1, 2]);
    expect((await run()).entries).toEqual([]);
  } else {
    const next = result.entries[0].next;
    for (const [role, verdict] of [['reviewer', 'approve'], ['acceptor', 'accept']]) {
      expect(next).toContain(`${role}: re-check ${head}; make decide PROJECT=sample ROLE=${role} SESSION=${role} ISSUE=1 PR=1 VERDICT=${verdict} NOTES=decision.txt`);
    }
    expect(result).toMatchObject({ skipped: 1, delivered: 1 });
    expect(merged).toEqual([2]);
    expect((await run()).entries).toMatchObject([{ issue: 1, status: 'skipped' }]);
  }
});

it('prepares a behind head once and delivers the verified merged candidate without repeating on rerun', async () => {
  await withQueueRoot(async () => {
    add(1); behind.add(1); prepareMerge = true; cleanBaseMerge = true;
    vi.mocked(ci.ciSnapshot).mockImplementation((_config, request) => ({ ...nativeCiEvidence(), candidate_sha: request.sha!, tested_sha: request.sha!, status: 'success' }));
    const first = await run();
    expect(first).toMatchObject({ delivered: 1, skipped: 0 });
    expect(first.entries[0].next).toContain('Verified merge and issue closure at ' + 'c'.repeat(40));
    expect((await run()).entries).toEqual([]);
    const commands = vi.mocked(execFileSync).mock.calls.filter(call => call[0] === 'git').map(call => call[1]?.[0]);
    for (const operation of ['merge-tree', 'commit-tree', 'push']) expect(commands.filter(command => command === operation)).toHaveLength(1);
    expect(merged).toEqual([1]);
  });
});
it('refuses preparation when the live branch is unknown', async () => {
  add(1); behind.add(1); delete pulls.get(1)!.head.ref;
  expect((await run()).entries[0].next).toContain('worker: PR branch unknown');
});

it('reports the assigned owner and exact task-status command on lease rejection while later items proceed', async () => {
  await withQueueRoot(async () => {
    add(1); add(2); behind.add(1); prepareMerge = true; cleanBaseMerge = true; rejectPush = true;
    const result = await run();
    expect(result).toMatchObject({ skipped: 1, delivered: 1 });
    expect(result.entries[0].next).toContain('worker:');
    expect(result.entries[0].next).toContain('PR #1');
    expect(result.entries[0].next).toContain('make -s task-status PROJECT=sample ISSUE=1');
    expect(merged).toEqual([2]);
  });
});

it('drains approved behind-base PRs in priority order with one dispatch each and fresh main before the next merge', async () => {
  vi.useFakeTimers();
  await withQueueRoot(async () => {
    Object.assign(config.projects.sample.deliveryQueue, { ciPollIntervalMs: 100, ciWaitTimeoutMs: 1000 });
    add(1); add(2, ['priority:high']); behind.add(1); behind.add(2); prepareMerge = true; cleanBaseMerge = true; advanceBase = true;
    const polls = new Map<string, number>();
    vi.mocked(ci.ciSnapshot).mockImplementation((_config, request) => {
      const count = polls.get(request.pr!) ?? 0; polls.set(request.pr!, count + 1);
      const evidence = nativeCiEvidence();
      evidence.candidate_sha = request.sha!; evidence.tested_sha = request.sha!;
      evidence.run.head_sha = request.sha!; evidence.jobs[0].head_sha = request.sha!;
      if (count === 0) return { ...evidence, status: 'no-run', run: null };
      return { ...evidence, status: count === 1 ? 'pending' : 'success' };
    });
    const draining = run(); await vi.advanceTimersByTimeAsync(1000);
    expect(await draining).toMatchObject({ delivered: 2, skipped: 0 });
    expect(merged).toEqual([2, 1]); expect(dispatches).toEqual(['expected_sha=' + 'c'.repeat(39) + '1', 'expected_sha=' + 'c'.repeat(39) + '2']);
    expect([...parents.values()]).toEqual([`${candidateSha} ${'b'.repeat(40)}`, `${candidateSha} ${'e'.repeat(39)}2`]);
    expect(ci.ciSnapshot).toHaveBeenCalledTimes(6);
    expect((await run()).entries).toEqual([]); expect(merged).toEqual([2, 1]); expect(dispatches).toHaveLength(2);
  });
});
it('resumes after carry-over publication without repeating merge preparation or completed delivery', async () => {
  await withQueueRoot(async () => {
    add(1); behind.add(1); prepareMerge = true; cleanBaseMerge = true; failure = 'carry-publication';
    expect((await run()).skipped).toBe(1);
    expect(pulls.get(1)!.body).toContain('carried from'); expect(merged).toEqual([]);
    failure = ''; expect((await run()).delivered).toBe(1);
    expect(merged).toEqual([1]); expect(dispatches).toEqual([]);
    expect(vi.mocked(execFileSync).mock.calls.filter(call => call[0] === 'git' && call[1]?.[0] === 'commit-tree')).toHaveLength(1);
  });
});

it('uses numeric rank before approval age, blocks ordinary delivery and lifts the gate after peers close', async () => {
  config.projects.sample.priorities = [{ name: 'critical', rank: 100, blocksOtherDeliveries: true }, { name: 'custom', rank: 90 }, { name: 'high', rank: 80 }];
  add(1, ['priority:high']); add(2, ['priority:critical']); add(3, ['priority:critical']); add(4, ['priority:custom']);
  expect((await run()).delivered).toBe(4);
  expect(merged).toEqual([2, 3, 4, 1]);
});

it('reports a live blocking issue before merge preparation or CI', async () => {
  config.projects.sample.priorities = [{ name: 'critical', blocksOtherDeliveries: true }, 'high'];
  add(1, ['priority:high']); add(2, ['priority:critical']); edit(2, state => { state.progress = null; });
  const result = await run();
  expect(result.entries).toContainEqual(expect.objectContaining({ issue: 1, status: 'skipped', next: 'Delivery blocked by priority: #2' }));
  expect(merged).toEqual([]); expect(dispatches).toEqual([]);
  const loader = vi.spyOn(configFile, 'loadConfig').mockReturnValue(config);
  const output: string[] = [];
  try {
    await runCli(['deliver-queue', '--config', 'fixture.yaml', '--project', 'sample', '--role', 'coordinator', '--session', 'bound', '--format', 'json'], text => output.push(text));
    expect(process.exitCode).toBe(2);
    expect(JSON.parse(output[0]).entries[0].next).toBe('Delivery blocked by priority: #2');
  } finally { process.exitCode = 0; loader.mockRestore(); }
});
