import type { CapacitySnapshot } from './schema.js';
import { compactQuotaMessages, localeMessages } from '../locales/locale-catalog.js';

type Quota = CapacitySnapshot['products'][number]['quota'];
const isoMonthStart = 5;
const isoDateEnd = 10;
const creditsPerThousand = 1_000;
const displayedResetExpiryLimit = 3;

export type Display = { language: string; timezone: string };

export function quotaWords(language?: string) {
  return localeMessages(language ?? 'en').quota;
}

export function unknown(display: Display | undefined) {
  return quotaWords(display?.language).unknown;
}

export function resetTime(value: string | null, display: Display) {
  if (value === null) return unknown(display);
  return localeMessages(display.language).resetTime(value, display.timezone);
}

export function creditValue(credits: NonNullable<Quota['pools'][number]['credits']>, display: Display | undefined, abbreviate = !display) {
  const words = quotaWords(display?.language);
  if (credits.unlimited === true) return words.credit.unlimited;
  if (credits.balance != null) {
    const value = credits.balance;
    return abbreviate && value >= creditsPerThousand ? `${(value / creditsPerThousand).toFixed(1)}K` : String(value);
  }
  if (credits.has_credits === true) return words.credit.available;
  return credits.has_credits === false ? words.credit.none : words.unknown;
}

export function renderResets(resets: Quota['resets'], display: Display | undefined, compact = false) {
  const label = display ? quotaWords(display.language).resets : compactQuotaMessages.resets;
  const dates = resets?.expires_at ?? [];
  const expiries = (compact ? dates : dates.slice(0, displayedResetExpiryLimit)).map(value => display ? resetTime(value, display) : value.slice(isoMonthStart, isoDateEnd));
  if (compact) return `banked resets ${resets?.available_count ?? unknown(display)}${expiries.length ? ` (expires ${expiries.join(', ')})` : ''}`;
  return `${label}: ${resets?.available_count ?? unknown(display)}${expiries.length ? ` (${expiries.join(', ')})` : ''}`;
}
