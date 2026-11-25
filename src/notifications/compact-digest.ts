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
  const lead = detailedCapacity || context ? supervisionLead(report, language, timezone, context, { detailedCapacity }) : '';
  const sensors = report.sensors.filter(sensor =>
    !(lead && 'reason' in sensor && (sensor.id === 'capacity' || context?.thresholds[sensor.id]?.length)));
  const body = sensors.map(sensor => {
    if (sensor.id === 'capacity' && sensor.status === 'observed') {
      return capacityLines(sensor.data as CapacitySnapshot, report.project, language, timezone, detailedCapacity).join('\n\n');
    }
    if (sensor.id === 'host-load' && sensor.status === 'observed') {
      return sensor.actNow === true && !detailedCapacity ? renderSense({ ...observations, sensors: [sensor] }).trim().replaceAll(' · ', '; ') : '';
    }
    if (sensor.id === 'thread-observation' && sensor.status === 'observed') {
      const brief = threadDigest(sensor.data, language);
      if (brief !== undefined) return brief;
    }
    return renderSense({ ...observations, sensors: [sensor] }, true, true, language).trim().replaceAll(' · ', '; ');
  }).filter(Boolean).join('\n\n');
  const team = lead && teamAdvice ? { ...teamAdvice, advice: [] } : teamAdvice;
  const detail = body + '\n' + teamAdviceBrief(team).replaceAll(' · ', '; ');
  return lead ? `${lead}\n\n${detail}` : detail;
}
