import type { FactoryConfig } from '../../config/config.js';
import { consumeDeliveryConfiguration } from '../../delivery/delivery-config-consumption.js';

/** Evidence collection cannot become an activation gate for existing queue execution. */
export function deliveryConfigReceipt(config: FactoryConfig, project: string, path: string) {
  try { return { status: 'observed' as const, ...consumeDeliveryConfiguration(config, project, path) }; }
  catch { return { status: 'unavailable' as const, revision: null }; }
}
