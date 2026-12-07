import { percentScale } from '../model/percent.js';
import os from 'node:os';
import { z } from 'zod';
import { hostCpu } from './host-cpu.js';
import { hostDisk, hostDiskBrief, hostDiskSchema } from './host-disk.js';
import type { FactoryConfig } from '../config/config.js';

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
