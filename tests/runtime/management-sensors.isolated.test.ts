import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/file.js';
import { boundedManagementSensorLists, roleSensorLists, managementSensorListsFromPath, readManagementSensors, readScheduledManagementSensors, validateRoleSensorLists } from '../../src/runtime/management-sensors.js';
import { managementKey, recordManagementRun } from '../../src/runtime/management-state.js';
import { cliInput } from '../../src/cli/input.js';
import { startManagement } from '../../src/runtime/start-management.js';
import * as worker from '../../src/sensors/sensor-process.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

afterEach(() => vi.restoreAllMocks());

it('selects role-specific lists once and isolates failing readings', async () => {
  await withStartupFixture(async ({ config, path }) => {
    const management = { ref: 'i247-management', params: { project: 'fixture' } };
    const command = (program: string) => [process.execPath, '-e', program];
    config.roles['audit-lead'] = { ...config.roles.dispatcher, permissions: ['supervision.read'], sensors: ['first', 'broken', 'first'] };
    config.roles.coordinator = { ...config.roles.dispatcher, permissions: ['task.assign'], sensors: ['second'] };
    config.topology = { ...config.topology, entrypoint: 'audit-lead',
      actors: { ...config.topology.actors, 'audit-lead': { placement: 'standalone' }, coordinator: { placement: 'standalone' } } };
    config.t3 = { environmentId: 'fixture', management };
    config.sensors = {
      first: { command: command('console.log(JSON.stringify({ sample: 1 }))'), enabled: true, waitingMinutes: 20, audience: ['audit-lead'], thresholds: [] },
      second: { command: command('console.log(JSON.stringify({ sample: 2 }))'), enabled: true, waitingMinutes: 20, audience: ['coordinator'], thresholds: [] },
      broken: { command: command('process.exit(1)'), enabled: true, waitingMinutes: 20, audience: [], thresholds: [] },
    };
    const save = () => writeFileSync(path, stringify(config));
    save();
    const selected = managementSensorListsFromPath(path);
    expect(roleSensorLists(path, ['audit-lead', 'coordinator'])).toEqual([['first', 'broken'], ['second']]);
    expect(roleSensorLists(path, ['dispatcher'], ['host-load'])).toEqual([['host-load']]);
    expect(selected).toEqual({ supervisor: ['first', 'broken'], coordinator: ['second'] });
    config.roles['audit-lead'].sensors = [];
    save();
    expect(managementSensorListsFromPath(path).supervisor).toEqual([]);
    let release!: (value: unknown) => void;
    const pending = new Promise<unknown>(resolve => { release = resolve; });
    const acquisition = vi.spyOn(worker, 'sensorProcess').mockImplementation(async (_config, _project, id) => {
      if (id === 'first') return pending;
      if (id === 'broken') throw new worker.SensorAcquisitionFailure({ status: 'unavailable', reason: 'Sensor source execution failed' });
      return id === 'second' ? { sample: 2 } : { products: [] };
    });
    const supervisor = readManagementSensors(path, 1, 'audit-lead', selected.supervisor);
    expect(acquisition.mock.calls.some(([, , id]) => id === 'first')).toBe(true);
    expect(await readManagementSensors(path, 1, 'coordinator', selected.coordinator)).toMatchObject([
      { id: 'second', status: 'observed', data: { sample: 2 } },
    ]);
    release({ sample: 1 });
    expect(await supervisor).toMatchObject([
      { id: 'first', status: 'observed', data: { sample: 1 } },
      { id: 'broken', status: 'unavailable', data: null, reason: 'Sensor source execution failed' },
    ]);
    expect(await readManagementSensors(path, 1, 'coordinator', selected.supervisor.slice(0, 1))).toMatchObject([
      { id: 'first', status: 'unavailable', data: null },
    ]);
    config.sensors.disabled = sensorConfigSchema.parse({ enabled: false });
    config.sensors['thread-observation'] = sensorConfigSchema.parse({ audience: ['audit-lead'] });
    config.roles['audit-lead'].sensors = ['capacity', 'thread-observation'];
    save();
    expect(managementSensorListsFromPath(path).supervisor).toEqual(['capacity', 'thread-observation']);
    expect(await readManagementSensors(path, 1, 'audit-lead', ['capacity'])).toMatchObject([{ status: 'observed' }]);
    acquisition.mockRestore();
    expect(() => roleSensorLists(path, ['missing-role'], ['host-load'])).toThrow('Unknown sensor audience role "missing-role"');
    config.sensors['thread-observation'].audience = [];
    for (const invalid of ['absent', 'schedule-health', 'second', 'thread-observation', 'disabled']) {
      config.roles['audit-lead'].sensors = [invalid];
      save();
      expect(() => validateRoleSensorLists(loadConfig(path))).toThrow(/unavailable to audit-lead/);
    }
    await expect(startManagement(cliInput(['start', '--config', path], () => {}))).rejects.toThrow(/unavailable to audit-lead/);
  });
}, 15_000);

it('preserves the pinned host reading and reports a missing revision', async () => {
  await withStartupFixture(async ({ config, path }) => {
    config.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture' },
      intervals: { supervisorWaitMs: 1, coordinatorWaitMs: 1 } } };
    writeFileSync(path, stringify(config));
    await recordManagementRun(config, managementKey(path), () => ({ runId: 'fixture-run', workflow: 'i247-management', status: 'running' }));
    const retained = { source: 'host-load' as const, observedAt: new Date().toISOString(), load5: 2, reason: null };
    const read = (revision: number, reason: string | null) => readManagementSensors(path, revision, 'audit-lead', ['host-load'], { ...retained, reason });
    expect(await read(1, null)).toMatchObject([{ id: 'host-load', status: 'observed', data: { load5: 2, revision: 1 } }]);
    expect(await read(1, 'unavailable')).toMatchObject([{ status: 'unavailable', reason: 'unavailable' }]);
    expect(await read(2, null)).toMatchObject([{ status: 'unavailable', data: null, reason: 'Sensor observation failed' }]);
    for (const settings of [{ enabled: false }, { audience: ['coordinator'] }]) {
      config.sensors = { 'host-load': sensorConfigSchema.parse(settings) };
      writeFileSync(path, stringify(config));
      expect(await read(1, null)).toMatchObject([{ status: 'unavailable', data: null }]);
    }
  });
});

it('keeps built-in inventory sensors out of periodic T3 turns and retains explicit commands', async () => {
  await withStartupFixture(async ({ config, path }) => {
    config.roles.dispatcher.sensors = ['flow', 'delivery-waste', 'board', 'host-load'];
    config.sensors = { 'delivery-waste': sensorConfigSchema.parse({ enabled: true }) };
    const selected = () => boundedManagementSensorLists(path, ['dispatcher'], []);
    writeFileSync(path, stringify(config));
    expect(selected()).toEqual([['host-load']]);
    const scheduled = await readScheduledManagementSensors(path, 1, 'dispatcher', new AbortController().signal);
    expect(scheduled.unverified).toEqual(expect.arrayContaining([
      expect.objectContaining({ input: 'flow', reason: 'Full inventory requires a separate observation' }),
    ]));
    config.sensors.flow = sensorConfigSchema.parse({ command: [process.execPath, '-e', 'console.log("{}")'] });
    writeFileSync(path, stringify(config));
    expect(selected()).toEqual([['flow', 'host-load']]);
  });
});

it('retains facts and supplies a retry command for a timed-out scheduled sensor', async () => {
  await withStartupFixture(async ({ config, path }) => {
    config.roles.dispatcher.sensors = ['sample-ok', 'sample-slow'];
    config.sensors = Object.fromEntries(config.roles.dispatcher.sensors.map(id =>
      [id, sensorConfigSchema.parse({ command: ['fixture'], timeoutMs: 50 })]));
    writeFileSync(path, stringify(config));
    const signal = new AbortController();
    const acquire = vi.spyOn(worker, 'sensorProcess').mockImplementation(async (_config, _project, id) => {
      if (id === 'sample-ok') return { confirmed: 1 };
      throw new worker.SensorAcquisitionFailure({ status: 'pending/slow', reason: 'Observation exceeded its 50 ms deadline' });
    });
    const observed = await readScheduledManagementSensors(path, 1, 'dispatcher', signal.signal);
    expect(acquire.mock.calls.map(call => call[6])).toEqual([signal.signal, signal.signal]);
    expect(observed.confirmed).toMatchObject([{ id: 'sample-ok', data: { confirmed: 1 } }]);
    expect(observed.unverified).toEqual([{
      input: 'sample-slow', reason: 'Observation exceeded its 50 ms deadline',
      retry: `i247 sense --config ${JSON.stringify(path)} --project ${config.id} --sensor sample-slow --role dispatcher --format json`,
    }]);
    signal.abort(new Error('cancelled pass'));
    await expect(readScheduledManagementSensors(path, 1, 'dispatcher', signal.signal)).rejects.toThrow('cancelled pass');
  });
});
