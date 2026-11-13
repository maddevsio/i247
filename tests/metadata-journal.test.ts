import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { executeMigration as runMigration } from '../src/metadata-journal.js';
import { cleanupMigration, observeMigrationSource } from '../src/metadata-cleanup.js';
import { migrationSources, type MigrationSource } from '../src/metadata-source.js';
import type { MigrationManifest } from '../src/metadata-plan.js';
import { nativeFixture, nativePage, nativeProcess, nativeRate } from './native-fixture.js';
import { newTaskState } from '../src/task-metadata.js';
import * as bodyState from '../src/github-body.js';
import { temporaryDirectory } from './temp-directory.js';
import { acquireLock } from '../src/node-lock.js';
import { commandReceipt, finishCommand } from '../src/command-receipt.js';
import { migrationManifest } from '../src/metadata-plan.js';
import { migrationNativeFacts } from '../src/metadata-native.js';

function manifest(): MigrationManifest {
  const operations = [{ kind: 'type' as const, issue: 'issue-1', from: null, to: 'task' }];
  return { version: 1, repository: 'org/repo', revision: 'a'.repeat(40), configDigest: 'config', catalogDigest: 'catalog',
    targets: { 'issue-1': { repository: 'org/repo', number: 1 } }, operations, native: migrationNativeFacts([nativeFixture()], operations, 'priority'),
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

it('persists before an uncertain write, resumes by observation, repeats without writes and compensates', () => {
  const temp = temporaryDirectory('native-journal-');
  try {
    const { issue, source, process, failNext } = scenario();
    const path = `${temp.path}/apply.json`;
    const plan = manifest();
    failNext();
    expect(() => executeMigration(path, plan, 'session')).toThrow('Uncertain response');
    expect(JSON.parse(readFileSync(path, 'utf8')).receipt.command.finishedAt).toBeNull();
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
  expect(() => observeMigrationSource(item.id, 'org/repo')).toThrow('pagination stalled');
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
  expect(() => migrationSources('org/repo')).toThrow('pagination stalled');
  source.labels.pageInfo = { ...nativePage };
  nativeProcess(() => ({ repository: { issues: { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'same' } } }, rateLimit: nativeRate }));
  expect(() => migrationSources('org/repo')).toThrow('pagination stalled');
});

it('refuses cleanup of newer canonical metadata while keeping its source intact', () => {
  const { source, process } = scenario();
  const state = newTaskState('https://github.com/org/repo/issues/1', 'Legacy.', '2026-11-13T00:00:00Z');
  const body = bodyState.replaceBodyState('Legacy.', state).replace('"schemaVersion": 1', '"schemaVersion": 2');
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

it.each(['parent', 'dependency'] as const)('preflights unchanged source of a %s peer before native relation writes', kind => {
  const temp = temporaryDirectory('native-peer-preflight-');
  try {
    const source = scenario().source;
    const peer = { ...source, id: 'issue-2', number: 2, body: 'Concurrent peer edit', labels: { nodes: [], pageInfo: nativePage } };
    const process = nativeProcess((_query, variables) => ({ node: { ...(variables.id === peer.id ? peer : source), repository: { nameWithOwner: 'org/repo' } }, rateLimit: nativeRate }));
    const plan = manifest();
    plan.operations = [{ kind, issue: source.id, from: null, to: peer.id }];
    plan.items.push({ id: peer.id, number: 2, beforeBody: 'Peer.', afterBody: 'Peer.', beforeLabels: [], removeLabels: [] });
    expect(() => executeMigration(`${temp.path}/apply`, plan, 's')).toThrow('source changed since planning');
    expect(process.calls.every(call => call.query.startsWith('query'))).toBe(true);
    expect(process.calls.at(-1)!.variables.id).toBe(peer.id);
  } finally { temp.remove(); }
});

it('excludes concurrent apply and rollback and propagates invalid plan paths without replacing a plan', () => {
  const temp = temporaryDirectory('native-exclusive-');
  const path = `${temp.path}/plan`;
  const release = acquireLock(path + '.lock.d')!;
  try {
    expect(() => executeMigration(path + '.apply', manifest(), 's')).toThrow('journal busy');
    expect(() => executeMigration(path + '.rollback', manifest(), 's', true)).toThrow('journal busy');
  } finally { release(); temp.remove(); }
});

it('refuses foreign mutation targets and re-observes completed journals before accepting their native state', () => {
  const temp = temporaryDirectory('native-final-proof-');
  try {
    const { process } = scenario();
    const foreign = manifest(); foreign.targets['issue-1'].repository = 'other/repo';
    expect(() => executeMigration(`${temp.path}/foreign`, foreign, 's')).toThrow('identity mismatch');
    for (const targets of [{}, manifest().targets]) {
      const plan = migrationManifest.parse({ ...manifest(), targets });
      const path = `${temp.path}/complete-${Object.keys(targets).length}`;
      const receipt = commandReceipt({ role: 'coordinator', sessionId: 's' }, { verb: 'metadata-migrate', issue: 0, pr: null, head: null, alias: 'coordinator', recovery: 'Retry' }, { manifest: plan, mode: 'apply' }, new Date().toISOString());
      finishCommand(receipt, new Date().toISOString(), 0);
      writeFileSync(path, JSON.stringify({ manifest: plan, mode: 'apply', receipt }));
      expect(() => executeMigration(path, plan, 's')).toThrow(Object.keys(targets).length ? 'Native verification failed' : 'target missing');
    }
    expect(process.calls.every(call => call.query.startsWith('query'))).toBe(true);
  } finally { temp.remove(); }
});


function executeMigration(path: string, plan: MigrationManifest, session: string, rollback = false) {
  return runMigration(path, plan, { role: 'coordinator', sessionId: session }, rollback);
}
