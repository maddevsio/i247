import * as githubNative from '../../src/github/native.ts';
import * as checkout from '../../src/task/checkout.js';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { vi, afterEach, onTestFinished } from 'vitest';
import { nativeGithubFixture } from './native-github-fixture.js';
import { temporaryDirectory } from './temp-directory.js';
const cleanupFixtures: (() => void)[] = [];
afterEach(() => cleanupFixtures.splice(0).forEach(cleanup => cleanup()));
import * as ci from '../../src/ci/ci.js';
import * as boardCi from '../../src/board/ci.js';
import { snapshotFixture } from './delivery-snapshot-fixture.js';
import { type BodyState } from '../../src/publication/github-body.js';
import { replaceBodyState } from './github-update/legacy-issue-body.js';
import { configuration, actors, candidateSha, nativeCiEvidence } from './fixture.js';
import { applyWorkerUpdate } from '../../src/task/github-update-progress.js';
import { readinessForIssue } from '../../src/pr/observation.js';
import { issueInstallation } from './github-update/issue-installation.js';
import { githubBodySchema, githubGraphqlInputSchema, githubIssuePatchSchema, githubLabelsInputSchema, readGithubInput } from './input/github-request.js';


export function newFixtureBot() { return { login: 'fixture[bot]', token: randomUUID() }; }

export const fixtureBot = newFixtureBot();

export function fixtureCommentAuthor(options: ExecOptions) {
  return options?.env?.GH_TOKEN === fixtureBot.token ? fixtureBot.login : 'blitz-1306';
}

export const bodyTime = '2026-11-10T20:00:00Z';
export const canonicalText = '## Outcome and problem\n\nA bounded, verifiable result.\n';
export const taskUrl = (number = 8) => `https://github.com/maddevsio/i247/issues/${number}`;
export function canonicalState(number = 8): BodyState {
  return { schemaVersion: 1, version: 1, issue: taskUrl(number), updatedAt: bodyTime,
    requirements: { algorithm: 'sha256', hash: createHash('sha256').update(canonicalText).digest('hex'), snapshot: canonicalText },
    assignment: { id: 'owned-work', owner: 'worker', role: 'implementer', sessionId: actors.implementer.sessionId, workCycle: 1, scope: ['SCOPE'], reference: taskUrl(number), at: bodyTime, active: true },
    binding: { threadId: actors.implementer.sessionId, link: 't3-thread://v2/environment/worker', reference: taskUrl(number) },
    progress: null, decisionAssignments: [], decisions: [], requirementsHistory: [], legacy: { disposition: 'historical-provenance-only', references: [] }, requests: [] };
}

export function githubFixture(transport: 'module-mock' | 'test-spy' = 'module-mock') {
  vi.spyOn(checkout, 'releaseTaskCheckouts').mockImplementation(() => {});
  vi.spyOn(checkout, 'bindTaskCheckout').mockImplementation(() => {});
  const config = configuration();
  // Transport is mocked; retain real file semantics without durable host-disk latency.
  const temp = temporaryDirectory('github-native-', existsSync('/dev/shm') ? '/dev/shm' : undefined);
  if (transport === 'test-spy') onTestFinished(temp.remove);
  else cleanupFixtures.push(temp.remove);
  config.root = temp.path; config.context = {};
  const stateStore = issueInstallation(config);
  config.githubReadiness!.taskDefaults!.outcomes = [{ id: 'SCOPE', meaning: 'Bounded proof', source: 'result', next: 'Owner supplies proof', requiredForDelivery: true }];
  const issues = new Map<number, { number: number; body: string; html_url: string; title: string; updated_at: string; state: string; labels: { name: string }[] }>();
  const issue = (number: number, body: string) => ({ number, body, html_url: taskUrl(number), title: `Task ${number}`, updated_at: bodyTime, state: 'open', labels: [{ name: 'ready' }] });
  issues.set(8, issue(8, replaceBodyState(canonicalText, canonicalState())));
  stateStore.seed(canonicalState(), canonicalText);
  for (const number of [11, 12, 13, 14, 15, 18]) issues.set(number, issue(number, canonicalText));
  const pull = { labels: [] as { name: string }[], number: 17, body: 'Human context before readiness.\n', html_url: 'https://github.com/maddevsio/i247/pull/17',
    base: { sha: candidateSha, ref: 'main' }, draft: true, state: 'open', merged: false, mergeable: true as boolean | null, mergeable_state: 'clean', merge_commit_sha: null as string | null, head: { sha: candidateSha, ref: 'feature/task', repo: { full_name: 'maddevsio/i247' } }, user: { login: 'author' } };
  const checks = [{ id: 1, name: 'check', head_sha: candidateSha, status: 'completed', conclusion: 'success', html_url: 'https://github.com/maddevsio/i247/actions/runs/1', app: { slug: 'github-actions' } }];
  const ciSpy = vi.spyOn(ci, 'ciSnapshot').mockImplementation(() => {
    const evidence = nativeCiEvidence();
    evidence.run.status = checks[0].status;
    evidence.run.conclusion = checks[0].conclusion;
    if (checks[0].status !== 'completed') return { ...evidence, status: 'pending' };
    return { ...evidence, status: checks[0].conclusion === 'success' ? 'success' : 'failure' };
  });
  const boardCiSpy = vi.spyOn(boardCi, 'boardCi').mockImplementation(() => ci.ciSnapshot(config.githubReadiness!, { sha: pull.head.sha }));
  const reviews: unknown[] = [];
  const calls: { endpoint: string; patch: boolean }[] = [];
  const controls: FixtureControls = {};
  const comments = new Map<number, unknown[]>();
  const native = nativeGithubFixture(config.githubReadiness!.repository, number => issues.get(number)?.state);
  for (const number of issues.keys()) native.add(number);
  installFixtureTransport({ issues, native, pull, checks, reviews, calls, comments, controls }, transport);
  return { config, issues, native, pull, checks, reviews, calls, comments, ciSpy, boardCiSpy, run: stateStore.run,
    clearFacts: (number = 8) => stateStore.clear(issues.get(number)!.html_url),
    state: (number = 8) => stateStore.read(taskUrl(number), issues.get(number)!.body)!,
    setState: (state: BodyState, body = canonicalText) => {
      issues.get(Number(state.issue.split('/').at(-1)))!.body = body;
      stateStore.seed(state, body);
    },
    hook: (value?: FixtureControls['hook']) => { controls.hook = value; }, afterWrite: (value?: FixtureControls['afterWrite']) => { controls.afterWrite = value; },
    issueEdits: (value: FixtureControls['issueEdits']) => { controls.issueEdits = value; } };
}

export function pendingPublicationState(id: string, sha = candidateSha) {
  const state = canonicalState();
  state.requests.push({ id, digest: 'a'.repeat(64), publication: { pr: 17, sha, workCycle: 1, status: 'pending', error: null } });
  return state;
}

/** Build legacy data of an exact byte size without invoking the new pruning writer. */
export function sizedHistoryBody(requests: BodyState['requests'], render: () => string, bytes: number) {
  let remaining = bytes - Buffer.byteLength(render());
  for (const [index, request] of requests.entries()) {
    const count = Math.floor(remaining / (requests.length - index));
    request.operation = JSON.stringify({ historical: 'x'.repeat(count) });
    remaining -= count;
  }
  return render();
}

export function checkpointRequest(state: BodyState, requestId: string) {
  return { projectId: 'example', issue: Number(state.issue.split('/').at(-1)), expectedVersion: state.version, requestId, action: 'checkpoint', assignmentId: state.assignment!.id, workCycle: state.assignment!.workCycle, progress: null,
    facts: { input: 'Current requirements', output: 'Candidate', resources: ['schema'], checkpointDue: null, wait: null, next: 'Review' } };
}

export function checkpointState(config: ReturnType<typeof configuration>, state: BodyState) {
  vi.spyOn(checkout, 'bindTaskCheckout').mockImplementation(() => {});
  applyWorkerUpdate(config, { role: state.assignment!.role, sessionId: state.assignment!.sessionId },
    { ...checkpointRequest(state, 'checkpoint'), action: 'checkpoint' }, state,
    readinessForIssue(config.githubReadiness!, Number(state.issue.split('/').at(-1))), bodyTime);
  return state;
}

type FixtureControls = {
  hook?: (endpoint: string, patch: boolean) => void;
  afterWrite?: (endpoint: string) => void;
  issueEdits?: { number?: number; lastEditedAt: string | null; userContentEdits: { nodes: { id: string; editedAt: string; deletedAt: string | null }[] } | null };
};
type FixtureTransport = Pick<ReturnType<typeof githubFixture>, 'issues' | 'native' | 'pull' | 'checks' | 'reviews' | 'calls' | 'comments'> & { controls: FixtureControls };
type ExecOptions = Parameters<typeof execFileSync>[2];

function installFixtureTransport(context: FixtureTransport, transport: 'module-mock' | 'test-spy') {
  const respond = (command: string, args: readonly string[] | undefined, options: ExecOptions) => {
    if (String(args?.[1]).includes('/git/matching-refs/i247/merge-result/')) return '[]';
    if (command === 'git') return candidateSha;
    if (args?.[1] === 'graphql') {
      context.calls.push({ endpoint: 'graphql', patch: false }); context.controls.hook?.('graphql', false);
      const request = readGithubInput(options, githubGraphqlInputSchema);
      if (request.query.includes('commits(last:1)')) {
        const data = snapshotFixture(context, Number(/issue\(number:(\d+)\)/.exec(request.query)?.[1] ?? 8));
        return JSON.stringify({ data });
      }
      if (request.query.includes('userContentEdits(')) {
        const issue = context.issues.get(Number(/issue\(number:(\d+)\)/.exec(request.query)?.[1]));
        const history = context.controls.issueEdits ?? { lastEditedAt: null, userContentEdits: { nodes: [] } };
        return JSON.stringify({ data: { repository: { issue: { ...issue, ...history } } } });
      }
      return JSON.stringify({ data: context.native.respond(request.query, request.variables) });
    }
    if (String(args?.[1]).includes('/files?')) return '[]';
    return fixtureResponse(context, args!, options);
  };
  if (transport === 'test-spy') {
    const spy = vi.spyOn(githubNative, 'githubNativeExec').mockImplementation(respond);
    const spawn = vi.spyOn(githubNative, 'githubNativeSpawn').mockImplementation(() => {
      throw new Error('Unexpected spawn in GitHub fixture');
    });
    onTestFinished(() => { spy.mockRestore(); spawn.mockRestore(); });
    return;
  }
  vi.mocked(execFileSync).mockImplementation(respond);
}

function fixtureResponse(context: FixtureTransport, args: readonly string[], options: ExecOptions) {
  const { issues, pull, checks, reviews, calls, controls } = context;

  const endpoint = args![1];  const patch = args!.includes('PATCH');
  calls.push({ endpoint, patch });  controls.hook?.(endpoint, patch);
  if (endpoint === 'repos/maddevsio/i247') return JSON.stringify({ default_branch: 'main' });
  if (endpoint.endsWith('/branches/main')) return JSON.stringify({ commit: { sha: candidateSha } });
  if (endpoint.includes('/branches/')) throw Object.assign(new Error('Not found'), { stderr: 'gh: Not Found (HTTP 404)' });
  if (endpoint.includes('/compare/')) return JSON.stringify({ behind_by: 0 });
  if (endpoint === 'user') return JSON.stringify({ login: 'blitz-1306' });
  if (endpoint.includes('/issues?')) return JSON.stringify([...issues.values()].filter(issue => issue.state === 'open' && issue.labels.some(label => label.name === 'waiting')));
  if (endpoint.includes('/check-runs')) return JSON.stringify({ total_count: checks.length, check_runs: checks });
  if (endpoint.includes('/reviews')) return JSON.stringify(reviews);
  if (args!.includes('PUT') && endpoint.endsWith('/issues/17/labels')) {
    pull.labels = readGithubInput(options, githubLabelsInputSchema).labels.map(name => ({ name }));
    return JSON.stringify(pull.labels);
  }
  const match = /\/issues\/(?:comments\/)?(\d+)/.exec(endpoint);
  if (match) return issueResponse(context, Number(match[1]), endpoint, args, options, patch);
  if (patch) { pull.body = readGithubInput(options, githubBodySchema).body; controls.afterWrite?.(endpoint); }
  return JSON.stringify(pull);
}

function patchIssueComment({ comments, controls }: FixtureTransport, endpoint: string, options: ExecOptions) {
  const id = Number(endpoint.split('/').at(-1));
  const body = readGithubInput(options, githubBodySchema).body;
  const marker = body.split('\n').at(-1);
  const entry = [...comments.values()].flat().find(value => {
    const comment = value as { id: number; body: string };
    return comment.id === id && comment.body.split('\n').at(-1) === marker;
  }) as { body: string } | undefined;
  if (!entry) throw new Error('Unknown issue comment in fixture');
  entry.body = body;
  controls.afterWrite?.(endpoint);
  return JSON.stringify(entry);
}

function issueResponse(context: FixtureTransport, number: number, endpoint: string, args: readonly string[], options: ExecOptions, patch: boolean) {
  const { issues, controls } = context;

  if (endpoint.includes('/issues/comments/')) return patchIssueComment(context, endpoint, options);
  if (endpoint.includes('/comments')) return issueComments(context, number, args, options);
  const entry = issues.get(number)!;
  if (args!.includes('PUT') && endpoint.endsWith('/labels')) entry.labels = readGithubInput(options, githubLabelsInputSchema).labels.map(name => ({ name }));
  if (args!.includes('POST') && endpoint.endsWith('/labels')) entry.labels.push({ name: 'ready' });
  if (args.includes('DELETE') && endpoint.includes('/labels/')) {
    const name = decodeURIComponent(endpoint.split('/').at(-1)!);
    controls.afterWrite?.(endpoint);
    entry.labels = entry.labels.filter(label => label.name !== name);
  }
  if (patch) { const payload = readGithubInput(options, githubIssuePatchSchema); entry.body = payload.body; if (payload.labels) entry.labels = payload.labels.map(name => ({ name })); controls.afterWrite?.(endpoint); }
  return JSON.stringify(entry);

}

function issueComments(context: FixtureTransport, number: number, args: readonly string[], options: ExecOptions) {
  const { comments, pull, issues, controls } = context;

  const entries = comments.get(number) ?? [];
  if (args!.includes('POST')) {
    const submitted = readGithubInput(options, githubBodySchema).body;
    const id = entries.length + 1;
    const url = issues.get(number)?.html_url ?? pull.html_url;
    const comment = { id, body: submitted, user: { login: fixtureCommentAuthor(options) }, html_url: `${url}#issuecomment-${id}`, created_at: bodyTime };
    entries.push(comment);
    comments.set(number, entries);
    controls.afterWrite?.(args[1]);
    return JSON.stringify(comment);
  }
  const pageSize = 100;
  const page = Number(new URLSearchParams(args[1].split('?')[1]).get('page') ?? 1);
  return JSON.stringify(entries.slice((page - 1) * pageSize, page * pageSize));

}
