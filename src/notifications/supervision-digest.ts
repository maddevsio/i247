import type { DigestMessage } from '../schedules/schedule-driver.js';
import { quotaAdvice } from './quota-advice.js';
import type { threadObservationSensor } from '../sensors/thread-observation/sensor.js';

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
    queue: 'Треды · очередь не измерена.', incompleteQueue: 'Треды · полный размер очереди не измерен.',
  } : {
    decide: 'Decide using the available evidence.', normal: 'No action required.',
    scheduler: 'Scheduler state unmeasured.', missing: 'unmeasured', noObservations: 'No observations.',
    queue: 'Threads · queue unmeasured.', incompleteQueue: 'Threads · full queue size unmeasured.',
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
  if (crossed.length) return [`${sensor.id} · ${crossed.join(', ')}.`];
  const readings = configured.map(({ path }) => ({ path, value: measurement(sensor.data, path) }));
  const missing = readings.filter(({ path, value }) => typeof value !== 'number' || !Number.isFinite(value)
    || path.endsWith('.visibleQueuedCount') && measurement(sensor.data, path.replace(/visibleQueuedCount$/, 'complete')) !== true)
    .map(row => row.path);
  if (missing.length) return [`${sensor.id} · ${missing.join(', ')}: ${text.missing}. ${text.decide}`];
  if (readings.length) return [`${sensor.id} · ${readings.map(row => `${row.path}=${row.value}`).join(', ')}. ${text.normal}`];
  return [];
}

function threadGap(sensor: Sensor, ru: boolean) {
  const text = words(ru);
  const data = sensor.data as ReturnType<typeof threadObservationSensor> | null;
  const queues = (Array.isArray(data?.subjects) ? data.subjects : []).map(subject => subject.observation?.queue);
  if (!queues.length || queues.some(queue => queue?.visibleQueuedCount == null)) return [`${text.queue} ${text.decide}`];
  if (queues.some(queue => !queue!.complete)) return [`${text.incompleteQueue} ${text.decide}`];
  return [];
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
  if (sensor.id === 'thread-observation') {
    return thresholds.length ? thresholds : threadGap(sensor, ru);
  }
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
