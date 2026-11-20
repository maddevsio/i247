import { z } from 'zod';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
import * as instances from '../../src/platform/process-instance.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { recordRunnerObservation } from '../../src/schedules/schedule-observations.js';
import { scheduleInstallation, schedulePair } from '../fixtures/schedule-fixture.js';
import { acquireLock } from '../../src/platform/node-lock.js';

const ownerFile = z.looseObject({ instance: z.string(), pid: z.int() });

afterEach(() => vi.restoreAllMocks());

it('reuses a verified installation/backend survivor without another lease or state changes', () => {
  const s = scheduleInstallation();
  const owner = schedulerOwnership(s.config, true);
  if (owner.kind !== 'owned') throw new Error('Expected first owner');
  const path = join(s.config.root, '.state/schedule.lock/owner.json');
  const before = readFileSync(path, 'utf8'), core = s.store.read();
  expect(schedulerOwnership(s.config, true)).toEqual({ kind: 'reused', pid: process.pid,
    instance: ownerFile.parse(JSON.parse(before)).instance, installation: core!.installation.id, backend: 'i247' });
  expect(() => schedulerOwnership(s.config)).toThrow('already active');
  expect(readFileSync(path, 'utf8')).toBe(before);
  expect(s.store.read()).toEqual(core);
  owner.release();
  expect(existsSync(join(s.config.root, '.state/schedule.lock'))).toBe(false);
});

it('recovers a conclusively dead owner while retaining STOP, bindings, obligations and dedupe memory', () => {
  const s = scheduleInstallation([{ id: 'return', source: 'OWNER', obligation: 'Return loan' }]);
  schedulerOwnership(s.config, true);
  const path = join(s.config.root, '.state/schedule.lock/owner.json');
  const owner = ownerFile.parse(JSON.parse(readFileSync(path, 'utf8'))); owner.pid = 112233;
  writeFileSync(path, JSON.stringify(owner));
  const memory = scheduleStore(s.config.root);
  memory.save({ digest: { at: 20, data: 'already delivered', active: true, failed: false } });
  s.store.update((state, save) => {
    state!.stop = { active: true, source: 'OWNER STOP' };
    state!.schedules = { old: { installationId: state!.installation.id, scheduleId: 'digest', backend: 'i247', schedulerId: '112233',
      processInstance: owner.instance, observedAt: '2026-11-17T00:00:00Z', source: 'Previous actual pass', availability: 'observed', enabled: true,
      nextRunAt: '2026-11-17T00:01:00Z', ownerSession: 'coordinator-thread', recipients: { supervisor: 'supervisor-thread' },
      acceptedRevision: 'previous-revision', timing: null, contents: null, lastAttempt: { at: '2026-11-17T00:00:00Z', result: 'success' },
      completedAt: '2026-11-17T00:00:00Z', obligationId: 'return' } };
    state!.schedules.foreign = { ...state!.schedules.old, backend: 't3', schedulerId: 'actual-t3-task' };
    state!.guards['schedule-loop'] = { pid: 112233, source: 'Previous actual loop', observedAt: new Date().toISOString() };
    save(state!);
  });
  const before = s.store.read();
  const actual = instances.processInstance;
  vi.spyOn(instances, 'processInstance').mockImplementation(pid => pid === 112233 ? { state: 'dead' } : actual(pid));
  expect(() => schedulerOwnership(s.config, true, true)).toThrow('dry-run cannot retire');
  expect(s.store.read()).toEqual(before);
  const recovered = schedulerOwnership(s.config, true);
  expect(recovered.kind).toBe('owned');
  expect(s.store.read()).toMatchObject({ stop: before!.stop, bindings: before!.bindings, pending: before!.pending });
  expect(s.store.read()!.guards['schedule-loop']).toBeUndefined();
  const observedAt: unknown = expect.any(String);
  expect(s.store.read()!.schedules).toEqual({ old: { ...before!.schedules!.old, enabled: false, nextRunAt: null,
    observedAt, source: 'Verified previous scheduler instance gone during recovery' }, foreign: before!.schedules!.foreign });
  expect(memory.read()).toEqual({ digest: { at: 20, data: 'already delivered', active: true, failed: false } });
  if (recovered.kind === 'owned') recovered.release();
});

it('does not signal a reused PID and refuses foreign or ambiguous ownership', () => {
  const s = scheduleInstallation(); schedulerOwnership(s.config);
  const path = join(s.config.root, '.state/schedule.lock/owner.json');
  const owner = ownerFile.parse(JSON.parse(readFileSync(path, 'utf8'))); owner.pid = 112233;
  writeFileSync(path, JSON.stringify(owner));
  const signal = vi.spyOn(process, 'kill');
  const actual = instances.processInstance;
  const probe = vi.spyOn(instances, 'processInstance').mockImplementation(pid => pid === 112233 ? { state: 'running', identity: 'different-instance' } : actual(pid));
  const recovered = schedulerOwnership(s.config); recovered.release();
  expect(signal).not.toHaveBeenCalled();
  schedulerOwnership(s.config);
  const current = ownerFile.parse(JSON.parse(readFileSync(path, 'utf8')));
  writeFileSync(path, JSON.stringify({ ...current, installation: 'foreign' }));
  expect(() => schedulerOwnership(s.config, true)).toThrow('foreign installation/backend');
  writeFileSync(path, JSON.stringify({ ...current, pid: 112233 }));
  probe.mockImplementation(pid => pid === 112233 ? { state: 'unknown' } : actual(pid));
  expect(() => schedulerOwnership(s.config, true)).toThrow('liveness unavailable');
  writeFileSync(path, 'corrupt');
  expect(() => schedulerOwnership(s.config, true)).toThrow('unreadable scheduler owner');
});

it('serializes recovery admission and preserves a successor owner on an obsolete release', () => {
  const s = scheduleInstallation(), owner = schedulerOwnership(s.config);
  const release = acquireLock(join(s.config.root, '.state/schedule.recovery.lock'))!;
  expect(() => schedulerOwnership(s.config, true)).toThrow('admission busy'); release();
  const path = join(s.config.root, '.state/schedule.lock/owner.json');
  const current = ownerFile.parse(JSON.parse(readFileSync(path, 'utf8')));
  writeFileSync(path, JSON.stringify({ ...current, token: '00000000-0000-4000-8000-000000000000' }));
  expect(() => owner.register()).toThrow('ownership changed');
  owner.release();
  expect(existsSync(path)).toBe(true);
});

it('refuses takeover before retiring a live instance sharing the old owner PID, and preserves foreign receipts', () => {
  const s = scheduleInstallation(), first = schedulerOwnership(s.config, true);
  if (first.kind !== 'owned') throw new Error('Expected original owner');
  const path = s.config.root + '/.state/schedule.lock/owner.json';
  const original = ownerFile.parse(JSON.parse(readFileSync(path, 'utf8')));
  const declaration = schedulePair('coordinator', ['supervisor'], 'changed').digest;
  if (declaration.backend !== 'i247') throw new Error('Expected sensor schedule');
  recordRunnerObservation(s.config, 'digest', declaration, { now: Date.now(), enabled: true, nextRunAt: null });
  const liveKey = Object.keys(s.store.read()!.schedules!)[0];
  writeFileSync(path, JSON.stringify({ ...original, instance: 'prior-instance' }));
  s.store.update((state, save) => {
    const live = state!.schedules![liveKey];
    state!.schedules!.old = { ...live, processInstance: 'prior-instance' };
    state!.schedules!.foreign = { ...live, installationId: '00000000-0000-4000-8000-000000000000' };
    state!.guards['schedule-loop'] = { pid: process.pid, processInstance: 'prior-instance', source: 'Actual previous loop', observedAt: new Date().toISOString() };
    save(state!);
  });
  const before = s.store.read(), metadata = readFileSync(path, 'utf8'), signal = vi.spyOn(process, 'kill');
  expect(() => schedulerOwnership(s.config, true)).toThrow('verified live receipt');
  expect(s.store.read()).toEqual(before);
  expect(readFileSync(path, 'utf8')).toBe(metadata);
  s.store.update((state, save) => { delete state!.schedules![liveKey]; save(state!); });
  const replacement = schedulerOwnership(s.config);
  expect(s.store.read()!.schedules!.old.enabled).toBe(false);
  expect(s.store.read()!.schedules!.foreign).toEqual(before!.schedules!.foreign);
  first.release();
  replacement.release();
  expect(signal).not.toHaveBeenCalled();
});

it('releases only the exact guard records registered by its lease', () => {
  const s = scheduleInstallation(), owner = schedulerOwnership(s.config);
  owner.register();
  const foreign = { ...s.store.read()!.guards[`process:${process.pid}`], source: 'Unrelated live writer' };
  s.store.update((state, save) => { state!.guards[`process:${process.pid}`] = foreign; save(state!); });
  owner.release();
  expect(s.store.read()!.guards).toEqual({ [`process:${process.pid}`]: foreign });
});

it('keeps unbound or live prior scheduler guards and retires only a proved prior instance', () => {
  const s = scheduleInstallation(), actual = instances.processInstance;
  const guard = { pid: 112233, source: 'Actual schedule loop startup', observedAt: new Date().toISOString() };
  s.store.update((state, save) => { state!.guards['schedule-loop'] = guard; save(state!); });
  const probe = vi.spyOn(instances, 'processInstance').mockImplementation(pid => pid === 112233 ? { state: 'running', identity: 'foreign-instance' } : actual(pid));
  expect(() => schedulerOwnership(s.config)).toThrow('prior scheduler guard active or instance/liveness unknown');
  expect(s.store.read()!.guards['schedule-loop']).toEqual(guard);
  s.store.update((state, save) => {
    state!.guards['schedule-loop'].processInstance = 'old-instance';
    state!.guards['process:112233'] = { ...guard, processInstance: 'old-instance', source: 'Actual foreground schedule writer' };
    state!.guards.unrelated = { ...guard, source: 'Unrelated live writer' }; save(state!);
  });
  const before = s.store.read();
  probe.mockImplementation(pid => pid === 112233 ? { state: 'unknown' } : actual(pid));
  expect(() => schedulerOwnership(s.config)).toThrow('prior scheduler guard');
  probe.mockImplementation(pid => pid === 112233 ? { state: 'running', identity: 'old-instance' } : actual(pid));
  expect(() => schedulerOwnership(s.config)).toThrow('prior scheduler guard');
  expect(s.store.read()).toEqual(before);
  probe.mockImplementation(pid => [112233, 112234].includes(pid) ? { state: 'running', identity: 'foreign-instance' } : actual(pid));
  const owner = schedulerOwnership(s.config);
  s.store.update((state, save) => {
    state!.guards['process:112233'] = { ...guard, source: 'Unrelated live writer' };
    state!.guards['process:112234'] = { ...guard, pid: 112234, processInstance: 'old-instance', source: 'Actual foreground schedule writer' }; save(state!);
  });
  owner.register(); owner.release();
  expect(s.store.read()!.guards).toEqual({ unrelated: before!.guards.unrelated, 'process:112233': { ...guard, source: 'Unrelated live writer' } });
});

it('retains its owner receipt when registered guard inventory disappears', () => {
  const s = scheduleInstallation(), owner = schedulerOwnership(s.config);
  owner.register();
  const path = s.store.directory + '/state.json', snapshot = readFileSync(path, 'utf8');
  unlinkSync(path);
  expect(() => owner.release()).toThrow('registered guard inventory disappeared');
  expect(existsSync(s.config.root + '/.state/schedule.lock/owner.json')).toBe(true);
  writeFileSync(path, snapshot);
  owner.release();
  expect(s.store.read()!.guards).toEqual({});
});
