import type { DigestMessage } from '../schedules/schedule-driver.js';
import { boardBrief } from '../sensors/board-summary.js';
import { hostLoadBrief } from '../sensors/host-load.js';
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

function localTime(value: string, language: string, timezone: string | undefined) {
  return new Intl.DateTimeFormat(language, { timeZone: timezone, day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).format(new Date(value));
}

/** Human text is escaped once at the Telegram HTML boundary; compact text stays untouched. */
export function humanDigest(message: DigestMessage, language: string, timezone?: string) {
  if (!message.digest) return escapeHtml(message.message);
  const words: Labels = labels(language);
  const report = message.digest;
  const time = (value: string) => localTime(value, language, timezone);
  const lines = report.sensors.flatMap(sensor => sensor.id === 'capacity' && sensor.status === 'observed'
    ? capacityLines(sensor.data as Parameters<typeof capacityLines>[0], report.project, language, time)
    : sensor.id === 'board' && sensor.status === 'observed'
      ? [`${language.startsWith('ru') ? 'Задачи' : 'Board'}:\n${boardBrief(sensor.data as Parameters<typeof boardBrief>[0], language)}`]
      : sensor.id === 'host-load' && sensor.status === 'observed'
        ? [`${language.startsWith('ru') ? 'Нагрузка хоста' : 'Host load'}:\n${hostLoadBrief(sensor.data as Parameters<typeof hostLoadBrief>[0], sensor.thresholds)}`]
    : [renderSense({ ...report, sensors: [sensor] }).trim().replace(/ · act-now=(?:no|yes|unknown)$/, '').replaceAll(' · ', '; ')]);
  if (report.sensors.some(sensor => sensor.actNow)) lines.push(`⚠️ ${words.action}`);
  return `<b>${escapeHtml(`${words.title} · ${report.project}`)}</b>\n${escapeHtml(lines.join('\n\n'))}`;
}
