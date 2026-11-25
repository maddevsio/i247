import type { DigestMessage } from '../schedules/schedule-driver.js';
import { localeMessages } from '../locales/locale-catalog.js';
import { quotaAdvice, type QuotaAdviceDisplay } from './quota-advice.js';

const unknownReasonLimit = 160;

type Report = NonNullable<DigestMessage['digest']>;
type Sensor = Report['sensors'][number];
type Threshold = { path: string; above: number };
export type SupervisionContext = {
  thresholds: Readonly<Record<string, readonly Threshold[]>>;
};

function measurement(data: unknown, path: string) {
  let value = data;
  for (const segment of path.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, segment)) return undefined;
    value = (value as Record<string, unknown>)[segment];
  }
  return value;
}

const detailMetrics: Readonly<Record<string, readonly string[]>> = {
  'delivery-waste': ['runsPerDelivery', 'baseMoveReruns', 'medianDecidedToMergedMs', 'maxDecidedToMergedMs',
    'medianDecidedToStartMs', 'maxDecidedToStartMs', 'medianCandidateGreenToMergedMs', 'maxCandidateGreenToMergedMs',
    'medianBatchSize', 'maxBatchSize'],
  flow: ['greenWaiting', 'decidedWaiting', 'readyWaiting'],
  'ci-times': ['candidate.medianStepMs', 'candidate.maxStepMs', 'main.medianStepMs', 'main.maxStepMs'],
};

function thresholdLines(sensor: Sensor, configured: readonly Threshold[], language: string,
  detailed: readonly string[], showNormalValues: boolean) {
  const text = localeMessages(language).advice;
  const crossed = sensor.thresholds.map(row => detailed.includes(row.path)
    ? `${row.path} > ${row.above}` : `${row.path}=${row.value} > ${row.above}`);
  const known: string[] = [], missing: string[] = [];
  for (const { path, above } of configured) {
    if (sensor.thresholds.some(row => row.path === path && row.above === above)) continue;
    const value = measurement(sensor.data, path);
    if (typeof value !== 'number' || !Number.isFinite(value)
      || path.endsWith('.visibleQueuedCount') && measurement(sensor.data, path.replace(/visibleQueuedCount$/, 'complete')) !== true) {
      missing.push(path);
    } else if (!detailed.includes(path) && showNormalValues) {
      known.push(`${path}=${value}`);
    }
  }
  const lines = crossed.length ? [`${sensor.id} · ${crossed.join(', ')}.`] : [];
  if (!crossed.length && known.length) lines.push(`${sensor.id} · ${known.join(', ')}. ${text.normal}`);
  if (missing.length) lines.push(`${sensor.id} · ${missing.join(', ')}: ${text.missing}. ${text.decide}`);
  return lines;
}

function capacityAdvice(sensor: Sensor, project: string, display: QuotaAdviceDisplay) {
  const data = sensor.data as Parameters<typeof quotaAdvice>[0];
  const lines = quotaAdvice(data, project, display);
  if (!lines.length && !data.products.length) {
    const text = localeMessages(display.language).advice;
    lines.push(`${text.headings.quotas} · ${text.missing}${data.reason ? `: ${data.reason}` : ''}. ${text.decide}`);
  }
  return lines;
}

function sensorAdvice(sensor: Sensor, report: Report, display: QuotaAdviceDisplay, configured: readonly Threshold[], digest: boolean) {
  const { language } = display;
  const text = localeMessages(language).advice;
  const detailed = digest ? detailMetrics[sensor.id] ?? [] : [];
  const thresholds = thresholdLines(sensor, configured, language, detailed, !digest || sensor.id !== 'schedule-health');
  if ('reason' in sensor) {
    if (sensor.id !== 'capacity' && !configured.length) return [];
    const reason = sensor.reason.replace(/\s+/g, ' ').trim().slice(0, unknownReasonLimit);
    return [`${sensor.id} · ${text.missing}: ${reason}. ${text.decide}`];
  }
  if (sensor.id === 'capacity') return [...capacityAdvice(sensor, report.project, display), ...thresholds];
  if (sensor.id === 'schedule-health') {
    const health = sensor.data as { available: boolean };
    if (!health.available) return [`${text.scheduler} ${text.decide}`];
  }
  return thresholds;
}

/** Use the delivered audience's existing observations and configured policy. */
export function supervisionLead(report: Report, language: string, timezone?: string, context?: SupervisionContext, rendering?: { detailedCapacity: boolean }) {
  const { advice: text } = localeMessages(language);
  const display = { language, timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, details: rendering?.detailedCapacity };
  const team = report.teamAdvice;
  const lines = (team?.advice ?? []).map(item => item.message);
  if (team?.productive != null && team.productive >= team.desiredProductive) {
    lines.push(`${text.headings.team} · ${text.normal}`);
  }
  for (const sensor of report.sensors) lines.push(...sensorAdvice(sensor, report, display, context?.thresholds?.[sensor.id] ?? [], rendering !== undefined));
  if (!report.sensors.length && !lines.length) {
    lines.push(`${text.noObservations} ${text.decide}`);
  }
  return lines.join('\n');
}
