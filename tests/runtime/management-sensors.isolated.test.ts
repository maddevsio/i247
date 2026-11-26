import { writeFileSync } from 'node:fs';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/config/config-file.js';
import { managementSensorLists, managementSensorListsFromPath, readManagementSensors } from '../../src/runtime/management-sensors.js';
import { managementKey, recordManagementRun } from '../../src/runtime/management-state.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { startManagement } from '../../src/runtime/start-management.js';
import * as worker from '../../src/sensors/sensor-process.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

it('selects role-specific lists once and isolates failing readings', async () => {
  await withStartupFixture(async ({ config, path }) => {
    expect(managementSensorLists(config)).toEqual({ supervisor: ['host-load'], coordinator: ['host-load'] });
    const management = { ref: 'i247-management', params: { project: 'fixture' },
      sensors: { supervisor: ['first', 'broken', 'first'], coordinator: ['second'] } };
    const command = (program: string) => [process.execPath, '-e', program];
    config.roles.supervisor = { ...config.roles.dispatcher, permissions: ['supervision.read'] };
    config.roles.coordinator = { ...config.roles.dispatcher, permissions: ['task.assign'] };
    config.topology = { ...config.topology, entrypoint: 'supervisor',
      actors: { ...config.topology.actors, supervisor: { placement: 'standalone' }, coordinator: { placement: 'standalone' } } };
    config.t3 = { environmentId: 'fixture', management };
    config.sensors = {
      first: { command: command('console.log(JSON.stringify({ sample: 1 }))'), enabled: true, waitingMinutes: 20, audience: ['supervisor'], thresholds: [] },
      second: { command: command('console.log(JSON.stringify({ sample: 2 }))'), enabled: true, waitingMinutes: 20, audience: ['coordinator'], thresholds: [] },
      broken: { command: command('process.exit(1)'), enabled: true, waitingMinutes: 20, audience: [], thresholds: [] },
    };
    const save = () => writeFileSync(path, stringify(config));
    save();
    const selected = managementSensorListsFromPath(path);
    expect(selected).toEqual({ supervisor: ['first', 'broken'], coordinator: ['second'] });
    management.sensors.supervisor = [];
    save();
    expect(managementSensorListsFromPath(path).supervisor).toEqual([]);
    const observed = await readManagementSensors(path, 1, 'supervisor', selected.supervisor);
    expect(observed).toMatchObject([
      { id: 'first', status: 'observed', data: { sample: 1 } },
      { id: 'broken', status: 'unavailable', data: null },
    ]);
    expect(observed[1].reason).toBeTruthy();
    expect(await readManagementSensors(path, 1, 'coordinator', selected.coordinator)).toMatchObject([
      { id: 'second', status: 'observed', data: { sample: 2 } },
    ]);
    expect(await readManagementSensors(path, 1, 'coordinator', selected.supervisor.slice(0, 1))).toMatchObject([
      { id: 'first', status: 'unavailable', data: null },
    ]);
    config.sensors.disabled = sensorConfigSchema.parse({ enabled: false });
    config.sensors['thread-observation'] = sensorConfigSchema.parse({ audience: ['supervisor'] });
    management.sensors.supervisor = ['capacity', 'thread-observation'];
    save();
    expect(managementSensorListsFromPath(path).supervisor).toEqual(['capacity', 'thread-observation']);
    const acquisition = vi.spyOn(worker, 'sensorProcess').mockResolvedValue({ products: [] });
    try {
      expect(await readManagementSensors(path, 1, 'supervisor', ['capacity'])).toMatchObject([{ status: 'observed' }]);
    } finally { acquisition.mockRestore(); }
    config.sensors['thread-observation'].audience = [];
    for (const invalid of ['absent', 'schedule-health', 'second', 'thread-observation', 'disabled']) {
      management.sensors.supervisor = [invalid];
      save();
      expect(() => managementSensorLists(loadConfig(path))).toThrow(/unavailable to supervisor/);
    }
    await expect(startManagement(cliInput(['start', '--config', path], () => {}))).rejects.toThrow(/unavailable to supervisor/);
  });
}, 15_000);

it('preserves the pinned host reading and reports a missing revision', async () => {
  await withStartupFixture(async ({ config, path }) => {
    config.t3 = { environmentId: 'fixture', management: { ref: 'i247-management', params: { project: 'fixture' },
      intervals: { supervisorWaitMs: 1, coordinatorWaitMs: 1 } } };
    writeFileSync(path, stringify(config));
    await recordManagementRun(config, managementKey(path), () => ({ runId: 'fixture-run', workflow: 'i247-management', status: 'running' }));
    const retained = { source: 'host-load' as const, observedAt: new Date().toISOString(), load5: 2, reason: null };
    const read = (revision: number, reason: string | null) => readManagementSensors(path, revision, 'supervisor', ['host-load'], { ...retained, reason });
    expect(await read(1, null)).toMatchObject([{ id: 'host-load', status: 'observed', data: { load5: 2, revision: 1 } }]);
    expect(await read(1, 'unavailable')).toMatchObject([{ status: 'unavailable', reason: 'unavailable' }]);
    expect(await read(2, null)).toMatchObject([{ status: 'unavailable', data: null, reason: 'Sensor observation failed' }]);
  });
});
