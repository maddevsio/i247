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

type Quota = CapacitySnapshot['products'][number]['quota'];
type Display = { language: string; timezone: string };

function quotaWords(language?: string) {
  return language?.startsWith('ru')
    ? { unknown: 'неизвестно', ageUnknown: 'возраст неизвестен', unlimited: 'без ограничений', available: 'есть', none: 'нет', credits: 'Кредиты', pool: 'Пул', remaining: 'осталось', reset: 'сброс', expired: 'окно истекло', resets: 'Банк RESET', lastKnown: 'Последние известные данные' }
    : { unknown: 'unknown', ageUnknown: 'age unknown', unlimited: 'unlimited', available: 'available', none: 'none', credits: 'Credits', pool: 'Pool', remaining: 'remaining', reset: 'reset', expired: 'expired window', resets: 'RESET bank', lastKnown: 'last known' };
}

function unknown(display: Display | undefined) {
  return quotaWords(display?.language).unknown;
}

function duration(minutes: number | null, ru = false) {
  if (minutes === null) return ru ? 'окно' : 'window';
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
}

export function resetTime(value: string | null, display: Display) {
  if (value === null) return unknown(display);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: display.timezone,
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset',
  }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
  return `${parts.day}.${parts.month} ${parts.hour}:${parts.minute} ${parts.timeZoneName}`;
}

function creditValue(credits: NonNullable<Quota['pools'][number]['credits']>, display: Display | undefined) {
  const words = quotaWords(display?.language);
  if (credits.unlimited === true) return words.unlimited;
  if (credits.balance != null) {
    const value = credits.balance;
    return !display && value >= 1000 ? `${(value / 1000).toFixed(1)}K` : String(value);
  }
  if (credits.has_credits === true) return words.available;
  return credits.has_credits === false ? words.none : words.unknown;
}

export function capacityWindowLine(window: Quota['pools'][number]['windows'][number], display: Display | undefined) {
  const label = duration(window.window_minutes, display?.language.startsWith('ru'));
  if (display) {
    const words = quotaWords(display.language);
    const remaining = window.remaining_percent === null ? unknown(display) : `${window.remaining_percent}%`;
    const state = window.state === 'expired_window' ? ` · ${words.expired}` : '';
    return `${label}: ${words.remaining} ${remaining} · ${words.reset} ${resetTime(window.resets_at, display)}${state}`;
  }
  return `${label}: ${window.remaining_percent === null ? 'unknown' : `${window.remaining_percent}% left`}${window.state === 'open' ? '' : `, ${window.state === 'exhausted' ? 'exhausted' : 'expired'}`}${window.resets_at === null ? '' : `, resets ${window.resets_at.slice(5, 16).replace('T', ' ')}Z`}`;
}

function renderResets(resets: Quota['resets'], display: Display | undefined) {
  const label = display ? quotaWords(display.language).resets : 'resets';
  const expiries = resets?.expires_at.slice(0, 3).map(value => display ? resetTime(value, display) : value.slice(5, 10)) ?? [];
  return `${label}: ${resets?.available_count ?? unknown(display)}${expiries.length ? ` (${expiries.join(', ')})` : ''}`;
}

/** Shared quota facts; SUP adds local times and source-order pool ordinals, never source identities. */
export function capacityQuotaDetails(quota: Quota, display?: Display): string[] {
  const words = quotaWords(display?.language);
  const creditLabel = display ? words.credits : 'credits';
  const windows = quota.pools.flatMap((pool, index) => {
    const prefix = display && quota.pools.length > 1 ? `${words.pool} ${index + 1} · ` : '';
    const entries = pool.windows.map(window => `${prefix}${capacityWindowLine(window, display)}`);
    if (pool.credits) entries.push(`${prefix}${creditLabel} ${creditValue(pool.credits, display)}`);
    return entries;
  });
  windows.push(renderResets(quota.resets, display));
  if (!quota.pools.some(pool => pool.credits)) windows.push(`${creditLabel} ${unknown(display)}`);
  if (quota.freshness === 'last_known') windows.push(`${words.lastKnown} ${quota.age_seconds === null ? words.ageUnknown : `${quota.age_seconds}s`}`);
  if (quota.ordinary_usage_allowed === false && !display) windows.push('ordinary usage disallowed');
  if (quota.reason) windows.push(quota.reason);
  return windows;
}
