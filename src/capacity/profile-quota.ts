import type { CapacitySnapshot } from './schema.js';

/** T3 profile routing uses the exact provider instance ID as its selector. */
export function profileQuota(snapshot: CapacitySnapshot, profile: { provider: string; model: string; options?: Record<string, unknown> }, localOrca = false) {
  if (snapshot.source !== 'ade') return snapshot.products.find(row => row.product === profile.provider);
  const matches = snapshot.products.filter(row => snapshot.ade === 't3' ? row.scope?.account === profile.provider
    : localOrca && snapshot.ade === 'orca' && !Object.keys(profile.options ?? {}).length && row.product === profile.provider
      && row.scope?.host === 'local' && row.scope.selected_for_launch === true);
  if (matches.length !== 1) return undefined;
  const [row] = matches;
  const pools = row.quota.pools.map(pool => ({
    ...pool, windows: pool.windows.filter(window => !window.model_ids || window.model_ids.includes(profile.model)),
  }));
  return { ...row, quota: { ...row.quota, pools } };
}
