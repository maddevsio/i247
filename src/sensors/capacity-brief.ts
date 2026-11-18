import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { FactoryConfig } from '../config/config.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';
import { projectedThrottle } from '../throttle/throttle-runtime.js';

type Restriction = { windowMinutes: number; reset: string | null; action: string };
type CapacityData = CapacitySnapshot & { capacityRestrictions?: Restriction[]; throttling?: Record<string, ThrottleStatus | undefined> };

/** Read-only display policy for the acquired OpenCode quota. */
export function roleCapacityRestrictions(config: FactoryConfig, snapshot: CapacitySnapshot): Restriction[] {
  const reasons = projectedThrottle(config, snapshot)?.reasons ?? [];
  return reasons.filter(reason => reason.bucket.startsWith('opencode/') && reason.remaining === 0)
    .map(reason => ({ windowMinutes: Number(reason.bucket.split('/')[1]), reset: reason.reset, action: reason.selectedRemedy ?? reason.strategy }));
}

function windowLabel(minutes: number | null) {
  if (minutes === null) return 'window';
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
}

export function capacityProductBrief({ product, quota }: CapacitySnapshot['products'][number], status: string = quota.status) {
  const windows = quota.pools.flatMap(pool => pool.windows.map(window => {
    return `${windowLabel(window.window_minutes)} ${window.remaining_percent === null ? 'unknown' : `${Math.round(window.remaining_percent)}% left`} ${window.state} reset ${window.resets_at ? `${window.resets_at.slice(0, 16)}Z` : 'unknown'}`;
  }));
  return `${product} ${status}${windows.length ? ` ${windows.join(' / ')}` : ''}`;
}

/** Stable quota values for sensor digests; observation times and ages are omitted. */
export function capacityBrief(data: CapacityData) {
  const restrictions = data.capacityRestrictions;
  const parts = data.products.map(product => {
    if (!restrictions) return capacityProductBrief(product);
    const { quota } = product;
    const status = product.product === 'opencode' && restrictions.length ? 'ordinary quota restricted' : quota.status;
    const cause = quota.reason ? ` (${quota.reason})` : '';
    return capacityProductBrief(product, status + cause);
  });
  if (restrictions && data.reason) parts.push(`quota observation: ${data.reason}`);
  for (const { windowMinutes, reset, action } of restrictions ?? []) {
    const hint = action === 'notify' ? ' (wait for reset or use a verified eligible alternative)' : '';
    parts.push(`OpenCode ${windowLabel(windowMinutes)} blocking window, reset ${reset ?? 'unknown'}, policy action: ${action}${hint}`);
  }
  for (const [label, quota] of [['REST', data.github], ['GraphQL', data.githubGraphql]] as const) {
    parts.push(`GitHub ${label} ${quota ? `${quota.remaining}/${quota.limit}` : 'unknown'}`);
  }
  for (const status of Object.values(data.throttling ?? {})) parts.push(`throttle ${status?.mode ?? 'unknown'}`);
  return parts.join(' · ');
}
