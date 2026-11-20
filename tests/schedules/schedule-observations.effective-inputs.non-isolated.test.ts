import { expect, it, vi, onTestFinished } from 'vitest';
import { notificationsSchema } from '../../src/config/notification-config.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import * as processes from '../../src/platform/process-instance.js';
import { recordRunnerObservation, scheduleStatus } from '../../src/schedules/schedule-observations.js';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';

const now = Date.parse('2026-11-17T17:00:00Z');

function installation() {
  const s = scheduleInstallation();
  s.config.sensors = { capacity: sensorConfigSchema.parse({ timeoutMs: 1000 }) };
  s.config.notifications = notificationsSchema.parse({ channels: { operator: {
    driver: 'telegram', tokenEnv: 'TEST_TELEGRAM_TOKEN', chatIdEnv: 'TEST_TELEGRAM_CHAT', events: ['schedule-digest'],
  } } });
  const common = { backend: 'i247', owner: 'coordinator' };
  s.config.scheduling = schedulingSchema.parse({ command: ['t3'], schedules: Object.fromEntries([
    ['schedule-health', 'supervisor', 'schedule-health', 900], ['flow', 'coordinator', 'flow', 300],
    ['quotas', 'supervisor', 'capacity', 900], ['owner-digest', 'owner', 'board', 900],
  ].map(([id, role, sensor, intervalSeconds]) => [id, { ...common, audience: [role],
    timing: { kind: 'interval', intervalSeconds }, contents: { kind: 'sensors', sensors: [sensor], condition: 'changed' },
  }])) });
  for (const role of ['coordinator', 'supervisor']) registerBinding(s.config, role, `${role}-thread`, 'Observed test binding');
  const { schedules } = s.config.scheduling;
  function confirm(id: string, at: number) {
    const schedule = schedules[id];
    if (schedule.backend !== 'i247' || schedule.timing.kind !== 'interval') throw new Error('Expected i247 interval schedule');
    const nextRunAt = schedule.enabled ? new Date(at + schedule.timing.intervalSeconds * 1000).toISOString() : null;
    recordRunnerObservation(s.config, id, schedule, { now: at, enabled: schedule.enabled, nextRunAt });
  }
  for (const id of Object.keys(schedules)) confirm(id, now);
  const report = (at = now) => scheduleStatus(s.config, at);
  return { ...s, schedules, confirm, report };
}

function statuses(report: ReturnType<typeof scheduleStatus>) {
  return Object.fromEntries(report.schedules.map(row => [row.id, row.status]));
}

const active = { 'schedule-health': 'active', flow: 'active', quotas: 'active', 'owner-digest': 'active' };

it('keeps all four fresh confirmations through a supervisor-only profile edit', () => {
  const s = installation();
  const before = s.store.read();
  const initial = s.report();
  expect(statuses(initial)).toEqual(active);
  s.config.roles.supervisor.profile = 'default';
  const edited = s.report(now + 1000);
  expect(edited.desiredRevision).not.toBe(initial.desiredRevision);
  expect(statuses(edited)).toEqual(active);
  expect(edited.schedules).toEqual(initial.schedules);
  expect(s.store.read()).toEqual(before);
});

it('keeps only the changed audience or cadence pending until its scheduler confirms it', () => {
  const s = installation();
  const before = s.store.read();
  s.schedules.quotas.audience = ['coordinator'];
  expect(statuses(s.report())).toEqual({ ...active, quotas: 'pending' });
  s.schedules.flow.timing = { kind: 'interval', intervalSeconds: 600 };
  expect(statuses(s.report())).toEqual({ ...active, quotas: 'pending', flow: 'pending' });
  expect(s.store.read()).toEqual(before);
  s.confirm('quotas', now + 1000);
  const confirmedQuota = s.report(now + 1000);
  expect(statuses(confirmedQuota)).toEqual({ ...active, flow: 'pending' });
  expect(confirmedQuota.schedules.find(row => row.id === 'quotas')?.observations).toMatchObject([
    { observedAt: '2026-11-17T17:00:01.000Z', recipients: { coordinator: 'coordinator-thread' } },
  ]);
  s.confirm('flow', now + 2000);
  expect(statuses(s.report(now + 2000))).toEqual(active);
});

it('requires observation of changed delivery settings and enabled intent', () => {
  const s = installation();
  s.config.sensors!.capacity.timeoutMs = 2000;
  expect(statuses(s.report())).toEqual({ ...active, quotas: 'pending' });
  s.confirm('quotas', now + 1000);
  s.schedules.quotas.enabled = false;
  expect(statuses(s.report(now + 1000))).toEqual({ ...active, quotas: 'pending' });
  s.confirm('quotas', now + 2000);
  expect(statuses(s.report(now + 2000))).toEqual({ ...active, quotas: 'disabled' });
  s.schedules.quotas.enabled = true;
  expect(statuses(s.report(now + 2000))).toEqual({ ...active, quotas: 'pending' });
});

it('limits whole-config legacy confirmation to its exact configuration and verifies effective receipts independently', () => {
  const s = installation();
  const legacy = desiredRevision(s.config);
  s.store.update((state, save) => {
    const quota = Object.values(state!.schedules!).find(receipt => receipt.scheduleId === 'quotas')!;
    quota.acceptedRevision = legacy;
    save(state!);
  });
  expect(statuses(s.report())).toEqual(active);
  s.config.roles.supervisor.profile = 'default';
  expect(statuses(s.report())).toEqual({ ...active, quotas: 'pending' });
  s.confirm('quotas', now + 1000);
  expect(statuses(s.report(now + 1000))).toEqual(active);
  expect(s.report(now + 901001).schedules.map(row => row.status)).toEqual(['stale', 'stale', 'stale', 'stale']);
  const probe = vi.spyOn(processes, 'processInstance').mockReturnValue({ state: 'unknown' });
  onTestFinished(() => probe.mockRestore());
  expect(s.report(now + 1000).schedules.map(row => row.status)).toEqual(['unavailable', 'unavailable', 'unavailable', 'unavailable']);
});
