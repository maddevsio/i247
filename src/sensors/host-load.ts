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
    return { ...(config && project ? { disk: hostDisk(config.root) } : {}), ...hostCpu(cpus), load5: os.platform() === 'win32' ? null : load[1], cpus: cpus.length };
  },
};

type HostLoad = { load5: number | null; cpus: number; cpuPercent?: number | null; cpuIntervalMs?: number | null; disk?: z.infer<typeof hostDiskSchema> };

function cpuBrief(data: HostLoad) {
  const value = data.cpuPercent == null ? 'unknown' : data.cpuPercent.toFixed(1) + '%';
  return `; CPU: ${value}${data.cpuIntervalMs == null ? '' : ` / ${data.cpuIntervalMs} ms`}`;
}

export function hostLoadBrief(data: HostLoad, thresholds: { path: string; above: number }[]) {
  const value = data.load5 === null ? 'unknown' : data.load5.toFixed(1);
  return `host load ${value} (5m) / ${data.cpus} CPU${cpuBrief(data)}${thresholds.map(row => ` (${row.path} above ${row.above})`).join('')}${data.disk ? `; ${hostDiskBrief(data.disk)}` : ''}`;
}

function humanNumber(value: number | null | undefined, language: string, digits = 0) {
  return value == null ? language.startsWith('ru') ? 'неизвестно' : 'unknown'
    : new Intl.NumberFormat(language, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

function humanDisk(data: HostLoad['disk'], language: string) {
  const ru = language.startsWith('ru');
  const label = ru ? 'Диск: свободно' : 'Disk: free';
  if (!data) return `${label} ${humanNumber(null, language)}`;
  const available = data.availableBytes === null ? null : data.availableBytes / 1e9;
  const total = data.totalBytes === null ? null : data.totalBytes / 1e9;
  const percent = data.availablePercent === null ? humanNumber(null, language) : `${humanNumber(data.availablePercent, language)}%`;
  return `${label} ${humanNumber(available, language)} ${ru ? 'из' : 'of'} ${humanNumber(total, language)} ${ru ? 'ГБ' : 'GB'} (${percent})`;
}

/** Human layout uses the acquired CPU/load/disk facts, without debug intervals or paths. */
export function hostLoadHumanBrief(data: HostLoad, language = 'en') {
  const ru = language.startsWith('ru');
  const cpu = data.cpuPercent == null ? humanNumber(null, language) : `${humanNumber(data.cpuPercent, language)}%`;
  return `CPU: ${cpu} · ${ru ? 'Нагрузка за 5 мин' : 'Load over 5m'}: ${humanNumber(data.load5, language, 1)} ${ru ? 'на' : 'on'} ${data.cpus} CPU\n${humanDisk(data.disk, language)}`;
}
