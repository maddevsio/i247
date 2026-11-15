import os from 'node:os';
import { z } from 'zod';

/** Kernel-maintained five-minute load, sampled once per observation. */
export const hostLoadSensor = {
  schema: z.object({ load5: z.number().nullable(), cpus: z.number() }),
  read: () => {
    const load = os.loadavg();
    return { load5: os.platform() === 'win32' ? null : load[1], cpus: os.cpus().length };
  },
};

export function hostLoadBrief(data: { load5: number | null; cpus: number }, thresholds: { above: number }[]) {
  const value = data.load5 === null ? 'unknown' : data.load5.toFixed(1);
  return `host load ${value} / ${data.cpus} CPU${thresholds.map(row => ` (above ${row.above})`).join('')}`;
}
