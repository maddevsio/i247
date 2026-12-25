import type { CapacitySnapshot } from '../capacity/schema.js';
import type { ThrottleReason } from '../config/throttle-schema.js';
import { resetTime } from '../capacity/render-capacity.js';
import { localeMessages } from '../locales/locale-catalog.js';
import { capacityProductStatus, quotaUnavailableReason } from './capacity-digest.js';
import type { projectedThrottle } from '../throttle/runtime.js';

type Projection = NonNullable<ReturnType<typeof projectedThrottle>>;
type Policy = Omit<Projection, 'buckets' | 'unresolved'> & Partial<Pick<Projection, 'buckets' | 'unresolved'>>;
type Snapshot = CapacitySnapshot & { throttling?: Record<string, Policy | undefined> };
type Product = Snapshot['products'][number];
export type QuotaAdviceDisplay = { language: string; timezone: string; details?: boolean; shownReset?: string | null };
const names = { codex: 'Codex', claude: 'Claude', opencode: 'OpenCode', kimi: 'Kimi', cursor: 'Cursor', antigravity: 'Antigravity' };

function quotaWindow(window: string, language: string) {
  const copy = localeMessages(language).advice.quota;
  if (window === '10080') return copy.intervals.weekly;
  if (window === '300') return copy.intervals.fiveHours;
  return copy.window(window);
}

function missingQuota(product: Product, data: Snapshot, display: QuotaAdviceDisplay) {
  const { quota } = product, { language } = display;
  const copy = localeMessages(language).advice.quota;
  if (quota.reason) return quotaUnavailableReason(quota.reason, copy)!;
  if (data.freshness !== 'fresh' || quota.freshness === 'last_known') return copy.measurementMissing;
  return copy.unmeasured;
}

function until(reason: ThrottleReason, display: QuotaAdviceDisplay) {
  const copy = localeMessages(display.language).advice.remedies;
  if (display.shownReset != null && display.shownReset === reason.reset) return copy.untilListedReset;
  if (reason.reset === null) return copy.resetUnknown;
  return ` ${copy.until} ${resetTime(reason.reset, display)}`;
}

function stopAction(reason: ThrottleReason, name: string, display: QuotaAdviceDisplay) {
  const copy = localeMessages(display.language).advice.remedies;
  const action = name === 'GitHub' ? copy.stopGitHub : copy.stopProvider(name);
  return `${copy.act}: ${action}${until(reason, display)}.`;
}

function prescribedAction(reason: ThrottleReason, name: string, display: QuotaAdviceDisplay) {
  const copy = localeMessages(display.language).advice.remedies;
  if (reason.selectedRemedy === 'credits') return copy.credits;
  if (reason.visibilityOnly) return copy.observation;
  if (reason.strategy === 'stop') return stopAction(reason, name, display);
  if (reason.strategy === 'narrow' && reason.cap !== null) return copy.narrow(name, reason.cap, until(reason, display));
  if (reason.strategy === 'reset') return copy.reset(name);
  return copy.notify;
}

function confirmedBuckets(policy: Policy | undefined, data: Snapshot) {
  const selected = new Map<string, ThrottleReason[]>();
  for (const reason of policy?.reasons ?? []) {
    if (reason.freshness !== 'fresh' || reason.remaining === null) continue;
    const product = data.products.find(item => reason.bucket.startsWith(item.product + '/'));
    if (product && (data.freshness === 'stale' || product.quota.status !== 'available' || product.quota.freshness === 'last_known')) continue;
    const reasons = selected.get(reason.bucket) ?? [];
    reasons.push(reason);
    selected.set(reason.bucket, reasons);
  }
  return selected;
}

export function hasQuotaBreach(data: Snapshot, project: string) {
  return confirmedBuckets(data.throttling?.[project], data).size > 0;
}

function effectiveActions(reasons: ThrottleReason[], name: string, display: QuotaAdviceDisplay) {
  const effective = reasons.filter(reason => !reason.visibilityOnly);
  const stop = effective.find(reason => reason.strategy === 'stop');
  if (stop) return prescribedAction(stop, name, display);
  const caps = effective.filter(reason => reason.cap !== null).sort((a, b) => a.cap! - b.cap!);
  if (caps.length) return prescribedAction(caps[0], name, display);
  return [...new Set(reasons.map(reason => prescribedAction(reason, name, display)))].join(' ');
}

function creditsInSummary(data: Snapshot, product: Product, policy: Policy | undefined, display: QuotaAdviceDisplay) {
  return (!display.details || policy?.mode !== 'stop') && capacityProductStatus(data, product, policy) === 'credits continuation';
}

function ruledLine(bucket: string, reasons: ThrottleReason[], data: Snapshot, policy: Policy | undefined, display: QuotaAdviceDisplay) {
  const [provider, window] = bucket.split('/');
  const name = names[provider as keyof typeof names] ?? 'GitHub';
  const metric = provider === 'github' ? window : quotaWindow(window, display.language);
  const first = reasons[0];
  const product = data.products.find(item => item.product === provider);
  if (display.details !== undefined && product && creditsInSummary(data, product, policy, display)
    && reasons.every(reason => reason.selectedRemedy === 'credits')) {
    return display.details ? [] : [`${name} · ${metric} ${first.remaining}%.`];
  }
  const windows = display.details ? product?.quota.pools.flatMap(pool => pool.windows) : undefined;
  const minutes = Number(window);
  const observed = windows?.find(row => row.window_minutes === minutes && row.remaining_percent === first.remaining);
  const actions = effectiveActions(reasons, name, { ...display, shownReset: observed?.resets_at });
  return [`${name} · ${metric}${observed ? '' : ` ${first.remaining}%`}. ${actions}`];
}

function normalGithub(policy: Policy | undefined, data: Snapshot, selected: ReadonlyMap<string, ThrottleReason[]>, display: QuotaAdviceDisplay) {
  return ([['core', data.github], ['graphql', data.githubGraphql]] as const).flatMap(([name, quota]) => {
    const bucket = 'github/' + name;
    if (!quota || !policy?.buckets?.includes(bucket) || policy.unknown.includes(bucket) || selected.has(bucket)) return [];
    return [`GitHub · ${name} ${quota.remaining}/${quota.limit}. ${localeMessages(display.language).advice.normal}`];
  });
}

function normalProviderWindows(product: Product, keys: string[], display: QuotaAdviceDisplay) {
  const name = names[product.product];
  const windows = product.quota.pools.flatMap(pool => pool.windows);
  return windows.filter(window => keys.includes(product.product + '/' + window.window_minutes)
    && window.state !== 'expired_window' && window.remaining_percent !== null)
    .map(window => `${name} · ${quotaWindow(String(window.window_minutes), display.language)} ${window.remaining_percent}%. ${localeMessages(display.language).advice.normal}`);
}

function ordinaryLines(product: Product, data: Snapshot, policy: Policy | undefined, normal: string[], missing: string[], display: QuotaAdviceDisplay) {
  const { quota } = product, { language } = display;
  if (display.details && quota.status !== 'available') return [];
  const copy = localeMessages(language).advice;
  const name = names[product.product];
  const unknownQuota = () => `${name} · ${copy.quota.unknown}: ${missingQuota(product, data, display)}. ${copy.decide}`;
  if (quota.status !== 'available' || quota.freshness === 'last_known' || data.freshness !== 'fresh') return [unknownQuota()];
  if (normal.length || missing.length) return [...(display.details ? [] : normalProviderWindows(product, normal, display)), ...missing];
  if (quota.ordinary_usage_allowed === false && display.details !== undefined && creditsInSummary(data, product, policy, display)) return [];
  if (quota.ordinary_usage_allowed === false) return [`${name} · ${copy.quota.disallowed}.`];
  const windows = quota.pools.flatMap(pool => pool.windows);
  return !windows.length || windows.every(window => window.state === 'expired_window' || window.remaining_percent === null || window.window_minutes === null)
    ? [unknownQuota()] : [];
}

function incompleteWindow(name: string, bucket: string, levels: Projection['unresolved'][string] | undefined, language: string) {
  const metric = quotaWindow(bucket.split('/')[1], language);
  const copy = localeMessages(language).advice;
  if (!levels?.length) return `${name} · ${metric}: ${copy.quota.incomplete}. ${copy.decide}`;
  const rules = levels.map(level => copy.quota.rule(level.strategy, level.belowPercent));
  return `${name} · ${metric}: ${copy.quota.unresolved} (${rules.join(', ')}). ${copy.decide}`;
}

export function quotaAdvice(data: Snapshot, project: string, display: QuotaAdviceDisplay) {
  const { language } = display;
  const copy = localeMessages(language).advice;
  const policy = data.throttling?.[project], selected = confirmedBuckets(policy, data);
  const unknown = (policy?.unknown ?? []).filter(bucket => !selected.has(bucket) || policy?.unresolved?.[bucket]?.length !== 0);
  const lines = [...selected].flatMap(([bucket, reason]) => ruledLine(bucket, reason, data, policy, display));
  for (const product of data.products) {
    const prefix = product.product + '/';
    const normal = (policy?.buckets ?? []).filter(bucket => bucket.startsWith(prefix) && !selected.has(bucket) && !unknown.includes(bucket));
    const missing = unknown.filter(bucket => bucket.startsWith(prefix))
      .map(bucket => incompleteWindow(names[product.product], bucket, selected.has(bucket) ? policy?.unresolved?.[bucket] : undefined, language));
    lines.push(...ordinaryLines(product, data, policy, normal, missing, display));
  }
  const present = new Set<string>(data.products.map(product => product.product));
  for (const bucket of unknown) {
    const [provider, window] = bucket.split('/');
    if (present.has(provider)) continue;
    const name = names[provider as keyof typeof names] ?? 'GitHub';
    const metric = provider === 'github' ? window : quotaWindow(window, language);
    lines.push(`${name} · ${metric}: ${copy.quota.unmeasured}. ${copy.decide}`);
  }
  return [...lines, ...normalGithub(policy, data, selected, display)];
}
