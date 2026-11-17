import { threadObservationComparison } from '../sensors/thread-observation/comparison.js';
import type { sense } from '../sensors/sense.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { capacityBrief, capacityProductBrief } from '../sensors/capacity-brief.js';
import { renderSense } from '../sensors/sense-render.js';
import type { ScheduleState } from './schedule-store.js';
import { boardComparison } from '../sensors/board-summary.js';

/** Comparison memory never substitutes a known value into the delivered observation. */
export function scheduleComparison(report: Awaited<ReturnType<typeof sense>>, previous: ScheduleState[string] | undefined, now: number, freshMs: number) {
  const { teamAdvice, ...observation } = report;
  const known = { ...previous?.known };
  const data = report.sensors.map(sensor => {
    if (sensor.id === 'board' && sensor.status === 'observed') return JSON.stringify({ status: sensor.status, actNow: sensor.actNow,
      thresholds: sensor.thresholds, data: boardComparison(sensor.data as Parameters<typeof boardComparison>[0]) });
    if (sensor.id === 'thread-observation') return JSON.stringify({ status: sensor.status, actNow: sensor.actNow,
      thresholds: sensor.thresholds.map(({ path, above }) => ({ path, above })),
      data: threadObservationComparison(sensor.data) });
    if (sensor.id !== 'capacity') return renderSense({ ...observation, sensors: [sensor] });
    const capacity = sensor.data as CapacitySnapshot;
    const products = capacity.products.map(product => {
      const key = product.product;
      const current = capacityProductBrief(product);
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
  return { data: data + advice, known };
}
