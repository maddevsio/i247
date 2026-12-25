import { threadSensorBrief } from './thread-observation/sensor.js';
import { boardBrief } from './board-summary.js';
import { hostLoadBrief } from './host-load.js';
import { flowBrief } from './flow.js';
import { durationBrief } from './duration-brief.js';
import { snapshotLines } from '../capacity/snapshot-display.js';
import type { capacityBrief } from './capacity-brief.js';
import { timingBrief } from './timing-summary.js';
import type { localFindingsSensor } from './local-findings.js';
import { renderScheduleHealth } from '../schedules/schedule-health.js';
import { teamAdviceBrief } from './team-advice.js';
import type { threadObservationSensor } from './thread-observation/sensor.js';
import { conflictsBrief } from './conflicts.js';
import { conflictsSenseLine } from '../locales/locale-catalog.js';

const reasonTextLimit = 160;
const compactNumberLimit = 6;

function localFindingsLine(data: ReturnType<typeof localFindingsSensor.read>, actNow: boolean | null) {
  const counts = data.counts;
  const summary = counts === null ? 'counts unknown' : `unresolved=${counts.unresolved} repeated=${counts.repeated} stale=${counts.stale} observations-recent=${counts.recentObservations} time-unknown=${counts.unknownObservationTimes}`;
  const health = findingsHealthLabel(data.health);
  const top = data.top.map(item => `${item.id}${item.stale ? ' stale' : ''}`).join(', ');
  const reason = data.status === 'unknown' && data.reason ? `; ${data.reason.replace(/\s+/g, ' ').slice(0, reasonTextLimit)}` : '';
  const action = actNowLabel(actNow === false && data.status === 'unknown' ? null : actNow);
  return `local-findings: ${data.status}; ${summary}; ${health}${top ? `; top: ${top}` : ''}${reason} · act-now=${action}\n`;
}

function findingsHealthLabel(health: ReturnType<typeof localFindingsSensor.read>['health']): string {
  if (health === null) return 'health unknown';
  return health.valid ? 'health ok' : `health invalid (${health.violationCount} violations)`;
}

function actNowLabel(value: boolean | null): 'unknown' | 'yes' | 'no' {
  if (value === null) return 'unknown';
  return value ? 'yes' : 'no';
}

function keyNumbers(data: unknown, prefix = ''): string[] {
  if (data === null || typeof data !== 'object') return [];
  return Object.entries(data).flatMap(([key, value]) => {
    if (['observed_at', 'observedAt', 'generated_at', 'age_seconds', 'freshness'].includes(key)) return [];
    const path = prefix + key;
    if (typeof value === 'number') return [`${path}=${key.endsWith('Ms') || key.endsWith('_ms') ? durationBrief(value) : value}`];
    if (Array.isArray(value)) return [`${path}=${value.length}`];
    return keyNumbers(value, `${path}.`);
  });
}

type SenseReport = Awaited<ReturnType<typeof import('./sense.js').sense>>;

function numericSensorSummary(sensor: SenseReport['sensors'][number]) {
  if (sensor.id === 'flow') return flowBrief(sensor.data as Parameters<typeof flowBrief>[0]);
  return timingBrief(sensor.id, sensor.data!);
}

function numericSensorLine(sensor: SenseReport['sensors'][number], language: string) {
  const actNow = actNowLabel(sensor.actNow);
  if (sensor.id === 'capacity') {
    const data = sensor.data as Parameters<typeof capacityBrief>[0];
    return `capacity:\n  ${snapshotLines(data, data.accountThresholds).join('\n  ')}\n`;
  }
  if (sensor.id === 'conflicts') {
    const brief = conflictsBrief(sensor.data, language);
    if (brief) return conflictsSenseLine(brief, actNow);
  }
  return `${sensor.id}: ${numericSensorSummary(sensor) ?? (keyNumbers(sensor.data).slice(0, compactNumberLimit).join(' ') || 'observed')} · act-now=${actNow}\n`;
}

function threadDigestBrief(raw: unknown, actNow: boolean | null) {
  const data = raw as Awaited<ReturnType<typeof threadObservationSensor>> | null;
  const subjects = Array.isArray(data?.subjects) ? data.subjects : [];
  const attention = subjects.flatMap(subject => {
    const queue = subject.observation?.queue;
    const pending = queue?.runtime?.pendingRuntimeRequests;
    if (pending && pending > 0) return [`${subject.subjectRole}: ${pending} pending runtime requests`];
    return [];
  });
  if (!attention.length && actNow !== true) return '';
  const summary = attention.length ? attention.join('; ') : 'configured thread threshold crossed';
  return `Threads: ${summary}.\n`;
}

export function renderSense(report: SenseReport, automatic = false, includeReason = true, language = 'en') {
  return report.sensors.map(sensor => {
    if (sensor.status !== 'observed') return `${sensor.id}: ${sensor.status}${includeReason && 'reason' in sensor
      ? ` (${sensor.reason.replace(/\s+/g, ' ').trim().slice(0, reasonTextLimit)})` : ''} · act-now=${actNowLabel(sensor.actNow)}\n`;
    if (sensor.id === 'thread-observation') {
      return automatic ? threadDigestBrief(sensor.data, sensor.actNow) : threadSensorBrief(sensor.data, sensor.actNow);
    }
    if (sensor.id === 'ready-intake') {
      const { issues } = sensor.data as { issues: number[] };
      return `READY without trusted approval: ${issues.map(issue => `#${issue}`).join(', ') || 'none'}\n`;
    }
    if (sensor.id === 'board') return `board: ${boardBrief(sensor.data as Parameters<typeof boardBrief>[0])} · act-now=${sensor.actNow ? 'yes' : 'no'}\n`;
    if (sensor.id === 'host-load') {
      if (automatic) return sensor.actNow === true ? 'Host: configured threshold crossed.\n' : '';
      const data = sensor.data as Parameters<typeof hostLoadBrief>[0];
      return hostLoadBrief(data, sensor.thresholds) + '\n';
    }
    if (sensor.id === 'local-findings') return localFindingsLine(sensor.data as ReturnType<typeof localFindingsSensor.read>, sensor.actNow);
    if (sensor.id === 'schedule-health') return renderScheduleHealth(sensor.data as Parameters<typeof renderScheduleHealth>[0], automatic) + '\n';
    return numericSensorLine(sensor, language);
  }).join('') + teamAdviceBrief(report.teamAdvice);

}
