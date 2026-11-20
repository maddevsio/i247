import { readJsonMapping } from '../fixtures/input/json-mapping.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { resetState } from '../../src/state/state-maintenance.js';
import { importStateRecords } from '../../src/state/state-import.js';
import { restoreState } from '../../src/state/state-recovery.js';
import { resolveObligation } from '../../src/state/state-reconciliation.js';
import { finishSnapshot } from '../../src/state/state-snapshot.js';
import { reconcileApplication } from '../../src/config/config-application.js';

const area = { name: 'owned', validate: (value: unknown) => value !== null && typeof value === 'object', disposable: () => false };

it('restores the complete owned snapshot and resumes an interrupted copy without discarding STOP', () => {
  const { config, store } = stoppedInstallation();
  mkdirSync(join(store.directory, 'owned'), { mode: 0o700 });
  writeFileSync(join(store.directory, 'owned', 'record.json'), '{"pending":false}', { mode: 0o600 });
  resetState(config, 'all', `destroy:${config.id}:all`, [area]);
  expect(existsSync(join(store.directory, 'owned', 'record.json'))).toBe(false);
  writeFileSync(join(store.directory, 'owned', 'record.json'), '{"foreign":true}', { mode: 0o600 });
  expect(() => restoreState(config, `${store.directory}.snapshot`, true, [area])).toThrow('differing local-only data');
  expect(store.read()?.restoration?.files).toEqual(['owned/record.json']);
  expect(() => store.update(() => {})).toThrow('restore pending');
  rmSync(join(store.directory, 'owned', 'record.json'));
  restoreState(config, `${store.directory}.snapshot`, true, [area]);
  expect(readFileSync(join(store.directory, 'owned', 'record.json'), 'utf8')).toBe('{"pending":false}');
  expect(store.read()).toMatchObject({ recovery: { status: 'unknown', hold: true }, stop: { active: true } });
  expect(store.read()?.restoration).toBeUndefined();
});

it('rejects tampered or incomplete snapshots before modifying the active installation', () => {
  const { config, store } = stoppedInstallation();
  resetState(config, 'all', `destroy:${config.id}:all`);
  const path = join(`${store.directory}.snapshot`, 'state.json');
  const baseline = readFileSync(join(store.directory, 'state.json'), 'utf8');
  writeFileSync(path, readFileSync(path, 'utf8').replace('OWNER STOP', 'tampered provenance'));
  expect(() => restoreState(config, `${store.directory}.snapshot`, true)).toThrow('digest mismatch');
  expect(readFileSync(join(store.directory, 'state.json'), 'utf8')).toBe(baseline);
  rmSync(join(`${store.directory}.snapshot`, 'snapshot.json'));
  expect(() => restoreState(config, `${store.directory}.snapshot`, true)).toThrow();
  expect(readFileSync(join(store.directory, 'state.json'), 'utf8')).toBe(baseline);
});

it('blocks orphaned atomic writes and preserves staged and corrupt originals during explicit recovery', () => {
  const { temp, config, store } = stoppedInstallation();
  const baseline = store.read()!;
  const evidence = join(temp.path, 'guards.json');
  writeFileSync(evidence, JSON.stringify({ schemaVersion: 1, project: config.id, installation: baseline.installation.id, complete: true, source: 'Verified current complete stopped writer inventory', observedAt: new Date().toISOString(), guards: baseline.guards }));
  resetState(config, 'all', `destroy:${config.id}:all`);
  const staged = join(store.directory, 'interrupted.tmp');
  writeFileSync(staged, '{"stop":{"active":true}}', { mode: 0o600 });
  expect(() => store.read()).toThrow('Interrupted atomic');
  expect(() => store.initialize()).toThrow('Interrupted atomic');
  writeFileSync(join(store.directory, 'state.json'), '{broken');
  expect(() => restoreState(config, `${store.directory}.snapshot`, true)).toThrow('unverified');
  restoreState(config, `${store.directory}.snapshot`, true, [], evidence);
  expect(readFileSync(join(`${store.directory}.recovery-original`, 'interrupted.tmp'), 'utf8')).toContain('stop');
  expect(readFileSync(join(`${store.directory}.recovery-original`, 'state.json'), 'utf8')).toBe('{broken');
  expect(existsSync(staged)).toBe(false);
  expect(store.read()?.recovery.hold).toBe(true);
});

it('refuses recovery without observed guard inventory and records selected obligation evidence once', () => {
  const { config, store } = stoppedInstallation();
  const snapshot = `${store.directory}.snapshot`; mkdirSync(snapshot, { mode: 0o700 });
  const state = store.read()!; state.guards = {};
  writeFileSync(join(snapshot, 'state.json'), JSON.stringify(state), { mode: 0o600 });
  finishSnapshot(config, snapshot, ['state.json'], 'all', state.installation.id);
  writeFileSync(join(store.directory, 'state.json'), '{broken');
  expect(() => restoreState(config, snapshot, true)).toThrow('unverified');
  expect(readFileSync(join(store.directory, 'state.json'), 'utf8')).toBe('{broken');
  writeFileSync(join(store.directory, 'state.json'), JSON.stringify(state));
  store.update((current, save) => { current!.pending.push({ id: 'loan', source: 'Guard', obligation: 'return' }); save(current!); });
  expect(() => resolveObligation(config, 'loan', 'observed-resolved', '')).toThrow('source');
  resolveObligation(config, 'loan', 'handed-off', 'Accepted handoff receipt with new owner');
  expect(store.read()?.pending).toEqual([]);
  expect(resolveObligation(config, 'loan', 'handed-off', 'Accepted handoff receipt with new owner')).toMatchObject({ alreadyRecorded: true });
  expect(() => resolveObligation(config, 'absent', 'observed-resolved', 'receipt')).toThrow('not found');
});

it('recovers corrupt state from loss-acknowledged observed sources while preserving original and unknown facts', () => {
  const { temp, config, store } = stoppedInstallation();
  const guards = store.read()!.guards;
  const source = join(temp.path, 'observed.json');
  const records = { schemaVersion: 1, project: config.id, observedAt: new Date().toISOString(), source: 'Observed actual sessions and stopped guards',
    stop: { active: true, source: 'OWNER STOP evidence' }, pending: [{ id: 'loan', source: 'Guard', obligation: 'return external loan' }] };
  writeFileSync(join(store.directory, 'state.json'), '{corrupt');
  writeFileSync(source, JSON.stringify(records));
  expect(importStateRecords(config, source)).toMatchObject({ applied: false });
  expect(() => importStateRecords(config, source, true)).toThrow('Corrupt');
  writeFileSync(source, JSON.stringify({ ...records, acknowledgeUnknown: true }));
  expect(() => importStateRecords(config, source, true)).toThrow('unverified');
  writeFileSync(source, JSON.stringify({ ...records, acknowledgeUnknown: true, guards }));
  expect(importStateRecords(config, source, true)).toMatchObject({ applied: true });
  expect(readFileSync(join(`${store.directory}.recovery-original`, 'state.json'), 'utf8')).toBe('{corrupt');
  expect(store.read()).toMatchObject({ stop: { active: true }, pending: [{ id: 'loan' }], recovery: { hold: true, status: 'unknown' }, configuration: { accepted: {} } });
  expect(importStateRecords(config, source, true)).toMatchObject({ alreadyImported: true });
});

it('resumes source recovery after saving a held baseline without comparing it to the corrupt original', () => {
  const { temp, config, store } = stoppedInstallation();
  const guards = store.read()!.guards, source = join(temp.path, 'observed.json');
  writeFileSync(source, JSON.stringify({ schemaVersion: 1, project: config.id, observedAt: new Date().toISOString(), source: 'Observed source', acknowledgeUnknown: true, guards,
    stop: { active: true, source: 'OWNER STOP' }, pending: [{ id: 'loan', source: 'Guard', obligation: 'return' }] }));
  writeFileSync(join(store.directory, 'state.json'), '{broken');
  const staged = join(store.directory, 'interrupted.tmp'); writeFileSync(staged, 'staged original', { mode: 0o600 });
  store.recover(guards, `import:${source}`);
  expect(store.read()?.restoration?.source).toBe(`import:${source}`);
  expect(() => store.update(() => {})).toThrow('restore pending');
  // A process can die after atomic baseline save and before removing the original stage.
  writeFileSync(staged, 'staged original', { mode: 0o600 });
  importStateRecords(config, source, true);
  expect(store.read()?.restoration).toBeUndefined();
  expect(store.read()).toMatchObject({ stop: { active: true }, pending: [{ id: 'loan' }], recovery: { status: 'unknown', hold: true } });
  expect(readFileSync(join(`${store.directory}.recovery-original`, 'state.json'), 'utf8')).toBe('{broken');
});

it('retains explicit resolution evidence for arbitrary observed obligation IDs', () => {
  const { config, store } = stoppedInstallation();
  store.update((state, save) => { state!.pending.push({ id: '__proto__', source: 'External stable ID', obligation: 'handoff' }); save(state!); });
  resolveObligation(config, '__proto__', 'handed-off', 'Accepted external owner receipt');
  expect(store.read()?.pending).toEqual([]);
  expect(Object.values(store.read()!.resolutions!)).toMatchObject([{ id: '__proto__', disposition: 'handed-off', evidence: 'Accepted external owner receipt' }]);
  expect(resolveObligation(config, '__proto__', 'handed-off', 'Accepted external owner receipt')).toMatchObject({ alreadyRecorded: true });
});

it('previews restore without creating writers and refuses historical snapshot guards as current proof', () => {
  const { config, store } = stoppedInstallation();
  const id = store.read()!.installation.id;
  resetState(config, 'all', `destroy:${config.id}:all`);
  rmSync(join(store.directory, 'state.json'));
  expect(restoreState(config, `${store.directory}.snapshot`)).toMatchObject({ applied: false, installation: id, files: ['state.json'] });
  expect(existsSync(join(store.directory, 'state.json'))).toBe(false);
  expect(() => restoreState(config, `${store.directory}.snapshot`, true)).toThrow('unverified');
});

function observedRecovery() {
  const s = stoppedInstallation(), state = s.store.read()!;
  const path = join(s.store.directory, 'state.json'), source = join(s.temp.path, 'observed.json');
  writeFileSync(source, JSON.stringify({ schemaVersion: 1, project: s.config.id, observedAt: new Date().toISOString(), source: 'Observed complete stopped inventory', acknowledgeUnknown: true, guards: state.guards }));
  return { ...s, state, path, source };
}

it('preserves valid current STOP, identity, obligations and sessions when another core section is malformed', () => {
  const { config, store, path, state, source } = observedRecovery();
  const id = state.installation.id;
  state.pending.push({ id: 'loan', source: 'Current Guard receipt', obligation: 'return loan' });
  state.bindings.actual = { threadId: 'actual-thread', source: 'Actual T3 readback', observedAt: new Date().toISOString(), status: 'registered' };
  const damaged = { ...state, migration: 'unreadable' }; writeFileSync(path, JSON.stringify(damaged));
  importStateRecords(config, source, true);
  expect(store.read()).toMatchObject({ installation: { id }, stop: { active: true }, pending: [{ id: 'loan' }], bindings: { actual: { threadId: 'actual-thread' } } });
});

it('refuses known foreign identity and known active writers even when another section is unreadable', () => {
  const { config, path, state, source } = observedRecovery();
  const foreign = JSON.stringify({ ...state, installation: { ...state.installation, id: 'damaged-uuid', project: 'other' }, migration: false });
  writeFileSync(path, foreign);
  expect(() => importStateRecords(config, source, true)).toThrow('Foreign active');
  expect(readFileSync(path, 'utf8')).toBe(foreign);
  writeFileSync(path, JSON.stringify({ ...state, migration: false, guards: { actual: { ...state.guards.writer, pid: process.pid } } }));
  expect(() => importStateRecords(config, source, true)).toThrow('Active writer');
});

it('keeps the current explicit OWNER resume and pending facts when restoring a damaged core from older STOP', () => {
  const { config, store } = stoppedInstallation();
  resetState(config, 'all', `destroy:${config.id}:all`);
  const path = join(store.directory, 'state.json'), state = store.read()!;
  state.stop = { active: false, source: 'Later explicit OWNER resume' };
  state.pending.push({ id: 'newer', source: 'External current source', obligation: 'handoff remains outstanding' });
  writeFileSync(path, JSON.stringify({ ...state, bindings: false }));
  restoreState(config, `${store.directory}.snapshot`, true);
  expect(store.read()).toMatchObject({ stop: { active: false, source: 'Later explicit OWNER resume' }, pending: [{ id: 'newer' }], recovery: { hold: true } });
});

it('does not mistake an old import receipt for successful regeneration of subsequently lost bindings', () => {
  const s = observedRecovery(), binding = { threadId: 'actual', source: 'Actual T3 readback', observedAt: new Date().toISOString(), status: 'registered' };
  const records = readJsonMapping(readFileSync(s.source, 'utf8')); records.bindings = { audience: binding };
  writeFileSync(s.source, JSON.stringify(records)); importStateRecords(s.config, s.source, true);
  writeFileSync(s.path, JSON.stringify({ ...s.store.read()!, bindings: false }));
  expect(() => importStateRecords(s.config, s.source, true)).toThrow('receipt predates lost state');
  expect(s.store.read()).toMatchObject({ recovery: { hold: true }, bindings: {}, restoration: { source: `import:${s.source}` } });
  writeFileSync(s.source, JSON.stringify({ ...records, source: 'Reobserved actual T3 thread after recovery' }));
  importStateRecords(s.config, s.source, true);
  expect(s.store.read()?.bindings.audience.threadId).toBe('actual');
  expect(s.store.read()?.restoration).toBeUndefined();
});

it('restores consumer snapshots with unknown consumption and refuses overlapping snapshot sources', () => {
  const s = stoppedInstallation(), application = reconcileApplication({ ...s.config, workflow: readTrackedConfig('i247.bootstrap.yaml').workflow });
  application.pending = []; application.latestConsumedRevision = application.current.revision;
  s.store.update((state, save) => { state!.application = application; save(state!); });
  expect(() => restoreState(s.config, s.store.directory)).toThrow('outside and separate');
  expect(() => restoreState(s.config, s.temp.path)).toThrow('outside and separate');
  resetState(s.config, 'all', 'destroy:consumer:all');
  restoreState(s.config, `${s.store.directory}.snapshot`, true);
  expect(s.store.read()?.application).toMatchObject({ current: application.current, latestConsumedRevision: null });
});
