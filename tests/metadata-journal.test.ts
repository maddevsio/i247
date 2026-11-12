import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { executeMigration, loadMigrationPlan, saveMigrationPlan } from '../src/metadata-journal.js';
import { cleanupMigration, observeMigrationSource } from '../src/metadata-cleanup.js';
import { migrationSources, type MigrationSource } from '../src/metadata-source.js';
import type { MigrationManifest } from '../src/metadata-plan.js';
import { nativeFixture, nativePage, nativeProcess, nativeRate } from './native-fixture.js';
import { temporaryDirectory } from './temp-directory.js';

function manifest(): MigrationManifest {
  return { version: 1, repository: 'org/repo', revision: 'a'.repeat(40), configDigest: 'config',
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
    return query.includes('node(id:') ? { node: source, rateLimit: nativeRate } : { repository: { issue }, rateLimit: nativeRate };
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
    expect(() => saveMigrationPlan(path, plan)).toThrow();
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
  source.body = 'Legacy.'; source.number = 2;
  expect(() => cleanupMigration(item, 'org/repo', false)).toThrow('source changed');
  source.number = 1; source.id = 'other';
  expect(() => cleanupMigration(item, 'org/repo', false)).toThrow('source changed');
  source.id = item.id; source.labels.pageInfo.hasNextPage = true;
  expect(() => observeMigrationSource(item.id)).toThrow('labels pagination stalled');
  source.labels.pageInfo.hasNextPage = false;
  process.execute.mockReturnValue(JSON.stringify({ data: { node: source, change: { clientMutationId: null }, rateLimit: nativeRate } }));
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
