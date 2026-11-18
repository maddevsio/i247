import type { DigestMessage } from '../schedules/schedule-driver.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';
import { capacityProductStatus } from './capacity-digest.js';
import { capacityWindowLine } from '../capacity/render-capacity.js';
import { boardStalledRows } from '../sensors/board-summary.js';
import { renderScheduleHealth } from '../schedules/schedule-health.js';

type Report = NonNullable<DigestMessage['digest']>;
type Sensor = Report['sensors'][number];
export type SupervisionContext = { recipient: string; assignmentActors: string[] };
type Display = { language: string; timezone: string; recipient: string; coordinator: string };
type Capacity = CapacitySnapshot & { throttling?: Record<string, ThrottleStatus | undefined> };

function decision(action: string, reason: string, proof: string, display: Display) {
  return display.language.startsWith('ru')
    ? `${display.recipient}: ${action}\nПричина: ${reason}.\nДоказательство: ${proof}`
    : `${display.recipient}: ${action}\nReason: ${reason}.\nProof: ${proof}`;
}

function unverifiedQuota(product: Capacity['products'][number], data: Capacity, display: Display) {
  const ru = display.language.startsWith('ru'), quota = product.quota;
  return decision(ru ? `перед выбором ${product.product} перепроверить наблюдение квоты; адресат: ${display.coordinator}.`
    : `verify the ${product.product} quota observation with ${display.coordinator} before selecting it.`,
  ru ? 'текущая квота не подтверждена; влияние на работу неизвестно' : 'current quota is unverified; work impact is unknown',
  `${product.product}: status=${quota.status}; freshness=${quota.freshness}; snapshot=${data.freshness}${quota.reason ? `; ${quota.reason}` : ''}`, display);
}

function quotaDecisions(sensor: Sensor, project: string, display: Display) {
  const data = sensor.data as Capacity;
  const policy = data.throttling?.[project], ru = display.language.startsWith('ru');
  return data.products.flatMap(product => {
    const status = capacityProductStatus(data, product, policy?.mode === 'stop' ? undefined : policy);
    if (status === 'unverified') return [unverifiedQuota(product, data, display)];
    if (status !== 'unavailable' && status !== 'credits continuation') return [];
    const window = product.quota.pools.flatMap(pool => pool.windows).find(window => window.state === 'exhausted' || window.remaining_percent === 0);
    const proof = `${product.product}: ${window ? capacityWindowLine(window, display) : ru ? 'обычная работа запрещена источником' : 'source disallows ordinary usage'}`;
    return status === 'credits continuation'
      ? [decision(ru ? 'ручное вмешательство по этой квоте не требуется.' : 'no manual quota intervention required.',
        ru ? 'продолжение за кредиты явно разрешено свежей политикой' : 'fresh policy explicitly permits credit continuation', proof, display)]
      : [decision(ru ? `проверить применимость ограничения ${product.product} к ближайшему назначению; адресат: ${display.coordinator}.`
        : `check with ${display.coordinator} whether the ${product.product} restriction affects the next assignment.`,
      ru ? 'обычная квота ограничена; влияние на назначения не установлено' : 'ordinary quota is limited; assignment impact is unverified', proof, display)];
  });
}

function hostDecision(sensor: Sensor, display: Display) {
  if (sensor.actNow !== true || !sensor.thresholds.length) return [];
  const ru = display.language.startsWith('ru');
  return [decision(ru ? `запросить точечную проверку нагрузки хоста; адресат: ${display.coordinator}.` : `ask ${display.coordinator} for a bounded host-load check.`,
    ru ? 'превышен настроенный порог; влияние на работу требует проверки' : 'configured threshold crossed; work impact needs verification',
    sensor.thresholds.map(row => `${row.path}=${row.value} > ${row.above}`).join('; '), display)];
}

function stalledDecision(sensor: Sensor, display: Display) {
  const rows = boardStalledRows(sensor.data as Parameters<typeof boardStalledRows>[0]).filter(row => row.stalled!.line);
  if (!rows.length) return [];
  const ru = display.language.startsWith('ru'), issues = rows.map(row => `#${row.issue}`).join(', ');
  return [decision(ru ? `проверить текущий шаг и следующий проверяемый результат ${issues}; адресат: ${display.coordinator}.`
    : `check the current step and next verifiable result for ${issues} with ${display.coordinator}.`,
  ru ? 'активен существующий stalled-сигнал; сама задержка не доказывает блокировку работы' : 'existing stalled signal is active; delay alone does not prove blocked work',
  rows.map(row => `#${row.issue}: ${row.stalled!.line}`).join('\n'), display)];
}

function scheduleDecision(sensor: Sensor, display: Display) {
  const health = sensor.data as Parameters<typeof renderScheduleHealth>[0];
  if (sensor.actNow !== true) return [];
  const ru = display.language.startsWith('ru');
  return [decision(ru ? `сверить существующие подтверждения планировщика до вмешательства; адресат: ${display.coordinator}.`
    : `check existing scheduler receipts with ${display.coordinator} before intervention.`,
  ru ? 'существующий сигнал состояния расписаний требует проверки; новый цикл не запрашивается'
    : 'existing schedule-health signal needs verification; no new loop requested', renderScheduleHealth(health, true), display)];
}

function sensorDecisions(sensor: Sensor, report: Report, display: Display) {
  if (sensor.status !== 'observed') return [];
  if (sensor.id === 'capacity') return quotaDecisions(sensor, report.project, display);
  if (sensor.id === 'host-load') return hostDecision(sensor, display);
  if (sensor.id === 'board') return stalledDecision(sensor, display);
  if (sensor.id === 'schedule-health') return scheduleDecision(sensor, display);
  return [];
}

function missingObservation(sensor: Sensor) {
  if (sensor.status !== 'observed') return true;
  const data = sensor.data as { status?: string; freshness?: string; available?: boolean; load5?: number | null };
  return (sensor.id === 'host-load' && data.load5 === null) || ['unknown', 'unavailable', 'partial'].includes(data.status ?? '')
    || ['unknown', 'stale'].includes(data.freshness ?? '') || data.available === false;
}

function observationProof(sensor: Sensor) {
  const data = sensor.data as { status?: string; freshness?: string; available?: boolean; reason?: string; load5?: number | null; cpuPercent?: number | null } | null;
  const facts = { status: sensor.status, source: data?.status, freshness: data?.freshness,
    reason: 'reason' in sensor ? sensor.reason.replace(/\s+/g, ' ').trim().slice(0, 160) : data?.reason,
    available: data?.available, 'act-now': sensor.actNow,
    ...(sensor.id === 'host-load' ? { load5: data?.load5, cpuPercent: data?.cpuPercent } : {}) };
  return `${sensor.id}: ${Object.entries(facts).filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${value ?? 'unknown'}`).join('; ')}`;
}

function evidenceCheck(proof: string, display: Display) {
  const ru = display.language.startsWith('ru');
  return decision(ru ? `перед решением перепроверить наблюдения; адресат: ${display.coordinator}.`
    : `verify the observations with ${display.coordinator} before deciding.`,
  ru ? 'влияние на работу не подтверждено' : 'work impact is unverified', proof, display);
}

function displaySettings(language: string, timezone: string | undefined, context: SupervisionContext | undefined): Display {
  const ru = language.startsWith('ru');
  return { language, timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    recipient: context?.recipient ?? 'SUP', coordinator: context?.assignmentActors.join(', ') || (ru ? 'ответственный за назначения' : 'the assignment owner') };
}

/** Operational decisions consume the evaluated pass only; no collection, routing or intervention. */
export function supervisionLead(report: Report, language: string, timezone?: string, context?: SupervisionContext) {
  const ru = language.startsWith('ru');
  const display = displaySettings(language, timezone, context);
  const advice = (report.teamAdvice?.advice ?? []).map(item => decision(`${item.role}: ${item.message}`,
    item.condition, item.issues.map(issue => `#${issue}`).join(', ') || (ru ? 'оценка команды' : 'team evaluation'), display));
  const decisions = [...advice, ...report.sensors.flatMap(sensor => {
    const selected = sensorDecisions(sensor, report, display);
    return selected.length ? selected : missingObservation(sensor) ? [evidenceCheck(observationProof(sensor), display)] : [];
  })];
  if (decisions.length) return decisions.join('\n\n');
  const proof = report.sensors.map(observationProof).join('; ') || (ru ? 'наблюдения отсутствуют' : 'no observations');
  if (!report.sensors.length || report.sensors.some(sensor => sensor.actNow === true)) return evidenceCheck(proof, display);
  return decision(ru ? 'вмешательство по полученным сигналам не требуется.' : 'no intervention required by the received signals.',
    ru ? 'подтверждённое действие не выведено; неизвестные данные не доказывают блокировку или доступность платного продолжения'
      : 'no supported action derived; unknown data proves neither blocked work nor paid continuation', proof, display);
}
