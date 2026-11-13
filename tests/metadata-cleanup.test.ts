import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { cleanupMigration, preflightMigrationSource, verifyMigrationCleanup } from '../src/metadata-cleanup.js';
import { nativePage, nativeProcess, nativeRate } from './native-fixture.js';

function cleanupCase() {
  const item = { id: 'issue-1', number: 1, beforeBody: '', afterBody: 'Converted.', beforeLabels: [{ id: 'high', name: 'priority:high' }], removeLabels: ['priority:high'] };
  const source = { id: item.id, number: 1, body: null as string | null, state: 'OPEN', updatedAt: '2026-11-13T00:00:00Z', repository: { nameWithOwner: 'org/repo' }, labels: { nodes: [...item.beforeLabels], pageInfo: nativePage } };
  let readbackBody: string | null | undefined;
  const process = nativeProcess((query, variables) => {
    if (!query.startsWith('mutation')) return { node: source, rateLimit: nativeRate };
    source.body = readbackBody === undefined ? variables.body : readbackBody;
    source.labels.nodes = query.includes('"high"') ? [...item.beforeLabels] : [];
    return { change: { clientMutationId: null } };
  });
  return { item, source, process, overrideReadback: (body: string | null) => { readbackBody = body; } };
}

it('normalizes absent bodies, preserves idempotence and compensates cleanup before native rollback', () => {
  const { item, source, process } = cleanupCase();
  preflightMigrationSource(item, 'org/repo');
  expect(cleanupMigration(item, 'org/repo', false)).toBe(true);
  expect(source.body).toBe('Converted.');
  expect(cleanupMigration(item, 'org/repo', false)).toBe(false);
  verifyMigrationCleanup(item, false, 'org/repo');
  expect(cleanupMigration(item, 'org/repo', true)).toBe(true);
  expect(source.body).toBe('');
  source.body = null;
  expect(cleanupMigration(item, 'org/repo', true)).toBe(false);
  verifyMigrationCleanup(item, true, 'org/repo');
  expect(process.calls.filter(call => call.query.startsWith('mutation'))).toHaveLength(2);
});

it('refuses empty-source and label drift before cleanup and rejects null readback for a nonempty target', () => {
  const { item, source, process, overrideReadback } = cleanupCase();
  const nonempty = { ...item, beforeBody: 'Expected.' };
  expect(() => cleanupMigration(nonempty, 'org/repo', false)).toThrow('source changed');
  source.labels.nodes = [];
  expect(() => cleanupMigration(item, 'org/repo', false)).toThrow('source changed');
  expect(process.calls.every(call => call.query.startsWith('query'))).toBe(true);
  source.labels.nodes = [...item.beforeLabels];
  overrideReadback(null);
  expect(() => cleanupMigration(item, 'org/repo', false)).toThrow('readback mismatch');
});

it('rechecks source identity, open state, text and label facts before claiming completed migration', () => {
  const { item, source, process } = cleanupCase();
  expect(() => verifyMigrationCleanup(item, false, 'org/repo')).toThrow('completed source drifted');
  source.body = item.afterBody;
  expect(() => verifyMigrationCleanup(item, false, 'org/repo')).toThrow('completed source drifted');
  source.labels.nodes = [];
  source.number = 2;
  expect(() => verifyMigrationCleanup(item, false, 'org/repo')).toThrow('completed source drifted');
  expect(() => preflightMigrationSource(item, 'org/repo')).toThrow('source changed since planning');
  source.number = 1; source.state = 'CLOSED';
  expect(() => verifyMigrationCleanup(item, false, 'org/repo')).toThrow('completed source drifted');
  expect(() => preflightMigrationSource(item, 'org/repo')).toThrow('source changed since planning');
  source.state = 'OPEN'; source.body = null; source.labels.nodes = [{ id: 'foreign', name: 'priority:high' }];
  expect(() => preflightMigrationSource(item, 'org/repo')).toThrow('source changed since planning');
  expect(process.calls.every(call => call.query.startsWith('query'))).toBe(true);
});

it('preserves approved source identity under either own-repository slug and rejects another repository', () => {
  const { item, source } = cleanupCase();
  source.repository.nameWithOwner = 'maddevsio/i247';
  preflightMigrationSource(item, 'maddevsio/project-24-7');
  expect(cleanupMigration(item, 'maddevsio/project-24-7', false)).toBe(true);
  verifyMigrationCleanup(item, false, 'maddevsio/i247');
  source.repository.nameWithOwner = 'other/i247';
  expect(() => verifyMigrationCleanup(item, false, 'maddevsio/i247')).toThrow('repository mismatch');
});
