import { captureCoreFile } from '../fixtures/configuration/state-installation.js';
import { parseConfig } from '../../src/config/config.js';
import { expect, it, onTestFinished } from 'vitest';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { retireDisabledSchedules, schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
import { renderScheduleHealth } from '../../src/schedules/schedule-health.js';
import { recordRunnerObservation, scheduleStatus } from '../../src/schedules/schedule-observations.js';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';

const now = Date.parse('2026-11-17T17:00:00Z');

function installation() {
  const s = scheduleInstallation();
  s.config.sensors = { capacity: sensorConfigSchema.parse({ timeoutMs: 1000 }) };
  const common = { backend: 'i247', owner: 'coordinator' };
  s.config.scheduling = schedulingSchema.parse({ command: ['t3'], threads: { owner: 'owner-thread' }, schedules: Object.fromEntries([
    ['schedule-health', 'supervisor', 'schedule-health', 900], ['flow', 'coordinator', 'flow', 300],
    ['quotas', 'supervisor', 'capacity', 900], ['owner-digest', 'owner', 'board', 900], ['act-now', 'supervisor', 'message-load', 900],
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
  const release = schedulerOwnership(s.config, true, false);
  onTestFinished(release);
  for (const id of Object.keys(schedules)) confirm(id, now);
  const report = (at = now) => scheduleStatus(s.config, at);
  return { ...s, schedules, confirm, report };
}

function statuses(report: ReturnType<typeof scheduleStatus>) {
  return Object.fromEntries(report.schedules.map(row => [row.id, row.status]));
}

const active = { 'schedule-health': 'active', flow: 'active', quotas: 'active', 'owner-digest': 'active', 'act-now': 'active' };

it('keeps all four fresh confirmations through a supervisor-only profile edit', () => {
  const s = installation();
  const before = s.store.read();
  const initial = s.report();
  expect(statuses(initial)).toEqual(active);
  expect(initial).toMatchObject({ healthy: true, actNow: false, unknown: 0, actionable: 0 });
  expect(renderScheduleHealth(initial)).toBe('i247 Scheduler running · 5 schedules enabled');
  s.config.roles.supervisor.profile = 'default';
  const edited = s.report(now + 1000);
  expect(edited.desiredRevision).not.toBe(initial.desiredRevision);
  expect(statuses(edited)).toEqual(active);
  expect(edited.schedules).toEqual(initial.schedules);
  expect(s.store.read()).toEqual(before);
});

it('retains schedule observations for equivalent CLI spellings without changing installation state', () => {
  const s = installation();
  const expectUnchanged = captureCoreFile(s.store);
  const initial = s.report();
  for (const command of ['auto', undefined, ['t3']]) {
    const config = parseConfig({ ...s.config, scheduling: { ...s.config.scheduling, command } }, s.config.root);
    const report = scheduleStatus({ ...s.config, scheduling: config.scheduling }, now);
    expect(report.desiredRevision).toBe(initial.desiredRevision);
    expect(report.schedules).toEqual(initial.schedules);
  }
  const argv = ['/opt/t3', '--profile', 'custom'];
  const custom = parseConfig({ ...s.config, scheduling: { ...s.config.scheduling, command: argv } }, s.config.root);
  const changed = scheduleStatus({ ...s.config, scheduling: custom.scheduling }, now);
  expect(Object.values(statuses(changed))).toEqual(Array(5).fill('pending'));
  expectUnchanged();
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
  retireDisabledSchedules(s.config);
  expect(statuses(s.report(now + 2000))).toEqual({ ...active, quotas: 'disabled' });
  expect(s.report(now + 2000).loop.hint).toBeUndefined();
  s.schedules.quotas.enabled = true;
  expect(s.report(now + 2000).schedules.find(row => row.id === 'quotas')?.status).toBe('unknown');
  expect(s.report(now + 2000).loop.hint).toBeUndefined();
  delete s.schedules.flow;
  expect(s.report(now + 2000).loop.hint).toContain('old schedule settings');
  retireDisabledSchedules(s.config);
  expect(s.report(now + 2000).loop.hint).toBeUndefined();
});

it('reports one global overdue incident and one real individual failure with its next due time', () => {
  const s = installation();
  const overdue = s.report(now + 440000);
  expect(renderScheduleHealth(overdue)).toContain('i247 Scheduler has overdue work');
  expect(renderScheduleHealth(overdue).split('\n')).toHaveLength(1);
  expect(overdue.actNow).toBe(false);
  const schedule = s.schedules['owner-digest'];
  if (schedule.backend !== 'i247') throw new Error('Expected a built-in declaration');
  const nextRunAt = '2026-11-17T17:15:00.000Z';
  recordRunnerObservation(s.config, 'owner-digest', schedule, { now, enabled: true, nextRunAt,
    lastAttempt: { at: new Date(now).toISOString(), result: 'failed' } });
  const failure = s.report();
  expect(failure).toMatchObject({ healthy: false, actNow: true, unknown: 0, actionable: 1 });
  expect(renderScheduleHealth(failure)).toBe('i247 Scheduler running · 5 schedules enabled\n'
    + `owner-digest · Execution or delivery failed · next due ${nextRunAt}`);
  recordRunnerObservation(s.config, 'owner-digest', schedule, { now, enabled: true, nextRunAt,
    lastAttempt: { at: new Date(now).toISOString(), result: 'success' } });
  expect(s.report().healthy).toBe(true);
});
