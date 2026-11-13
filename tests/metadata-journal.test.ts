import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { executeMigration, loadMigrationPlan, saveMigrationPlan } from '../src/metadata-journal.js';
import { cleanupMigration, observeMigrationSource } from '../src/metadata-cleanup.js';
import { migrationSources, type MigrationSource } from '../src/metadata-source.js';
import type { MigrationManifest } from '../src/metadata-plan.js';
import { nativeFixture, nativePage, nativeProcess, nativeRate } from './native-fixture.js';
import { newTaskState } from '../src/task-metadata.js';
import { replaceBodyState } from '../src/github-body.js';
import { temporaryDirectory } from './temp-directory.js';
import { acquireLock } from '../src/node-lock.js';
import { digest } from '../src/github-requirements.js';
import { migrationManifest } from '../src/metadata-plan.js';

function manifest(): MigrationManifest {
  return { version: 1, repository: 'org/repo', revision: 'a'.repeat(40), configDigest: 'config', catalogDigest: 'catalog',
    targets: { 'issue-1': { repository: 'org/repo', number: 1 } }, operations: [{ kind: 'type', issue: 'issue-1', from: null, to: 'task' }],
    items: [{ id: 'issue-1', number: 1, beforeBody: 'Legacy.', afterBody: 'Native.', beforeLabels: [{ id: 'high', name: 'priority:high' }, { id: 'other', name: 'other' }], removeLabels: ['priority:high'] }] };
}
function scenario() {
  const issue = nativeFixture();
  const source: MigrationSource = { id: issue.id, number: 1, body: 'Legacy.', state: 'OPEN', updatedAt: '2026-11-13T00:00:00Z', labels: { nodes: manifest().items[0].beforeLabels, pageInfo: { ...nativePage } } };
  let uncertain = false;
  const process = nativeProcess((query, variables) => {
    if (query.startsWith('mutation')) {
      if (variables.body) { source.body = variables.body; source.labels.nodes = query.includes('"high"') ? manifest().items[0].beforeLabels : [{ id: 'other', name: 'other' }]; }
      else issue.issueType = query.includes('issueTypeId:null') ? null : { id: 'task', name: 'Task' };
      if (uncertain) { uncertain = false; throw new Error('Uncertain response'); }
      return { change: { clientMutationId: null } };
    }
    return query.includes('node(id:') ? { node: { ...source, repository: { nameWithOwner: 'org/repo' } }, rateLimit: nativeRate } : { repository: { issue }, rateLimit: nativeRate };
  });
  return { issue, source, process, failNext: () => { uncertain = true; } };
}

it('pins immutable dry-run plans and refuses digest or journal binding changes', () => {
  const temp = temporaryDirectory('native-plan-');
  try {
    const path = `${temp.path}/nested/plan.json`;
    const plan = manifest();
    const digest = saveMigrationPlan(path, plan);
    expect(loadMigrationPlan(path, digest)).toEqual(plan);
    expect(() => loadMigrationPlan(path, 'other')).toThrow('digest mismatch');
    expect(saveMigrationPlan(path, plan)).toBe(digest);
    writeFileSync(path, JSON.stringify({ manifest: { ...plan, configDigest: 'changed' }, digest }));
    expect(() => loadMigrationPlan(path, digest)).toThrow('digest mismatch');
  } finally { temp.remove(); }
});

it('persists before an uncertain write, resumes by observation, repeats without writes and compensates', () => {
  const temp = temporaryDirectory('native-journal-');
  try {
    const { issue, source, process, failNext } = scenario();
    const path = `${temp.path}/apply.json`;
    const plan = manifest();
    failNext();
    expect(() => executeMigration(path, plan, 'session')).toThrow('Uncertain response');
    expect(JSON.parse(readFileSync(path, 'utf8')).pending).toBe(0);
    expect(issue.issueType?.id).toBe('task');
    expect(source.body).toBe('Legacy.');
    expect(executeMigration(path, plan, 'session').completed).toBe(2);
    expect(source.body).toBe('Native.');
    const mutations = () => process.calls.filter(call => call.query.startsWith('mutation')).length;
    const written = mutations();
    executeMigration(path, plan, 'session');
    expect(mutations()).toBe(written);
    expect(() => executeMigration(path, plan, 'other-session')).toThrow('binding mismatch');
    expect(() => executeMigration(path, { ...plan, configDigest: 'other' }, 'session')).toThrow('binding mismatch');
    executeMigration(`${temp.path}/rollback.json`, plan, 'session', true);
    expect(source.body).toBe('Legacy.');
    expect(source.labels.nodes.map(label => label.id)).toEqual(['high', 'other']);
    expect(issue.issueType).toBeNull();
    expect(() => executeMigration(path, plan, 'session', true)).toThrow('binding mismatch');
  } finally { temp.remove(); }
});

it('refuses source drift, incomplete labels, readback mismatch and corrupt or missing journal targets', () => {
  const { source, process } = scenario();
  const item = manifest().items[0];
  source.body = 'Concurrent change';
  expect(() => cleanupMigration(item, 'org/repo', false)).toThrow('source changed');
  source.body = 'Legacy.'; source.labels.nodes[0].name = 'renamed';
  expect(() => cleanupMigration(item, 'org/repo', false)).toThrow('source changed');
  source.labels.nodes[0].name = 'priority:high'; source.state = 'CLOSED';
  expect(() => cleanupMigration(item, 'org/repo', false)).toThrow('source changed');
  source.state = 'OPEN'; source.number = 2;
  expect(() => cleanupMigration(item, 'org/repo', false)).toThrow('source changed');
  source.number = 1; source.id = 'other';
  expect(() => cleanupMigration(item, 'org/repo', false)).toThrow('identity mismatch');
  source.id = item.id; source.labels.pageInfo.hasNextPage = true;
  expect(() => observeMigrationSource(item.id, 'org/repo')).toThrow('labels pagination stalled');
  source.labels.pageInfo.hasNextPage = false;
  process.execute.mockReturnValue(JSON.stringify({ data: { node: { ...source, repository: { nameWithOwner: 'org/repo' } }, change: { clientMutationId: null }, rateLimit: nativeRate } }));
  expect(() => cleanupMigration(item, 'org/repo', false)).toThrow('readback mismatch');
  const temp = temporaryDirectory('native-bad-journal-');
  try {
    const path = `${temp.path}/bad.json`;
    writeFileSync(path, '{');
    expect(() => executeMigration(path, manifest(), 's')).toThrow();
    const plan = { ...manifest(), targets: {} };
    expect(() => executeMigration(`${path}.new`, plan, 's')).toThrow('target missing');
  } finally { temp.remove(); }
});

it('inventories paginated open sources and labels and refuses pagination stalls', () => {
  const source = scenario().source;
  source.labels.pageInfo = { hasNextPage: true, endCursor: 'labels' };
  nativeProcess((query, variables) => query.includes('node(id:') ? { node: { labels: { nodes: [{ id: 'extra', name: 'extra' }], pageInfo: nativePage } }, rateLimit: nativeRate }
    : { repository: { issues: { nodes: variables.cursor ? [] : [source], pageInfo: variables.cursor ? nativePage : { hasNextPage: true, endCursor: 'outer' } } }, rateLimit: nativeRate });
  expect(migrationSources('org/repo')[0].labels.nodes.map(label => label.name)).toEqual(['priority:high', 'other', 'extra']);
  source.labels.pageInfo.endCursor = null;
  expect(() => migrationSources('org/repo')).toThrow('labels pagination stalled');
  source.labels.pageInfo = { ...nativePage };
  nativeProcess(() => ({ repository: { issues: { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'same' } } }, rateLimit: nativeRate }));
  expect(() => migrationSources('org/repo')).toThrow('pagination stalled');
});

it('refuses cleanup of newer canonical metadata while keeping its source intact', () => {
  const { source, process } = scenario();
  const state = newTaskState('https://github.com/org/repo/issues/1', 'Legacy.', '2026-11-13T00:00:00Z');
  const body = replaceBodyState('Legacy.', state).replace('"schemaVersion": 1', '"schemaVersion": 2');
  source.body = body;
  const item = { ...manifest().items[0], beforeBody: body, afterBody: body.replace('Legacy.', 'Native.') };
  expect(() => cleanupMigration(item, 'org/repo', false)).toThrow('metadata written by a newer factory');
  expect(source.body).toBe(body);
  expect(process.calls.every(call => call.query.startsWith('query'))).toBe(true);
});

it('refuses changed source and foreign body targets before native writes', () => {
  const temp = temporaryDirectory('native-preflight-');
  try {
    const { issue, source, process } = scenario();
    source.body = 'Concurrent requirements';
    expect(() => executeMigration(`${temp.path}/apply.json`, manifest(), 'session')).toThrow('source changed since planning');
    expect(issue.issueType).toBeNull();
    expect(process.calls.every(call => call.query.startsWith('query'))).toBe(true);
    process.execute.mockReturnValue(JSON.stringify({ data: { node: { ...source, repository: { nameWithOwner: 'foreign/repo' } }, rateLimit: nativeRate } }));
    expect(() => observeMigrationSource(source.id, 'org/repo')).toThrow('repository mismatch');
  } finally { temp.remove(); }
});

it('excludes concurrent apply and rollback and propagates invalid plan paths without replacing a plan', () => {
  const temp = temporaryDirectory('native-exclusive-');
  const path = `${temp.path}/plan`;
  const release = acquireLock(path + '.lock.d')!;
  try {
    expect(() => executeMigration(path + '.apply', manifest(), 's')).toThrow('journal busy');
    expect(() => executeMigration(path + '.rollback', manifest(), 's', true)).toThrow('journal busy');
    expect(() => saveMigrationPlan(path + '\0invalid', manifest())).toThrow();
  } finally { release(); temp.remove(); }
});

it('refuses foreign mutation targets and re-observes completed journals before accepting their native state', () => {
  const temp = temporaryDirectory('native-final-proof-');
  try {
    const { process } = scenario();
    const foreign = manifest(); foreign.targets['issue-1'].repository = 'other/repo';
    expect(() => executeMigration(`${temp.path}/foreign`, foreign, 's')).toThrow('outside configured repository');
    for (const targets of [{}, manifest().targets]) {
      const plan = migrationManifest.parse({ ...manifest(), targets });
      const path = `${temp.path}/complete-${Object.keys(targets).length}`;
      writeFileSync(path, JSON.stringify({ manifest: plan, digest: digest(plan), mode: 'apply', session: 's', completed: [0, 1], pending: null }));
      expect(() => executeMigration(path, plan, 's')).toThrow('native verification failed');
    }
    expect(process.calls.every(call => call.query.startsWith('query'))).toBe(true);
  } finally { temp.remove(); }
});

it.each(['parent', 'dependency'] as const)('verifies %s replacement as one final state and reverses it in rollback order', kind => {
  const temp = temporaryDirectory('native-parent-replace-');
  try {
    const issue = nativeFixture(); issue.parent = nativeFixture(2); issue.blockedBy.nodes = [nativeFixture(2)];
    const removing = (query: string) => query.includes('removeSubIssue') || query.includes('removeBlockedBy');
    const process = nativeProcess((query, variables) => {
      if (query.includes('NativePeerScope')) return { node: { id: variables.id, repository: { nameWithOwner: 'org/repo' } }, rateLimit: nativeRate };
      if (!query.startsWith('mutation')) return { repository: { issue }, rateLimit: nativeRate };
      const target = removing(query) ? null : nativeFixture(query.includes('"issue-3"') ? 3 : 2);
      if (kind === 'parent') issue.parent = target;
      else issue.blockedBy.nodes = target ? [target] : [];
      return { change: { clientMutationId: null } };
    });
    const plan: MigrationManifest = { ...manifest(), items: [], operations: [
      { kind, issue: issue.id, from: 'issue-2', to: null },
      { kind, issue: issue.id, from: null, to: 'issue-3' },
    ] };
    expect(executeMigration(`${temp.path}/apply`, plan, 's').completed).toBe(2);
    const current = () => kind === 'parent' ? issue.parent!.id : issue.blockedBy.nodes[0].id;
    expect(current()).toBe('issue-3');
    executeMigration(`${temp.path}/rollback`, plan, 's', true);
    expect(current()).toBe('issue-2');
    expect(process.calls.filter(call => call.query.startsWith('mutation')).map(call => removing(call.query))).toEqual([true, false, true, false]);
  } finally { temp.remove(); }
});
