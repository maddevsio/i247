import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { ThrottleStatus } from '../throttle/throttle-schema.js';

function windowLabel(minutes: number | null) {
  if (minutes === null) return 'window';
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
}

export function capacityProductBrief({ product, quota }: CapacitySnapshot['products'][number]) {
  const windows = quota.pools.flatMap(pool => pool.windows.map(window => {
    return `${windowLabel(window.window_minutes)} ${window.remaining_percent === null ? 'unknown' : `${Math.round(window.remaining_percent)}% left`} ${window.state} reset ${window.resets_at ? `${window.resets_at.slice(0, 16)}Z` : 'unknown'}`;
  }));
  return `${product} ${quota.status}${windows.length ? ` ${windows.join(' / ')}` : ''}`;
}

/** Stable quota values for sensor digests; observation times and ages are omitted. */
export function capacityBrief(data: CapacitySnapshot & { throttling?: Record<string, ThrottleStatus | undefined> }) {
  const parts = data.products.map(capacityProductBrief);
  for (const [label, quota] of [['REST', data.github], ['GraphQL', data.githubGraphql]] as const) {
    parts.push(`GitHub ${label} ${quota ? `${quota.remaining}/${quota.limit}` : 'unknown'}`);
  }
  for (const status of Object.values(data.throttling ?? {})) parts.push(`throttle ${status?.mode ?? 'unknown'}`);
  return parts.join(' · ');
}
