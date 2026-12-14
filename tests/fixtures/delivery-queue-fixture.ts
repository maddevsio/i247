import { deliverySteps } from '../../src/delivery/step-log.js';
import { githubBodySchema, githubGraphqlInputSchema, readGithubInput } from './input/github-request.js';
import * as priority from '../../src/ci/priority.js';
import { snapshotFixture } from './delivery-snapshot-fixture.js';
import * as boardCi from '../../src/board/ci.js';
import { nativeGithubFixture } from './native-github-fixture.js';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, expect, onTestFinished, vi } from 'vitest';
import * as ci from '../../src/ci/ci.js';
import { deliverQueue } from '../../src/delivery/deliver-queue.js';
import { type BodyState } from '../../src/publication/github-body.js';
import { issueInstallation } from './github-update/issue-installation.js';
import { actors, candidateSha, configuration, nativeCiEvidence } from './fixture.js';
import { bodyTime, canonicalState, canonicalText, taskUrl } from './github-fixture.js';
import { temporaryDirectory } from './temp-directory.js';
export const queueState = {} as { config: ReturnType<typeof configuration>; native: ReturnType<typeof nativeGithubFixture>; issues: Map<number, { number: number; body: string; html_url: string; state: string; labels: { name: string }[] }>; pulls: Map<number, { number: number; head: { sha: string; ref?: string; repo: { full_name: string } }; base: { sha: string; ref: string }; state: string; draft: boolean; mergeable: boolean; merged: boolean; merge_commit_sha: string | null; html_url: string; body: string; user: { login: string } }>; behind: Set<number>; branches: Set<string>; merged: number[]; failure: string; cleanBaseMerge: boolean; prepareMerge: boolean; rejectPush: boolean; currentPr: number; advanceBase: boolean; liveBase: string; parents: Map<string, string>; dispatches: string[] };

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));

export const root = 'repos/maddevsio/i247';
let installation: ReturnType<typeof issueInstallation>;
const issueComments = new Map<number, { id: number; html_url: string; body: string; user: { login: string } }[]>();

export function add(number: number, labels: string[] = [], at = bodyTime, managed = true) {
  const state = canonicalState(number);
  const outcomes = queueState.config.githubReadiness!.taskDefaults!.outcomes;
  state.assignment!.scope = outcomes.map(row => row.id);
  state.progress = { sha: candidateSha, reason: 'Done', next: 'Decide', trigger: 'Review', evidence: [taskUrl(number)], slices: [], at,
    requirementsHash: state.requirements.hash, role: 'implementer', sessionId: 'builder', assignmentId: state.assignment!.id, operationId: 'result', workCycle: 1,
    outcomes: [{ id: 'TASK-IMPL', verdict: 'passed', summary: 'Done', evidence: [taskUrl(number)] }] };
  for (const [role, purpose, scope] of [['reviewer', 'review', 'TASK-REVIEW'], ['acceptor', 'acceptance', 'TASK-ACCEPTANCE']]) {
    state.decisionAssignments.push({ ...state.assignment!, id: role, owner: role, role, sessionId: role, scope: [scope] });
    state.decisions.push({ id: role, pr: number, assignmentId: role, purpose, role, sessionId: role, sha: candidateSha, requirementsHash: state.requirements.hash, workCycle: 1, scope: [scope], verdict: 'passed', evidence: [taskUrl(number)], reason: 'Independent proof', at, revokedAt: null });
  }
  state.requests = ['result', 'reviewer', 'acceptor'].map(id => ({ id, digest: 'a'.repeat(64), publication: { pr: number, sha: candidateSha, workCycle: 1, status: 'published', error: null } }));
  queueState.issues.set(number, { number, body: canonicalText, html_url: taskUrl(number), state: 'open', labels: labels.map(name => ({ name })) });
  if (managed) installation.seed(state, canonicalText);
  queueState.native.add(number);
  queueState.branches.add(`feature-${number}`);
  queueState.pulls.set(number, { number, head: { sha: candidateSha, ref: `feature-${number}`, repo: { full_name: 'maddevsio/i247' } }, base: { sha: 'b'.repeat(40), ref: 'main' }, state: 'open', draft: false, mergeable: true, merged: false, merge_commit_sha: null, html_url: `https://github.com/maddevsio/i247/pull/${number}`, body: '', user: { login: 'author' } });
}

export function edit(number: number, change: (state: BodyState) => void) {
  const issue = queueState.issues.get(number)!;
  const current = queueFacts(number)!;
  change(current);
  installation.seed(current, issue.body);
}

export const run = (max?: number, issues?: number[]) => deliverQueue(queueState.config, 'example', actors.coordinator, max, undefined, issues);

export function queueFacts(number: number) {
  const issue = queueState.issues.get(number)!;
  return installation.read(issue.html_url, issue.body);
}

/** Advance the controlled clock through one delivery run, then restore real timers. */
export async function runWithTimers<T>(action: () => Promise<T>): Promise<T> {
  vi.useFakeTimers();
  try {
    const pending = action();
    await vi.runAllTimersAsync();
    return await pending;
  } finally { vi.useRealTimers(); }
}

/** Force the first observations to a retained status; later reads use the fixture. */
export function staleCi(count: number, status: 'no-run' | 'unavailable', keepRun = false) {
  queueState.config.delivery.queue.ciPollIntervalMs = 1;
  const observe = vi.mocked(ci.ciSnapshot).getMockImplementation()!;
  let calls = 0;
  vi.mocked(ci.ciSnapshot).mockImplementation((config, request) => {
    calls++;
    const value = observe(config, request);
    return calls <= count
      ? { ...value, status, reason: status === 'unavailable' ? 'github_or_payload_unavailable' : value.reason, ...(keepRun ? {} : { run: null }) }
      : value;
  });
}

/**
 * Drive pending -> mid-wait unavailable -> late success, including time consumed by recovery reads.
 * The original budget must win without another waitForCi or merge.
 */
export async function runDeadlineSequence(headOnly: boolean, recoveryReadMs = 0) {
  const settings = queueState.config.delivery.queue;
  settings.ciWaitTimeoutMs = recoveryReadMs ? 12000 : 2000; settings.ciPollIntervalMs = 500;
  const wait = await import('../../src/ci/wait.js');
  const waitSpy = vi.spyOn(wait, 'waitForCi');
  const { deliverySteps } = await import('../../src/delivery/step-log.js');
  const observe = vi.mocked(ci.ciSnapshot).getMockImplementation()!;
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-16T09:00:00Z'));
  const start = Date.now();
  vi.mocked(ci.ciSnapshot).mockImplementation((config, request) => {
    const value = observe(config, request);
    if (headOnly && request.mode !== 'head') return value;
    if (request.run && Date.now() - start === 11000) vi.setSystemTime(Date.now() + recoveryReadMs);
    const elapsed = Date.now() - start;
    const status = value.status === 'no-run' ? 'no-run' : simulatedCiStatus(elapsed);
    return { ...value, status, reason: status === 'unavailable' ? 'github_or_payload_unavailable' : value.reason,
      ...(status === 'pending' ? { run: { ...value.run!, status: 'in_progress', conclusion: null } } : {}) } as ReturnType<typeof ci.ciSnapshot>;
  });
  try {
    const pending = run(); await vi.runAllTimersAsync(); const result = await pending;
    return { ...result, elapsed: Date.now() - start, waitCalls: waitSpy.mock.calls.length,
      steps: deliverySteps(queueState.config).map(step => step.step) };
  } finally { vi.useRealTimers(); }
}

afterEach(() => { vi.useRealTimers(); });

beforeEach(() => {
  vi.spyOn(priority, 'cancelPriorityRuns').mockImplementation(() => {});
  queueState.config = configuration(); queueState.issues = new Map(); queueState.pulls = new Map(); queueState.behind = new Set(); queueState.branches = new Set(); queueState.merged = []; queueState.failure = ''; queueState.cleanBaseMerge = false; queueState.prepareMerge = false; queueState.rejectPush = false; queueState.currentPr = 1; queueState.advanceBase = false; queueState.liveBase = 'b'.repeat(40); queueState.parents = new Map(); queueState.dispatches = [];
  const checkout = temporaryDirectory('i247-queue-checkout-');
  onTestFinished(checkout.remove);
  queueState.config.root = checkout.path;
  installation = issueInstallation(queueState.config);
  issueComments.clear();
  queueState.native = nativeGithubFixture('maddevsio/i247', number => queueState.issues.get(number)?.state);
  vi.spyOn(ci, 'ciSnapshot').mockImplementation(() => nativeCiEvidence());
  vi.spyOn(boardCi, 'boardCi').mockImplementation(() => ci.ciSnapshot(queueState.config.githubReadiness!, { sha: queueState.pulls.get(queueState.currentPr)!.head.sha }));
  vi.mocked(execFileSync).mockImplementation((_command, args, options) => {
    if (args?.includes('graphql')) { const request = readGithubInput(options, githubGraphqlInputSchema); return JSON.stringify({ data: request.query.includes('files(first:100)') ? queueSnapshot(request.query) : queueState.native.respond(request.query, request.variables) }); }
    if (_command === 'git') return gitResponse(args);
    if (args?.[0] === 'workflow') { queueState.dispatches.push(String(args.find(value => value.startsWith('expected_sha=')))); return ''; }
    if (args?.[0] === 'pr') return mergeResponse(args);
    if (args?.[0] === 'issue') { queueState.issues.get(Number(args[2]))!.state = 'closed'; return ''; }
    return githubResponse(args, options);
  });
});
type ExecArgs = Parameters<typeof execFileSync>[1];
type ExecOptions = Parameters<typeof execFileSync>[2];

export function interceptQueueGit(read: (args: readonly string[]) => string | undefined) {
  const execute = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) =>
    (command === 'git' && args ? read(args) : undefined) ?? execute(command, args, options));
}

export function observeQueueCommand(observe: (args: ExecArgs) => void) {
  const execute = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    observe(args);
    return execute(command, args, options);
  });
}

export function observeQueueMerge(observe: (pr: number) => void = () => {}) {
  observeQueueCommand(args => {
    if (args?.[0] !== 'pr' || args[1] !== 'merge') return;
    const pr = Number(args[2]);
    queueState.pulls.get(pr)!.merge_commit_sha = pr.toString(16).padStart(40, 'e');
    observe(pr);
  });
}

function gitResponse(args: ExecArgs) {

  if (['check-ref-format', 'fetch'].includes(String(args?.[0]))) return '';
  const written = gitWriteResponse(args);
  if (written !== undefined) return written;
  if (!queueState.cleanBaseMerge) throw new Error('Git evidence unavailable');
  if (args?.includes('--remerge-diff')) return '';
  if (args?.[0] === 'show') return queueState.parents.get(String(args.at(-1))) ?? `${candidateSha} ${'b'.repeat(40)}`;
  return gitParent(args?.[1]);
}

function gitWriteResponse(args: ExecArgs) {
  if (args?.[0] === 'merge-tree') {
    if (!queueState.prepareMerge) throw Object.assign(new Error('Conflict'), { status: 1 });
    return 'd'.repeat(40);
  }
  if (args?.[0] === 'commit-tree') {
    const sha = queueState.advanceBase ? 'c'.repeat(39) + String(queueState.parents.size + 1) : 'c'.repeat(40);
    queueState.parents.set(sha, `${args[3]} ${args[5]}`); return sha;
  }
  if (args?.[0] === 'push') { if (queueState.rejectPush) { queueState.behind.clear(); throw Object.assign(new Error('stale info'), { status: 1 }); } queueState.pulls.get(queueState.currentPr)!.head.sha = String(args[args.length - 1]).split(':')[0]; queueState.behind.delete(queueState.currentPr); return ''; }
  return undefined;
}

function mergeResponse(args: readonly string[]) {

  const number = Number(args[2]);  queueState.merged.push(number);  queueState.pulls.get(number)!.merged = true;
  if (queueState.advanceBase) { queueState.liveBase = 'e'.repeat(39) + String(number); for (const pull of queueState.pulls.values()) if (!pull.merged) queueState.behind.add(pull.number); }
  if (queueState.failure === 'merge') throw new Error('uncertain');
  return '';
}

function githubResponse(args: ExecArgs, options: ExecOptions) {
  const endpoint = String(args?.[1]);
  const observed = /\/pulls\/(\d+)$/.exec(endpoint);
  if (observed) { queueState.currentPr = Number(observed[1]); queueState.pulls.get(queueState.currentPr)!.base.sha = queueState.liveBase; }
  if (endpoint.includes('/files?')) return '[]';
  if (queueState.failure === endpoint) throw new Error('unavailable');
  return JSON.stringify(githubResult(endpoint, args, options)) ?? '';
}

function githubResult(endpoint: string, args: ExecArgs, options: ExecOptions) {

  if (endpoint === 'user') return  { login: 'blitz-1306' };
  else if (endpoint === root) return  { default_branch: 'main' };
  else if (endpoint.includes('/git/matching-refs/i247/merge-result/')) return [];
  else if (endpoint.includes('/branches/')) return branchResponse(endpoint);
  else if (endpoint.includes('/git/refs/heads/')) {
    queueState.branches.delete(decodeURIComponent(endpoint.split('/git/refs/heads/')[1])); return  {};
  }
  else if (endpoint.includes('/compare/')) return  { behind_by: queueState.behind.has(queueState.currentPr) ? 1 : 0 };
  else if (endpoint.includes('/issues?')) return  [...queueState.issues.values()].filter(issue => issue.state === 'open');
  else if (endpoint.includes('/check-runs')) return  { total_count: 0, check_runs: [] };
  else if (endpoint.includes('/reviews')) return  [];
  else if (endpoint.includes('/comments')) return commentResponse(endpoint, args, options);
  else return entityResponse(endpoint, args, options);
}

function commentResponse(endpoint: string, args: ExecArgs, options: ExecOptions) {
  const number = Number(/\/issues\/(\d+)\/comments/.exec(endpoint)?.[1]);
  const comments = issueComments.get(number) ?? [];
  if (!args?.includes('POST')) return comments;
  const id = comments.length + 1;
  const comment = { id, html_url: `${taskUrl(number)}#issuecomment-${id}`,
    body: readGithubInput(options, githubBodySchema).body, user: { login: 'blitz-1306' } };
  comments.push(comment);
  issueComments.set(number, comments);
  return comment;
}

function branchResponse(endpoint: string) {

  const ref = decodeURIComponent(endpoint.split('/branches/')[1]);
  if (ref === 'main' || ref === queueState.config.delivery.targetBranch) return  { commit: { sha: queueState.liveBase } };
  else {
    if (!queueState.branches.has(ref)) throw Object.assign(new Error('Not found'), { stderr: 'gh: Not Found (HTTP 404)' });
    return  { protected: false, commit: { sha: [...queueState.pulls.values()].find(pull => pull.head.ref === ref)!.head.sha } };
  }
}

function entityResponse(endpoint: string, args: ExecArgs, options: ExecOptions) {

  const number = Number(endpoint.split('/').at(-1));
  const entry = endpoint.includes('/pulls/') ? queueState.pulls.get(number)! : queueState.issues.get(number)!;
  if (args?.includes('PATCH')) { entry.body = readGithubInput(options, githubBodySchema).body; if (queueState.failure === 'carry-publication') throw new Error('publication outcome uncertain'); }
  return entry;
}

function gitParent(ref: string | undefined) {
  return queueState.parents.get(String(ref))?.split(' ')[1] ?? (ref === candidateSha ? 'b'.repeat(40) : String(ref));
}

function queueSnapshot(query: string) {
  const number = Number(/pullRequest\(number:(\d+)/.exec(query)![1]);
  queueState.currentPr = number;
  const pull = queueState.pulls.get(number)!;
  const issueNumber = Number(/issue\(number:(\d+)/.exec(query)![1]);
  const issue = queueState.issues.get(issueNumber)!;
  const data = snapshotFixture({ pull: { ...pull, base: { ...pull.base, sha: queueState.liveBase }, head: { ...pull.head, ref: pull.head.ref! }, labels: [], mergeable_state: 'clean' },
    issues: new Map([[issueNumber, { ...issue, title: '', updated_at: bodyTime }]]), checks: [{ id: 1, name: 'check', head_sha: pull.head.sha, status: 'completed', conclusion: 'success', html_url: nativeCiEvidence().jobs[0].html_url, app: { slug: 'github-actions' } }], reviews: [] }, issueNumber);
  data.repository.defaultBranchRef.compare.behindBy = queueState.behind.has(number) ? 1 : 0;
  return data;
}

function simulatedCiStatus(elapsed: number) {
  if (elapsed < 1000) return 'pending';
  return elapsed < 11000 ? 'unavailable' : 'success';
}

export function expectDropReason(reason: string) {
  const drop = deliverySteps(queueState.config).find(step => step.step === 'dropped');
  expect(drop?.reason).toContain(reason);
}
