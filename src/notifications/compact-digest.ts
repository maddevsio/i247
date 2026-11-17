import type { DigestMessage } from '../schedules/schedule-driver.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { capacityBrief, capacityProductBrief } from '../sensors/capacity-brief.js';
import { renderSense } from '../sensors/sense-render.js';
import { teamAdviceBrief } from '../sensors/team-advice.js';

type Report = NonNullable<DigestMessage['digest']>;

/** Keep agent vocabulary, separating sensors and capacity providers into scan-friendly sections. */
export function compactDigest(report: Report) {
  const { teamAdvice, ...observations } = report;
  return report.sensors.map(sensor => {
    if (sensor.id === 'capacity' && sensor.status === 'observed') {
      const data = sensor.data as CapacitySnapshot;
      const providers = data.products.map(capacityProductBrief).join('\n');
      const budget = capacityBrief({ ...data, products: [] }).replaceAll(' · ', '; ');
      return `capacity:\n${providers}\n\n${budget}\nact-now=${sensor.actNow === null ? 'unknown' : sensor.actNow ? 'yes' : 'no'}`;
    }
    return renderSense({ ...observations, sensors: [sensor] }).trim().replaceAll(' · ', '; ');
  }).join('\n\n') + '\n' + teamAdviceBrief(teamAdvice).replaceAll(' · ', '; ');
}
