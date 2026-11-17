import type { DigestMessage } from '../schedules/schedule-driver.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { boardHumanBrief } from '../sensors/board-summary.js';
import { hostDigest } from './host-digest.js';
import { renderSense } from '../sensors/sense-render.js';
import { capacityLines } from './capacity-digest.js';
import { teamAdviceBrief } from '../sensors/team-advice.js';
import { digestCapacity } from './compact-digest.js';

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function section(block: string) {
  const [heading, ...body] = block.split('\n');
  return [`<b>${escapeHtml(heading)}</b>`, ...body.map(escapeHtml)].join('\n');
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
  const { teamAdvice, ...report } = message.digest;
  const sections = report.sensors.flatMap(sensor => sensor.id === 'capacity' && sensor.status === 'observed'
    ? capacityLines(digestCapacity(sensor.data as CapacitySnapshot), report.project, language, timezone).map(section)
    : sensor.id === 'board' && sensor.status === 'observed'
      ? [section(boardHumanBrief(sensor.data as Parameters<typeof boardHumanBrief>[0], language))]
      : sensor.id === 'host-load' && sensor.status === 'observed'
        ? [section(hostDigest({ ...(sensor.data as Parameters<typeof hostDigest>[0]), disk: undefined, cpuIntervalMs: undefined }, language, timezone))]
    : [escapeHtml(renderSense({ ...report, sensors: [sensor] }, true).trim().replace(/ · act-now=(?:no|yes|unknown)$/, '').replaceAll(' · ', '; '))]).filter(Boolean);
  if (teamAdvice) sections.push(escapeHtml(teamAdviceBrief(teamAdvice).trimEnd()));
  if (report.sensors.some(sensor => sensor.actNow) || teamAdvice?.advice.length) sections.push(`⚠️ ${words.action}`);
  return `<b>${escapeHtml(`${words.title} · ${report.project}`)}</b>\n${sections.join('\n\n')}`;
}
