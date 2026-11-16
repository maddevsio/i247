import type { DigestMessage } from '../schedules/schedule-driver.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { boardHumanBrief } from '../sensors/board-summary.js';
import { hostLoadHumanBrief } from '../sensors/host-load.js';
import { renderSense } from '../sensors/sense-render.js';
import { capacityLines } from './capacity-digest.js';

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function labels(language: string) {
  return language.startsWith('ru')
    ? { title: 'Сводка', action: 'Требуется действие' }
    : { title: 'Digest', action: 'Action needed' };
}
type Labels = ReturnType<typeof labels>;

/** Human text is escaped once at the Telegram HTML boundary; compact text stays untouched. */
export function humanDigest(message: DigestMessage, language: string, timezone?: string) {
  if (!message.digest) return escapeHtml(message.message);
  const words: Labels = labels(language);
  const report = message.digest;
  const lines = report.sensors.flatMap(sensor => sensor.id === 'capacity' && sensor.status === 'observed'
    ? capacityLines(sensor.data as CapacitySnapshot, report.project, language, timezone)
    : sensor.id === 'board' && sensor.status === 'observed'
      ? [boardHumanBrief(sensor.data as Parameters<typeof boardHumanBrief>[0], language)]
      : sensor.id === 'host-load' && sensor.status === 'observed'
        ? [hostLoadHumanBrief(sensor.data as Parameters<typeof hostLoadHumanBrief>[0], language)]
    : [renderSense({ ...report, sensors: [sensor] }).trim().replace(/ · act-now=(?:no|yes|unknown)$/, '').replaceAll(' · ', '; ')]);
  if (report.sensors.some(sensor => sensor.actNow)) lines.push(`⚠️ ${words.action}`);
  return `<b>${escapeHtml(`${words.title} · ${report.project}`)}</b>\n${escapeHtml(lines.join('\n\n'))}`;
}
