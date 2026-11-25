import { z } from 'zod';
import { expect, it, vi } from 'vitest';
import { githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { writeFileSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { taskNativeIntent, taskNativeKey, publishTaskNative, prepareTaskNative, taskAdmissionLabels } from '../../src/task/task-native.js';
import { configuration } from '../fixtures/fixture.js';
import { catalogFixture, nativeFixture, nativePage, nativeProcess, nativeRate, nativeProjectFixture } from '../fixtures/native-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { acquireLock } from '../../src/platform/node-lock.js';
import { digest } from '../../src/publication/github-requirements.js';

it('resolves only explicit native switches, including clear versus preserve, with stable retry keys', () => {
  const process = nativeProcess(query => ({ repository: { issue: nativeFixture(Number(/issue\(number:(\d+)\)/.exec(query)![1])) }, rateLimit: nativeRate }));
  expect(taskNativeIntent('org/repo', {}, ['high'], false)).toEqual({});
  expect(taskNativeIntent('org/repo', {}, ['high'], true)).toEqual({ parent: null, blockedBy: [], blocking: [], type: 'Task' });
  expect(taskNativeIntent('org/repo', { parent: '—', depends: '—', blocks: '—' }, ['high'], false)).toEqual({ parent: null, blockedBy: [], blocking: [] });
  const intent = taskNativeIntent('org/repo', { parent: '#2', depends: '#3,#4', blocks: '#5', priority: 'high', type: 'Feature' }, ['high'], false);
  expect(taskNativeKey(intent)).toEqual({ parent: 'issue-2', blockedBy: ['issue-3', 'issue-4'], blocking: ['issue-5'], priority: 'High', type: 'Feature' });
  expect(process.calls).toHaveLength(4);
  intent.blockedBy![0].state = 'CLOSED'; intent.blockedBy!.reverse();
  expect(taskNativeKey(intent).blockedBy).toEqual(['issue-3', 'issue-4']);
  expect(() => taskNativeIntent('org/repo', { priority: 'unknown' }, ['high'], false)).toThrow('Unknown configured');
});

function scenario() {
  const issue = nativeFixture();
  const catalog = catalogFixture();
  const process = nativeProcess(query => {
    if (query.startsWith('mutation')) { issue.issueType = { id: 'task', name: 'Task' }; return { change: { clientMutationId: null } }; }
    if (query.includes('organization(')) return { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', id: catalog.field.id, name: 'Priority', options: catalog.field.options }], pageInfo: nativePage }, issueTypes: { nodes: catalog.types, pageInfo: nativePage } }, rateLimit: nativeRate };
    return { repository: { issue }, rateLimit: nativeRate };
  });
  // Git is reached after native observation; handle it without changing the GraphQL boundary.
  const graphql = process.execute.getMockImplementation()!;
  process.execute.mockImplementation((command, args, options) => command === 'git' ? 'a'.repeat(40) : graphql(command, args, options));
  return { issue, process, catalog };
}

it('persists native plans, verifies retries and refuses changed intent or corrupt saved state', () => {
  const temp = temporaryDirectory('task-native-');
  try {
    const project = configuration();
    project.root = temp.path; project.githubReadiness!.repository = 'org/repo';
    const { issue, catalog } = scenario();
    expect(publishTaskNative(project, 1, { type: 'Task' }, 'request', 'session').completed).toBe(1);
    expect(issue.issueType?.id).toBe('task');
    expect(publishTaskNative(project, 1, { type: 'Task' }, 'request', 'session').completed).toBe(1);
    expect(() => publishTaskNative(project, 1, { type: 'Bug' }, 'request', 'session')).toThrow('intent changed');
    expect(() => publishTaskNative(project, 1, { type: 'Task' }, 'request', 'other-session')).toThrow('intent changed');
    catalog.field.options[1].name = 'Renamed High';
    expect(() => publishTaskNative(project, 1, { type: 'Task' }, 'request', 'session')).toThrow('definitions changed since planning');
    catalog.field.options[1].name = 'High';
    const directory = `${temp.path}/.state/native-metadata`;
    const path = `${directory}/${readdirSync(directory).find(name => name.endsWith('.json'))!}`;
    const release = acquireLock(path + '.lock.d')!;
    try { expect(() => publishTaskNative(project, 1, { type: 'Task' }, 'request', 'session')).toThrow('publication busy'); } finally { release(); }
    const saved = nativeFieldCache.parse(JSON.parse(readFileSync(path, 'utf8')));
    saved.manifest.repository = 'different/repo';
    writeFileSync(path, JSON.stringify(saved));
    expect(() => publishTaskNative(project, 1, { type: 'Task' }, 'request', 'session')).toThrow('digest mismatch');
  } finally { temp.remove(); }
});

it('preflights native cycles, explicit relation clears, type validation and admission labels', () => {
  const project = configuration();
  project.githubReadiness!.repository = 'org/repo';
  const first = nativeFixture(); const second = nativeFixture(2); const third = nativeFixture(3);
  second.blockedBy.nodes = [third];
  const issues = new Map([first, second, third].map(issue => [issue.number, issue]));
  const catalog = catalogFixture();
  const process = nativeProcess(query => query.includes('organization(')
    ? { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', id: catalog.field.id, name: 'Priority', options: catalog.field.options }], pageInfo: nativePage }, issueTypes: { nodes: catalog.types, pageInfo: nativePage } }, rateLimit: nativeRate }
    : { repository: { issue: issues.get(Number(/issue\(number:(\d+)\)/.exec(query)![1])) }, rateLimit: nativeRate });
  expect(() => prepareTaskNative(project, { depends: '#2', blocks: '#3' })).toThrow('would create a cycle');
  expect(prepareTaskNative(project, { depends: '#2,#3' }).ready).toBe(false);
  second.blockedBy.nodes = [];
  expect(prepareTaskNative(project, { depends: '#2' }).ready).toBe(false);
  expect(() => prepareTaskNative(project, {}, 1)).toThrow('Native issue type missing');
  first.issueType = { id: 'task', name: 'Task' };
  first.blockedBy.nodes = [second]; first.parent = third;
  const cleared = prepareTaskNative(project, { depends: '—' }, 1);
  expect(cleared.ready).toBe(true);
  expect(cleared.changes).toEqual([{ kind: 'dependency', issue: first.id, from: second.id, to: null }]);
  expect(taskAdmissionLabels(project, 1, [{ name: 'ready' }, { name: 'other' }], 'auto')).toEqual(['other', 'waiting']);
  second.state = 'CLOSED'; first.blockedBy.nodes[0].state = 'CLOSED';
  expect(taskAdmissionLabels(project, 1, [], 'auto')).toEqual(['ready']);
  expect(taskAdmissionLabels(project, 1, [], 'backlog')).toEqual(['backlog']);
  expect(() => taskNativeIntent('org/repo', { parent: true }, ['high'], false)).toThrow('text references');
  expect(() => taskNativeIntent('org/repo', { type: false }, ['high'], false)).toThrow('--type');
  expect(() => taskNativeIntent('org/repo', { type: '' }, ['high'], false)).toThrow('--type');
  expect(() => prepareTaskNative(project, { type: 'Missing' })).toThrow('issue type Missing');
  process.expectReadOnly();
});

it('preserves a concurrent native dependency and refuses to complete an older replacement intent', () => {
  const { temp, config } = nativeProjectFixture('task-native-drift-');
  try {
    const { issue, process } = scenario();
    const project = config; issue.issueType = { id: 'task', name: 'Task' };
    const transport = process.execute.getMockImplementation()!;
    let reads = 0;
    process.execute.mockImplementation((command, args, options) => {
      const query = command === 'gh' ? readGithubInput(options, githubGraphqlInputSchema).query : '';
      if (query.includes('issue(number:1)') && ++reads === 2) issue.blockedBy.nodes = [nativeFixture(2)];
      return transport(command, args, options);
    });
    expect(() => publishTaskNative(project, 1, { blockedBy: [] }, 'replace', 'session')).toThrow('intent changed during publication');
    expect(() => publishTaskNative(project, 1, { blockedBy: [] }, 'replace', 'session')).toThrow('intent changed during publication');
    expect(issue.blockedBy.nodes[0].number).toBe(2);
    process.expectReadOnly();
  } finally { temp.remove(); }
});

it('reuses the persisted native publication journal across the own-repository rename', () => {
  const temp = temporaryDirectory('native-rename-');
  try {
    const project = configuration();
    Object.assign(project, { root: temp.path });
    project.githubReadiness!.repository = 'maddevsio/project-24-7';
    const { issue, process } = scenario();
    issue.url = 'https://github.com/maddevsio/project-24-7/issues/1';
    publishTaskNative(project, 1, { type: 'Task' }, 'request', 'session');
    const directory = `${temp.path}/.state/native-metadata`;
    const files = readdirSync(directory);
    const path = `${directory}/${files[0]}`;
    const stored = readFileSync(path, 'utf8');
    project.githubReadiness!.repository = 'maddevsio/i247';
    issue.url = 'https://github.com/maddevsio/i247/issues/1';
    expect(publishTaskNative(project, 1, { type: 'Task' }, 'request', 'session').completed).toBe(1);
    expect(readdirSync(directory)).toEqual(files);
    expect(readFileSync(path, 'utf8')).toBe(stored);
    expect(process.calls.filter(call => call.query.startsWith('mutation'))).toHaveLength(1);
  } finally { temp.remove(); }
});

const nativeFieldCache = z.looseObject({ manifest: z.record(z.string(), z.unknown()) });

it('keeps a legacy journal for its original issue and refuses changes to that intent', () => {
  const { temp, config } = nativeProjectFixture('native-legacy-');
  try {
    const { process } = scenario();
    const requestId = 'request';
    const publish = (type: string) => publishTaskNative(config, 1, { type }, requestId, 'session');
    publish('Task');
    const directory = `${temp.path}/.state/native-metadata`;
    const legacy = `${digest({ repository: 'org/repo', requestId })}.json`;
    renameSync(`${directory}/${readdirSync(directory)[0]}`, `${directory}/${legacy}`);
    expect(publish('Task').completed).toBe(1);
    expect(() => publish('Bug')).toThrow('intent changed');
    expect(readdirSync(directory)).toEqual([legacy]);
    expect(process.calls.filter(call => call.query.startsWith('mutation'))).toHaveLength(1);
  } finally { temp.remove(); }
});
