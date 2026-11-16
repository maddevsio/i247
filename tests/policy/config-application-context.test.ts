import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as driver from '../../src/schedules/schedule-driver.js';
import { applicationScenario } from '../fixtures/configuration/config-application.js';
import { configurationContext } from '../../src/policy/config-application-context.js';
import { consumeDeliveryConfiguration } from '../../src/delivery/delivery-config-consumption.js';
import { applicationStore } from '../../src/config/config-application-store.js';
import { renameRoles } from '../fixtures/role-capability-fixture.js';

afterEach(vi.restoreAllMocks);

it('repairs a missed announcement for a renamed configured coordinator without claiming consumption', () => {
  const s = applicationScenario();
  renameRoles(s.config);
  const role = s.config.topology.coordinator;
  s.config.projects.example.context = { entry: 'PRODUCT.md', directory: 'handbook' };
  s.config.projects.example.githubReadiness!.repository = 'acme/warehouse';
  s.config.projects.example.githubReadiness!.ciSource!.repository = 'acme/warehouse';
  s.config.projects.example.scheduling!.threads = { [role]: 'consumer-session' };
  expect(configurationContext(s.config, 'example', s.file, role)).toBeUndefined();
  expect(configurationContext(s.config, 'example', s.file, 'unaffected')).toBeUndefined();
  const initial = consumeDeliveryConfiguration(s.config, 'example', s.file);
  s.config.projects.example.delivery.strategy = 'batch';
  const context = configurationContext(s.config, 'example', s.file, role)!;
  expect(context).toMatchObject({ change: { newDesired: 'batch' }, queueConsumption: { latestRevision: initial.revision, status: 'pending' } });
  expect(context.text).toContain('preserve active action snapshots');
  expect(context.text).not.toContain('maddevsio');
  expect(applicationStore(s.config.projects.example.root, s.file, 'example').read()!.latestConsumedRevision).toBe(initial.revision);
  s.persist();
  const send = vi.fn(); vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send });
  s.apply();
  expect(send.mock.calls[0][0].threadId).toBe('consumer-session');
  // Trusted configured role, not a default installation role.
  const state = applicationStore(s.config.projects.example.root, s.file, 'example').read()!;
  expect(state.current.recipient).toEqual({ role, threadId: 'consumer-session' });
});

it('keeps damaged evidence from gating unrelated actions or exposing state contents', () => {
  const s = applicationScenario();
  consumeDeliveryConfiguration(s.config, 'example', s.file);
  const directory = join(s.config.projects.example.root, '.state/config-application');
  writeFileSync(join(directory, readdirSync(directory)[0]), 'secret invalid state');
  expect(configurationContext(s.config, 'example', s.file, s.config.topology.coordinator)).toMatchObject({ status: 'unavailable' });
  expect(configurationContext(s.config, 'example', s.file, s.config.topology.coordinator)!.text).not.toContain('secret');
});
