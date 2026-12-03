import { isoMinute, millisecondsPerSecond } from '../model/time-units.js';
import { threadObservationComparison } from '../sensors/thread-observation/comparison.js';
import type { sense } from '../sensors/sense.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';
import type { projectedThrottle } from '../throttle/throttle-runtime.js';
import { capacityBrief, capacityProductBrief } from '../sensors/capacity-brief.js';
import { renderSense } from '../sensors/sense-render.js';
import type { ScheduleState } from './schedule-store.js';
import { boardComparison } from '../sensors/board-summary.js';

function automaticThreadComparison(raw: unknown) {
  const data = threadObservationComparison(raw) as { subjects?: Array<{ observation?: { context: Record<string, unknown>; queue?: { runtime?: Record<string, unknown> | null } } }> } | null;
  for (const subject of data?.subjects ?? []) {
    const context = subject.observation?.context;
    // Per-turn receipt identities change with ordinary work, not the decision to notify.
    if (context) for (const key of ['usedTokens', 'maxTokens', 'fillRatio', 'actionableFillRatio', 'remaining', 'providerTurnId', 'nativeTurnId', 'attemptId', 'rootNodeId', 'runId']) Reflect.deleteProperty(context, key);
    const runtime = subject.observation?.queue?.runtime;
    if (runtime) for (const key of ['activeRunId', 'latestRunId']) Reflect.deleteProperty(runtime, key);
  }
  return data;
}

function hostComparison(raw: unknown) {
  const data = raw as { cpus?: number; load5?: number | null; cpuPercent?: number | null; disk?: { availablePercent: number | null } } | null;
  return { cpus: data?.cpus, loadKnown: typeof data?.load5 === 'number', cpuKnown: typeof data?.cpuPercent === 'number',
    diskKnown: typeof data?.disk?.availablePercent === 'number' };
}

type CapacityPolicy = ThrottleStatus & Partial<Pick<NonNullable<ReturnType<typeof projectedThrottle>>, 'unresolved'>>;

function capacityPolicyComparison(capacity: CapacitySnapshot & { throttling?: Record<string, CapacityPolicy | undefined> }, project: string) {
  const policy = capacity.throttling?.[project];
  if (!policy) return '';
  return JSON.stringify({
    unknown: policy.unknown,
    unresolved: policy.unresolved,
    reasons: policy.reasons?.map(({ key, strategy, selectedRemedy, cap, reset, freshness, visibilityOnly }) =>
      [key, strategy, selectedRemedy, cap, reset == null ? undefined : isoMinute(reset), freshness, visibilityOnly]),
  });
}

/** Comparison memory never substitutes a known value into the delivered observation. */
export function scheduleComparison(report: Awaited<ReturnType<typeof sense>>, previous: ScheduleState[string] | undefined, now: number, freshMs: number) {
  const { teamAdvice, ...observation } = report;
  const known = { ...previous?.known };
  const stalled = report.sensors.filter(sensor => sensor.id === 'board' && sensor.status === 'observed')
    .flatMap(sensor => boardComparison(sensor.data as Parameters<typeof boardComparison>[0]).stalled);
  const data = report.sensors.map(sensor => {
    if (sensor.id === 'board' && sensor.status === 'observed') return JSON.stringify({ status: sensor.status, actNow: sensor.actNow,
      thresholds: sensor.thresholds, data: boardComparison(sensor.data as Parameters<typeof boardComparison>[0]) });
    if (sensor.id === 'thread-observation') return JSON.stringify({ status: sensor.status, actNow: sensor.actNow,
      thresholds: sensor.thresholds.map(({ path, above }) => ({ path, above })),
      data: automaticThreadComparison(sensor.data) });
    if (sensor.id === 'host-load') return JSON.stringify({ status: sensor.status, actNow: sensor.actNow,
      thresholds: sensor.thresholds.map(({ path, above }) => ({ path, above })), data: hostComparison(sensor.data) });
    if (sensor.id === 'conflicts') {
      const { status, actNow, thresholds, data } = sensor;
      return JSON.stringify({ status, actNow, thresholds, data });
    }
    if (sensor.id !== 'capacity' || sensor.status !== 'observed') return renderSense({ ...observation, sensors: [sensor] }, false, false);
    const capacity = sensor.data as CapacitySnapshot;
    const products = capacity.products.map(product => {
      const key = product.product;
      // Compare knownness and exhaustion, not percentage drift within the same decision state.
      const quota = { ...product.quota, pools: product.quota.pools.map(pool => ({ ...pool,
        windows: pool.windows.map(window => ({ ...window,
          remaining_percent: comparableRemaining(window.remaining_percent),
        })),
      })) };
      const current = capacityProductBrief({ ...product, quota });
      if (product.quota.status !== 'unknown') known[key] = { at: now - (product.quota.age_seconds ?? 0) * millisecondsPerSecond, data: current };
      const last = known[key];
      return product.quota.status === 'unknown' && last && now - last.at <= freshMs ? last.data : current;
    });
    // Keep throttle changes; request-by-request GitHub quota counts are message-only.
    const rest = capacityBrief({ ...capacity, products: [], github: null, githubGraphql: null });
    return `${products.join(' · ')} · ${rest} · act-now=${sensor.actNow}\n${capacityPolicyComparison(capacity, report.project)}`;
  }).join('');
  // Evaluated facts only: acquisition timestamps must not cause unchanged advice to resend.
  const advice = teamAdvice ? JSON.stringify(teamAdvice) : '';
  return { data: data + advice, known, stalled: stalled.length ? JSON.stringify(stalled) : undefined };
}

function comparableRemaining(remaining: number | null): number | null {
  if (remaining === null) return null;
  return remaining === 0 ? 0 : 1;
}
