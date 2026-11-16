import { basename } from 'node:path';
import type { hostLoadHumanBrief } from '../sensors/host-load.js';

type Host = Parameters<typeof hostLoadHumanBrief>[0];

function cpuLine(data: Host, ru: boolean, unknown: string, number: (value: number) => string) {
  const percent = data.cpuPercent == null ? unknown : `${number(data.cpuPercent)}%`;
  const interval = data.cpuIntervalMs == null ? '' : ru
    ? ` за ${number(data.cpuIntervalMs / 1000)} с` : ` over ${number(data.cpuIntervalMs / 1000)} s`;
  return `CPU: ${percent}${interval} (${ru ? 'среднее' : 'average'})`;
}

/** Presentation only: decimal SI units, promoting a rounded 1000 to the next unit. */
export function hostDigest(data: Host, language: string, timezone?: string) {
  const ru = language.startsWith('ru');
  const unknown = ru ? 'неизвестно' : 'unknown';
  const number = (value: number) => new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(value);
  const units = ru ? ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'] : ['B', 'KB', 'MB', 'GB', 'TB'];
  const size = (value: number | null) => {
    if (value === null) return unknown;
    let unit = 0;
    while (value >= 999.95 && unit < units.length - 1) { value /= 1000; unit++; }
    return `${number(value)} ${units[unit]}`;
  };
  const lines = [ru ? 'Хост' : 'Host',
    `${ru ? 'Нагрузка (5 мин)' : 'Load (5m)'}: ${data.load5 === null ? unknown : number(data.load5)} / ${data.cpus} CPU`,
    cpuLine(data, ru, unknown, number)];
  if (data.disk) {
    const disk = data.disk;
    const stamp = new Intl.DateTimeFormat(language, { timeZone: timezone, day: '2-digit', month: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).format(new Date(disk.observedAt));
    lines.push(`${ru ? 'Диск' : 'Disk'} · ${basename(disk.path) || disk.path}`,
      `${ru ? 'Доступно' : 'Available'}: ${size(disk.availableBytes)} / ${size(disk.totalBytes)}`,
      `${disk.availablePercent === null ? unknown : number(disk.availablePercent) + '%'} ${ru ? 'доступно' : 'available'} · ${stamp}`);
  }
  return lines.join('\n');
}
