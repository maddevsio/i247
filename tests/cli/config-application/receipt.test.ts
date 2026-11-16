import { afterEach, expect, it, vi } from 'vitest';
import { deliveryConfigReceipt } from '../../../src/cli/config-application/receipt.js';
import * as owner from '../../../src/delivery/delivery-config-consumption.js';
import { applicationScenario } from '../../fixtures/configuration/config-application.js';

afterEach(vi.restoreAllMocks);

it('reports latest actual revision while evidence failure never gates execution or exposes errors', () => {
  const s = applicationScenario();
  expect(deliveryConfigReceipt(s.config, 'example', s.file)).toMatchObject({ status: 'observed', mode: 'serial' });
  vi.spyOn(owner, 'consumeDeliveryConfiguration').mockImplementation(() => { throw new Error('secret'); });
  expect(deliveryConfigReceipt(s.config, 'example', s.file)).toEqual({ status: 'unavailable', revision: null });
});
