import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';

type Quota = CapacitySnapshot['products'][number]['quota'];
type Data = CapacitySnapshot & { throttling?: Record<string, ThrottleStatus | undefined> };

function words(language: string) {
  return language.startsWith('ru')
    ? { capacity: 'Квоты', unknown: 'неизвестно', reset: 'сброс', minutes: 'мин', left: 'осталось',
      banked: 'банк RESET', available: 'доступно', credits: 'кредиты', balance: 'баланс', none: 'нет',
      continuation: 'продолжение', lastKnown: 'последнее известное', ordinaryDisallowed: 'обычное использование запрещено' }
    : { capacity: 'Quotas', unknown: 'unknown', reset: 'reset', minutes: 'min', left: 'left',
      banked: 'banked RESET', available: 'available', credits: 'credits', balance: 'balance', none: 'none',
      continuation: 'continuation', lastKnown: 'last known', ordinaryDisallowed: 'ordinary usage disallowed' };
}
type Words = ReturnType<typeof words>;

function bankedResets(quota: Quota, labels: Words, stale: boolean) {
  if (quota.resets === undefined) return null;
  const count = quota.resets?.available_count;
  const value = count === null || count === undefined ? labels.unknown : String(count);
  const available = !stale && count !== null && count !== undefined && count > 0 ? ` ${labels.available}` : '';
  return `${labels.banked}: ${value}${available}`;
}

function credits(quota: Quota, labels: Words) {
  const pools = quota.pools.filter(pool => pool.credits !== undefined).map(pool => pool.credits);
  if (!pools.length) return null;
  if (pools.some(item => item?.unlimited === true)) return `${labels.credits}: unlimited`;
  const balances = [...new Set(pools.flatMap(item => item?.balance == null ? [] : [item.balance]))];
  if (balances.length) return `${labels.credits}: ${labels.balance} ${balances.join('/')}`;
  if (pools.some(item => item?.has_credits === true)) return `${labels.credits}: ${labels.available}`;
  if (pools.some(item => item?.has_credits === false)) return `${labels.credits}: ${labels.none}`;
  return `${labels.credits}: ${labels.unknown}`;
}

function continuation(data: Data, project: string, product: string) {
  return data.throttling?.[project]?.reasons.some(reason => reason.bucket.startsWith(product + '/')
    && reason.selectedRemedy === 'credits' && reason.freshness === 'fresh') === true;
}

function providerLine({ product, quota }: CapacitySnapshot['products'][number], data: Data, project: string,
  labels: Words, time: (value: string) => string) {
  const windows = quota.pools.flatMap(pool => pool.windows);
  const remaining = windows.flatMap(window => window.remaining_percent === null ? [] : [window.remaining_percent]);
  const stale = quota.freshness === 'last_known';
  const exhausted = quota.ordinary_usage_allowed === false || windows.some(window => window.state === 'exhausted' || window.remaining_percent === 0);
  const continued = !stale && continuation(data, project, product);
  const emoji = stale ? '⚪' : exhausted ? continued ? '🟡' : '🔴'
    : quota.status !== 'available' || !remaining.length ? '⚪' : Math.min(...remaining) <= 10 ? '🟡' : '🟢';
  const details = windows.map(window => {
    const span = window.window_minutes === null ? '' : `${window.window_minutes} ${labels.minutes}: `;
    const percent = window.remaining_percent === null ? labels.unknown : `${window.remaining_percent}% ${labels.left}`;
    return `${span}${percent} (${labels.reset}: ${window.resets_at === null ? labels.unknown : time(window.resets_at)})`;
  });
  const parts = details.length ? details : [labels.unknown];
  const bank = bankedResets(quota, labels, stale);
  const credit = credits(quota, labels);
  if (bank) parts.push(bank);
  if (credit) parts.push(credit);
  if (quota.ordinary_usage_allowed === false) parts.push(labels.ordinaryDisallowed);
  if (continued) parts.push(`${labels.continuation}: ${labels.credits}`);
  if (stale) parts.push(labels.lastKnown);
  return `${emoji} ${product}: ${parts.join(' / ')}`;
}

/** Telegram capacity section: banked RESET counts, credit facts and configured continuation stay distinct. */
export function capacityLines(data: Data, project: string, language: string, time: (value: string) => string) {
  const labels = words(language);
  const lines = [`${labels.capacity}:\n${data.products.map(product => providerLine(product, data, project, labels, time)).join('\n')}`];
  const budgets: string[] = [];
  for (const [name, quota] of [['REST', data.github], ['GraphQL', data.githubGraphql]] as const) {
    if (quota?.status === 'low') budgets.push(`🟡 GitHub ${name}: ${quota.remaining}/${quota.limit} (${labels.reset}: ${time(quota.resets_at)})`);
  }
  if (budgets.length) lines.push(`GitHub:\n${budgets.join('\n')}`);
  return lines;
}
