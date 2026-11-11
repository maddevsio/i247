import { collectCodex } from './capacity-codex.js';
import { collectClaude } from './capacity-claude.js';
import { failedQuota } from './capacity-quota.js';
import type { CapacitySnapshot } from './capacity-schema.js';

/** Read-only subscription observations; no persistent cache or credential writes. */
export async function builtinCapacity(): Promise<CapacitySnapshot> {
  const products = await Promise.all([collectCodex(), collectClaude()]);
  for (const product of ['opencode', 'kimi'] as const) products.push({ product, quota: failedQuota('no_supported_on_demand_interface') });
  return { source: 'builtin', status: products.some(entry => entry.quota.status === 'available') ? 'available' : 'unknown',
    reason: null, observed_at: new Date(Date.now()).toISOString(), freshness: 'fresh', cached: false, products };
}
