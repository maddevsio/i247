import * as fs from 'node:fs';
import * as paths from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as driver from '../../src/schedules/schedule-driver.js';
import * as fixtures from '../fixtures/configuration/config-application.js';
import * as contextOwner from '../../src/policy/config-application-context.js';
import * as consumption from '../../src/delivery/delivery-config-consumption.js';
import * as applicationState from '../../src/config/config-application-store.js';
import * as roles from '../fixtures/role-capability-fixture.js';

afterEach(vi.restoreAllMocks);

it('repairs a missed announcement for a renamed configured coordinator without claiming consumption', () => {
  const s = fixtures.applicationScenario();
  roles.renameRoles(s.config);
  const role = s.config.topology.coordinator;
  s.config.projects.example.context = { entry: 'PRODUCT.md', directory: 'handbook' };
  s.config.projects.example.githubReadiness!.repository = 'acme/warehouse';
  s.config.projects.example.githubReadiness!.ciSource!.repository = 'acme/warehouse';
  s.config.projects.example.scheduling!.threads = { [role]: 'consumer-session' };
  expect(contextOwner.configurationContext(s.config, 'example', s.file, role)).toBeUndefined();
  expect(contextOwner.configurationContext(s.config, 'example', s.file, 'unaffected')).toBeUndefined();
  const initial = consumption.consumeDeliveryConfiguration(s.config, 'example', s.file);
  s.config.projects.example.delivery.strategy = 'batch';
  const context = contextOwner.configurationContext(s.config, 'example', s.file, role)!;
  expect(context).toMatchObject({ change: { newDesired: 'batch' }, queueConsumption: { latestRevision: initial.revision, status: 'pending' } });
  expect(context.text).toContain('preserve active action snapshots');
  expect(context.text).not.toContain('maddevsio');
  expect(applicationState.applicationStore(s.config.projects.example.root, s.file, 'example').read()!.latestConsumedRevision).toBe(initial.revision);
  s.persist();
  const send = vi.fn(); vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send });
  s.apply();
  expect(send.mock.calls[0][0].threadId).toBe('consumer-session');
  // Trusted configured role, not a default installation role.
  const state = applicationState.applicationStore(s.config.projects.example.root, s.file, 'example').read()!;
  expect(state.current.recipient).toEqual({ role, threadId: 'consumer-session' });
});

it('keeps damaged evidence from gating unrelated actions or exposing state contents', () => {
  const s = fixtures.applicationScenario();
  consumption.consumeDeliveryConfiguration(s.config, 'example', s.file);
  const directory = paths.join(s.config.projects.example.root, '.state/config-application');
  fs.writeFileSync(paths.join(directory, fs.readdirSync(directory)[0]), 'secret invalid state');
  expect(contextOwner.configurationContext(s.config, 'example', s.file, s.config.topology.coordinator)).toMatchObject({ status: 'unavailable' });
  expect(contextOwner.configurationContext(s.config, 'example', s.file, s.config.topology.coordinator)!.text).not.toContain('secret');
});
