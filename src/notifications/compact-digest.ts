import { threadDigest } from './thread-digest.js';
import type { DigestMessage } from '../schedules/schedule-driver.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { supervisionLead, type SupervisionContext } from './supervision-digest.js';
import { capacityLines } from './capacity-digest.js';
import { renderSense } from '../sensors/sense-render.js';
import { teamAdviceBrief } from '../sensors/team-advice.js';

type Report = NonNullable<DigestMessage['digest']>;

/** Keep agent vocabulary, separating sensors and capacity providers into scan-friendly sections. */
export function compactDigest(report: Report, detailedCapacity = false, language = 'en', timezone?: string, context?: SupervisionContext) {
  const { teamAdvice, ...observations } = report;
  const capacityThreshold = '\nCapacity: configured threshold crossed.';
  const body = report.sensors.map(sensor => {
    if (detailedCapacity && sensor.actNow === true && ['schedule-health', 'host-load'].includes(sensor.id)) return '';
    if (sensor.id === 'capacity' && sensor.status === 'observed') {
      return capacityLines(sensor.data as CapacitySnapshot, report.project, language, timezone, detailedCapacity).join('\n\n')
        + (sensor.actNow === true && !detailedCapacity ? capacityThreshold : '');
    }
    if (sensor.id === 'host-load' && sensor.status === 'observed') {
      return sensor.actNow === true ? renderSense({ ...observations, sensors: [sensor] }).trim().replaceAll(' · ', '; ') : '';
    }
    if (sensor.id === 'thread-observation' && sensor.status === 'observed') {
      const brief = threadDigest(sensor.data, language);
      if (brief !== undefined) return brief;
    }
    return renderSense({ ...observations, sensors: [sensor] }, true).trim().replaceAll(' · ', '; ');
  }).filter(Boolean).join('\n\n');
  const team = detailedCapacity && teamAdvice ? { ...teamAdvice, advice: [] } : teamAdvice;
  const detail = body + '\n' + teamAdviceBrief(team).replaceAll(' · ', '; ');
  return detailedCapacity ? supervisionLead(report, language, timezone, context) + '\n\n' + detail : detail;
}
