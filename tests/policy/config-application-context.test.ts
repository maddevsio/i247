import * as fs from 'node:fs';
import * as paths from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as driver from '../../src/schedules/schedule-driver.js';
import * as fixtures from '../fixtures/configuration/config-application.js';
import * as contextOwner from '../../src/policy/config-application-context.js';
import * as consumption from '../../src/delivery/delivery-config-consumption.js';
import * as applicationState from '../../src/config/config-application-store.js';
import * as roles from '../fixtures/role-capability-fixture.js';
import { parse } from 'yaml';

afterEach(vi.restoreAllMocks);

function deliveryScenario() {
  const s = fixtures.applicationScenario();
  s.config.workflow = parse(fs.readFileSync('examples/factory.yaml', 'utf8')).workflow;
  return s;
}

it('repairs a missed announcement for a renamed explicit delivery owner without claiming consumption', () => {
  const s = deliveryScenario();
  const names = roles.renameRoles(s.config);
  for (const stage of Object.values(s.config.workflow!.stages)) {
    if ('roles' in stage.owner) stage.owner.roles = stage.owner.roles.map(role => names[role] ?? role);
  }
  const role = 'dispatcher';
  s.config.context = { entry: 'PRODUCT.md', directory: 'handbook' };
  s.config.githubReadiness!.repository = 'acme/warehouse';
  s.config.githubReadiness!.ciSource!.repository = 'acme/warehouse';
  s.config.scheduling!.threads = { [role]: 'consumer-session' };
  expect(contextOwner.configurationContext(s.config, 'example', s.file, role)).toBeUndefined();
  expect(contextOwner.configurationContext(s.config, 'example', s.file, 'unaffected')).toBeUndefined();
  const initial = consumption.consumeDeliveryConfiguration(s.config, 'example');
  s.config.delivery.strategy = 'batch';
  const context = contextOwner.configurationContext(s.config, 'example', s.file, role)!;
  expect(context).toMatchObject({ change: { newDesired: 'batch' }, queueConsumption: { latestRevision: initial.revision, status: 'pending' } });
  expect(context.text).toContain('preserve active action snapshots');
  expect(context.text).not.toContain('maddevsio');
  expect(applicationState.applicationStore(s.config).read()!.latestConsumedRevision).toBe(initial.revision);
  s.persist();
  const send = vi.fn(); vi.spyOn(driver, 't3CliDriver').mockReturnValue({ send });
  s.apply();
  expect(send.mock.calls[0][0].threadId).toBe('consumer-session');
  // Trusted configured role, not a default installation role.
  const state = applicationState.applicationStore(s.config).read()!;
  expect(state.current.recipient).toEqual({ role, threadId: 'consumer-session' });
});

it('keeps damaged evidence from gating unrelated actions or exposing state contents', () => {
  const s = deliveryScenario();
  consumption.consumeDeliveryConfiguration(s.config, 'example');
  const directory = s.config.state.directory;
  fs.writeFileSync(paths.join(directory, 'state.json'), 'secret invalid state');
  expect(contextOwner.configurationContext(s.config, 'example', s.file, s.config.topology.coordinator)).toMatchObject({ status: 'unavailable' });
  expect(contextOwner.configurationContext(s.config, 'example', s.file, s.config.topology.coordinator)!.text).not.toContain('secret');
});

it('selects configuration context from explicit delivery ownership rather than coordinator identity', () => {
  const s = deliveryScenario();
  s.config.roles.shipper = { ...s.config.roles.coordinator };
  s.config.workflow!.stages.delivery.owner = { roles: ['shipper'] };
  consumption.consumeDeliveryConfiguration(s.config, 'example');
  expect(contextOwner.configurationContext(s.config, 'example', s.file, 'coordinator')).toBeUndefined();
  expect(contextOwner.configurationContext(s.config, 'example', s.file, 'shipper')).toMatchObject({ queueConsumption: { status: 'observed' } });
  delete s.config.workflow;
  expect(contextOwner.configurationContext(s.config, 'example', s.file, 'coordinator')).toBeUndefined();
});
