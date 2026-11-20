import { readTrackedConfig } from '../../../src/config/tracked-config.js';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { stoppedInstallation } from '../../fixtures/configuration/state-installation.js';
import type { CoreState } from '../../../src/config/state/state-schema.js';
import { reconcileApplication } from '../../../src/config/config-application.js';
import { adoptionReport } from '../../../src/config/state/config-adoption.js';

function recovery() {
  const s = stoppedInstallation(), imported = s.store.read()!, path = join(s.store.directory, 'state.json');
  return { ...s, imported, path, write: (input: unknown) => writeFileSync(path, JSON.stringify(input), { mode: 0o600 }) };
}

it.each([
  ['active initialized state', (state: CoreState) => state, 'Valid active'],
  ['foreign UUID', (state: CoreState) => { state.installation.id = randomUUID(); }, 'Foreign installation'],
  ['foreign config', (state: CoreState) => { state.installation.config = '/other/config.yaml'; }, 'Foreign selected'],
  ['foreign project', (state: CoreState) => { state.installation.project = 'another'; }, 'Foreign active'],
  ['foreign root', (state: CoreState) => { state.installation.root = '/another'; }, 'Foreign active'],
  ['foreign directory', (state: CoreState) => { state.installation.directory = '/another'; }, 'Foreign active'],
  ['reset in progress', (state: CoreState) => { state.maintenance = { selection: 'all', snapshot: '/snapshot', phase: 'apply', files: [] }; }, 'Reset maintenance'],
] as const)('preserves %s instead of overwriting its valid boundary', (_name, change, message) => {
  const s = recovery(), current = structuredClone(s.imported); change(current); s.write(current);
  const before = readFileSync(s.path, 'utf8');
  expect(() => s.store.restore(s.imported)).toThrow(message);
  expect(readFileSync(s.path, 'utf8')).toBe(before);
});

it.each(['maintenance', 'relocation', 'restoration'] as const)('cannot bypass a validated %s journal because another field is unreadable', field => {
  const s = recovery();
  const journals = {
    maintenance: { selection: 'all', snapshot: '/snapshot', phase: 'apply', files: [] },
    relocation: { from: s.store.directory, to: '/target', config: s.file },
    restoration: { source: '/snapshot', files: [] },
  };
  s.write({ ...s.imported, bindings: false, [field]: journals[field] });
  expect(() => s.store.restore(s.imported)).toThrow('pending maintenance');
});

it.each(['id', 'config', 'directory'] as const)('refuses known foreign partial identity %s without losing original bytes', field => {
  const s = recovery(), identity = { ...s.imported.installation, [field]: field === 'id' ? randomUUID() : '/foreign' };
  s.write({ ...s.imported, installation: identity, bindings: false });
  expect(() => s.store.restore(s.imported)).toThrow('Foreign');
  expect(JSON.parse(readFileSync(s.path, 'utf8')).installation).toEqual(identity);
});

it('preserves current consumer snapshots and latest role/session facts while clearing restored consumption and liveness', () => {
  const s = recovery(), application = reconcileApplication({ ...s.config, workflow: readTrackedConfig('i247.bootstrap.yaml').workflow }), current = structuredClone(s.imported);
  application.latestConsumedRevision = application.current.revision;
  current.application = application;
  const checkpoint = { role: 'implementer', session: 'actual', recordedAt: '2026-11-16T10:00:00Z', source: 'Observed current checkpoint', text: 'STOP; loan pending' };
  const key = JSON.stringify([checkpoint.role, checkpoint.session]);
  current.handovers[key] = checkpoint;
  current.bindings.actual = { threadId: 'actual', source: 'Current T3 readback', observedAt: new Date().toISOString(), status: 'registered' };
  current.pending.push({ id: 'loan', source: 'Guard', obligation: 'return' });
  current.migration.push({ source: 'observed migration', digest: 'actual', importedAt: new Date().toISOString() });
  s.imported.pending = [...current.pending];
  s.imported.application = { ...application, latestConsumedRevision: null };
  s.imported.handovers[key] = { ...checkpoint, recordedAt: '2026-11-16T09:00:00Z', text: 'Older context' };
  s.imported.restoration = { source: '/verified-snapshot', files: [] };
  s.write({ ...current, configuration: false });
  s.store.restore(s.imported);
  expect(s.store.read()).toMatchObject({ application: { current: application.current, latestConsumedRevision: null }, pending: current.pending,
    handovers: { [key]: checkpoint }, bindings: { actual: { status: 'stale' } }, migration: current.migration });
});

it('refuses conflicting pending and application snapshots before replacing the corrupt core', () => {
  const s = recovery(), current = structuredClone(s.imported), application = reconcileApplication({ ...s.config, workflow: readTrackedConfig('i247.bootstrap.yaml').workflow });
  current.pending = [{ id: 'loan', source: 'Current', obligation: 'return' }];
  s.imported.pending = [{ id: 'loan', source: 'Snapshot', obligation: 'a different action' }];
  s.write({ ...current, bindings: false });
  expect(() => s.store.restore(s.imported)).toThrow('Pending obligation conflict');
  s.imported.pending = [];
  application.pending = [{ role: 'coordinator', threadId: 'actual' }];
  current.application = application;
  s.imported.application = { ...application, current: { ...application.current, revision: 'different' } };
  s.write({ ...current, bindings: false });
  expect(() => s.store.restore(s.imported)).toThrow('Application receipt conflict');
});

it('keeps historical STOP when the damaged current record has no explicit OWNER resume', () => {
  const s = recovery(); s.write({ ...s.imported, bindings: false, stop: null });
  s.store.restore(s.imported);
  expect(s.store.read()?.stop).toEqual({ active: true, source: 'OWNER STOP' });
});

it('admits a serialized writer only for the lifetime of its callback and refuses public directory permissions', () => {
  const s = recovery();
  let later!: (state: CoreState) => void;
  s.store.update((_state, save) => { later = save; });
  expect(() => later(s.imported)).toThrow('admission ended');
  chmodSync(s.store.directory, 0o755);
  expect(() => s.store.update(() => {})).toThrow('private');
});

it.each(['directory-stage', 'oversized-stage', 'total-budget', 'public-originals', 'unknown-originals', 'different-original'])('preserves originals when recovery encounters %s', condition => {
  const s = recovery(), archive = `${s.store.directory}.recovery-original`, stage = join(s.store.directory, 'interrupted.tmp');
  writeFileSync(s.path, '{broken', { mode: 0o600 });
  if (condition === 'directory-stage') mkdirSync(stage);
  if (condition === 'oversized-stage' || condition === 'total-budget') {
    writeFileSync(stage, 'x'.repeat(200));
    if (condition === 'oversized-stage') s.config.state.maxAreaBytes = 100;
    else s.config.state.maxBytes = 100;
  }
  if (condition.includes('original')) {
    mkdirSync(archive, { mode: condition === 'public-originals' ? 0o755 : 0o700 });
    if (condition === 'unknown-originals') writeFileSync(join(archive, 'unknown'), 'retain');
    if (condition === 'different-original') writeFileSync(join(archive, 'state.json'), 'different original');
  }
  expect(() => s.store.recover(s.imported.guards, 'import:observed')).toThrow();
  expect(readFileSync(s.path, 'utf8')).toBe('{broken');
});

it('recovers a missing core explicitly with or without an existing empty recovery directory', () => {
  for (const archived of [false, true]) {
    const s = recovery(); rmSync(s.path);
    if (archived) mkdirSync(`${s.store.directory}.recovery-original`, { mode: 0o700 });
    const result = s.store.recover(s.imported.guards, 'import:observed');
    expect(result.original).toBe(archived ? `${s.store.directory}.recovery-original` : null);
    expect(s.store.read()?.recovery.hold).toBe(true);
  }
});

it.each(['maintenance', 'relocation', 'restoration'] as const)('blocks ordinary writes and initialization during %s and refuses source regeneration around its journal', field => {
  const s = recovery();
  const journals = {
    maintenance: { selection: 'all', snapshot: '/snapshot', phase: 'apply', files: [] },
    relocation: { from: s.store.directory, to: '/target', config: s.file },
    restoration: { source: 'import:other', files: [] },
  };
  s.write({ ...s.imported, [field]: journals[field] });
  expect(adoptionReport(s.config).stateStatus).toBe('maintenance-pending');
  expect(() => s.store.update(() => {})).toThrow('pending');
  expect(() => s.store.initialize()).toThrow('pending maintenance');
  writeFileSync(join(s.store.directory, 'interrupted.tmp'), 'retained stage');
  expect(() => s.store.recover(s.imported.guards, 'import:observed')).toThrow('pending maintenance');
});

it('refuses regeneration of a readable core and retains unrelated uninitialized directory contents', () => {
  const s = recovery();
  expect(() => s.store.recover(s.imported.guards, 'import:observed')).toThrow('Readable active');
  rmSync(s.path); writeFileSync(join(s.store.directory, 'unknown'), 'preserve');
  expect(() => s.store.initialize()).toThrow('unknown data');
  mkdirSync(s.path);
  expect(() => s.store.recover(s.imported.guards, 'import:observed')).toThrow('regular file');
});

it('resumes the same observed-source journal with retained consumer facts and respects a newer imported checkpoint', () => {
  const s = recovery(), source = 'import:observed', application = reconcileApplication({ ...s.config, workflow: readTrackedConfig('i247.bootstrap.yaml').workflow });
  const key = JSON.stringify(['implementer', 'actual']);
  const checkpoint = { role: 'implementer', session: 'actual', source: 'Observed checkpoint', text: 'Pending action', recordedAt: '2026-11-16T09:00:00Z' };
  s.imported.handovers[key] = { ...checkpoint, recordedAt: '2026-11-16T10:00:00Z' };
  s.write({ ...s.imported, handovers: { [key]: checkpoint }, bindings: false });
  s.store.restore(s.imported);
  expect(s.store.read()?.handovers[key].recordedAt).toBe('2026-11-16T10:00:00Z');
  rmSync(`${s.store.directory}.recovery-original`, { recursive: true });
  s.store.update((state, save) => {
    state!.application = application; state!.application.latestConsumedRevision = 'old-consumption';
    state!.restoration = { source, files: [] }; save(state!);
  });
  s.store.recover(s.imported.guards, source);
  expect(s.store.read()?.application).toMatchObject({ current: application.current, latestConsumedRevision: null });
});
