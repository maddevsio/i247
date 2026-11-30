import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, expect, it, vi } from 'vitest';
import { cliInput } from '../../src/cli/cli-input.js';
import { loadConfig } from '../../src/config/config-file.js';
import { configuredValue } from '../../src/config/environment-reference.js';
import { t3Environment, t3Project } from '../../src/config/t3-selectors.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { managementIntervals } from '../../src/runtime/management-intervals.js';
import { managementContextSettings } from '../../src/runtime/management-observation.js';
import { readRoleContextBudget } from '../../src/sensors/thread-observation/role-budget.js';
import { notifyWorkflowEvent } from '../../src/notifications/workflow-notification.js';
import { startManagement } from '../../src/runtime/start-management.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';

afterEach(() => vi.unstubAllEnvs());

it('resolves the same config for two installations while retaining the routed intervals', async () => {
  await withStartupFixture(async ({ config, path, root }) => {
    config.roles.dispatcher.permissions = ['supervision.read'];
    config.roles.dispatcher.observationIntervalMs = 1_000;
    config.roles.triage = { profile: config.roles.dispatcher.profile, permissions: ['task.assign'], observationIntervalMs: 2_000 };
    config.topology = { ...config.topology, actors: { ...config.topology.actors, triage: { placement: 'standalone' } } };
    config.t3 = { environmentId: { env: 'I247_TEST_ENVIRONMENT' }, management: {
      ref: 'i247-management', params: { project: { env: 'I247_TEST_PROJECT' } },
    } };
    config.sensors = { 'thread-observation': sensorConfigSchema.parse({ threadObservation: {
      contextSourcePath: { env: 'I247_TEST_CONTEXT' },
    } }) };
    writeFileSync(path, stringify(config));
    vi.stubEnv('I247_TEST_ENVIRONMENT', undefined);
    vi.stubEnv('I247_TEST_PROJECT', undefined);
    const start = cliInput(['start', '--config', path], () => {});
    await expect(startManagement(start)).rejects.toThrow('I247_TEST_ENVIRONMENT');
    vi.stubEnv('I247_TEST_ENVIRONMENT', 'invalid/select');
    expect(() => t3Environment(loadConfig(path))).toThrow('I247_TEST_ENVIRONMENT');
    vi.stubEnv('I247_TEST_ENVIRONMENT', 'environment-a');
    await expect(startManagement(start)).rejects.toThrow('I247_TEST_PROJECT');
    for (const suffix of ['a', 'b']) {
      vi.stubEnv('I247_TEST_ENVIRONMENT', `environment-${suffix}`);
      vi.stubEnv('I247_TEST_PROJECT', `mcp:project-${suffix}`);
      vi.stubEnv('I247_TEST_CONTEXT', `telemetry-${suffix}.sqlite`);
      const selected = loadConfig(path);
      expect(t3Environment(selected)).toBe(`environment-${suffix}`);
      expect(t3Project(selected)).toBe(`mcp:project-${suffix}`);
      expect(managementContextSettings(path).sourcePath).toBe(join(root, `telemetry-${suffix}.sqlite`));
      expect(managementIntervals(selected)).toEqual({ supervisorWaitMs: 1000, coordinatorWaitMs: 2000 });
    }
    vi.stubEnv('I247_TEST_CONTEXT', ' ');
    const budget = managementContextSettings(path);
    expect(budget.sourcePath).toBe('');
    expect(readRoleContextBudget('dispatcher', 'test-thread', budget)).toMatchObject({ remaining: null, pause: false });
    vi.stubEnv('I247_TEST_ENVIRONMENT', undefined);
    await expect(notifyWorkflowEvent(config, path, { type: 'task-started', payload: { issue: 1, threadId: 'test-thread' } }, ['test'], 'test-run'))
      .resolves.toEqual({ id: null, status: 'disabled' });
    config.t3.management!.intervals = { supervisorWaitMs: 10, coordinatorWaitMs: 20 };
    expect(() => managementIntervals(config)).toThrow('both selected management roles');
    delete config.roles.dispatcher.observationIntervalMs;
    delete config.roles.triage.observationIntervalMs;
    expect(managementIntervals(config)).toEqual(config.t3.management!.intervals);
    delete config.t3.management!.intervals;
    config.roles.extra = { profile: config.roles.dispatcher.profile, permissions: [], observationIntervalMs: 1 };
    expect(managementIntervals(config)).toBeNull();
    config.t3.management!.intervals = { supervisorWaitMs: 10, coordinatorWaitMs: 20 };
    expect(managementIntervals(config)).toEqual(config.t3.management!.intervals);
    delete config.t3.management!.intervals;
    config.roles.dispatcher.observationIntervalMs = 1;
    expect(() => managementIntervals(config)).toThrow('both selected management roles');
    delete config.roles.dispatcher.observationIntervalMs;
    config.roles.triage.observationIntervalMs = 1;
    expect(() => managementIntervals(config)).toThrow('both selected management roles');
    expect(() => configuredValue('', 'test selector')).toThrow('a valid literal value');
  });
});
