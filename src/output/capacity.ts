import type { capacitySnapshot } from '../capacity.js';
import { text } from './text.js';
import { throttleLines } from '../throttle-output.js';
import type { ThrottleStatus } from '../throttle-schema.js';
export function renderCapacity(status: Awaited<ReturnType<typeof capacitySnapshot>> & { throttling?: Record<string, ThrottleStatus | undefined> }): string {
  const providers = status.products.map(({ product, quota }) => {
    const windows = quota.pools.flatMap(pool => {
      const entries = pool.windows.map(w => {
        const minutes = w.window_minutes;
        const duration = minutes === null ? 'window' : minutes % 1440 === 0 ? `${minutes / 1440}d` : minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
        return `${duration}: ${w.remaining_percent === null ? 'unknown' : `${w.remaining_percent}% left`}${w.state === 'open' ? '' : `, ${w.state === 'exhausted' ? 'exhausted' : 'expired'}`}${w.resets_at === null ? '' : `, resets ${w.resets_at.slice(5, 16).replace('T', ' ')}Z`}`;
      });
      if (pool.credits) entries.push(`credits ${pool.credits.unlimited === true ? 'unlimited' : pool.credits.has_credits === true ? 'available' : pool.credits.has_credits === false ? 'none' : 'unknown'}`);
      return entries;
    });
    if (quota.freshness === 'last_known') windows.push(`last known ${quota.age_seconds === null ? 'age unknown' : `${quota.age_seconds}s`}`);
    if (quota.ordinary_usage_allowed === false) windows.push('ordinary usage disallowed');
    if (quota.reason) windows.push(quota.reason);
    // Each provider remains one physical line, even when it has multiple quota pools.
    return `${product} ${quota.status}${windows.length ? ' · ' + windows.join(' · ') : ''}`;
  });
  providers.push(status.github ? `github ${status.github.remaining}/${status.github.limit} left · resets ${status.github.resets_at.slice(11, 16)} UTC · ${status.github.status ?? 'available'} · reserve ${status.github.reserve ?? 1500}` : 'github unknown');
  providers.push(status.githubGraphql ? `github graphql ${status.githubGraphql.remaining}/${status.githubGraphql.limit} left · resets ${status.githubGraphql.resets_at.slice(11, 16)} UTC · ${status.githubGraphql.status ?? 'available'} · reserve ${status.githubGraphql.reserve ?? 1500}` : 'github graphql unknown');
  return text(`capacity ${status.status} · ${status.freshness}`, { reason: status.reason, detail: status.detail },
    'Use advisory observations with configured role candidates; unknown capacity stays unknown. --format json for full facts.')
    .replace('\nnext:', `\n${[...providers, ...Object.values(status.throttling ?? {}).flatMap(throttleLines)].join('\n')}\nnext:`);
}
