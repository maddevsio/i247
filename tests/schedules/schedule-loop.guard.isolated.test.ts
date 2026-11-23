import { readJsonMapping } from '../fixtures/input/json-mapping.js';
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as os from 'node:os';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { loopSchedules } from '../../src/schedules/schedule-loop.js';
import { resetState } from '../../src/state/state-maintenance.js';
import { adoptionReport, desiredRevision } from '../../src/config/state/config-adoption.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { scheduleStatus } from '../../src/schedules/schedule-observations.js';
import * as sensing from '../../src/sensors/sense.js';

vi.mock('node:os', { spy: true });

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function emptyScheduler() {
  const s = stateInstallation(); s.store.initialize();
  s.config.scheduling = { command: ['unused'], alias: 'controlled', threads: {}, schedules: {} };
  return s;
}

it('registers its actual process at loop startup and releases the existing schedule lock on signal', async () => {
  const s = emptyScheduler();
  s.store.update((state, save) => { state!.recovery.status = 'operator-reconciled'; save(state!); });
  const result = await loopSchedules(s.config, 'consumer', pass => {
    expect(pass).toHaveProperty('blocked');
    expect(s.store.read()?.configuration.accepted['schedule-loop']).toBeUndefined();
    expect(s.store.read()?.guards['schedule-loop'].pid).toBe(process.pid);
    expect(s.store.read()?.recovery.status).toBe('unknown');
    expect(() => resetState(s.config, 'all', 'destroy:consumer:all')).toThrow('Active writer');
    process.emit('SIGTERM');
  });
  expect(result).toBeUndefined();
  expect(s.store.read()?.guards['schedule-loop']).toBeUndefined();
  expect(s.store.read()?.guards[`process:${process.pid}`]).toBeUndefined();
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
      processIdentity: { instance: readJsonMapping(owner).instance, installation: before!.installation.id, backend: 'i247', verified: true },
      configuration: { recordedLoopAcceptedRevision: accepted, desiredRevision: desiredRevision(requested), acceptanceBinding: 'unbound', adoption: 'pending', consumption: 'unknown' } });
    expect(duplicateReport).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(timers);
    expect(readFileSync(ownerPath, 'utf8')).toBe(owner);
    expect(s.store.read()).toEqual(before);
    expect(adoptionReport(requested).consumers.find(row => row.consumer === 'schedule-loop'))
      .toMatchObject({ accepted, status: 'pending', adoption: 'next-safe-pass' });
    const unchanged = scheduleStatus(requested).schedules;
    expect(unchanged.map(row => row.status)).toEqual(['active', 'active', 'active', 'active']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(report).toHaveBeenCalledTimes(2);
    expect(Object.values(s.store.read()!.schedules!).map(row => row.acceptedRevision)).toEqual(unchanged.map(row => row.expectedRevision));
    expect(s.store.read()!.configuration.accepted['schedule-loop']).toBe(accepted);
  } finally { process.emit('SIGTERM'); await running; }
});

it('clears its exact guards on clean STOP shutdown so a live old PID cannot block another process', async () => {
  const s = emptyScheduler();
  s.store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
  await loopSchedules(s.config, 'consumer', () => { process.emit('SIGTERM'); });
  expect(s.store.read()!.guards['schedule-loop']).toBeUndefined();
  expect(s.store.read()!.guards[`process:${process.pid}`]).toBeUndefined();
  const foreign = { pid: process.pid, processInstance: 'foreign-instance', source: 'Unrelated live work', observedAt: new Date().toISOString() };
  s.store.update((state, save) => { state!.guards.unrelated = foreign; save(state!); });
  const source = pathToFileURL(resolve('src/schedules/schedule-loop.ts')).href;
  const code = `import { loopSchedules } from ${JSON.stringify(source)};
    process.kill = () => { throw new Error('PID signal forbidden'); };
    await loopSchedules(JSON.parse(process.argv[1]), 'consumer', () => process.emit('SIGTERM'));
    console.log('completed');`;
  const child = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code, JSON.stringify(s.config)], { encoding: 'utf8', timeout: 15000 });
  expect(child.status, child.stdout + child.stderr).toBe(0);
  expect(child.stdout).toContain('completed');
  expect(s.store.read()!.guards).toEqual({ unrelated: foreign });
  expect(s.store.read()!.stop).toEqual({ active: true, source: 'OWNER STOP' });
}, 20000);

it('starts a fresh Darwin scheduler without requiring procfs', async () => {
  const s = emptyScheduler();
  vi.spyOn(os, 'platform').mockReturnValue('darwin');
  await loopSchedules(s.config, 'consumer', () => {
    expect(s.store.read()!.guards['schedule-loop'].processInstance).toMatch(/^self:/);
    process.emit('SIGTERM');
  });
  expect(s.store.read()!.guards).toEqual({});
});
