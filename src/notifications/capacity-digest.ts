import { capacityQuotaDetails, resetTime } from '../capacity/render-capacity.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';
import { rendererCopy } from '../locales/renderer-copy.js';

type Display = { language: string; timezone: string; includeLastKnown: boolean };

type Data = CapacitySnapshot & { throttling?: Record<string, ThrottleStatus | undefined> };

function availability(quota: CapacitySnapshot['products'][number]['quota']) {
  const windows = quota.pools.flatMap(pool => pool.windows);
  if (quota.ordinary_usage_allowed === false || windows.some(window => window.state === 'exhausted' || window.remaining_percent === 0)) return 'unavailable';
  if (!windows.length || windows.some(window => window.state === 'expired_window' || window.remaining_percent === null)) return 'unverified';
  return 'available';
}

function capacityProductStatus(data: Data, product: Data['products'][number], policy: ThrottleStatus | undefined) {
  const { quota } = product;
  if (data.freshness === 'stale' || quota.freshness === 'last_known' || quota.status !== 'available') return 'unverified';
  const status = availability(quota);
  const continued = policy?.reasons?.some(reason => reason.bucket.startsWith(product.product + '/')
    && reason.selectedRemedy === 'credits' && reason.freshness === 'fresh');
  return status === 'unavailable' && continued ? 'credits continuation' : status;
}

function unavailableProduct(product: Data['products'][number], display: Display) {
  const copy = rendererCopy(display.language).capacity;
  const { quota } = product;
  const state = copy.missing[quota.status as 'unknown' | 'unavailable'];
  const last = quota.freshness === 'last_known' ? ` · ${copy.lastKnown} ${quota.age_seconds === null ? '' : `(${quota.age_seconds}s)`}` : '';
  return [`${product.product}: ${state}${last}${quota.reason ? ` · ${quota.reason}` : ''}`,
    ...(display.includeLastKnown && quota.freshness === 'last_known' ? capacityQuotaDetails(quota, display) : [])];
}

function monthlyExhaustion(product: Data['products'][number], status: ReturnType<typeof capacityProductStatus>) {
  if (status !== 'unavailable' || product.quota.source !== 'opencode.zen_go_usage') return undefined;
  return product.quota.pools.flatMap(pool => pool.windows).find(window =>
    window.window_minutes === null && window.state !== 'expired_window' && window.remaining_percent === 0);
}

function detailedProduct(data: Data, product: Data['products'][number], policy: ThrottleStatus | undefined, display: Display) {
  const { quota } = product;
  if (quota.status !== 'available') return unavailableProduct(product, display);
  const status = capacityProductStatus(data, product, policy?.mode === 'stop' ? undefined : policy);
  const copy = rendererCopy(display.language).capacity;
  return [`${product.product}: ${monthlyExhaustion(product, status) ? copy.monthlyExhausted : copy.ordinary[status]}`, ...capacityQuotaDetails(quota, display)];
}

function detailedLines(data: Data, project: string, language: string, selectedTimezone: string | undefined, includeLastKnown: boolean) {
  const timezone = selectedTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const copy = rendererCopy(language).capacity;
  const lines = [`${copy.heading} · ${project} · ${timezone}`];
  if (data.freshness !== 'fresh') lines.push(`${copy.observation}: ${copy.freshness[data.freshness]}`);
  for (const product of data.products) lines.push(...detailedProduct(data, product, data.throttling?.[project], { language, timezone, includeLastKnown }));
  return lines;
}

function compactProduct(data: Data, product: Data['products'][number], policy: ThrottleStatus | undefined, display: Display) {
  const copy = rendererCopy(display.language);
  const status = capacityProductStatus(data, product, policy);
  const monthly = monthlyExhaustion(product, status);
  if (!monthly) return `${product.product}: ${copy.capacity.summary[status]}`;
  return `${product.product}: ${copy.capacity.monthlyExhausted} · ${copy.quota.window.reset} ${resetTime(monthly.resets_at, display)}`;
}

/** Render quota facts for the selected audience. */
export function capacityLines(data: Data, project: string, language: string, timezone?: string, detailed: boolean | 'human' = false) {
  const copy = rendererCopy(language).capacity;
  const policy = data.throttling?.[project];
  const { heading } = copy;
  const lines = detailed ? detailedLines(data, project, language, timezone, detailed === 'human')
    : [timezone ? `${heading} · ${timezone}` : heading, ...data.products.map(product => compactProduct(data, product, policy, {
      language, timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, includeLastKnown: false,
    }))];
  if (policy && policy.mode !== 'normal') lines.push(`${copy.policy}: ${policy.mode}`);
  if (data.github?.status === 'low' || data.githubGraphql?.status === 'low') lines.push(copy.githubBudgetLow);
  return [lines.join('\n')];
}
