import { capacityQuotaDetails } from '../capacity/render-capacity.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';

type Data = CapacitySnapshot & { throttling?: Record<string, ThrottleStatus | undefined> };

function availability(quota: CapacitySnapshot['products'][number]['quota']) {
  const windows = quota.pools.flatMap(pool => pool.windows);
  if (quota.ordinary_usage_allowed === false || windows.some(window => window.state === 'exhausted' || window.remaining_percent === 0)) return 'unavailable';
  if (!windows.length || windows.some(window => window.state === 'expired_window' || window.remaining_percent === null)) return 'unverified';
  return 'available';
}

function productStatus(data: Data, product: Data['products'][number], policy: ThrottleStatus | undefined) {
  const { quota } = product;
  if (data.freshness === 'stale' || quota.freshness === 'last_known' || quota.status !== 'available') return 'unverified';
  const status = availability(quota);
  const continued = policy?.reasons?.some(reason => reason.bucket.startsWith(product.product + '/')
    && reason.selectedRemedy === 'credits' && reason.freshness === 'fresh');
  return status === 'unavailable' && continued ? 'credits continuation' : status;
}

function observationStatus(data: Data) {
  return `Observation: ${data.status} · ${data.freshness}${data.reason ? ` · ${data.reason}` : ''}`;
}

function productLines(data: Data, policy: ThrottleStatus | undefined, words: Record<ReturnType<typeof productStatus>, string>, detailed: boolean) {
  return data.products.flatMap(product => {
    const lines = [`${product.product}: ${words[productStatus(data, product, policy)]}`];
    if (detailed) lines.push(`${product.product} observation: ${product.quota.status} · ${capacityQuotaDetails(product.quota, true).join(' · ')}`);
    return lines;
  });
}

/** Keep decision prose for all audiences; SUP also receives the same acquired quota detail. */
export function capacityLines(data: Data, project: string, language: string, timezone?: string, detailed = false) {
  const ru = language.startsWith('ru');
  const words = ru
    ? { available: 'доступно', unavailable: 'недоступно', unverified: 'не подтверждено', 'credits continuation': 'продолжение за кредиты' }
    : { available: 'available', unavailable: 'unavailable', unverified: 'unverified', 'credits continuation': 'credits continuation' };
  const policy = data.throttling?.[project];
  const heading = ru ? 'Ресурсы' : 'Capacity';
  const lines = [timezone ? `${heading} · ${timezone}` : heading];
  if (detailed) lines.push(observationStatus(data));
  lines.push(...productLines(data, policy, words, detailed));
  if (policy && policy.mode !== 'normal') lines.push(`${ru ? 'Ограничение' : 'Policy'}: ${policy.mode}`);
  if (data.github?.status === 'low' || data.githubGraphql?.status === 'low') lines.push(ru ? 'GitHub: ограничьте запросы до восстановления бюджета.' : 'GitHub: limit requests until the budget recovers.');
  return [lines.join('\n')];
}
