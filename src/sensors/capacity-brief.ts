import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { ThrottleStatus } from '../throttle/throttle-schema.js';

/** Stable quota values for sensor digests; observation times and ages are omitted. */
export function capacityBrief(data: CapacitySnapshot & { throttling?: Record<string, ThrottleStatus | undefined> }) {
  const parts = data.products.map(({ product, quota }) => {
    const windows = quota.pools.flatMap(pool => pool.windows.map(window => {
      const minutes = window.window_minutes;
      const duration = minutes === null ? 'window' : minutes % 1440 === 0 ? `${minutes / 1440}d` : `${minutes}m`;
      return `${duration} ${window.remaining_percent === null ? 'unknown' : `${Math.round(window.remaining_percent)}% left`} ${window.state}`;
    }));
    return `${product} ${quota.status}${windows.length ? ` ${windows.join(' / ')}` : ''}`;
  });
  for (const [label, quota] of [['REST', data.github], ['GraphQL', data.githubGraphql]] as const) {
    parts.push(`GitHub ${label} ${quota ? `${quota.remaining}/${quota.limit}` : 'unknown'}`);
  }
  for (const status of Object.values(data.throttling ?? {})) parts.push(`throttle ${status?.mode ?? 'unknown'}`);
  return parts.join(' · ');
}
