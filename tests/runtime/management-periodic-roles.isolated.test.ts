import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import { managementPeriodicRoles, periodicManagementRunning } from '../../src/runtime/management-periodic-roles.js';
import { managementKey, recordManagementRun, stopManagement } from '../../src/runtime/management-state.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

it('resolves configured passes and checks the current run and STOP', async () => {
  await withStartupFixture(async ({ config, path }) => {
    expect(managementPeriodicRoles(path)).toEqual([]);
    const role = config.topology.entrypoint;
    config.roles['signal-reader'] = { ...config.roles[role], permissions: ['supervision.read'] };
    config.topology = { ...config.topology, actors: { ...config.topology.actors, 'signal-reader': { placement: 'standalone' } } };
    config.t3 = { environmentId: 'fixture', management: {
      ref: 'i247-management', params: { project: 'fixture' },
      periodicRoles: { 'signal-reader': { interval: '24h', reportTo: role, prompt: 'Read signals.' }, [role]: { interval: '5m' } },
    } };
    writeFileSync(path, stringify(config));
    const profile = config.profiles[config.roles['signal-reader'].profile];
    expect(managementPeriodicRoles(path)).toEqual([
      { role: 'signal-reader', waitMs: 86_400_000, reportTo: role, prompt: 'Read signals.', permissions: ['supervision.read'], model: { instanceId: profile.provider, model: profile.model } },
      { role, waitMs: 300_000, reportTo: null, prompt: '', permissions: config.roles[role].permissions, model: { instanceId: profile.provider, model: profile.model } },
    ]);
    const key = managementKey(path);
    expect(periodicManagementRunning(path, 'run')).toBe(false);
    await recordManagementRun(config, key, () => ({ runId: 'run', workflow: 'i247-management', status: 'running' }));
    expect(periodicManagementRunning(path, 'run')).toBe(true);
    expect(periodicManagementRunning(path, 'other')).toBe(false);
    await stopManagement(config, key);
    expect(periodicManagementRunning(path, 'run')).toBe(false);
  });
});
