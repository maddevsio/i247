import { expect, it, vi, onTestFinished } from 'vitest';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { bindScheduleObservation, scheduleStatus } from '../../src/schedules/schedule-observations.js';
import type { ScheduleObservation } from '../../src/config/state/state-schema.js';

const at = '2026-11-17T17:00:00Z', now = Date.parse(at);
function scenario(backend: 't3' | 'i247' = 't3') {
  const s = initializedInstallation();
  s.config.scheduling = schedulingSchema.parse({ command: ['t3'], schedules: {
    wake: { backend, owner: 'coordinator', audience: ['supervisor'], timing: { kind: 'interval', intervalSeconds: 60 },
      contents: backend === 't3' ? { kind: 'prompt', prompt: 'Read actual current status.' }
        : { kind: 'sensors', sensors: ['capacity'], condition: 'changed' } },
  } });
  for (const role of ['coordinator', 'supervisor']) registerBinding(s.config, role, `${role}-thread`, 'Controlled actual thread receipt');
  s.store.update((state, save) => { state!.recovery.hold = false; save(state!); });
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
  expect(s.store.read()).toEqual(before);
});

it('uses a PID probe to invalidate running claims, never to refresh consumed revision or observation time', () => {
  const s = scenario('i247');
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
