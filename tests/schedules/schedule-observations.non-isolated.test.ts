import * as processes from '../../src/platform/process-instance.js';
import { expect, it, vi, onTestFinished } from 'vitest';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { bindScheduleObservation, pendingScheduleObligation, recordRunnerObservation, scheduleStatus } from '../../src/schedules/schedule-observations.js';
import { persistedLimits, type ScheduleObservation } from '../../src/config/state/state-schema.js';
import { InvalidCoreRecord, preserveRecoveryEvidence, readCoreRecord } from '../../src/config/state/core-record.js';
import { writeFileSync } from 'node:fs';
import { notificationsSchema } from '../../src/config/notification-config.js';

const at = '2026-11-17T17:00:00Z', now = Date.parse(at);
function scenario(backend: 't3' | 'i247' = 't3') {
  const s = scheduleInstallation();
  s.config.scheduling = schedulingSchema.parse({ command: ['t3'], schedules: {
    wake: { backend, owner: 'coordinator', audience: ['supervisor'], timing: { kind: 'interval', intervalSeconds: 60 },
      contents: backend === 't3' ? { kind: 'prompt', prompt: 'Read actual current status.' }
        : { kind: 'sensors', sensors: ['capacity'], condition: 'changed' } },
  } });
  for (const role of ['coordinator', 'supervisor']) registerBinding(s.config, role, `${role}-thread`, 'Controlled actual thread receipt');
  const receipt: ScheduleObservation = { installationId: s.store.read()!.installation.id, scheduleId: 'wake', backend,
    processInstance: 'controlled-instance', schedulerId: backend === 't3' ? 'actual-host-task' : '112233', source: 'Controlled backend readback', observedAt: at,
    availability: 'observed', enabled: true, nextRunAt: '2026-11-17T17:01:00Z', ownerSession: 'coordinator-thread',
    recipients: { supervisor: 'supervisor-thread' }, acceptedRevision: desiredRevision(s.config),
    timing: s.config.scheduling.schedules.wake.timing, contents: s.config.scheduling.schedules.wake.contents };
  const bind = (value: unknown = receipt) => bindScheduleObservation(s.config, { role: 'coordinator', sessionId: 'coordinator-thread' }, value, now);
  return { ...s, receipt, bind };
}

function builtinScenario() {
  const s = scenario('i247'), settings = s.config.scheduling!.schedules.wake;
  if (settings.backend !== 'i247') throw new Error('Expected a built-in schedule');
  return { ...s, settings };
}

it('records only actual receipts, preserves obligations and exposes desired/accepted drift without effects', () => {
  const s = scenario();
  expect(scheduleStatus(s.config, now).schedules[0].status).toBe('missing');
  s.store.update((state, save) => { state!.pending = [{ id: 'return', source: 'OWNER', obligation: 'Return existing loan' }]; save(state!); });
  const before = s.store.read()!;
  expect(s.bind().changed).toBe(true);
  expect(s.bind().changed).toBe(false);
  expect(scheduleStatus(s.config, now)).toMatchObject({ healthy: true, schedules: [{ status: 'active' }] });
  expect(s.store.read()).toMatchObject({ pending: before.pending, bindings: before.bindings, stop: before.stop, configuration: before.configuration });
  s.config.scheduling!.schedules.wake.timing = { kind: 'interval', intervalSeconds: 120 };
  expect(scheduleStatus(s.config, now).schedules[0].status).toBe('pending');
  registerBinding(s.config, 'supervisor', 'replacement-thread', 'Actual replacement observed');
  expect(scheduleStatus(s.config, now).schedules[0].status).toBe('obsolete-recipient');
  s.bind({ ...s.receipt, schedulerId: 'another-actual-task' });
  expect(scheduleStatus(s.config, now).schedules[0].status).toBe('duplicate');
});

it('refuses foreign, stale and unauthorized observations without overwriting current evidence', () => {
  const s = scenario();
  s.bind();
  const before = s.store.read();
  expect(() => s.bind({ ...s.receipt, installationId: '00000000-0000-4000-8000-000000000000' })).toThrow('Foreign installation');
  expect(() => s.bind({ ...s.receipt, observedAt: '2026-11-17T16:59:00Z' })).toThrow('Older scheduler');
  expect(() => s.bind({ ...s.receipt, observedAt: '2026-11-17T17:01:00Z' })).toThrow('Future scheduler');
  expect(() => bindScheduleObservation(s.config, { role: 'coordinator', sessionId: 'other-thread' }, s.receipt, now)).toThrow('current caller');
  expect(() => bindScheduleObservation(s.config, { role: 'implementer', sessionId: 'worker-thread' }, s.receipt, now)).toThrow('Forbidden');
  expect(() => s.bind({ ...s.receipt, scheduleId: 'unconfigured' })).toThrow('configured schedule');
  s.config.roles.supervisor.permissions = ['config.operational'];
  expect(() => bindScheduleObservation(s.config, { role: 'supervisor', sessionId: 'supervisor-thread' }, s.receipt, now)).toThrow('Only the declared schedule owner');
  expect(s.store.read()).toEqual(before);
});

it('verifies process identity at explicit bind and uses the lock for running claims', () => {
  const s = scenario('i247');
  expect(() => s.bind({ ...s.receipt, schedulerId: '9007199254740992' })).toThrow('actual positive process PID');
  const probe = vi.spyOn(processes, 'processInstance').mockReturnValue({ state: 'running', identity: 'controlled-instance' }); onTestFinished(() => probe.mockRestore());
  expect(() => s.bind({ ...s.receipt, processInstance: undefined })).toThrow('actual process instance');
  s.bind();
  expect(probe).toHaveBeenCalledWith(112233);
  expect(scheduleStatus(s.config, now)).toMatchObject({ healthy: false, loop: { state: 'missing' } });
  probe.mockClear();
  const original = s.store.read();
  probe.mockReturnValue({ state: 'running', identity: 'foreign-reused-pid' });
  expect(scheduleStatus(s.config, now).schedules[0].status).toBe('unknown');
  expect(probe).not.toHaveBeenCalled();
  expect(() => s.bind()).toThrow('foreign');
  probe.mockReturnValue({ state: 'dead' });
  expect(scheduleStatus(s.config, now).schedules[0].status).toBe('unknown');
  expect(() => s.bind()).toThrow('process is absent');
  expect(s.store.read()).toEqual(original);
  expect(s.bind({ ...s.receipt, processInstance: undefined, availability: 'unavailable', enabled: null }).changed).toBe(true);
});

it('refuses scheduler binding and STOP authority for an uninitialized installation', () => {
  const s = scenario();
  s.store.update((state, save) => { state!.lifecycle = 'uninitialized'; save(state!); });
  const before = s.store.read();
  expect(() => s.bind()).toThrow('Initialize or restore');
  expect(pendingScheduleObligation(s.config, before, 'wake', now)).toBeUndefined();
  expect(pendingScheduleObligation(s.config, undefined, 'wake', now)).toBeUndefined();
  expect(s.store.read()).toEqual(before);
});

it('requires an actual current process for an explicitly pending one-shot under STOP', () => {
  const s = scenario('i247');
  const unavailable = vi.spyOn(processes, 'processInstance').mockReturnValue({ state: 'unknown' });
  try { expect(pendingScheduleObligation(s.config, s.store.read(), 'wake', now)).toBeUndefined(); }
  finally { unavailable.mockRestore(); }
});

it('recycles the oldest disposable receipt at capacity and keeps the latest actual attempt', () => {
  const s = builtinScenario(), { settings } = s;
  const old = { ...s.receipt, source: 'Actual foreground i247 schedule pass release', enabled: false, nextRunAt: null,
    observedAt: '2026-11-17T16:00:00Z', lastAttempt: { result: 'failed' as const, at: '2026-11-17T16:00:00Z' } };
  const newer = { ...old, schedulerId: String(process.pid), processInstance: 'previous-owner', observedAt: at, lastAttempt: { result: 'success' as const, at } };
  s.store.update((state, save) => {
    state!.schedules = Object.fromEntries(Array.from({ length: persistedLimits.scheduleReceiptLimit }, (_, index) =>
      [`protected-${index}`, { ...old, schedulerId: String(500000000 + index), obligationId: `loan-${index}` }]));
    save(state!);
  });
  const record = () => recordRunnerObservation(s.config, 'wake', settings, { now, enabled: true, nextRunAt: s.receipt.nextRunAt });
  expect(record).toThrow('Schedule receipt bound exceeded');
  s.store.update((state, save) => {
    Object.assign(state!.schedules!, { 'protected-0': old, 'protected-1': newer });
    save(state!);
  });
  record();
  const after = s.store.read()!.schedules!;
  expect(after['protected-0']).toBeUndefined();
  expect(after['protected-2'].obligationId).toBe('loan-2');
  expect(Object.values(after).find(receipt => receipt.enabled)?.lastAttempt).toEqual(newer.lastAttempt);
});

it('reports absent schedule declarations without creating scheduler receipts or backend work', () => {
  const s = scheduleInstallation(), before = s.store.read();
  delete s.config.scheduling;
  expect(scheduleStatus(s.config, now)).toMatchObject({ available: true, schedules: [] });
  expect(s.store.read()).toEqual(before);
});

it('retains valid scheduler evidence when another core section is corrupt without claiming restored consumption', () => {
  const s = scenario(); s.bind();
  const original = s.store.read()!, target = structuredClone(original), path = s.store.directory + '/state.json';
  delete target.schedules;
  writeFileSync(path, JSON.stringify({ ...original, configuration: false }));
  let failure: unknown;
  try { readCoreRecord(path, s.config.state.maxAreaBytes); } catch (error) { failure = error; }
  expect(failure).toBeInstanceOf(InvalidCoreRecord);
  preserveRecoveryEvidence(target, (failure as InvalidCoreRecord).evidence);
  expect(target.schedules).toEqual(original.schedules);
  expect(target.pending).toEqual(original.pending);
  expect(scheduleStatus(s.config, now).healthy).toBe(false);
});

it('records unresolved owner/recipient facts as unknown while preserving the existing owner notification route', () => {
  const s = builtinScenario(), { settings } = s;
  settings.audience = ['owner', 'supervisor'];
  s.config.notifications = notificationsSchema.parse({ channels: { owner: { driver: 'telegram', tokenEnv: 'TOKEN_REF', chatIdEnv: 'CHAT_REF', events: ['schedule-digest'] } } });
  s.store.update((state, save) => { state!.bindings.coordinator.status = 'stale'; state!.bindings.supervisor.status = 'stale'; save(state!); });
  recordRunnerObservation(s.config, 'wake', settings, { now, enabled: true, nextRunAt: null });
  expect(Object.values(s.store.read()!.schedules!)[0]).toMatchObject({ ownerSession: null, recipients: { owner: 'owner' } });
  expect(scheduleStatus(s.config, now).healthy).toBe(false);
  const before = s.store.read();
  const probe = vi.spyOn(processes, 'processInstance').mockReturnValue({ state: 'unknown' });
  try {
    expect(() => recordRunnerObservation(s.config, 'wake', settings, { now, enabled: true, nextRunAt: null })).toThrow('instance unavailable');
    expect(s.store.read()).toEqual(before);
  } finally { probe.mockRestore(); }
});
