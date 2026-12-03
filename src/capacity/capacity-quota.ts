import { percentScale } from '../model/percent.js';
import { quotaUsedPercentLimit, type CapacitySnapshot } from './capacity-schema.js';

export const fullQuotaPercent = percentScale;
const maxOpenQuotaPercent = fullQuotaPercent - 1;

export type ProductQuota = CapacitySnapshot['products'][number];
export class QuotaFailure extends Error {
  constructor(readonly reason: NonNullable<ProductQuota['quota']['reason']>) { super(reason); }
}
export function quotaReason(error: unknown): NonNullable<ProductQuota['quota']['reason']> {
  if (error instanceof QuotaFailure) return error.reason;
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'credentials_unavailable' : 'schema_mismatch';
}
export function failedQuota(reason: NonNullable<ProductQuota['quota']['reason']>): ProductQuota['quota'] {
  return { status: 'unknown', reason, source: null, observed_at: null, ordinary_usage_allowed: null, freshness: null, age_seconds: null, pools: [] };
}
export function observedQuota(source: ProductQuota['quota']['source'], pools: ProductQuota['quota']['pools'], allowed: boolean | null): ProductQuota['quota'] {
  return { status: 'available', reason: null, source, observed_at: new Date(Date.now()).toISOString(), ordinary_usage_allowed: allowed, freshness: 'live', age_seconds: 0, pools };
}
export function quotaWindow(minutes: number | null, used: number, resets: string | null): ProductQuota['quota']['pools'][number]['windows'][number] {
  const expired = resets !== null && Date.parse(resets) <= Date.now();
  const clamped = Math.max(0, used);
  const rounded = clamped < fullQuotaPercent ? Math.min(maxOpenQuotaPercent, Math.round(clamped)) : Math.min(quotaUsedPercentLimit, Math.round(clamped));
  return { window_minutes: minutes, used_percent: expired ? null : rounded, remaining_percent: expired ? null : Math.max(0, fullQuotaPercent - rounded),
    resets_at: resets === null ? null : new Date(resets).toISOString(), state: expired ? 'expired_window' : windowState(used) };
}

function windowState(used: number): 'exhausted' | 'open' {
  return used >= fullQuotaPercent ? 'exhausted' : 'open';
}
