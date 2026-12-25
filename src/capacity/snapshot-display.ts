import type { CapacitySnapshot } from './schema.js';
import type { ThrottleReason } from '../config/throttle-schema.js';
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
  if (window.state === 'expired_window') return `${label} window expired at ${window.resets_at?.slice(isoHourStart, isoMinuteEnd)}Z`;
  return `${label} ${window.remaining_percent === null ? 'unknown' : `${Number(window.remaining_percent.toFixed(percentPrecision))}% left`}`;
}

const quotaReasons = {
  quota_unavailable_for_account: 'quota unavailable for this account',
  quota_unavailable_from_ade: 'signed in · quota unavailable from ADE',
  cli_not_found: 'provider unavailable',
  not_logged_in: 'account signed out',
  account_disabled: 'account disabled',
  provider_error: 'quota read failed',
};

export function quotaDetails(quota: Product['quota']) {
  const windows = quota.pools.flatMap(pool => pool.windows.map(windowText));
  const age = snapshotAge(quota.age_seconds);
  const stale = quota.freshness === 'last_known';
  const reason = quotaReasons[quota.reason as keyof typeof quotaReasons] ?? quota.reason;
  if (!windows.length) return [reason ?? 'quota unavailable', age].filter(Boolean).join(' · ');
  const time = age ?? 'snapshot time unavailable';
  return [windows.join(' / '), reason, stale && 'last known', stale ? `${time} (stale)` : time].filter(Boolean).join(' · ');
}

function snapshotAge(seconds: number | null) {
  if (seconds === null) return;
  if (seconds < 0) return 'snapshot time is in the future';
  return seconds >= secondsPerMinute ? `snapshot ${Math.floor(seconds / secondsPerMinute)} min ago` : `snapshot ${seconds} s ago`;
}

type Threshold = Pick<ThrottleReason, 'bucket' | 'remaining' | 'below' | 'strategy' | 'cap' | 'affectedRoles' | 'freshness'>;

export function thresholdLine(reason: Threshold) {
  const duration = quotaWindowLabel(Number(reason.bucket.split('/')[1]), 'window');
  return [reason.strategy, `${duration} ${reason.remaining}% left, below ${reason.below}%`,
    reason.cap !== null && `implementer cap ${reason.cap}`,
    reason.strategy === 'stop' && reason.affectedRoles?.length && `affects ${reason.affectedRoles.join(', ')}`,
    reason.freshness === 'last_known' && 'last known'].filter(Boolean).join(' · ');
}

type AccountThreshold = Threshold & { account?: string | null };

export function snapshotLines(snapshot: CapacitySnapshot, actions: AccountThreshold[] = []) {
  const rows = snapshot.products.map(row => {
    const account = row.scope?.account;
    const multiple = snapshot.products.some(other => other !== row && other.product === row.product);
    const label = multiple && account ? `${row.product} [${row.scope?.label ?? account}]` : row.product;
    const refresh = snapshot.refresh?.find(result => result.product === row.product && result.account === (account ?? null));
    const selected = row.scope?.selected_for_launch ? 'selected · ' : '';
    const advanced = refresh?.advanced ? ' · refreshed' : '';
    const policy = actions.filter(action => action.bucket.startsWith(row.product + '/') && (action.account ?? null) === (account ?? null))
      .map(thresholdLine);
    return [`${label} · ${selected}${quotaDetails(row.quota)}${advanced}`, ...policy].join(' · ');
  });
  const count = (quota: CapacitySnapshot['github']) => quota ? `${quota.remaining}/${quota.limit}` : 'unknown';
  const refresh = snapshot.refresh && !snapshot.refresh.some(row => row.advanced) ? 'Refresh: no newer snapshot returned' : undefined;
  return [...quotaSourceLines(snapshot), ...rows, ...[refresh, snapshot.refresh_command && `Refresh: ${snapshot.refresh_command}`].filter(Boolean),
    `GitHub REST ${count(snapshot.github)} · GraphQL ${count(snapshot.githubGraphql)}`];
}
