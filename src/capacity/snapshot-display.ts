import type { CapacitySnapshot } from './schema.js';
import type { ThrottleReason } from '../config/throttle-schema.js';
import { creditValue, renderResets } from './quota-fact-display.js';
import { quotaSourceLines } from './source-display.js';

type Product = CapacitySnapshot['products'][number];
const isoHourStart = 11;
const isoMinuteEnd = 16;
const percentPrecision = 2;
const secondsPerMinute = 60;
const minutesPerDay = 1_440;
const minutesPerHour = 60;

export function quotaWindowLabel(minutes: number | null, window: string) {
  if (minutes === null) return window;
  if (minutes % minutesPerDay === 0) return `${minutes / minutesPerDay}d`;
  return minutes % minutesPerHour === 0 ? `${minutes / minutesPerHour}h` : `${minutes}m`;
}

function windowText(window: Product['quota']['pools'][number]['windows'][number]) {
  const label = quotaWindowLabel(window.window_minutes, window.label ?? 'window');
  if (window.state === 'expired_window') {
    const reset = window.resets_at ? ` at ${window.resets_at.slice(isoHourStart, isoMinuteEnd)}Z` : '';
    return `${label} window expired${reset}`;
  }
  return `${label} ${window.remaining_percent === null ? 'unknown' : `${Number(window.remaining_percent.toFixed(percentPrecision))}% left`}`;
}

const quotaReasons = {
  account_unattributed: 'account unattributed',
  quota_unavailable_for_account: 'quota unavailable for this account',
  quota_unavailable_from_ade: 'signed in · quota unavailable from ADE',
  cli_not_found: 'provider unavailable',
  not_logged_in: 'account signed out',
  account_disabled: 'account disabled',
  provider_error: 'quota read failed',
};

export function quotaDetails(quota: Product['quota'], includeRecovery = false) {
  const stale = quota.freshness === 'last_known';
  const windows = includeRecovery ? recoveryPools(quota, stale) : quota.pools.flatMap(pool => pool.windows.map(windowText));
  const age = snapshotAge(quota.age_seconds);
  const reason = quotaReasons[quota.reason as keyof typeof quotaReasons] ?? quota.reason;
  if (!includeRecovery && !windows.length) return [reason ?? 'quota unavailable', age].filter(Boolean).join(' · ');
  if (includeRecovery && quota.observed_at === null && !quota.pools.length) {
    return [reason, ...windows].filter(Boolean).join(' · ');
  }
  const time = age ?? 'snapshot time unavailable';
  return [windows.join(includeRecovery ? ' · ' : ' / '), reason, stale && 'last known', stale ? `${time} (stale)` : time].filter(Boolean).join(' · ');
}

function recoveryPools(quota: Product['quota'], stale: boolean) {
  const retained = stale ? ' (last known)' : '';
  const pools = quota.pools.flatMap((pool, index) => {
    const credit = pool.credits ? creditValue(pool.credits, undefined, false) : 'unknown';
    const prefix = quota.pools.length > 1 ? `pool ${index + 1} · ` : '';
    const windows = pool.windows.map(windowText).join(' / ');
    const credits = `credits ${credit}${credit === 'unknown' ? '' : retained}`;
    return prefix + [windows, credits].filter(Boolean).join(' · ');
  });
  if (!pools.length) pools.push('credits unknown');
  const resets = renderResets(quota.resets, undefined, true);
  return [...pools, resets + (quota.resets?.available_count != null || quota.resets?.expires_at.length ? retained : '')];
}

function snapshotAge(seconds: number | null) {
  if (seconds === null) return;
  if (seconds < 0) return 'snapshot time is in the future';
  return seconds >= secondsPerMinute ? `snapshot ${Math.floor(seconds / secondsPerMinute)} min ago` : `snapshot ${seconds} s ago`;
}

type Threshold = Pick<ThrottleReason, 'bucket' | 'remaining' | 'below' | 'strategy' | 'cap' | 'affectedRoles' | 'freshness'> & { recovery: number };

export function thresholdLine(reason: Threshold) {
  const duration = quotaWindowLabel(Number(reason.bucket.split('/')[1]), 'window');
  const balance = reason.remaining === null ? `${duration} balance unavailable` : `${duration} ${reason.remaining}% left`;
  const threshold = reason.remaining !== null && reason.remaining < reason.below
    ? `${balance}, below ${reason.below}%`
    : `${balance}, recovers at ${reason.recovery}%`;
  return [reason.strategy, threshold,
    reason.cap !== null && `implementer cap ${reason.cap}`,
    reason.strategy === 'stop' && reason.affectedRoles?.length && `affects ${reason.affectedRoles.join(', ')}`,
    reason.freshness === 'last_known' && 'last known'].filter(Boolean).join(' · ');
}

type AccountThreshold = Threshold & Pick<ThrottleReason, 'selectedRemedy' | 'displayRoutes'> & { account?: string | null };

function remedyLine(action: AccountThreshold) {
  if (action.freshness !== 'fresh') return [];
  if (action.selectedRemedy === 'credits') return ['  Throttling: continue configured profile on credits'];
  return action.strategy === 'reset' ? ['  Throttling: reset planned'] : [];
}

export function snapshotLines(snapshot: CapacitySnapshot, actions: AccountThreshold[] = []) {
  const rows = snapshot.products.flatMap(row => {
    const account = row.scope?.account;
    const label = account ? `${row.product} [${row.scope?.label ?? account}]` : row.product;
    const refresh = snapshot.refresh?.find(result => result.product === row.product && result.account === (account ?? null));
    const selected = row.scope?.selected_for_launch ? 'selected · ' : '';
    const advanced = refresh?.advanced ? ' · refreshed' : '';
    const policy = actions.filter(action => action.bucket.startsWith(row.product + '/') && (action.account ?? null) === (account ?? null));
    const summary = [`${label} · ${selected}${quotaDetails(row.quota, true)}${advanced}`, ...policy.map(thresholdLine)].join(' · ');
    return [summary, ...new Set(policy.filter(action => snapshot.source === 'builtin' || action.displayRoutes).flatMap(remedyLine))];
  });
  const count = (quota: CapacitySnapshot['github']) => quota ? `${quota.remaining}/${quota.limit}` : 'unknown';
  const refresh = snapshot.refresh && !snapshot.refresh.some(row => row.advanced) ? 'Refresh: no newer snapshot returned' : undefined;
  return [...quotaSourceLines(snapshot), ...rows, ...[refresh, snapshot.refresh_command && `Refresh: ${snapshot.refresh_command}`].filter(Boolean),
    `GitHub REST ${count(snapshot.github)} · GraphQL ${count(snapshot.githubGraphql)}`];
}
