import type { DigestMessage } from '../schedules/schedule-driver.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { capacityLines } from './capacity-digest.js';
import { renderSense } from '../sensors/sense-render.js';
import { teamAdviceBrief } from '../sensors/team-advice.js';

type Report = NonNullable<DigestMessage['digest']>;

/** Keep agent vocabulary, separating sensors and capacity providers into scan-friendly sections. */
export function compactDigest(report: Report, detailedCapacity = false, language = 'en', timezone?: string) {
  const { teamAdvice, ...observations } = report;
  const capacityAction = detailedCapacity && language.startsWith('ru')
    ? '\nРесурсы: настроенный порог превышен; проверьте статус.' : '\nCapacity: configured threshold crossed; inspect status.';
  return report.sensors.map(sensor => {
    if (sensor.id === 'capacity' && sensor.status === 'observed') {
      return capacityLines(sensor.data as CapacitySnapshot, report.project, language, timezone, detailedCapacity).join('\n\n')
        + (sensor.actNow === true ? capacityAction : '');
    }
    return renderSense({ ...observations, sensors: [sensor] }, true).trim().replaceAll(' · ', '; ');
  }).filter(Boolean).join('\n\n') + '\n' + teamAdviceBrief(teamAdvice).replaceAll(' · ', '; ');
}
