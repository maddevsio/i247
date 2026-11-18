import type { DigestMessage } from '../schedules/schedule-driver.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { boardHumanBrief } from '../sensors/board-summary.js';
import { hostLoadHumanBrief } from '../sensors/host-load.js';
import { workerDigest } from './worker-digest.js';
import { renderSense } from '../sensors/sense-render.js';
import { capacityLines } from './capacity-digest.js';

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function section(block: string) {
  const [heading, ...body] = block.split('\n');
  return [`<b>${escapeHtml(heading)}</b>`, ...body.map(escapeHtml)].join('\n');
}

function labels(language: string) {
  return language.startsWith('ru')
    ? { title: 'Сводка', action: 'Требуется действие', quotas: 'Квоты', host: 'Хост' }
    : { title: 'Digest', action: 'Action needed', quotas: 'Quotas', host: 'Host' };
}
type Labels = ReturnType<typeof labels>;

/** Human text is escaped once at the Telegram HTML boundary; compact text stays untouched. */
export function humanDigest(message: DigestMessage, language: string, timezone?: string) {
  if (!message.digest) return escapeHtml(message.message);
  const words: Labels = labels(language);
  const { teamAdvice, ...report } = message.digest;
  const sections = report.sensors.flatMap(sensor => sensor.id === 'capacity' && sensor.status === 'observed'
    ? capacityLines(sensor.data as CapacitySnapshot, report.project, language, timezone, 'human', message.quotaActors).map(block => section([words.quotas, ...block.split('\n').slice(1)].join('\n')))
    : sensor.id === 'board' && sensor.status === 'observed'
      ? [section(boardHumanBrief(sensor.data as Parameters<typeof boardHumanBrief>[0], language, Date.parse(report.observedAt)))]
      : sensor.id === 'host-load' && sensor.status === 'observed'
        ? [section(`${words.host}\n${hostLoadHumanBrief(sensor.data as Parameters<typeof hostLoadHumanBrief>[0], language)}`)]
    : [escapeHtml(renderSense({ ...report, sensors: [sensor] }, true).trim().replace(/ · act-now=(?:no|yes|unknown)$/, '').replaceAll(' · ', '; '))]).filter(Boolean);
  if (report.sensors.some(sensor => sensor.id === 'board')) sections.push(section(workerDigest(message.activeWorkers, language)));
  if (report.sensors.some(sensor => sensor.id !== 'capacity' && sensor.actNow) || teamAdvice?.advice.length) sections.push(`⚠️ ${words.action}`);
  return `<b>${escapeHtml(`${words.title} · ${report.project} · ${timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}`)}</b>\n\n${sections.join('\n\n')}`;
}
