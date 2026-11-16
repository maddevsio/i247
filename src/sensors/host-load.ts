import os from 'node:os';
import { z } from 'zod';
import { hostCpu } from './host-cpu.js';
import { hostDisk, hostDiskBrief, hostDiskSchema } from './host-disk.js';
import type { FactoryConfig } from '../config/config.js';

/** Kernel-maintained five-minute load, sampled once per observation. */
export const hostLoadSensor = {
  schema: z.object({ load5: z.number().nullable(), cpus: z.number(), cpuPercent: z.number().min(0).max(100).nullable(), cpuIntervalMs: z.number().positive().nullable(), disk: hostDiskSchema.optional() }),
  read: (config?: FactoryConfig, project?: string) => {
    const load = os.loadavg();
    const cpus = os.cpus();
    return { ...(config && project ? { disk: hostDisk(config.projects[project].root) } : {}), ...hostCpu(cpus), load5: os.platform() === 'win32' ? null : load[1], cpus: cpus.length };
  },
};

type HostLoad = { load5: number | null; cpus: number; cpuPercent?: number | null; cpuIntervalMs?: number | null; disk?: z.infer<typeof hostDiskSchema> };

function cpuBrief(data: HostLoad, language = 'en') {
  const value = data.cpuPercent == null ? (language.startsWith('ru') ? 'неизвестно' : 'unknown') : data.cpuPercent.toFixed(1) + '%';
  return `; CPU: ${value}${data.cpuIntervalMs == null ? '' : ` / ${data.cpuIntervalMs} ms`}`;
}

export function hostLoadBrief(data: HostLoad, thresholds: { path: string; above: number }[]) {
  const value = data.load5 === null ? 'unknown' : data.load5.toFixed(1);
  return `host load ${value} (5m) / ${data.cpus} CPU${cpuBrief(data)}${thresholds.map(row => ` (${row.path} above ${row.above})`).join('')}${data.disk ? `; ${hostDiskBrief(data.disk)}` : ''}`;
}

/** Owner-facing line: localized decimal comma, short label with a colon. */
export function hostLoadHumanBrief(data: HostLoad, language = 'en') {
  const ru = language.startsWith('ru');
  const value = data.load5 === null
    ? (ru ? 'неизвестно' : 'unknown')
    : new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(data.load5);
  return `${ru ? 'Нагрузка (5 мин)' : 'Host load (5m)'}: ${value} / ${data.cpus} CPU${cpuBrief(data, language)}${data.disk ? `; ${hostDiskBrief(data.disk)}` : ''}`;
}
