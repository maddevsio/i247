import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { ThrottleReason } from '../config/throttle-schema.js';
import { resetTime } from '../capacity/render-capacity.js';
import type { projectedThrottle } from '../throttle/throttle-runtime.js';

type Policy = Omit<NonNullable<ReturnType<typeof projectedThrottle>>, 'buckets'> & { buckets?: string[] };
type Snapshot = CapacitySnapshot & { throttling?: Record<string, Policy | undefined> };
type Product = Snapshot['products'][number];
type Display = { language: string; timezone: string; ru: boolean };
const names = { codex: 'Codex', claude: 'Claude', opencode: 'OpenCode', kimi: 'Kimi' };

function quotaWindow(window: string, ru: boolean) {
  if (window === '10080') return ru ? 'недельная квота' : 'weekly quota';
  if (window === '300') return ru ? 'пятичасовая квота' : 'five-hour quota';
  return ru ? `квота за ${window} мин` : `${window}-minute quota`;
}

function missingQuota(product: Product, data: Snapshot, display: Display) {
  const { quota } = product, { ru } = display;
  if (quota.reason === 'token_expired') return ru ? 'токен истёк' : 'token expired';
  if (quota.reason) return quota.reason;
  if (data.freshness !== 'fresh' || quota.freshness === 'last_known') return ru ? 'текущее измерение отсутствует' : 'current measurement missing';
  return ru ? 'остаток не измерен' : 'remaining quota unmeasured';
}

function judgment(ru: boolean) {
  return ru ? 'Решай сам по доступным данным.' : 'Decide using the available evidence.';
}

function noAction(ru: boolean) {
  return ru ? 'Действие не требуется.' : 'No action required.';
}

function until(reason: ThrottleReason, display: Display) {
  if (reason.reset === null) return display.ru ? ' (время сброса неизвестно)' : ' (reset time unknown)';
  return ` ${display.ru ? 'до' : 'until'} ${resetTime(reason.reset, display)}`;
}

function stopAction(reason: ThrottleReason, name: string, display: Display) {
  const { ru } = display;
  const action = name === 'GitHub'
    ? ru ? 'примени настроенную остановку для GitHub' : 'apply the configured GitHub stop'
    : ru ? `приостанови новые назначения на ${name}` : `pause new ${name} assignments`;
  return `${ru ? 'Действуй' : 'Act'}: ${action}${until(reason, display)}.`;
}

function prescribedAction(reason: ThrottleReason, name: string, display: Display) {
  const { ru } = display;
  if (reason.selectedRemedy === 'credits') return ru ? 'Политика разрешает продолжение за кредиты.' : 'Policy permits continuation on credits.';
  if (reason.visibilityOnly) return ru ? 'Порог превышен в режиме наблюдения.' : 'Threshold crossed in observation mode.';
  if (reason.strategy === 'stop') return stopAction(reason, name, display);
  if (reason.strategy === 'narrow' && reason.cap !== null) return ru
    ? `Действуй: соблюдай лимит для ${name} — ${reason.cap} исполнителей${until(reason, display)}.`
    : `Act: observe the ${name} cap of ${reason.cap} implementers${until(reason, display)}.`;
  if (reason.strategy === 'reset') return ru
    ? `Настроенное действие: сброс квоты ${name} через capacity-reset.`
    : `Configured action: reset the ${name} quota via capacity-reset.`;
  return ru ? 'Настроенное действие: уведомление.' : 'Configured action: notify.';
}

function strongestReasons(policy: Policy | undefined, data: Snapshot) {
  const selected = new Map<string, ThrottleReason>();
  if (data.freshness === 'stale') return selected;
  for (const reason of policy?.reasons ?? []) {
    if (reason.freshness !== 'fresh' || reason.remaining === null) continue;
    const product = data.products.find(item => reason.bucket.startsWith(item.product + '/'));
    if (product && (product.quota.status !== 'available' || product.quota.freshness === 'last_known')) continue;
    const prior = selected.get(reason.bucket);
    if (!prior || reason.below < prior.below) selected.set(reason.bucket, reason);
  }
  return selected;
}

export function hasQuotaBreach(data: Snapshot, project: string) {
  return strongestReasons(data.throttling?.[project], data).size > 0;
}

function ruledLine(bucket: string, reason: ThrottleReason, display: Display) {
  const [provider, window] = bucket.split('/');
  const name = names[provider as keyof typeof names] ?? 'GitHub';
  const metric = provider === 'github' ? window : quotaWindow(window, display.ru);
  return `${name} · ${metric} ${reason.remaining}%. ${prescribedAction(reason, name, display)}`;
}

function normalGithub(policy: Policy | undefined, data: Snapshot, selected: ReadonlyMap<string, ThrottleReason>, display: Display) {
  return ([['core', data.github], ['graphql', data.githubGraphql]] as const).flatMap(([name, quota]) => {
    const bucket = 'github/' + name;
    if (!quota || !policy?.buckets?.includes(bucket) || policy.unknown.includes(bucket) || selected.has(bucket)) return [];
    return [`GitHub · ${name} ${quota.remaining}/${quota.limit}. ${noAction(display.ru)}`];
  });
}

function ordinaryLines(product: Product, data: Snapshot, keys: string[], unknown: string[], hasBreach: boolean, display: Display) {
  const { quota } = product, { ru } = display;
  const name = names[product.product];
  if (quota.status !== 'available' || quota.freshness === 'last_known' || data.freshness !== 'fresh') {
    return [`${name} · ${ru ? 'квота неизвестна' : 'quota unknown'}: ${missingQuota(product, data, display)}. ${judgment(ru)}`];
  }
  if (unknown.length) return unknown.map(bucket =>
    `${name} · ${quotaWindow(bucket.split('/')[1], ru)}: ${ru ? 'остаток измерен не полностью' : 'remaining quota incompletely measured'}. ${judgment(ru)}`);
  if (hasBreach) return [];
  const windows = quota.pools.flatMap(pool => pool.windows).filter(window => !keys.length
    || keys.includes(product.product + '/' + window.window_minutes) && window.state !== 'expired_window');
  if (quota.ordinary_usage_allowed === false) return [`${name} · ${ru ? 'источник запрещает обычное использование' : 'source disallows ordinary usage'}.`];
  if (!windows.length || windows.some(window => window.state === 'expired_window' || window.remaining_percent === null || window.window_minutes === null)) {
    return [`${name} · ${ru ? 'квота неизвестна' : 'quota unknown'}: ${missingQuota(product, data, display)}. ${judgment(ru)}`];
  }
  if (!keys.length) return [];
  const readings = windows.map(window => `${quotaWindow(String(window.window_minutes), ru)} ${window.remaining_percent}%`);
  return [`${name} · ${readings.join(' · ')}. ${noAction(ru)}`];
}

export function quotaAdvice(data: Snapshot, project: string, display: Display) {
  const { ru } = display;
  const policy = data.throttling?.[project], selected = strongestReasons(policy, data);
  const unknown = (policy?.unknown ?? []).filter(bucket => !selected.has(bucket));
  const lines = [...selected].map(([bucket, reason]) => ruledLine(bucket, reason, display));
  for (const product of data.products) {
    const prefix = product.product + '/';
    const keys = (policy?.buckets ?? []).filter(bucket => bucket.startsWith(prefix));
    lines.push(...ordinaryLines(product, data, keys, unknown.filter(bucket => bucket.startsWith(prefix)),
      [...selected.keys()].some(bucket => bucket.startsWith(prefix)), display));
  }
  const present = new Set<string>(data.products.map(product => product.product));
  for (const bucket of unknown) {
    const [provider, window] = bucket.split('/');
    if (present.has(provider)) continue;
    const name = names[provider as keyof typeof names] ?? 'GitHub';
    const metric = provider === 'github' ? window : quotaWindow(window, ru);
    lines.push(`${name} · ${metric}: ${ru ? 'остаток не измерен' : 'remaining quota unmeasured'}. ${judgment(ru)}`);
  }
  return [...lines, ...normalGithub(policy, data, selected, display)];
}
