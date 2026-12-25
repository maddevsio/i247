import { quotaWindowLabel } from '../capacity/snapshot-display.js';
import type { CapacitySnapshot } from '../capacity/schema.js';
import type { FactoryConfig } from '../config/config.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';
import { accountThresholds, projectedThrottle } from '../throttle/runtime.js';

const isoMinuteEnd = 16;

type Restriction = { provider?: string; roles?: string[]; windowMinutes: number; reset: string | null; action: string };
type CapacityData = CapacitySnapshot & { accountThresholds?: ReturnType<typeof accountThresholds>; capacityRestrictions?: Restriction[]; throttling?: Record<string, ThrottleStatus | undefined> };

/** Read-only display policy for the acquired OpenCode quota. */
export function roleCapacityRestrictions(config: FactoryConfig, snapshot: CapacitySnapshot): Restriction[] {
  const reasons = projectedThrottle(config, snapshot)?.reasons ?? [];
  return reasons.filter(reason => snapshot.source === 'ade' ? !reason.visibilityOnly && !!reason.affectedRoles?.length && !reason.bucket.startsWith('github/')
    : reason.bucket.startsWith('opencode/') && reason.remaining === 0)
    .map(reason => ({ ...(snapshot.source === 'ade' && { provider: reason.bucket.split('/')[0], roles: reason.affectedRoles }), windowMinutes: Number(reason.bucket.split('/')[1]), reset: reason.reset, action: reason.selectedRemedy ?? reason.strategy }));
}


export function capacityProductBrief({ product, quota }: CapacitySnapshot['products'][number], status: string = quota.status) {
  return `${product} ${capacityProductDetails(quota, status)}`;
}

function capacityProductDetails(quota: CapacitySnapshot['products'][number]['quota'], status: string) {
  const windows = quota.pools.flatMap(pool => pool.windows.map(window => {
    const duration = quotaWindowLabel(window.window_minutes, 'window');
    const label = window.label ? `${window.label} ${duration}` : duration;
    return `${label} ${window.remaining_percent === null ? 'unknown' : `${window.remaining_percent}% left`} ${window.state} reset ${window.resets_at ? `${window.resets_at.slice(0, isoMinuteEnd)}Z` : 'unknown'}`;
  }));
  return `${status}${windows.length ? ` ${windows.join(' / ')}` : ''}`;
}

function displayedStatus(product: CapacitySnapshot['products'][number], restrictions: Restriction[] | undefined) {
  const blocking = restrictions?.some(rule => !rule.provider || rule.provider === 'opencode');
  return product.product === 'opencode' && blocking ? 'ordinary quota restricted' : product.quota.status;
}

function roleSuffix(roles: string[] | undefined) {
  return roles?.length ? ' for ' + roles.join(', ') : '';
}

function capacityProductLines(data: CapacityData) {
  return data.products.map(row => {
    const status = displayedStatus(row, data.capacityRestrictions);
    return capacityProductBrief(row, data.capacityRestrictions && row.quota.reason ? `${status} (${row.quota.reason})` : status);
  });
}

function githubLines(data: CapacityData) {
  const quota = (value: CapacityData['github']) => value ? `${value.remaining}/${value.limit}` : 'unknown';
  return [`GitHub REST ${quota(data.github)}`, `GitHub GraphQL ${quota(data.githubGraphql)}`];
}

/** Stable quota values for sensor digests; observation times and ages are omitted. */
export function capacityBrief(data: CapacityData) {
  const restrictions = data.capacityRestrictions;
  const parts = capacityProductLines(data);
  if (restrictions && data.reason) parts.push(`quota observation: ${data.reason}`);
  for (const { provider, roles, windowMinutes, reset, action } of restrictions ?? []) {
    const hint = action === 'notify' ? ' (wait for reset or use a verified eligible alternative)' : '';
    parts.push(`${provider ?? 'OpenCode'} ${quotaWindowLabel(windowMinutes, 'window')} blocking window, reset ${reset ?? 'unknown'}, policy action: ${action}${roleSuffix(roles)}${hint}`);
  }
  parts.push(...githubLines(data));
  for (const status of Object.values(data.throttling ?? {})) parts.push(`throttle ${status?.mode ?? 'unknown'}`);
  return parts.join(' · ');
}
