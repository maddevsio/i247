import { randomUUID } from 'node:crypto';
import * as graph from '../../src/github/graphql.js';
import { withGithubApp } from '../../src/github/accounting.js';
import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import { admissionRefusal } from '../../src/task/state.js';
import { dependencyHeader as header } from '../fixtures/dependency-fixture.js';
import { readinessForIssue } from '../../src/pr/observation.js';
import { readyDependents, readyTask } from '../../src/task/dependencies.js';
import { execFileSync } from 'node:child_process';
import { configuration } from '../fixtures/fixture.js';
import { nativeFixture, nativeRate } from '../fixtures/native-fixture.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const settings = () => readinessForIssue(configuration().githubReadiness!, 8);
function labelSettings(taskReadyLabel: string, taskWaitingLabel: string, taskBacklogLabel: string) {
  return { ...settings(), policy: { ...configuration().policy, taskReadyLabel, taskWaitingLabel, taskBacklogLabel } };
}
type Issue = { number: number; body: string | null; state: string; labels: { name: string }[] };
let issues: Map<number, Issue>;
let failure: string;
let writes: string[];
let nativeIssues: Map<number, ReturnType<typeof nativeFixture>>;
beforeEach(() => {
  issues = new Map(); failure = ''; writes = [];
  nativeIssues = new Map();
  for (const [number, deps, state] of [[8, '—', 'closed'], [9, '#8', 'open'], [10, '#8, #11', 'open'], [11, '—', 'open']] as const) {
    issues.set(number, { number, body: header(deps), state, labels: [{ name: 'waiting' }, { name: 'custom' }] });
    const native = nativeFixture(number); native.url = `https://github.com/${settings().repository}/issues/${number}`; native.issueType = { id: 'task', name: 'Task' };
    nativeIssues.set(number, native);
  }
  nativeIssues.get(9)!.blockedBy.nodes = [nativeIssues.get(8)!];
  nativeIssues.get(10)!.blockedBy.nodes = [nativeIssues.get(8)!, nativeIssues.get(11)!];
  nativeIssues.get(8)!.blocking.nodes = [nativeIssues.get(9)!, nativeIssues.get(10)!];
  vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
  vi.mocked(execFileSync).mockReset().mockImplementation((_command, args, options) => {
    if (args!.includes('graphql')) {
      const query = readGithubInput(options, githubGraphqlInputSchema).query;
      const number = Number(/issue\(number:(\d+)\)/.exec(query)![1]);
      for (const [id, native] of nativeIssues) native.state = issues.get(id)?.state === 'closed' ? 'CLOSED' : 'OPEN';
      const native = nativeIssues.get(number);
      const projected = native && { ...native, blockedBy: { ...native.blockedBy, nodes: native.blockedBy.nodes.map(({ id, number, url, state }) => ({ id, number, url, state })) }, blocking: { ...native.blocking, nodes: native.blocking.nodes.map(({ id, number, url, state }) => ({ id, number, url, state })) } };
      return JSON.stringify({ data: { repository: { issue: projected }, rateLimit: nativeRate } });
    }
    const endpoint = args![1];
    if (endpoint.includes('/issues?')) return JSON.stringify([...issues.values()]);
    const number = Number(/\/issues\/(\d+)/.exec(endpoint)![1]);
    const issue = issues.get(number)!;
    if (args!.includes('POST')) {
      writes.push('ready');
      if (failure !== 'missing-ready') issue.labels.push({ name: String(args!.find(value => String(value).startsWith('labels[]='))).slice(9) });
      if (failure === 'post') throw new Error('Uncertain POST');
    }
    if (args!.includes('DELETE')) {
      writes.push('remove-waiting');
      if (failure !== 'waiting') issue.labels = issue.labels.filter(label => label.name !== decodeURIComponent(String(endpoint).split('/').at(-1)!));
      if (failure === 'delete') throw new Error('Uncertain DELETE');
      if (failure === 'closed') issue.state = 'closed';
      if (failure === 'lost-ready') issue.labels = [];
    }
    return JSON.stringify(issue);
  });
});

it('promotes an exclusively routed waiting issue and retains its managed marker', () => {
  const scoped = labelSettings('alpha:ready', 'alpha:waiting', 'alpha:backlog');
  Object.assign(scoped.policy, { labelPrefix: 'alpha:' });
  const issue = issues.get(9)!;
  issue.labels = [{ name: 'alpha:waiting' }, { name: 'alpha:i247-managed' }, { name: 'customer' }];
  const execute = vi.mocked(execFileSync);
  const original = execute.getMockImplementation()!;
  execute.mockImplementation((command, args, options) => {
    if (String(args?.[1]).includes('/issues/9/labels?')) return JSON.stringify(issue.labels);
    return original(command, args, options);
  });
  expect(readyTask(scoped, 9).changed).toBe(true);
  expect(issue.labels).toEqual([{ name: 'alpha:i247-managed' }, { name: 'customer' }, { name: 'alpha:ready' }]);
});

it('promotes only eligible waiting open dependents and preserves unrelated labels', () => {
  nativeIssues.get(9)!.url = nativeIssues.get(9)!.url.replace('/maddevsio/i247/', '/MadDevsIO/I247/');
  issues.set(12, { number: 12, body: null, state: 'open', labels: [{ name: 'waiting' }] });
  issues.set(13, { number: 13, body: header('#8'), state: 'open', labels: [] });
  expect(readyDependents(settings())).toEqual({ promoted: [9], deferred: [], discoveryError: null });
  expect(writes).toEqual(['ready', 'remove-waiting']);
  expect(issues.get(9)!.labels).toEqual([{ name: 'custom' }, { name: 'ready' }]);
  expect(readyTask(settings(), 9).changed).toBe(false);
  expect(writes).toHaveLength(2);
  expect(() => readyTask(settings(), 8)).toThrow('open tasks');
  expect(() => readyTask(settings(), 10)).toThrow('Open native dependencies:');
  expect(() => readyTask(settings(), 12)).toThrow();
  issues.get(11)!.state = 'closed';
  expect(readyDependents(settings())).toEqual({ promoted: [10], deferred: [], discoveryError: null });
});

it('recovers explicit retries after uncertain label writes without duplicate transitions', () => {
  failure = 'post';
  expect(() => readyTask(settings(), 9)).toThrow('Uncertain POST');
  failure = '';
  readyTask(settings(), 9);
  expect(writes).toEqual(['ready', 'remove-waiting']);
  issues.get(9)!.labels = [{ name: 'waiting' }, { name: 'ready' }];
  failure = 'delete';
  expect(() => readyTask(settings(), 9)).toThrow('Uncertain DELETE');
  failure = '';
  expect(readyTask(settings(), 9).changed).toBe(false);
});

it('rejects failed readbacks and handles no waiting label and missing body safely', () => {
  failure = 'missing-ready';
  expect(() => readyTask(settings(), 9)).toThrow('Ready label readback');
  failure = 'waiting';
  expect(() => readyTask(settings(), 9)).toThrow('Ready transition readback');
  failure = 'closed';
  expect(() => readyTask(settings(), 9)).toThrow('Ready transition readback');
  issues.get(9)!.state = 'open'; issues.get(9)!.labels = [{ name: 'waiting' }]; failure = 'lost-ready';
  expect(() => readyTask(settings(), 9)).toThrow('Ready transition readback');
  failure = ''; issues.get(9)!.labels = [];
  expect(readyTask(settings(), 9).changed).toBe(true);
  issues.get(9)!.body = null;
  expect(readyTask(settings(), 9).changed).toBe(false);
});


it('never automatically promotes backlog even with closed dependencies and a waiting label', () => {
  issues.get(9)!.labels.push({ name: 'backlog' });
  expect(() => readyTask(settings(), 9)).toThrow('Only supervisor may leave backlog');
  expect(readyDependents(settings())).toEqual({ promoted: [], deferred: [], discoveryError: null });
  expect(writes).toEqual([]);
});

it('discovers native dependents by full identity and never follows a foreign issue with a colliding number', () => {
  const closed = nativeIssues.get(8)!;
  closed.blocking.nodes = [{ ...nativeFixture(9), id: 'foreign-9', url: 'https://github.com/foreign/repo/issues/9' }];
  expect(readyDependents(settings())).toEqual({ promoted: [], deferred: [], discoveryError: null });
  expect(writes).toEqual([]);
  const execute = vi.mocked(execFileSync);
  expect(execute.mock.calls).toHaveLength(1);
  execute.mockImplementation(() => { throw new Error('Native discovery unavailable'); });
  expect(readyDependents(settings())).toEqual({ promoted: [], deferred: [], discoveryError: 'Native discovery unavailable' });
});

it('admits header-free native tasks and refuses missing native types before label writes', () => {
  issues.get(9)!.body = 'Native requirements without a legacy table.';
  nativeIssues.get(9)!.issueType = null;
  expect(() => readyTask(settings(), 9)).toThrow('Native issue type missing');
  expect(writes).toEqual([]);
  nativeIssues.get(9)!.issueType = { id: 'task', name: 'Task' };
  expect(readyTask(settings(), 9).changed).toBe(true);
});

it.each([new Error('Promotion unavailable'), 'Transport interrupted'])('defers a failed promotion and continues other dependents: %s', error => {
  issues.get(11)!.state = 'closed';
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (args![1].endsWith('/issues/9/labels')) throwExternalFailure(error);
    return transport(command, args, options);
  });
  expect(readyDependents(settings())).toEqual({ promoted: [10], deferred: [{ issue: 9, reason: error instanceof Error ? error.message : error }], discoveryError: null });
});

it('promotes and admits using resolved label policy, with encoded transport and unchanged state semantics', () => {
  const selected = labelSettings('available', 'needs / dependency', 'later');
  const policy = selected.policy;
  for (const issue of issues.values()) issue.labels = [{ name: policy.taskWaitingLabel }, { name: 'custom' }];
  issues.get(11)!.labels.push({ name: policy.taskBacklogLabel });
  expect(readyDependents(selected).promoted).toEqual([9]);
  expect(issues.get(9)!.labels).toEqual([{ name: 'custom' }, { name: 'available' }]);
  expect(readyTask(selected, 9).changed).toBe(false);
  expect(() => readyTask(selected, 11)).toThrow('Only supervisor');
  expect(admissionRefusal(['available'], policy)).toBeNull();
  expect(admissionRefusal(['ready'], policy)).toContain('ready label required');
  expect(admissionRefusal(['available', 'needs / dependency'], policy)).toContain('waiting blocks');
  expect(admissionRefusal(['later'], policy)).toContain('backlog blocks');
  expect(vi.mocked(execFileSync).mock.calls.some(call => call[1]?.some(arg => String(arg).includes('labels/needs%20%2F%20dependency')))).toBe(true);
});

it('accepts canonical GitHub casing in promotion, readback and admission', () => {
  const selected = labelSettings('Ready', 'WAITING', 'Backlog');
  const policy = selected.policy;
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (command === 'flock') return '';
    if (args!.includes('graphql')) return transport(command, args, options);
    transport(command, args, options);
    for (const issue of issues.values()) for (const label of issue.labels) label.name = label.name.toLowerCase();
    if (String(args![1]).includes('/issues?')) return JSON.stringify([...issues.values()]);
    const number = Number(/\/issues\/(\d+)/.exec(String(args![1]))![1]);
    if (args!.includes('DELETE')) issues.get(number)!.labels = issues.get(number)!.labels.filter(label => label.name !== 'waiting');
    return JSON.stringify(issues.get(number));
  });
  expect(readyDependents(selected).promoted).toEqual([9]);
  expect(readyTask(selected, 9).changed).toBe(false);
  expect(admissionRefusal(['ready'], policy)).toBeNull();
  expect(admissionRefusal(['WAITING'], policy)).toContain('waiting blocks');
  expect(admissionRefusal(['BACKLOG'], policy)).toContain('backlog blocks');
});

it('replaces a stale READY event only with a fresh event from the ordinary trusted writer', () => {
  const issue = issues.get(9)!;
  issue.body = 'Current requirements';
  issue.labels.push({ name: 'ready' });
  const original = vi.mocked(execFileSync).getMockImplementation()!;
  const login = 'trusted-owner';
  const token = randomUUID();
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    expect(options?.env?.GH_TOKEN).not.toBe(token);
    if (args?.[1] === 'user') return JSON.stringify({ login });
    return original(command, args, options);
  });
  const request = graph.githubGraphqlRequest;
  const spy = vi.spyOn(graph, 'githubGraphqlRequest').mockImplementation((query, variables, headers) => {
    if (!query.includes('lastEditedAt')) return request(query, variables, headers);
    return { repository: { issue: { body: issue.body, state: 'OPEN', lastEditedAt: '2026-12-15T10:00:00Z',
      timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [{
        __typename: 'LabeledEvent', label: { name: 'ready' }, actor: { login },
        createdAt: writes.includes('ready') ? '2026-12-15T10:00:01Z' : '2026-12-15T10:00:00Z',
      }] },
    } } };
  });
  try {
    const trusted = { ...settings(), trustedApprovers: [login] };
    expect(withGithubApp({ login: 'fixture[bot]', token }, () => readyTask(trusted, 9)).changed).toBe(true);
    expect(issue.labels.map(label => label.name)).toEqual(['custom', 'ready']);
  } finally { spy.mockRestore(); }
});
