import { secondsPerMinute } from '../model/time-units.js';
import { z } from 'zod';

const scheduleTextLimit = 16_000;
export const maximumIntervalSeconds = 31_536_000;
export const maximumDigestBudgetMs = 1_200_000;
const maximumReceiptAgeSeconds = 86_400;
const defaultObservationAgeSeconds = 900;

const text = z.string().trim().min(1).max(scheduleTextLimit);
const role = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const promptContents = z.strictObject({ kind: z.literal('prompt'), prompt: text });
const sensorWork = z.strictObject({
  sensors: z.array(text).min(1),
  condition: z.enum(['threshold', 'changed']),
});
const interval = z.strictObject({ kind: z.literal('interval'), intervalSeconds: z.int().positive().max(maximumIntervalSeconds) });
const timing = z.discriminatedUnion('kind', [
  interval,
  z.strictObject({ kind: z.literal('once'), at: z.iso.datetime() }),
]);
const orcaCadence = interval.refine(({ intervalSeconds }) => {
  const minutes = intervalSeconds / secondsPerMinute;
  return Number.isInteger(minutes) && secondsPerMinute % minutes === 0;
}, 'Orca requires an interval in whole minutes that evenly divides an hour');

export function orcaIntervalCron(seconds: number) {
  const minutes = seconds / secondsPerMinute;
  return minutes === secondsPerMinute ? '0 * * * *' : `*/${minutes} * * * *`;
}

const declaration = {
  owner: role,
  audience: z.array(role).min(1).refine(values => new Set(values).size === values.length, 'Duplicate schedule audience'),
  timing,
  enabled: z.boolean().default(true),
  graceSeconds: z.int().nonnegative().max(maximumReceiptAgeSeconds).default(secondsPerMinute),
  observationMaxAgeSeconds: z.int().positive().max(maximumReceiptAgeSeconds).default(defaultObservationAgeSeconds),
};

/** Canonical declarations; the existing sensor runner is switched at its explicit integration boundary. */
export const scheduleDeclarationSchema = z.discriminatedUnion('backend', [
  z.strictObject({ ...declaration, backend: z.literal('t3'), contents: z.discriminatedUnion('kind', [
    promptContents,
    z.strictObject({ kind: z.literal('context'), reference: role }),
  ]) }),
  z.strictObject({ ...declaration, backend: z.literal('i247'),
    digestBudgetMs: z.int().positive().max(maximumDigestBudgetMs).optional().describe('Maximum sensor collection time in milliseconds.'),
    delivery: z.enum(['queue', 'steer']).default('queue'), steerWhen: z.literal('urgent').optional(),
    contents: sensorWork.extend({ kind: z.literal('sensors') }) }),
  z.strictObject({ ...declaration, backend: z.literal('orca'),
    audience: z.tuple([role]), timing: orcaCadence,
    contents: promptContents }),
  z.strictObject({ ...declaration, backend: z.literal('ade'),
    audience: z.tuple([role]), timing: orcaCadence,
    contents: promptContents }),
]).refine(value => value.backend !== 't3' || value.timing.kind !== 'interval' || value.timing.intervalSeconds >= secondsPerMinute,
  'T3 interval schedules require at least 60 seconds');
export type ScheduleDeclaration = z.infer<typeof scheduleDeclarationSchema>;

export type PortableDeclaration = Extract<ScheduleDeclaration, { backend: 'ade' }>;

export function transferSchedule(entry: ScheduleDeclaration): PortableDeclaration | undefined {
  const result = scheduleDeclarationSchema.safeParse({ ...entry, backend: 'ade' });
  if (result.success && result.data.backend === 'ade') return result.data;
}

export const scheduleDeclarationsSchema = z.record(role, scheduleDeclarationSchema);

export const schedulingSchema = z.strictObject({
  command: z.array(z.string().min(1)).min(1).meta({ operational: true }).describe('T3 CLI executable and prefix argv; bare t3 resolves through PATH then ~/.t3/bin/t3.'),
  alias: z.string().trim().min(1).default('[i247 scheduler · automation]').describe('Message prefix identifying the external sender.'),
  threads: z.record(z.string().min(1), z.string().min(1)).default({}).meta({ operational: true }).describe('Optional deliberate audience pins; absent roles resolve registered installation bindings.'),
  schedules: scheduleDeclarationsSchema,
}).describe('Native ADE prompt schedules, explicitly pinned T3 and Orca wakeups, and i247 sensor work; actual scheduler identities and observations belong in installation state.');
