import { z } from 'zod';

export const sensorConfigSchema = z.strictObject({
  enabled: z.boolean().default(true).describe('Enable this sensor.'),
  at: z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)).optional().describe('CLI verbs that print this sensor brief as a NOTICE at action time; never blocks the action.'),
  audience: z.array(z.string().min(1)).default([]).describe('Interested roles; empty means every role.'),
  waitingMinutes: z.number().finite().nonnegative().default(20).meta({ operational: true }).describe('Flow waiting age in minutes; missing timestamps remain unknown.'),
  windowDays: z.number().finite().positive().optional().meta({ operational: true }).describe('Delivery-waste observation window in days (default 1).'),
  command: z.array(z.string().min(1)).min(1).optional().describe('Command argv producing a JSON object; executed without a shell in the project root.'),
  threadObservation: z.strictObject({
    workerRoles: z.array(z.string().regex(/^[a-z][a-z0-9_-]*$/)).default([]).describe('Opt-in delegated subjects; actual task/parent receipts and owning coordinator routing remain required.'),
    freshnessMs: z.number().finite().nonnegative().optional().describe('Maximum observation age; absent means point observation only.'),
    contextSourcePath: z.string().trim().min(1).optional().describe('Caller-configured read-only provider telemetry source; no installation path default or inferred capability.'),
  }).optional().describe('Thread-observation settings; no effect on other sensors.'),
  thresholds: z.array(z.strictObject({
    path: z.string().min(1).describe('Dot-separated numeric data field. Host-load: load5 = five-minute runnable/waiting load (not percent), cpus = logical CPU count, cpuPercent = busy OS CPU counter delta percent (0–100) over cpuIntervalMs milliseconds; disk.availableBytes/disk.totalBytes = bytes, disk.availablePercent = percent available to the process at disk.observedAt for disk.path; null values never cross.'),
    above: z.number().finite().describe('Signal when the observed value exceeds this threshold.'),
  })).default([]).meta({ operational: true }).describe('Act-now thresholds.'),
}).describe('Built-in overrides or a command sensor.');

export type SensorConfig = z.infer<typeof sensorConfigSchema>;
