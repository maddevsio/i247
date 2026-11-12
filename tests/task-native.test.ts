import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { taskNativeIntent, taskNativeKey, publishTaskNative } from '../src/task-native.js';
import { configuration } from './fixture.js';
import { catalogFixture, nativeFixture, nativePage, nativeProcess, nativeRate } from './native-fixture.js';
import { temporaryDirectory } from './temp-directory.js';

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
  return { issue, process };
}

it('persists native plans, verifies retries and refuses changed intent or corrupt saved state', () => {
  const temp = temporaryDirectory('task-native-');
  try {
    const project = configuration().projects.sample;
    project.root = temp.path; project.githubReadiness!.repository = 'org/repo';
    const { issue } = scenario();
    expect(publishTaskNative(project, 1, { type: 'Task' }, 'request', 'session').completed).toBe(1);
    expect(issue.issueType?.id).toBe('task');
    expect(publishTaskNative(project, 1, { type: 'Task' }, 'request', 'session').completed).toBe(1);
    expect(() => publishTaskNative(project, 1, { type: 'Bug' }, 'request', 'session')).toThrow('intent changed');
    const directory = `${temp.path}/.state/native-metadata`;
    const path = `${directory}/${readdirSync(directory).find(name => name.endsWith('.json'))!}`;
    const saved = JSON.parse(readFileSync(path, 'utf8')); saved.manifest.repository = 'different/repo';
    writeFileSync(path, JSON.stringify(saved));
    expect(() => publishTaskNative(project, 1, { type: 'Task' }, 'request', 'session')).toThrow('digest mismatch');
  } finally { temp.remove(); }
});
