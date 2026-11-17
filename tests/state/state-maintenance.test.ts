import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { resetState } from '../../src/state/state-maintenance.js';
import { importStateRecords } from '../../src/state/state-import.js';
import { resolveObligation, reconcileExternal } from '../../src/state/state-reconciliation.js';

it('returns a fresh held baseline and permits explicit source regeneration after completed history is reset', () => {
  const s = stoppedInstallation(), observedAt = new Date().toISOString();
  const source = join(s.temp.path, 'observed.json');
  writeFileSync(source, JSON.stringify({ schemaVersion: 1, project: s.config.id, source: 'Observed existing T3 audience', observedAt,
    bindings: { audience: { threadId: 'observed-thread', source: 'T3 readback', observedAt, status: 'registered' } } }));
  importStateRecords(s.config, source, true);
  s.store.update((state, save) => { state!.recovery.hold = false; state!.pending.push({ id: 'loan', source: 'Guard', obligation: 'return' }); save(state!); });
  resolveObligation(s.config, 'loan', 'handed-off', 'Accepted external owner receipt');
  reconcileExternal(s.config, 'external-obligations-reconciled', 'Observed stopped writers and reconciled external work');
  expect(resetState(s.config, 'all')).toMatchObject({ completedMigrationReceipts: 1, completedResolutionReceipts: 1, bindings: { audience: { threadId: 'observed-thread' } } });
  const desired = readFileSync(s.file, 'utf8');
  resetState(s.config, 'all', 'destroy:consumer:all');
  expect(s.store.read()).toMatchObject({ lifecycle: 'uninitialized', migration: [], recovery: { hold: true }, stop: { active: true }, pending: [] });
  expect(s.store.read()?.resolutions).toBeUndefined();
  s.store.initialize();
  expect(s.store.read()?.recovery.hold).toBe(true);
  expect(importStateRecords(s.config, source, true)).toMatchObject({ applied: true });
  expect(s.store.read()?.bindings.audience.threadId).toBe('observed-thread');
  expect(readFileSync(s.file, 'utf8')).toBe(desired);
});

it.each(['handovers', 'bindings'])('resets selected %s records while preserving the other scope and STOP', selection => {
  const s = stoppedInstallation(), recordedAt = new Date().toISOString();
  s.store.update((state, save) => {
    state!.bindings.audience = { threadId: 'actual-thread', source: 'readback', observedAt: recordedAt, status: 'registered' };
    state!.handovers[JSON.stringify(['operator', 'actual-thread'])] = { role: 'operator', session: 'actual-thread', text: 'STOP context', source: 'checkpoint', recordedAt };
    save(state!);
  });
  resetState(s.config, selection, `destroy:consumer:${selection}`);
  expect(Object.keys(s.store.read()!.bindings)).toHaveLength(selection === 'bindings' ? 0 : 1);
  expect(Object.keys(s.store.read()!.handovers)).toHaveLength(selection === 'handovers' ? 0 : 1);
  expect(s.store.read()?.stop?.active).toBe(true);
});
