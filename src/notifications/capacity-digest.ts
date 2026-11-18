import { capacityQuotaDetails } from '../capacity/render-capacity.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';

type Display = { language: string; timezone: string; includeLastKnown: boolean };

type Data = CapacitySnapshot & { throttling?: Record<string, ThrottleStatus | undefined> };

function availability(quota: CapacitySnapshot['products'][number]['quota']) {
  const windows = quota.pools.flatMap(pool => pool.windows);
  if (quota.ordinary_usage_allowed === false || windows.some(window => window.state === 'exhausted' || window.remaining_percent === 0)) return 'unavailable';
  if (!windows.length || windows.some(window => window.state === 'expired_window' || window.remaining_percent === null)) return 'unverified';
  return 'available';
}

export function capacityProductStatus(data: Data, product: Data['products'][number], policy: ThrottleStatus | undefined) {
  const { quota } = product;
  if (data.freshness === 'stale' || quota.freshness === 'last_known' || quota.status !== 'available') return 'unverified';
  const status = availability(quota);
  const continued = policy?.reasons?.some(reason => reason.bucket.startsWith(product.product + '/')
    && reason.selectedRemedy === 'credits' && reason.freshness === 'fresh');
  return status === 'unavailable' && continued ? 'credits continuation' : status;
}

function unavailableProduct(product: Data['products'][number], display: Display) {
  const ru = display.language.startsWith('ru');
  const { quota } = product;
  const states = ru ? { unknown: 'неизвестно', unavailable: 'данные недоступны' } : { unknown: 'unknown', unavailable: 'observation unavailable' };
  const state = states[quota.status as 'unknown' | 'unavailable'];
  const last = quota.freshness === 'last_known' ? ` · ${ru ? 'последние известные данные' : 'last known'} ${quota.age_seconds === null ? '' : `(${quota.age_seconds}s)`}` : '';
  return [`${product.product}: ${state}${last}${quota.reason ? ` · ${quota.reason}` : ''}`,
    ...(display.includeLastKnown && quota.freshness === 'last_known' ? capacityQuotaDetails(quota, display) : [])];
}

function detailedProduct(data: Data, product: Data['products'][number], policy: ThrottleStatus | undefined, display: Display) {
  const ru = display.language.startsWith('ru');
  const { quota } = product;
  if (quota.status !== 'available') return unavailableProduct(product, display);
  const status = capacityProductStatus(data, product, policy?.mode === 'stop' ? undefined : policy);
  const words = ru
    ? { available: 'обычная квота доступна', unavailable: 'обычная квота ограничена', unverified: 'обычная квота не подтверждена', 'credits continuation': 'обычная квота ограничена; продолжение за кредиты разрешено политикой' }
    : { available: 'ordinary quota available', unavailable: 'ordinary quota limited', unverified: 'ordinary quota unverified', 'credits continuation': 'ordinary quota limited; credits continuation permitted by policy' };
  return [`${product.product}: ${words[status]}`, ...capacityQuotaDetails(quota, display)];
}

function detailedLines(data: Data, project: string, language: string, selectedTimezone: string | undefined, includeLastKnown: boolean) {
  const timezone = selectedTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ru = language.startsWith('ru');
  const lines = [`${ru ? 'Ресурсы' : 'Capacity'} · ${project} · ${timezone}`];
  const freshness = ru ? { stale: 'устарели', unknown: 'неизвестны' } : { stale: 'stale', unknown: 'unknown' };
  if (data.freshness !== 'fresh') lines.push(`${ru ? 'Данные' : 'Observation'}: ${freshness[data.freshness]}`);
  for (const product of data.products) lines.push(...detailedProduct(data, product, data.throttling?.[project], { language, timezone, includeLastKnown }));
  return lines;
}

function githubBudgetLine(ru: boolean, human: boolean) {
  return human ? ru ? 'GitHub: бюджет низкий.' : 'GitHub: budget low.'
    : ru ? 'GitHub: ограничьте запросы до восстановления бюджета.' : 'GitHub: limit requests until the budget recovers.';
}

/** Keep decision prose for all audiences; SUP also receives the same acquired quota detail. */
export function capacityLines(data: Data, project: string, language: string, timezone?: string, detailed: boolean | 'human' = false) {
  const ru = language.startsWith('ru');
  const words = ru
    ? { available: 'доступно', unavailable: 'недоступно', unverified: 'не подтверждено', 'credits continuation': 'продолжение за кредиты' }
    : { available: 'available', unavailable: 'unavailable', unverified: 'unverified', 'credits continuation': 'credits continuation' };
  const policy = data.throttling?.[project];
  const heading = ru ? 'Ресурсы' : 'Capacity';
  const lines = detailed ? detailedLines(data, project, language, timezone, detailed === 'human')
    : [timezone ? `${heading} · ${timezone}` : heading, ...data.products.map(product => `${product.product}: ${words[capacityProductStatus(data, product, policy)]}`)];
  if (policy && policy.mode !== 'normal') lines.push(`${ru ? 'Ограничение' : 'Policy'}: ${policy.mode}`);
  if (data.github?.status === 'low' || data.githubGraphql?.status === 'low') lines.push(githubBudgetLine(ru, detailed === 'human'));
  return [lines.join('\n')];
}
