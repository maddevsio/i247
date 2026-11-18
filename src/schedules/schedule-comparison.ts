import { threadObservationComparison } from '../sensors/thread-observation/comparison.js';
import type { sense } from '../sensors/sense.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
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

type Report = Awaited<ReturnType<typeof sense>>;
type SupplementaryBoard = { declaredSensors: readonly string[]; board?: Report };

/** Retain comparison signatures only; absent acquisition never becomes fresh delivery evidence. */
function supplementaryBoard(report: Report, previous: ScheduleState[string] | undefined,
  known: NonNullable<ScheduleState[string]['known']>, context?: SupplementaryBoard) {
  if (!context || !context.declaredSensors.includes('capacity') || context.declaredSensors.includes('board')) {
    return { sensors: report.sensors, signature: '', stalled: undefined };
  }
  const key = '@supervision/board';
  const source = context.board ? report.sensors.find(sensor => sensor.id === 'board') : undefined;
  let stalled = previous?.stalled;
  if (source) {
    const rows = source.status === 'observed' ? boardComparison(source.data as Parameters<typeof boardComparison>[0]).stalled : [];
    stalled = rows.length ? JSON.stringify(rows) : undefined;
    known[key] = { at: Date.parse(context.board!.observedAt), data: JSON.stringify({ status: source.status, stalled: rows }) };
  }
  return { sensors: report.sensors.filter(sensor => sensor.id !== 'board'), signature: known[key]?.data ?? '', stalled };
}

/** Comparison memory never substitutes a known value into the delivered observation. */
export function scheduleComparison(report: Report, previous: ScheduleState[string] | undefined, now: number, freshMs: number, context?: SupplementaryBoard) {
  const { teamAdvice, ...observation } = report;
  const known = { ...previous?.known };
  const supplementary = supplementaryBoard(report, previous, known, context);
  const stalled = supplementary.sensors.filter(sensor => sensor.id === 'board' && sensor.status === 'observed')
    .flatMap(sensor => boardComparison(sensor.data as Parameters<typeof boardComparison>[0]).stalled);
  const data = supplementary.sensors.map(sensor => {
    if (sensor.id === 'board' && sensor.status === 'observed') return JSON.stringify({ status: sensor.status, actNow: sensor.actNow,
      thresholds: sensor.thresholds, data: boardComparison(sensor.data as Parameters<typeof boardComparison>[0]) });
    if (sensor.id === 'thread-observation') return JSON.stringify({ status: sensor.status, actNow: sensor.actNow,
      thresholds: sensor.thresholds.map(({ path, above }) => ({ path, above })),
      data: automaticThreadComparison(sensor.data) });
    if (sensor.id === 'host-load') return JSON.stringify({ status: sensor.status, actNow: sensor.actNow,
      thresholds: sensor.thresholds.map(({ path, above }) => ({ path, above })), data: hostComparison(sensor.data) });
    if (sensor.id !== 'capacity' || sensor.status !== 'observed') return renderSense({ ...observation, sensors: [sensor] });
    const capacity = sensor.data as CapacitySnapshot;
    const products = capacity.products.map(product => {
      const key = product.product;
      // Compare knownness and exhaustion, not percentage drift within the same decision state.
      const quota = { ...product.quota, pools: product.quota.pools.map(pool => ({ ...pool,
        windows: pool.windows.map(window => ({ ...window,
          remaining_percent: window.remaining_percent === null ? null : window.remaining_percent === 0 ? 0 : 1,
        })),
      })) };
      const current = capacityProductBrief({ ...product, quota });
      if (product.quota.status !== 'unknown') known[key] = { at: now - (product.quota.age_seconds ?? 0) * 1000, data: current };
      const last = known[key];
      return product.quota.status === 'unknown' && last && now - last.at <= freshMs ? last.data : current;
    });
    // Keep throttle changes; request-by-request GitHub quota counts are message-only.
    const rest = capacityBrief({ ...capacity, products: [], github: null, githubGraphql: null });
    return `${products.join(' · ')} · ${rest} · act-now=${sensor.actNow}\n`;
  }).join('');
  // Evaluated facts only: acquisition timestamps must not cause unchanged advice to resend.
  const advice = teamAdvice ? JSON.stringify(teamAdvice) : '';
  return { data: data + advice + supplementary.signature, known, stalled: stalled.length ? JSON.stringify(stalled) : supplementary.stalled };
}
