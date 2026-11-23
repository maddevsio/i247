import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { afterEach, expect, it, vi } from 'vitest';
import { schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
import { recordRunnerObservation } from '../../src/schedules/schedule-observations.js';
import * as processes from '../../src/platform/process-instance.js';
import { scheduleInstallation, schedulePair } from '../fixtures/schedule-fixture.js';

afterEach(() => vi.restoreAllMocks());

function historicalReceipt() {
  const s = scheduleInstallation([{ id: 'loan', source: 'OWNER', obligation: 'Return loan' }]);
  const declaration = schedulePair('coordinator', ['supervisor'], 'changed').digest;
  if (declaration.backend !== 'i247') throw new Error('Expected i247 declaration');
  recordRunnerObservation(s.config, 'digest', declaration, { now: Date.now(), enabled: true, nextRunAt: null,
    lastAttempt: { at: new Date().toISOString(), result: 'success' } });
  const key = Object.keys(s.store.read()!.schedules!)[0];
  s.store.update((state, save) => {
    state!.stop = { active: true, source: 'OWNER STOP' };
    const receipt = state!.schedules![key]; receipt.schedulerId = '112233'; receipt.processInstance = 'old-instance';
    state!.schedules!.foreign = { ...receipt, installationId: '00000000-0000-4000-8000-000000000000' };
    save(state!);
  });
  return { ...s, key };
}

it('retires dead receipts even after a clean exit removed the lock, preserving execution history and STOP', () => {
  const s = historicalReceipt(), before = s.store.read()!;
  const actual = processes.processInstance;
  vi.spyOn(processes, 'processInstance').mockImplementation(pid => pid === 112233 ? { state: 'dead' } : actual(pid));
  const owner = schedulerOwnership(s.config); owner.release();
  const after = s.store.read()!;
  expect(after).toMatchObject({ stop: before.stop, pending: before.pending, bindings: before.bindings });
  expect(after.schedules![s.key]).toEqual({ ...before.schedules![s.key], enabled: false, nextRunAt: null,
    source: 'Verified historical scheduler instance gone during recovery', observedAt: asymmetric.any(String) });
  expect(after.schedules!.foreign).toEqual(before.schedules!.foreign);
  expect(after.guards['schedule-loop']).toBeUndefined();
});

it('preserves ambiguous or unowned survivors, but reconciles a proved reused PID without signalling it', () => {
  const s = historicalReceipt(), before = s.store.read();
  const actual = processes.processInstance;
  const probe = vi.spyOn(processes, 'processInstance').mockImplementation(pid => pid === 112233 ? { state: 'unknown' } : actual(pid));
  expect(() => schedulerOwnership(s.config)).toThrow('historical scheduler liveness unavailable');
  probe.mockImplementation(pid => pid === 112233 ? { state: 'running', identity: 'old-instance' } : actual(pid));
  expect(() => schedulerOwnership(s.config, true)).toThrow('survivor has no matching lock');
  expect(s.store.read()).toEqual(before);
  s.store.update((state, save) => { delete state!.schedules![s.key].processInstance; save(state!); });
  expect(() => schedulerOwnership(s.config)).toThrow('no process-instance evidence');
  s.store.update((state, save) => { state!.schedules![s.key].processInstance = 'old-instance'; save(state!); });
  probe.mockImplementation(pid => pid === 112233 ? { state: 'running', identity: 'foreign-instance' } : actual(pid));
  const signal = vi.spyOn(process, 'kill');
  const recovered = schedulerOwnership(s.config); recovered.release();
  expect(signal).not.toHaveBeenCalled();
  expect(s.store.read()!.schedules![s.key].enabled).toBe(false);
});

it('retires only the standalone pass receipts matched to its own lease before unlocking', () => {
  const s = scheduleInstallation(), owner = schedulerOwnership(s.config);
  owner.register();
  const declaration = schedulePair('coordinator', ['supervisor'], 'changed').digest;
  if (declaration.backend !== 'i247') throw new Error('Expected an interval sensor schedule');
  const now = Date.now();
  recordRunnerObservation(s.config, 'digest', declaration, { now, enabled: true,
    nextRunAt: new Date(now + 60000).toISOString(), lastAttempt: { at: new Date(now).toISOString(), result: 'success' } });
  const key = Object.keys(s.store.read()!.schedules!)[0];
  s.store.update((state, save) => {
    const receipt = state!.schedules![key];
    state!.schedules!.foreign = { ...receipt, installationId: '00000000-0000-4000-8000-000000000000' };
    state!.schedules!.historical = { ...receipt, source: 'Previous host observation' };
    save(state!);
  });
  const before = s.store.read()!.schedules!;
  owner.release();
  const after = s.store.read()!;
  expect(after.schedules).toEqual({ ...before, [key]: { ...before[key], enabled: false, nextRunAt: null,
    observedAt: asymmetric.any(String), source: 'Actual foreground i247 schedule pass release' } });
  expect(after.guards).toEqual({});
});
