import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { loopSchedules } from '../../src/schedules/schedule-loop.js';
import { resetState } from '../../src/state/state-maintenance.js';
import { adoptionReport, desiredRevision } from '../../src/config/state/config-adoption.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { scheduleStatus } from '../../src/schedules/schedule-observations.js';
import * as sensing from '../../src/sensors/sense.js';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('registers its actual process at loop startup and releases the existing schedule lock on signal', async () => {
  const s = stateInstallation(); s.store.initialize();
  s.config.scheduling = { command: ['unused'], alias: 'controlled', threads: {}, schedules: {} };
  s.store.update((state, save) => { state!.recovery.status = 'operator-reconciled'; save(state!); });
  const result = await loopSchedules(s.config, 'consumer', () => {
    expect(s.store.read()?.guards['schedule-loop'].pid).toBe(process.pid);
    expect(s.store.read()?.recovery.status).toBe('unknown');
    expect(() => resetState(s.config, 'all', 'destroy:consumer:all')).toThrow('Active writer');
    process.emit('SIGTERM');
  });
  expect(result).toBeUndefined();
  expect(s.store.read()?.guards['schedule-loop'].pid).toBe(process.pid);
});

it('reuses an old-revision survivor after a profile-only edit without accepting the new snapshot', async () => {
  const s = stateInstallation(); s.store.initialize(); vi.useFakeTimers();
  s.config.scheduling = schedulingSchema.parse({ command: ['unused'], threads: {}, schedules: Object.fromEntries(
    ['flow', 'quotas', 'health', 'digest'].map(id => [id, { backend: 'i247', owner: 'coordinator', audience: ['supervisor'],
      timing: { kind: 'interval', intervalSeconds: 60 }, contents: { kind: 'sensors', sensors: ['load'], condition: 'threshold' } }])) });
  for (const role of ['coordinator', 'supervisor']) registerBinding(s.config, role, `${role}-thread`, 'Controlled actual binding');
  s.store.update((state, save) => { state!.recovery.hold = false; save(state!); });
  vi.spyOn(sensing, 'sense').mockResolvedValue({ version: 1, kind: 'sense', project: 'consumer', observedAt: new Date().toISOString(), sensors: [] });
  const report = vi.fn(), running = loopSchedules(s.config, 'consumer', report, 1);
  try {
    await vi.advanceTimersByTimeAsync(0);
    const accepted = desiredRevision(s.config), before = s.store.read();
    expect(before!.configuration.accepted['schedule-loop']).toBe(accepted);
    expect(Object.values(before!.schedules!)).toHaveLength(4);
    expect(await loopSchedules(s.config, 'consumer', vi.fn())).toMatchObject({ configuration: {
      recordedLoopAcceptedRevision: accepted, desiredRevision: accepted, acceptanceBinding: 'unbound', adoption: 'unknown', consumption: 'unknown' } });
    const requested = structuredClone(s.config);
    requested.profiles[requested.roles.implementer.profile].model = 'gpt-6.2-sol';
    expect(requested.scheduling).toEqual(s.config.scheduling);
    expect(desiredRevision(requested)).not.toBe(accepted);
    const ownerPath = s.config.root + '/.state/schedule.lock/owner.json';
    const owner = readFileSync(ownerPath, 'utf8'), timers = vi.getTimerCount(), duplicateReport = vi.fn();
    expect(await loopSchedules(requested, 'consumer', duplicateReport)).toEqual({ status: 'reused', pid: process.pid,
      processIdentity: { instance: JSON.parse(owner).instance, installation: before!.installation.id, backend: 'i247', verified: true },
      configuration: { recordedLoopAcceptedRevision: accepted, desiredRevision: desiredRevision(requested), acceptanceBinding: 'unbound', adoption: 'pending', consumption: 'unknown' } });
    expect(duplicateReport).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(timers);
    expect(readFileSync(ownerPath, 'utf8')).toBe(owner);
    expect(s.store.read()).toEqual(before);
    expect(adoptionReport(requested).consumers.find(row => row.consumer === 'schedule-loop'))
      .toMatchObject({ accepted, status: 'pending', adoption: 'process-restart' });
    expect(scheduleStatus(requested).schedules.map(row => row.status)).toEqual(['pending', 'pending', 'pending', 'pending']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(report).toHaveBeenCalledTimes(2);
    expect(Object.values(s.store.read()!.schedules!).map(row => row.acceptedRevision)).toEqual(Array(4).fill(accepted));
    expect(s.store.read()!.configuration.accepted['schedule-loop']).toBe(accepted);
  } finally { process.emit('SIGTERM'); await running; }
});
