import type { DigestMessage } from '../schedules/schedule-driver.js';
import { quotaAdvice } from './quota-advice.js';

type Report = NonNullable<DigestMessage['digest']>;
type Sensor = Report['sensors'][number];
type Threshold = { path: string; above: number };
export type SupervisionContext = {
  thresholds: Readonly<Record<string, readonly Threshold[]>>;
};

function words(ru: boolean) {
  return ru ? {
    decide: 'Решай сам по доступным данным.', normal: 'Действие не требуется.',
    scheduler: 'Состояние планировщика не измерено.', missing: 'не измерено', noObservations: 'Наблюдения отсутствуют.',
  } : {
    decide: 'Decide using the available evidence.', normal: 'No action required.',
    scheduler: 'Scheduler state unmeasured.', missing: 'unmeasured', noObservations: 'No observations.',
  };
}

function measurement(data: unknown, path: string) {
  let value = data;
  for (const segment of path.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, segment)) return undefined;
    value = (value as Record<string, unknown>)[segment];
  }
  return value;
}

function thresholdLines(sensor: Sensor, configured: readonly Threshold[], ru: boolean) {
  const text = words(ru);
  const crossed = sensor.thresholds.map(row => `${row.path}=${row.value} > ${row.above}`);
  const known: string[] = [], missing: string[] = [];
  for (const { path, above } of configured) {
    if (sensor.thresholds.some(row => row.path === path && row.above === above)) continue;
    const value = measurement(sensor.data, path);
    if (typeof value !== 'number' || !Number.isFinite(value)
      || path.endsWith('.visibleQueuedCount') && measurement(sensor.data, path.replace(/visibleQueuedCount$/, 'complete')) !== true) {
      missing.push(path);
    } else {
      known.push(`${path}=${value}`);
    }
  }
  const lines = crossed.length ? [`${sensor.id} · ${crossed.join(', ')}.`] : [];
  if (!crossed.length && known.length) lines.push(`${sensor.id} · ${known.join(', ')}. ${text.normal}`);
  if (missing.length) lines.push(`${sensor.id} · ${missing.join(', ')}: ${text.missing}. ${text.decide}`);
  return lines;
}

function capacityAdvice(sensor: Sensor, project: string, display: { language: string; timezone: string; ru: boolean }) {
  const data = sensor.data as Parameters<typeof quotaAdvice>[0];
  const lines = quotaAdvice(data, project, display);
  if (!lines.length && !data.products.length) {
    const { ru } = display, text = words(ru);
    lines.push(`${ru ? 'Квоты' : 'Quotas'} · ${text.missing}${data.reason ? `: ${data.reason}` : ''}. ${text.decide}`);
  }
  return lines;
}

function sensorAdvice(sensor: Sensor, report: Report, display: { language: string; timezone: string; ru: boolean }, configured: readonly Threshold[]) {
  const { ru } = display;
  const text = words(ru);
  const thresholds = thresholdLines(sensor, configured, ru);
  if ('reason' in sensor) {
    if (sensor.id !== 'capacity' && !configured.length) return [];
    const reason = sensor.reason.replace(/\s+/g, ' ').trim().slice(0, 160);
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
export function supervisionLead(report: Report, language: string, timezone?: string, context?: SupervisionContext) {
  const ru = language.startsWith('ru');
  const display = { language, timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, ru };
  const team = report.teamAdvice;
  const lines = (team?.advice ?? []).map(item => item.message);
  if (team?.productive != null && team.productive >= team.desiredProductive) {
    lines.push(`${ru ? 'Команда' : 'Team'} · ${words(ru).normal}`);
  }
  for (const sensor of report.sensors) lines.push(...sensorAdvice(sensor, report, display, context?.thresholds?.[sensor.id] ?? []));
  if (!report.sensors.length && !lines.length) {
    const text = words(ru);
    lines.push(`${text.noObservations} ${text.decide}`);
  }
  return lines.join('\n');
}
