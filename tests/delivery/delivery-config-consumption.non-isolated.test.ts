import { expect, it } from 'vitest';
import { applicationScenario } from '../fixtures/configuration/config-application.js';
import { consumeDeliveryConfiguration } from '../../src/delivery/delivery-config-consumption.js';
import { applicationStore } from '../../src/config/config-application-store.js';
import { reconcileApplication } from '../../src/config/config-application.js';

it('records actual adopted snapshots without replacing a newer desired projection with an active older snapshot', () => {
  const s = applicationScenario();
  const old = structuredClone(s.config);
  const a = consumeDeliveryConfiguration(old, 'example');
  const store = applicationStore(s.config);
  s.config.delivery.strategy = 'batch';
  store.update((state, save) => save(reconcileApplication(s.config, state)));
  consumeDeliveryConfiguration(old, 'example');
  expect(store.read()!.current.projection.strategy).toBe('batch');
  expect(store.read()!.latestConsumedRevision).toBe(a.revision);
  const b = consumeDeliveryConfiguration(s.config, 'example');
  expect(store.read()!.latestConsumedRevision).toBe(b.revision);
  expect(b.report.queueConsumption.status).toBe('observed');
});
