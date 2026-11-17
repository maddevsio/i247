import { expect, it, vi, onTestFinished } from 'vitest';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { bindScheduleObservation, pendingScheduleObligation, recordRunnerObservation, scheduleStatus } from '../../src/schedules/schedule-observations.js';
import type { ScheduleObservation } from '../../src/config/state/state-schema.js';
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
    schedulerId: backend === 't3' ? 'actual-host-task' : '112233', source: 'Controlled backend readback', observedAt: at,
    availability: 'observed', enabled: true, nextRunAt: '2026-11-17T17:01:00Z', ownerSession: 'coordinator-thread',
    recipients: { supervisor: 'supervisor-thread' }, acceptedRevision: desiredRevision(s.config),
    timing: s.config.scheduling.schedules.wake.timing, contents: s.config.scheduling.schedules.wake.contents };
  const bind = (value: unknown = receipt) => bindScheduleObservation(s.config, { role: 'coordinator', sessionId: 'coordinator-thread' }, value, now);
  return { ...s, receipt, bind };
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
  expect(() => bindScheduleObservation(s.config, { role: 'supervisor', sessionId: 'supervisor-thread' }, s.receipt, now)).toThrow('Only the schedule owner');
  expect(s.store.read()).toEqual(before);
});

it('uses a PID probe to invalidate running claims, never to refresh consumed revision or observation time', () => {
  const s = scenario('i247');
  expect(() => s.bind({ ...s.receipt, schedulerId: '9007199254740992' })).toThrow('actual positive process PID');
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true); onTestFinished(() => kill.mockRestore());
  s.bind();
  expect(kill).toHaveBeenCalledWith(112233, 0);
  expect(scheduleStatus(s.config, now).healthy).toBe(true);
  expect(scheduleStatus(s.config, now + 901000).schedules[0].status).toBe('stale');
  const original = s.store.read();
  kill.mockImplementation(() => { throw new Error('Controlled absent PID'); });
  expect(scheduleStatus(s.config, now).schedules[0].status).toBe('unavailable');
  expect(() => s.bind()).toThrow('process is absent');
  expect(s.store.read()).toEqual(original);
  expect(s.bind({ ...s.receipt, availability: 'unavailable', enabled: null }).changed).toBe(true);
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
  const s = scenario('i247'), settings = s.config.scheduling!.schedules.wake;
  if (settings.backend !== 'i247') throw new Error('Expected sensor declaration');
  settings.audience = ['owner', 'supervisor'];
  s.config.notifications = notificationsSchema.parse({ channels: { owner: { driver: 'telegram', tokenEnv: 'TOKEN_REF', chatIdEnv: 'CHAT_REF', events: ['schedule-digest'] } } });
  s.store.update((state, save) => { state!.bindings.coordinator.status = 'stale'; state!.bindings.supervisor.status = 'stale'; save(state!); });
  recordRunnerObservation(s.config, 'wake', settings, { now, enabled: true, nextRunAt: null });
  expect(Object.values(s.store.read()!.schedules!)[0]).toMatchObject({ ownerSession: null, recipients: { owner: 'owner' } });
  expect(scheduleStatus(s.config, now).healthy).toBe(false);
});


it('retires only a verified absent registered process without losing history or external obligations', () => {
  const s = scenario('i247');
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true); onTestFinished(() => kill.mockRestore());
  const old = { ...s.receipt, availability: 'unavailable' as const, enabled: null, obligationId: 'loan' };
  s.bind(old); s.bind({ ...s.receipt, schedulerId: '223344' });
  s.store.update((state, save) => { state!.pending.push({ id: 'loan', source: 'Observed loan', obligation: 'Return capacity' }); save(state!); });
  kill.mockImplementation(pid => {
    if (pid === 112233) throw Object.assign(new Error('Observed absent old process'), { code: 'ESRCH' });
    return true;
  });
  expect(scheduleStatus(s.config, now).schedules[0].status).toBe('unknown');
  const before = s.store.read()!, retired = { ...old, observedAt: new Date(now + 1000).toISOString(),
    source: 'Controlled shutdown readback; process absent ESRCH', availability: 'observed' as const, enabled: false, nextRunAt: null };
  const bind = () => bindScheduleObservation(s.config, { role: 'supervisor', sessionId: 'supervisor-thread' }, retired, now + 1000);
  expect(bind().changed).toBe(true);
  const after = s.store.read()!;
  expect(after).toEqual({ ...before, schedules: { ...before.schedules, [JSON.stringify(['i247', 'wake', '112233'])]: retired } });
  expect(bind().changed).toBe(false);
  expect(s.store.read()).toEqual(after);
  expect(scheduleStatus(s.config, now + 1000)).toMatchObject({ healthy: true, schedules: [{ status: 'active' }] });
});

it('refuses supervisory creation, mutation and uncertain retirement without weakening caller or clock checks', () => {
  const s = scenario('i247'), old = { ...s.receipt, availability: 'unavailable' as const, enabled: null };
  s.bind(old);
  const retired = { ...old, availability: 'observed' as const, enabled: false, nextRunAt: null }, actor = { role: 'supervisor', sessionId: 'supervisor-thread' };
  const bind = (value: unknown = retired) => bindScheduleObservation(s.config, actor, value, now);
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('Absent'), { code: 'ESRCH' }); });
  onTestFinished(() => kill.mockRestore());
  const before = s.store.read();
  expect(() => bind({ ...retired, schedulerId: '445566' })).toThrow('existing i247 receipt');
  expect(() => bind({ ...retired, contents: { kind: 'sensors', sensors: ['flow'], condition: 'changed' },
    ownerSession: 'replacement', recipients: {}, acceptedRevision: 'new', obligationId: 'resolved', completedAt: at })).toThrow('unchanged identity');
  expect(() => bind({ ...retired, availability: 'unavailable' })).toThrow('disabled observed');
  expect(() => bind({ ...retired, nextRunAt: at })).toThrow('disabled observed');
  expect(() => bind({ ...retired, installationId: '00000000-0000-4000-8000-000000000000' })).toThrow('Foreign installation');
  expect(() => bind({ ...retired, observedAt: '2026-11-17T16:59:00Z' })).toThrow('Older scheduler');
  expect(() => bind({ ...retired, observedAt: '2026-11-17T17:01:00Z' })).toThrow('Future scheduler');
  expect(() => bindScheduleObservation(s.config, { ...actor, sessionId: 'unobserved' }, retired, now)).toThrow('current caller');
  kill.mockReturnValue(true);
  expect(bind).toThrow('verified absent process');
  expect(() => bind({ ...retired, enabled: true })).toThrow('disabled observed');
  for (const error of [Object.assign(new Error('Permission denied'), { code: 'EPERM' }), new Error('Unknown process observation')]) {
    kill.mockImplementation(() => { throw error; }); expect(bind).toThrow('verified absent process');
  }
  const t3 = scenario(); t3.bind();
  expect(() => bindScheduleObservation(t3.config, actor, { ...t3.receipt, enabled: false, nextRunAt: null }, now)).toThrow('existing i247 receipt');
  expect(s.store.read()).toEqual(before);
});
