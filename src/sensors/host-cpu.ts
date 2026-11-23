import { percentScale } from '../model/percent.js';
import { millisecondsPerSecond } from '../model/time-units.js';
import os from 'node:os';
import fs from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { storagePath } from '../platform/storage-path.js';

const idleCounterIndex = 3;
const ownerReadWrite = 0o600;

const counter = z.number().nonnegative();
const sampleSchema = z.object({
  host: z.string(), platform: z.string(), uptimeMs: counter,
  counters: z.array(z.object({ model: z.string(), times: z.tuple([counter, counter, counter, counter, counter]) })).min(1),
});
type Sample = z.infer<typeof sampleSchema>;

function samplePath() {
  const cache = process.env.XDG_CACHE_HOME;
  return join(storagePath(cache && isAbsolute(cache) ? cache : join(os.homedir(), '.cache')), 'host-cpu.json');
}

function utilization(previous: Sample, current: Sample) {
  if (previous.host !== current.host || previous.platform !== current.platform || previous.counters.length !== current.counters.length) return null;
  let idle = 0;
  let total = 0;
  for (const [index, cpu] of current.counters.entries()) {
    const before = previous.counters[index];
    if (cpu.model !== before.model) return null;
    for (const [field, value] of cpu.times.entries()) {
      const delta = value - before.times[field];
      if (delta < 0) return null;
      total += delta;
      if (field === idleCounterIndex) idle += delta;
    }
  }
  return total > 0 ? percentScale * (total - idle) / total : null;
}

/** Exclusive creation establishes ownership before cleanup of this one write artifact. */
function publishSample(path: string, current: Sample) {
  const temporary = `${path}.${process.pid}.tmp`;
  const descriptor = fs.openSync(temporary, 'wx', ownerReadWrite);
  try {
    try { fs.writeFileSync(descriptor, JSON.stringify(current)); }
    finally { fs.closeSync(descriptor); }
    fs.renameSync(temporary, path);
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* Already renamed, or cleanup unavailable; never touch another path. */ }
  }
}

/** One previous OS counter snapshot survives the existing short-lived sensor processes. */
export function hostCpu(cpus: os.CpuInfo[]) {
  const unknown = { cpuPercent: null, cpuIntervalMs: null };
  const parsed = sampleSchema.safeParse({ host: os.hostname(), platform: os.platform(), uptimeMs: os.uptime() * millisecondsPerSecond,
    counters: cpus.map(cpu => ({ model: cpu.model, times: cpu.times && [cpu.times.user, cpu.times.nice, cpu.times.sys, cpu.times.idle, cpu.times.irq] })) });
  if (!parsed.success) return unknown;
  const current = parsed.data;
  try {
    const path = samplePath();
    let previous: Sample | undefined;
    try { previous = sampleSchema.parse(JSON.parse(fs.readFileSync(path, 'utf8'))); } catch { /* First/missing/invalid sample is unknown. */ }
    fs.mkdirSync(dirname(path), { recursive: true });
    publishSample(path, current);
    if (!previous || current.uptimeMs <= previous.uptimeMs) return unknown;
    const cpuPercent = utilization(previous, current);
    return cpuPercent === null ? unknown : { cpuPercent, cpuIntervalMs: current.uptimeMs - previous.uptimeMs };
  } catch { return unknown; }
}
