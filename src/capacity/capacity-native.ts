import { defaultPolicy } from '../config/policy.js';
import { collectCodex } from './capacity-codex.js';
import { collectClaude } from './capacity-claude.js';
import { collectOpenCode } from './capacity-opencode.js';
import { collectKimi } from './capacity-kimi.js';
import type { CapacitySnapshot } from './capacity-schema.js';

/** Read-only subscriptions with sanitized successful observations for transient fallback. */
export async function builtinCapacity(historyMs = defaultPolicy.capacityHistoryMs): Promise<CapacitySnapshot> {
  const products = await Promise.all([collectCodex(historyMs), collectClaude(historyMs), collectOpenCode(historyMs), collectKimi(historyMs)]);
  return { source: 'builtin', status: products.some(entry => entry.quota.status === 'available') ? 'available' : 'unknown',
    reason: null, observed_at: new Date(Date.now()).toISOString(), freshness: 'fresh', cached: false, products };
}
