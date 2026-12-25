import type { ciOccupancyReport } from '../ci/occupancy.js';
import type { capacitySnapshot } from './capacity.js';
import { quotaWindowLabel, snapshotLines } from './snapshot-display.js';
import { quotaSourceLines } from './source-display.js';
import { text } from '../output/text.js';
import { throttleLines } from '../throttle/output.js';
import type { CapacitySnapshot } from './schema.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';
import { compactQuotaMessages, localeMessages } from '../locales/locale-catalog.js';
const isoMonthStart = 5;
const isoDateEnd = 10;
const isoHourStart = 11;
const isoMinuteEnd = 16;
const defaultReserve = 1_500;
const creditsPerThousand = 1_000;
const displayedResetExpiryLimit = 3;

function renderGithubQuota(label: string, quota: CapacitySnapshot['github']) {
  if (!quota) return `${label} unknown`;
  const reset = quota.resets_at.slice(isoHourStart, isoMinuteEnd);
  return `${label} ${quota.remaining}/${quota.limit} left · resets ${reset} UTC · ${quota.status ?? 'available'} · reserve ${quota.reserve ?? defaultReserve}`;
}

export function renderCapacity(status: Awaited<ReturnType<typeof capacitySnapshot>> & { ci_occupancy?: ReturnType<typeof ciOccupancyReport>; throttling?: Record<string, ThrottleStatus | undefined>; accountThresholds?: Parameters<typeof snapshotLines>[1] }): string {
  const rows = status.source_selection ? snapshotLines(status, status.accountThresholds) : legacyCapacityLines(status);
  return text(`capacity ${status.status} · ${status.freshness}`, { ci_occupancy: status.ci_occupancy, reason: status.reason, detail: status.detail },
    'Use advisory observations with configured role candidates; unknown capacity stays unknown. --format json for full facts.')
    .replace('\nnext:', `\n${[...rows, ...Object.values(status.throttling ?? {}).flatMap(throttleLines)].join('\n')}\nnext:`);
}

function legacyCapacityLines(status: CapacitySnapshot) {
  const providers = status.products.map(({ product, quota, scope }) => {
    // Each provider remains one physical line, even when it has multiple quota pools.
    const label = scope?.account && status.products.filter(row => row.product === product).length > 1
      ? `${product} [${scope.label ?? scope.account}]` : product;
    return `${label} ${quota.status} · ${capacityQuotaDetails(quota).join(' · ')}`;
  });
  const source = status.source === 'ade' ? quotaSourceLines(status) : [];
  return [...source, ...providers, renderGithubQuota('github', status.github), renderGithubQuota('github graphql', status.githubGraphql)];
}

type Quota = CapacitySnapshot['products'][number]['quota'];
type Display = { language: string; timezone: string };

function quotaWords(language?: string) {
  return localeMessages(language ?? 'en').quota;
}

function unknown(display: Display | undefined) {
  return quotaWords(display?.language).unknown;
}

export function resetTime(value: string | null, display: Display) {
  if (value === null) return unknown(display);
  return localeMessages(display.language).resetTime(value, display.timezone);
}

function creditValue(credits: NonNullable<Quota['pools'][number]['credits']>, display: Display | undefined) {
  const words = quotaWords(display?.language);
  if (credits.unlimited === true) return words.credit.unlimited;
  if (credits.balance != null) {
    const value = credits.balance;
    return !display && value >= creditsPerThousand ? `${(value / creditsPerThousand).toFixed(1)}K` : String(value);
  }
  if (credits.has_credits === true) return words.credit.available;
  return credits.has_credits === false ? words.credit.none : words.unknown;
}

export function capacityWindowLine(window: Quota['pools'][number]['windows'][number], display: Display | undefined, unspecifiedLabel?: string) {
  const words = quotaWords(display?.language);
  const label = quotaWindowLabel(window.window_minutes, unspecifiedLabel ?? words.window.label);
  if (display) {
    const remaining = window.remaining_percent === null ? unknown(display) : `${window.remaining_percent}%`;
    const state = window.state === 'expired_window' ? ` · ${words.window.expired}` : '';
    return `${label}: ${words.window.remaining} ${remaining} · ${words.window.reset} ${resetTime(window.resets_at, display)}${state}`;
  }
  const copy = compactQuotaMessages;
  return `${label}: ${window.remaining_percent === null ? words.unknown : `${window.remaining_percent}% ${copy.left}`}${window.state === 'open' ? '' : `, ${window.state === 'exhausted' ? copy.exhausted : copy.expired}`}${window.resets_at === null ? '' : `, ${copy.resets} ${window.resets_at.slice(isoMonthStart, isoMinuteEnd).replace('T', ' ')}Z`}`;
}

function renderResets(resets: Quota['resets'], display: Display | undefined) {
  const label = display ? quotaWords(display.language).resets : compactQuotaMessages.resets;
  const expiries = resets?.expires_at.slice(0, displayedResetExpiryLimit).map(value => display ? resetTime(value, display) : value.slice(isoMonthStart, isoDateEnd)) ?? [];
  return `${label}: ${resets?.available_count ?? unknown(display)}${expiries.length ? ` (${expiries.join(', ')})` : ''}`;
}

/** Shared quota facts; SUP adds local times and source-order pool ordinals, never source identities. */
export function capacityQuotaDetails(quota: Quota, display?: Display, summarizedWindow?: Quota['pools'][number]['windows'][number]): string[] {
  const words = quotaWords(display?.language);
  const creditLabel = display ? words.credit.label : compactQuotaMessages.credits;
  const windowLabel = quota.source === 'opencode.zen_go_usage' ? words.window.monthly : undefined;
  const windows = quota.pools.flatMap((pool, index) => {
    const prefix = display && quota.pools.length > 1 ? `${words.pool} ${index + 1} · ` : '';
    const entries = pool.windows.filter(window => window !== summarizedWindow).map(window => `${prefix}${capacityWindowLine(window, display, windowLabel)}`);
    if (pool.credits) entries.push(`${prefix}${creditLabel} ${creditValue(pool.credits, display)}`);
    return entries;
  });
  windows.push(renderResets(quota.resets, display));
  if (!quota.pools.some(pool => pool.credits)) windows.push(`${creditLabel} ${unknown(display)}`);
  if (quota.freshness === 'last_known') windows.push(`${words.lastKnown.label} ${quota.age_seconds === null ? words.lastKnown.ageUnknown : `${quota.age_seconds}s`}`);
  if (quota.ordinary_usage_allowed === false && !display) windows.push(compactQuotaMessages.ordinaryUsageDisallowed);
  if (quota.reason) windows.push(quota.reason);
  return windows;
}
