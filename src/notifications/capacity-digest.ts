import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';

type Quota = CapacitySnapshot['products'][number]['quota'];
type Data = CapacitySnapshot & { throttling?: Record<string, ThrottleStatus | undefined> };

function words(language: string) {
  return language.startsWith('ru')
    ? { capacity: 'Квоты', unknown: 'неизвестно', reset: 'сброс', minutes: 'мин', hours: 'ч', days: 'д', left: 'осталось',
      banked: 'банк RESET', available: 'доступно', credits: 'кредиты', balance: 'баланс', none: 'нет',
      continuation: 'продолжение', lastKnown: 'последнее известное', ordinaryDisallowed: 'обычное использование: запрещено' }
    : { capacity: 'Quotas', unknown: 'unknown', reset: 'reset', minutes: 'min', hours: 'h', days: 'd', left: 'left',
      banked: 'banked RESET', available: 'available', credits: 'credits', balance: 'balance', none: 'none',
      continuation: 'continuation', lastKnown: 'last known', ordinaryDisallowed: 'ordinary usage: disallowed' };
}
type Words = ReturnType<typeof words>;

function bankedResets(quota: Quota, labels: Words, stale: boolean) {
  if (quota.resets === undefined) return null;
  const count = quota.resets?.available_count;
  const value = count === null || count === undefined ? labels.unknown : String(count);
  const available = !stale && count !== null && count !== undefined && count > 0 ? ` ${labels.available}` : '';
  return `${labels.banked}: ${value}${available}`;
}

function credits(quota: Quota, labels: Words, money: (value: number) => string) {
  const pools = quota.pools.filter(pool => pool.credits !== undefined).map(pool => pool.credits);
  if (!pools.length) return null;
  if (pools.some(item => item?.unlimited === true)) return `${labels.credits}: unlimited`;
  const balances = [...new Set(pools.flatMap(item => item?.balance == null ? [] : [item.balance]))];
  if (balances.length) return `${labels.credits}: ${labels.balance} ${balances.map(money).join(' / ')}`;
  if (pools.some(item => item?.has_credits === true)) return `${labels.credits}: ${labels.available}`;
  if (pools.some(item => item?.has_credits === false)) return `${labels.credits}: ${labels.none}`;
  return `${labels.credits}: ${labels.unknown}`;
}

function continuation(data: Data, project: string, product: string) {
  return data.throttling?.[project]?.reasons.some(reason => reason.bucket.startsWith(product + '/')
    && reason.selectedRemedy === 'credits' && reason.freshness === 'fresh') === true;
}

function span(minutes: number | null, labels: Words) {
  if (minutes === null) return null;
  if (minutes % 1440 === 0) return `${minutes / 1440} ${labels.days}`;
  if (minutes % 60 === 0) return `${minutes / 60} ${labels.hours}`;
  return `${minutes} ${labels.minutes}`;
}

/** One unambiguous timezone in the section header; differing offsets keep a zone on each reset. */
function stamps(language: string, timezone: string | undefined, instants: string[]) {
  const date = new Intl.DateTimeFormat(language, { timeZone: timezone, day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const zoned = new Intl.DateTimeFormat(language, { timeZone: timezone, timeZoneName: 'short' });
  const zone = (value: string) => zoned.formatToParts(new Date(value)).find(part => part.type === 'timeZoneName')?.value;
  const zones = [...new Set(instants.map(zone).filter(value => value !== undefined))];
  const shared = zones.length === 1 ? zones[0] : undefined;
  const stamp = (value: string) => `${date.format(new Date(value))}${shared === undefined && zones.length > 1 ? ` ${zone(value)}` : ''}`;
  return { shared, stamp };
}

function providerLines({ product, quota }: CapacitySnapshot['products'][number], data: Data, project: string,
  labels: Words, stamp: (value: string) => string, money: (value: number) => string) {
  const windows = quota.pools.flatMap(pool => pool.windows);
  const remaining = windows.flatMap(window => window.remaining_percent === null ? [] : [window.remaining_percent]);
  const stale = quota.freshness === 'last_known';
  const exhausted = quota.ordinary_usage_allowed === false || windows.some(window => window.state === 'exhausted' || window.remaining_percent === 0);
  const continued = !stale && continuation(data, project, product);
  const emoji = stale ? '⚪' : exhausted ? continued ? '🟡' : '🔴'
    : quota.status !== 'available' || !remaining.length ? '⚪' : Math.min(...remaining) <= 10 ? '🟡' : '🟢';
  const details = windows.flatMap(window => {
    const range = span(window.window_minutes, labels);
    const percent = window.remaining_percent === null ? labels.unknown : `${window.remaining_percent}% ${labels.left}`;
    const reset = window.resets_at === null ? labels.unknown : stamp(window.resets_at);
    return [`${range === null ? '' : `${range}: `}${percent} · ${labels.reset}: ${reset}`];
  });
  const bank = bankedResets(quota, labels, stale);
  const credit = credits(quota, labels, money);
  const facts = [
    bank, credit,
    quota.ordinary_usage_allowed === false ? labels.ordinaryDisallowed : null,
    continued ? `${labels.continuation}: ${labels.credits}` : null,
    stale ? labels.lastKnown : null,
  ].filter(value => value !== null);
  if (!details.length && !facts.length) return [`${emoji} ${product}: ${labels.unknown}`];
  return [`${emoji} ${product}`, ...details, ...facts];
}

/** Telegram capacity section: one readable line per window and fact, preserving banked RESET and credit honesty. */
export function capacityLines(data: Data, project: string, language: string, timezone?: string) {
  const labels = words(language);
  const instants = [
    ...data.products.flatMap(product => product.quota.pools.flatMap(pool => pool.windows)).flatMap(window => window.resets_at === null ? [] : [window.resets_at]),
    ...[data.github, data.githubGraphql].flatMap(quota => quota?.resets_at ? [quota.resets_at] : []),
  ];
  const { shared, stamp } = stamps(language, timezone, instants);
  const format = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  const money = (value: number) => format.format(value).replace(/\s/g, ' ');
  const lines = [`${labels.capacity}${shared === undefined ? '' : ` · ${shared}`}`];
  for (const product of data.products) lines.push(providerLines(product, data, project, labels, stamp, money).join('\n'));
  const budgets: string[] = [];
  for (const [name, quota] of [['REST', data.github], ['GraphQL', data.githubGraphql]] as const) {
    if (quota?.status === 'low') budgets.push(`🟡 ${name}: ${quota.remaining}/${quota.limit}`, `${labels.reset}: ${stamp(quota.resets_at)}`);
  }
  if (budgets.length) lines.push(['GitHub', ...budgets].join('\n'));
  return lines;
}
