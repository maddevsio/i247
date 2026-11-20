import { percentScale } from '../model/percent.js';
import { bytesPerGigabyte } from '../model/byte-units.js';
import os from 'node:os';
import { z } from 'zod';
import { hostCpu } from './host-cpu.js';
import { hostDisk, hostDiskBrief, hostDiskSchema } from './host-disk.js';
import type { FactoryConfig } from '../config/config.js';
import { rendererCopy } from '../locales/renderer-copy.js';

/** Kernel-maintained five-minute load, sampled once per observation. */
export const hostLoadSensor = {
  schema: z.object({ load5: z.number().nullable(), cpus: z.number(), cpuPercent: z.number().min(0).max(percentScale).nullable(), cpuIntervalMs: z.number().positive().nullable(), disk: hostDiskSchema.optional() }),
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

type HostCopy = ReturnType<typeof rendererCopy>['host'];

function humanDisk(data: HostLoad['disk'], copy: HostCopy, number: (value: number | null) => string) {
  if (!data) return `${copy.diskFree} ${copy.unknown}`;
  const available = data.availableBytes === null ? null : data.availableBytes / bytesPerGigabyte;
  const total = data.totalBytes === null ? null : data.totalBytes / bytesPerGigabyte;
  const percent = data.availablePercent === null ? copy.unknown : `${number(data.availablePercent)}%`;
  return `${copy.diskFree} ${copy.diskSpace(number(available), number(total))} (${percent})`;
}

/** Human layout uses the acquired CPU/load/disk facts, without debug intervals or paths. */
export function hostLoadHumanBrief(data: HostLoad, language = 'en') {
  const copy = rendererCopy(language).host;
  const number = (value: number | null, digits = 0) => value == null ? copy.unknown
    : new Intl.NumberFormat(language, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  const cpu = data.cpuPercent == null ? copy.unknown : `${number(data.cpuPercent)}%`;
  return `CPU: ${cpu} · ${copy.load(number(data.load5, 1), data.cpus)}\n${humanDisk(data.disk, copy, number)}`;
}
