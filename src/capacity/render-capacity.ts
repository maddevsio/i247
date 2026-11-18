import type { ciOccupancyReport } from '../ci/ci-occupancy.js';
import type { capacitySnapshot } from './capacity.js';
import { text } from '../output/text.js';
import { throttleLines } from '../throttle/throttle-output.js';
import type { CapacitySnapshot } from './capacity-schema.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';
export function renderCapacity(status: Awaited<ReturnType<typeof capacitySnapshot>> & { ci_occupancy?: ReturnType<typeof ciOccupancyReport>; throttling?: Record<string, ThrottleStatus | undefined> }): string {
  const providers = status.products.map(({ product, quota }) => {
    // Each provider remains one physical line, even when it has multiple quota pools.
    return `${product} ${quota.status} · ${capacityQuotaDetails(quota).join(' · ')}`;
  });
  providers.push(status.github ? `github ${status.github.remaining}/${status.github.limit} left · resets ${status.github.resets_at.slice(11, 16)} UTC · ${status.github.status ?? 'available'} · reserve ${status.github.reserve ?? 1500}` : 'github unknown');
  providers.push(status.githubGraphql ? `github graphql ${status.githubGraphql.remaining}/${status.githubGraphql.limit} left · resets ${status.githubGraphql.resets_at.slice(11, 16)} UTC · ${status.githubGraphql.status ?? 'available'} · reserve ${status.githubGraphql.reserve ?? 1500}` : 'github graphql unknown');
  return text(`capacity ${status.status} · ${status.freshness}`, { ci_occupancy: status.ci_occupancy, reason: status.reason, detail: status.detail },
    'Use advisory observations with configured role candidates; unknown capacity stays unknown. --format json for full facts.')
    .replace('\nnext:', `\n${[...providers, ...Object.values(status.throttling ?? {}).flatMap(throttleLines)].join('\n')}\nnext:`);
}

function renderCredits(credits: NonNullable<CapacitySnapshot['products'][number]['quota']['pools'][number]['credits']>): string {
  if (credits.unlimited === true) return 'credits unlimited';
  if (credits.balance != null) {
    const value = credits.balance;
    return `credits ${value >= 1000 ? `${(value / 1000).toFixed(1)}K` : String(value)}`;
  }
  return `credits ${credits.has_credits === true ? 'available' : credits.has_credits === false ? 'none' : 'unknown'}`;
}

/** Shared observed quota detail; pool ordinals preserve source order without inventing identities. */
export function capacityQuotaDetails(quota: CapacitySnapshot['products'][number]['quota'], distinguishPools = false): string[] {
  const windows = quota.pools.flatMap((pool, index) => {
    const entries = pool.windows.map(w => {
      const minutes = w.window_minutes;
      const duration = minutes === null ? 'window' : minutes % 1440 === 0 ? `${minutes / 1440}d` : minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
      return `${duration}: ${w.remaining_percent === null ? 'unknown' : `${w.remaining_percent}% left`}${w.state === 'open' ? '' : `, ${w.state === 'exhausted' ? 'exhausted' : 'expired'}`}${w.resets_at === null ? '' : `, resets ${w.resets_at.slice(5, 16).replace('T', ' ')}Z`}`;
    });
    if (pool.credits) entries.push(renderCredits(pool.credits));
    return distinguishPools && quota.pools.length > 1 ? [`pool ${index + 1}: ${entries.join(' · ')}`] : entries;
  });
  const resets = quota.resets;
  windows.push(`resets: ${resets?.available_count ?? 'unknown'}${resets && resets.expires_at.length > 0 ? ` (${resets.expires_at.slice(0, 3).map(value => value.slice(5, 10)).join(', ')})` : ''}`);
  if (!quota.pools.some(pool => pool.credits)) windows.push('credits unknown');
  if (quota.freshness === 'last_known') windows.push(`last known ${quota.age_seconds === null ? 'age unknown' : `${quota.age_seconds}s`}`);
  if (quota.ordinary_usage_allowed === false) windows.push('ordinary usage disallowed');
  if (quota.reason) windows.push(quota.reason);
  return windows;
}
