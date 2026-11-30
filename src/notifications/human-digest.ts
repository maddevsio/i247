import type { DigestMessage } from '../schedules/schedule-driver.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { boardHumanBrief } from '../sensors/board-summary.js';
import { hostLoadHumanBrief } from '../sensors/host-load.js';
import { workerDigest } from './worker-digest.js';
import { renderSense } from '../sensors/sense-render.js';
import { capacityLines } from './capacity-digest.js';
import { localeMessages } from '../locales/locale-catalog.js';

export function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function section(block: string) {
  const [heading, ...body] = block.split('\n');
  return [`<b>${escapeHtml(heading)}</b>`, ...body.map(escapeHtml)].join('\n');
}

/** Human text is escaped once at the Telegram HTML boundary; compact text stays untouched. */
export function humanDigest(message: DigestMessage, language: string, timezone?: string) {
  if (!message.digest) return escapeHtml(message.message);
  const words = localeMessages(language).digest;
  const report = { ...message.digest, teamAdvice: undefined };
  const sections = report.sensors.flatMap(sensor => {
    if (sensor.id === 'capacity' && sensor.status === 'observed') {
      return capacityLines(sensor.data as CapacitySnapshot, report.project, language, timezone, 'human')
        .map(block => section([words.quotas, ...block.split('\n').slice(1)].join('\n')));
    }
    if (sensor.id === 'board' && sensor.status === 'observed') {
      return [section(boardHumanBrief(sensor.data as Parameters<typeof boardHumanBrief>[0], language, Date.parse(report.observedAt)))];
    }
    if (sensor.id === 'host-load' && sensor.status === 'observed') {
      return [section(`${words.host}\n${hostLoadHumanBrief(sensor.data as Parameters<typeof hostLoadHumanBrief>[0], language)}`)];
    }
    if (sensor.id === 'delivery-waste') return [section(words.metrics.delivery(sensor.data))];
    if (sensor.id === 'message-load') return [section(words.metrics.messages(sensor.data))];
    return [escapeHtml(renderSense({ ...report, sensors: [sensor] }, true).trim().replace(/ · act-now=(?:no|yes|unknown)$/, '').replaceAll(' · ', '; '))];
  }).filter(Boolean);
  if (message.activeWorkers !== undefined) sections.push(section(workerDigest(message.activeWorkers, language)));
  return `<b>${escapeHtml(`${words.title} · ${report.project} · ${timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}`)}</b>\n\n${sections.join('\n\n')}`;
}
