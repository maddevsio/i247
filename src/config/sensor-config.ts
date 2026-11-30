import { environmentReference } from './environment-reference.js';
import { z } from 'zod';
import type { FactoryConfig } from './config.js';
import { configProblem } from './config-diagnostics.js';

const observationTimeoutLimitMs = 1_200_000;
const routingLimit = 128;
const defaultWaitingMinutes = 20;

const role = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const observationTimeout = z.int().positive().max(observationTimeoutLimitMs);
const route = { enabled: z.boolean().default(true), recipients: z.array(role).min(1).max(routingLimit) };
const teamAdvice = z.strictObject({
  desiredProductive: z.int().nonnegative().meta({ operational: true }),
  workerRoles: z.array(role).min(1).max(routingLimit),
  routes: z.array(z.discriminatedUnion('condition', [
    z.strictObject({ ...route, condition: z.literal('confirmed-opportunity'), advice: z.literal('action-or-reason') }),
    z.strictObject({ ...route, condition: z.literal('uncertain-opportunity'), advice: z.literal('check-applicability') }),
    z.strictObject({ ...route, condition: z.literal('planning-need'), advice: z.literal('plan-independent-work') }),
    z.strictObject({ ...route, condition: z.literal('persistent-unhandled-opportunity'), advice: z.literal('escalate-unhandled') }),
  ])).max(routingLimit).meta({ operational: true }),
});

export const sensorConfigSchema = z.strictObject({
  enabled: z.boolean().default(true).describe('Enable this sensor.'),
  at: z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)).optional().describe('CLI verbs that print this sensor brief as a NOTICE at action time; never blocks the action.'),
  audience: z.array(z.string().min(1)).default([]).describe('Interested roles; empty means every role.'),
  timeoutMs: observationTimeout.optional().meta({ operational: true }).describe('Observation deadline in milliseconds for this sensor.'),
  briefing: z.strictObject({
    timeoutMs: observationTimeout.meta({ operational: true }).describe('Independent observation deadline for briefing.'),
  }).optional().describe('Select this sensor explicitly for briefing.'),
  waitingMinutes: z.number().nonnegative().default(defaultWaitingMinutes).meta({ operational: true }).describe('Flow waiting age in minutes; missing timestamps remain unknown.'),
  windowDays: z.number().positive().optional().meta({ operational: true }).describe('Delivery-waste observation window in days (default 1).'),
  topN: z.int().positive().optional().meta({ operational: true }).describe('Maximum ranked files from the conflicts sensor. If omitted, all ranked files are shown.'),
  historyDays: z.int().positive().optional().meta({ operational: true }).describe('Conflicts sensor history window in whole days (default 1).'),
  command: z.array(z.string().min(1)).min(1).optional().describe('Command argv producing a JSON object; executed without a shell in the project root.'),
  teamAdvice: teamAdvice.optional().describe('Board augmentation over supplied observations; desired productive workers is distinct from tasks.maxActive. Routes grant no execution authority.'),
  threadObservation: z.strictObject({
    workerRoles: z.array(z.string().regex(/^[a-z][a-z0-9_-]*$/)).default([]).describe('Opt-in delegated subjects; actual task/parent receipts determine their current owner route.'),
    queueWarningAt: z.int().positive().optional().meta({ operational: true }).describe('Pending T3 messages per recipient at which a complete queue observation shows advisory delivery guidance.'),
    freshnessMs: z.number().nonnegative().optional().describe('Maximum observation age; absent means point observation only.'),
    contextSourcePath: z.union([z.string().trim().min(1), environmentReference]).optional().describe('Caller-configured read-only provider telemetry source; no installation path default or inferred capability.'),
  }).optional().describe('Thread-observation settings; no effect on other sensors.'),
  thresholds: z.array(z.strictObject({
    path: z.string().min(1).describe('Dot-separated numeric data field. Host-load: load5 = five-minute runnable/waiting load (not percent), cpus = logical CPU count, cpuPercent = busy OS CPU counter delta percent (0–100) over cpuIntervalMs milliseconds; disk.availableBytes/disk.totalBytes = bytes, disk.availablePercent = percent available to the process at disk.observedAt for disk.path; null values never cross.'),
    above: z.number().describe('Signal when the observed value exceeds this threshold.'),
  })).default([]).meta({ operational: true }).describe('Act-now thresholds.'),
}).describe('Built-in overrides or a command sensor.');

export const defaultSensorTimeoutMs = 10000;
export type SensorConfig = z.infer<typeof sensorConfigSchema>;

/** Config reference checks only; runtime binding readbacks remain with the existing scheduler. */
export function validateTeamAdviceRecipients(config: FactoryConfig) {
  const settings = config.sensors?.board?.teamAdvice;
  if (!settings) return;
  const check = (value: string, path: string) => {
    if (!Object.hasOwn(config.roles, value) || !Object.hasOwn(config.topology.actors, value)) {
      configProblem(path, `Unknown team-advice role: ${value}`, 'A configured actor role ID', Object.keys(config.roles)[0]);
    }
  };
  settings.workerRoles.forEach((value, index) => check(value, `sensors.board.teamAdvice.workerRoles[${index}]`));
  settings.routes.forEach((entry, index) => entry.recipients.forEach((value, recipient) =>
    check(value, `sensors.board.teamAdvice.routes[${index}].recipients[${recipient}]`)));
  return settings;
}

export function teamAdviceSettings(config: FactoryConfig) {
  const settings = validateTeamAdviceRecipients(config);
  return config.sensors?.board?.enabled ? settings : undefined;
}
