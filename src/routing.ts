import type { FactoryConfig } from './config.js';
import type { CapacitySnapshot } from './capacity-schema.js';

/** Project configured candidates against advisory observations without authorizing launch. */
export function routingProjection(config: FactoryConfig, snapshot: CapacitySnapshot) {
  return Object.fromEntries(Object.entries(config.roles).map(([role, settings]) => {
    const candidates = (settings.candidates ?? []).map(candidate => {
      const quota = snapshot.products.find(product => product.product === candidate.provider)?.quota;
      const stale = snapshot.freshness === 'stale' || quota?.freshness === 'last_known' || (quota?.age_seconds !== null && quota?.age_seconds !== undefined && (quota.age_seconds < 0 || quota.age_seconds > 300));
      const windows = quota?.pools.flatMap(pool => pool.windows) ?? [];
      let disposition: 'available' | 'exhausted' | 'unavailable' | 'stale' | 'unknown' = 'unknown';
      let reason = 'No fresh explicit availability observation';
      if (stale) { disposition = 'stale'; reason = 'Capacity observation is stale; refresh it'; }
      else if (snapshot.freshness === 'fresh' && quota?.observed_at && quota.status === 'unavailable') { disposition = 'unavailable'; reason = 'Provider observation reports unavailable'; }
      else if (snapshot.freshness === 'fresh' && quota?.observed_at && quota.status === 'available' && (quota.ordinary_usage_allowed === false || windows.some(window => window.state === 'exhausted'))) {
        disposition = 'exhausted'; reason = 'Fresh quota observation reports exhaustion';
      } else if (snapshot.freshness === 'fresh' && quota?.observed_at && quota.status === 'available' && (quota.ordinary_usage_allowed === true || windows.some(window => window.state === 'open' && window.remaining_percent !== null && window.remaining_percent > 0))) {
        disposition = 'available'; reason = 'Fresh quota observation explicitly permits ordinary usage';
      }
      return { ...candidate, disposition, reason, evidence: { source: quota?.source ?? snapshot.source, observed_at: quota?.observed_at ?? snapshot.observed_at, freshness: stale ? 'stale' : quota?.freshness ?? snapshot.freshness } };
    });
    return [role, { candidates, next: candidates.some(candidate => candidate.disposition === 'available')
      ? 'Consider available candidates in declared order; T3 selects and launches the runtime.'
      : 'Wait for or refresh capacity observations; no candidate is verifiably available.' }];
  }));
}
