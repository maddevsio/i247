import type { DigestMessage } from '../schedules/schedule-driver.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { boardBrief } from '../sensors/board-summary.js';
import { hostLoadBrief } from '../sensors/host-load.js';
import { renderSense } from '../sensors/sense-render.js';

function escapeHtml(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function labels(language: string) {
  return language.startsWith('ru')
    ? { title: 'Сводка', capacity: 'Квоты', unknown: 'неизвестно', reset: 'сброс', action: 'Требуется действие', minutes: 'мин', left: 'осталось' }
    : { title: 'Digest', capacity: 'Quotas', unknown: 'unknown', reset: 'reset', action: 'Action needed', minutes: 'min', left: 'left' };
}
type Labels = ReturnType<typeof labels>;

function localTime(value: string, language: string, timezone: string | undefined) {
  return new Intl.DateTimeFormat(language, { timeZone: timezone, day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).format(new Date(value));
}

function providerLine({ product, quota }: CapacitySnapshot['products'][number], words: Labels, time: (value: string) => string) {
  const windows = quota.pools.flatMap(pool => pool.windows);
  const remaining = windows.flatMap(window => window.remaining_percent === null ? [] : [window.remaining_percent]);
  const exhausted = quota.ordinary_usage_allowed === false || windows.some(window => window.state === 'exhausted' || window.remaining_percent === 0);
  const emoji = exhausted ? '🔴' : quota.status !== 'available' || !remaining.length ? '⚪' : Math.min(...remaining) <= 10 ? '🟡' : '🟢';
  const details = windows.map(window => {
    const span = window.window_minutes === null ? '' : `${window.window_minutes} ${words.minutes}: `;
    const percent = window.remaining_percent === null ? words.unknown : `${window.remaining_percent}% ${words.left}`;
    return `${span}${percent} (${words.reset}: ${window.resets_at === null ? words.unknown : time(window.resets_at)})`;
  });
  return `${emoji} ${product}: ${details.length ? details.join(' / ') : words.unknown}`;
}

function capacityLines(data: CapacitySnapshot, words: Labels, time: (value: string) => string) {
  const lines = [`${words.capacity}:\n${data.products.map(product => providerLine(product, words, time)).join('\n')}`];
  const budgets: string[] = [];
  for (const [name, quota] of [['REST', data.github], ['GraphQL', data.githubGraphql]] as const) {
    if (quota?.status === 'low') budgets.push(`🟡 GitHub ${name}: ${quota.remaining}/${quota.limit} (${words.reset}: ${time(quota.resets_at)})`);
  }
  if (budgets.length) lines.push(`GitHub:\n${budgets.join('\n')}`);
  return lines;
}

/** Human text is escaped once at the Telegram HTML boundary; compact text stays untouched. */
export function humanDigest(message: DigestMessage, language: string, timezone?: string) {
  if (!message.digest) return escapeHtml(message.message);
  const words = labels(language);
  const report = message.digest;
  const time = (value: string) => localTime(value, language, timezone);
  const lines = report.sensors.flatMap(sensor => sensor.id === 'capacity' && sensor.status === 'observed'
    ? capacityLines(sensor.data as CapacitySnapshot, words, time)
    : sensor.id === 'board' && sensor.status === 'observed'
      ? [`${language.startsWith('ru') ? 'Задачи' : 'Board'}:\n${boardBrief(sensor.data as Parameters<typeof boardBrief>[0], language)}`]
      : sensor.id === 'host-load' && sensor.status === 'observed'
        ? [`${language.startsWith('ru') ? 'Нагрузка хоста' : 'Host load'}:\n${hostLoadBrief(sensor.data as Parameters<typeof hostLoadBrief>[0], sensor.thresholds)}`]
    : [renderSense({ ...report, sensors: [sensor] }).trim().replace(/ · act-now=(?:no|yes|unknown)$/, '').replaceAll(' · ', '; ')]);
  if (report.sensors.some(sensor => sensor.actNow)) lines.push(`⚠️ ${words.action}`);
  return `<b>${escapeHtml(`${words.title} · ${report.project}`)}</b>\n${escapeHtml(lines.join('\n\n'))}`;
}
