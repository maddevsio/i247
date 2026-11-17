import type { DigestMessage } from '../schedules/schedule-driver.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { capacityBrief, capacityProductBrief } from '../sensors/capacity-brief.js';
import { renderSense } from '../sensors/sense-render.js';
import { teamAdviceBrief } from '../sensors/team-advice.js';

type Report = NonNullable<DigestMessage['digest']>;

/** Display identical quota windows once; retain every original pool in the supplied diagnostics. */
export function digestCapacity(data: CapacitySnapshot) {
  return { ...data, products: data.products.map(product => {
    const seen = new Set<string>();
    const pools = product.quota.pools.map(pool => ({ ...pool, windows: pool.windows.filter(window => {
      const key = JSON.stringify(window);
      if (seen.has(key)) return false;
      seen.add(key); return true;
    }) }));
    return { ...product, quota: { ...product.quota, pools } };
  }) };
}

/** Keep agent vocabulary, separating sensors and capacity providers into scan-friendly sections. */
export function compactDigest(report: Report) {
  const { teamAdvice, ...observations } = report;
  return report.sensors.map(sensor => {
    if (sensor.id === 'capacity' && sensor.status === 'observed') {
      const data = digestCapacity(sensor.data as CapacitySnapshot);
      const providers = data.products.map(capacityProductBrief).join('\n');
      const budget = capacityBrief({ ...data, products: [] }).replaceAll(' · ', '; ');
      return `capacity:\n${providers}\n\n${budget}\nact-now=${sensor.actNow === null ? 'unknown' : sensor.actNow ? 'yes' : 'no'}`;
    }
    return renderSense({ ...observations, sensors: [sensor] }, true).trim().replaceAll(' · ', '; ');
  }).filter(Boolean).join('\n\n') + '\n' + teamAdviceBrief(teamAdvice).replaceAll(' · ', '; ');
}
