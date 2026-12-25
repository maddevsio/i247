import { defaultPolicy } from '../config/policy.js';
import { collectCodex } from './codex.js';
import { collectClaude } from './claude.js';
import { collectOpenCode } from './opencode.js';
import { collectKimi } from './kimi.js';
import type { CapacitySnapshot } from './schema.js';

const collectors = { codex: collectCodex, claude: collectClaude, opencode: collectOpenCode, kimi: collectKimi };

/** Read-only subscriptions with sanitized successful observations for transient fallback. */
export async function builtinCapacity(historyMs = defaultPolicy.capacityHistoryMs, providers?: ReadonlySet<string>): Promise<CapacitySnapshot> {
  const selected = Object.entries(collectors).filter(([provider]) => !providers || providers.has(provider));
  const products = await Promise.all(selected.map(([, collect]) => collect(historyMs)));
  return { source: 'builtin', status: products.some(entry => entry.quota.status === 'available') ? 'available' : 'unknown',
    reason: null, observed_at: new Date(Date.now()).toISOString(), freshness: 'fresh', cached: false, products };
}
