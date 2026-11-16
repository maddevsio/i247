import { expect, it } from 'vitest';
import { configuration } from '../fixtures/config-fixture.js';
import * as operational from '../../src/config/operational-values.js';
import { parseConfig } from '../../src/config/config.js';
import { startupContext } from '../../src/bootstrap/bootstrap.js';

it('loads absent thread bindings from operational state and refreshes coordinator replacement without a config edit', () => {
  const config = configuration();
  config.projects.example.supervisor = {};
  delete config.projects.example.deliveryAuthority!.threadId;
  config.projects.example.scheduling = { command: ['t3'], senderTag: '[scheduler]', threads: {}, schedules: {} };
  const tracked = structuredClone(config);
  const values = { 'supervisor.threadId': 'supervisor', 'deliveryAuthority.threadId': 'authority', 'scheduling.threads': { coordinator: 'current', supervisor: 'supervisor' } };
  expect(operational.operationalValues(config, 'example')).toHaveProperty('supervisor.threadId');
  const effective = operational.applyOperational(config, 'example', values);
  expect(effective.projects.example.scheduling!.threads.coordinator).toBe('current');
  expect(effective.projects.example.deliveryAuthority!.threadId).toBe('authority');
  expect(JSON.parse(startupContext(effective, 'coordinator', 'example')).communication).toContain('threadId: supervisor');
  expect(operational.applyOperational(config, 'example', { ...values, 'scheduling.threads': { coordinator: 'replacement' } }).projects.example.scheduling!.threads.coordinator).toBe('replacement');
  expect(config).toEqual(tracked);
});

it('rejects removed task and queue keys and validates new task policy', () => {
  const config = configuration();
  for (const legacy of [{ sinking: {} }, { deliveryQueue: {} }, { supervision: { maxActiveImplementers: 2 } }, { tasks: { driver: 'local' } }, { tasks: { maxActive: 0 } }]) {
    expect(() => parseConfig({ ...config, projects: { example: { ...config.projects.example, ...legacy } } })).toThrow();
  }
});
