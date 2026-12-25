import { minutesPerHour, secondsPerMinute } from '../model/time-units.js';
import { z } from 'zod';
import { readPromptFile } from './prompt-file.js';
import { configProblem } from './diagnostics.js';

const scheduleTextLimit = 16_000;
export const maximumIntervalSeconds = 31_536_000;
export const maximumDigestBudgetMs = 1_200_000;
const maximumReceiptAgeSeconds = 86_400;
const defaultObservationAgeSeconds = 900;

const text = z.string().trim().min(1).max(scheduleTextLimit);
const configuredPrompt = z.strictObject({
  kind: z.literal('prompt'),
  prompt: text.optional().describe('Inline prompt text. Use exactly one of prompt and file.'),
  file: z.string().min(1).optional().describe('Local UTF-8 prompt file, absolute or relative to the project root. Use exactly one of prompt and file.'),
}).refine(({ prompt, file }) => (prompt === undefined) !== (file === undefined), 'Specify exactly one of prompt and file')
  .meta({ examples: [{ kind: 'prompt', file: 'prompts/coordinator-tick.md' }] });
const role = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const promptContents = z.strictObject({ kind: z.literal('prompt'), prompt: text });
const sensorWork = z.strictObject({
  sensors: z.array(text).min(1),
  condition: z.enum(['threshold', 'changed']),
});
const interval = z.strictObject({ kind: z.literal('interval'), intervalSeconds: z.int().positive().max(maximumIntervalSeconds) });
const basicTiming = z.discriminatedUnion('kind', [
  interval,
  z.strictObject({ kind: z.literal('once'), at: z.iso.datetime() }),
]);
const timezone = z.string().min(1).refine(value => {
  if (/^[+-]/.test(value)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; }
  catch { return false; }
}, 'Expected an IANA time zone');
const calendarFields = { expression: z.string().min(1).max(scheduleTextLimit), timezone };
const cron = z.strictObject({ kind: z.literal('cron'), ...calendarFields,
  expression: calendarFields.expression.regex(/^\s*[^=\s]+(?:\s+[^=\s]+){4}\s*$/, 'Expected a five-field cron expression') });
const rrule = z.strictObject({ kind: z.literal('rrule'), ...calendarFields,
  expression: calendarFields.expression.regex(/^(?:RRULE:)?[A-Z]+=.+$/i, 'Expected RRULE fields') });
const timing = z.discriminatedUnion('kind', [...basicTiming.options, cron, rrule]);
export type CalendarTiming = z.infer<typeof cron | typeof rrule>;
const hoursPerDay = 24;
const daysPerWeek = 7;
export const orcaIntervalRestriction = 'Orca requires an elapsed interval expressible by one UTC cron trigger (whole minutes dividing an hour, whole hours dividing a day, or one week); Orca RRULE does not support interval multipliers';

export function orcaIntervalCron(seconds: number) {
  const minutes = seconds / secondsPerMinute;
  if (!Number.isInteger(minutes)) return;
  if (minutes < minutesPerHour && minutesPerHour % minutes === 0) return `*/${minutes} * * * *`;
  const hours = minutes / minutesPerHour;
  if (hours === 1) return '0 * * * *';
  if (hours === hoursPerDay) return '0 0 * * *';
  if (hours === hoursPerDay * daysPerWeek) return '0 0 * * 1';
  if (Number.isInteger(hours) && hoursPerDay % hours === 0) return `0 */${hours} * * *`;
}

const orcaCadence = interval.refine(({ intervalSeconds }) => orcaIntervalCron(intervalSeconds) !== undefined, orcaIntervalRestriction);

const declaration = {
  owner: role,
  audience: z.array(role).min(1).refine(values => new Set(values).size === values.length, 'Duplicate schedule audience'),
  timing: basicTiming,
  enabled: z.boolean().default(true),
  graceSeconds: z.int().nonnegative().max(maximumReceiptAgeSeconds).default(secondsPerMinute),
  observationMaxAgeSeconds: z.int().positive().max(maximumReceiptAgeSeconds).default(defaultObservationAgeSeconds),
};

const contextContents = z.strictObject({ kind: z.literal('context'), reference: role });
const t3Schedule = z.strictObject({ ...declaration, backend: z.literal('t3'), timing,
  contents: z.discriminatedUnion('kind', [promptContents, contextContents]) });
const sensorSchedule = z.strictObject({ ...declaration, backend: z.literal('i247'),
  digestBudgetMs: z.int().positive().max(maximumDigestBudgetMs).optional().describe('Maximum sensor collection time in milliseconds.'),
  delivery: z.enum(['queue', 'steer']).default('queue'), steerWhen: z.literal('urgent').optional(),
  contents: sensorWork.extend({ kind: z.literal('sensors') }) });
const orcaSchedule = z.strictObject({ ...declaration, backend: z.literal('orca'),
  audience: z.tuple([role]), timing: z.discriminatedUnion('kind', [orcaCadence, cron, rrule]), contents: promptContents });
const adeSchedule = orcaSchedule.extend({
  backend: z.literal('ade'),
  timing: z.discriminatedUnion('kind', [interval.extend({ intervalSeconds: interval.shape.intervalSeconds.min(secondsPerMinute) }), cron, rrule]),
});

const t3IntervalMinimum = 'T3 interval schedules require at least 60 seconds';
function validScheduleInterval(value: { backend: string; timing: z.infer<typeof timing> }) {
  return value.backend !== 't3' || value.timing.kind !== 'interval' || value.timing.intervalSeconds >= secondsPerMinute;
}

export const scheduleDeclarationSchema = z.discriminatedUnion('backend', [
  t3Schedule, sensorSchedule, orcaSchedule, adeSchedule,
]).refine(validScheduleInterval, t3IntervalMinimum);

const configuredSchedule = z.discriminatedUnion('backend', [
  t3Schedule.extend({ contents: z.discriminatedUnion('kind', [configuredPrompt, contextContents]) }),
  sensorSchedule,
  orcaSchedule.extend({ contents: configuredPrompt }),
  adeSchedule.extend({ contents: configuredPrompt }),
]).refine(validScheduleInterval, t3IntervalMinimum);
export type ScheduleDeclaration = z.infer<typeof scheduleDeclarationSchema>;

function filePrompt(root: string, id: string, file: string) {
  const field = `scheduling.schedules.${id}.contents.file`;
  const loaded = readPromptFile(root, field, file);
  const parsed = text.safeParse(loaded.text);
  if (!parsed.success) configProblem(field, `Invalid prompt text at ${JSON.stringify(loaded.path)}`,
    `UTF-8 text containing 1 to ${scheduleTextLimit} characters after trimming`, 'prompts/coordinator-tick.md');
  return parsed.data;
}

export type PortableDeclaration = Extract<ScheduleDeclaration, { backend: 'ade' }>;

export function transferSchedule(entry: ScheduleDeclaration): PortableDeclaration | undefined {
  const result = scheduleDeclarationSchema.safeParse({ ...entry, backend: 'ade' });
  if (result.success && result.data.backend === 'ade') return result.data;
}

export const scheduleDeclarationsSchema = z.record(role, scheduleDeclarationSchema);

export const schedulingSchema = z.strictObject({
  command: z.array(z.string().min(1)).min(1),
  alias: z.string().trim().min(1).default('[i247 scheduler · automation]').describe('Message prefix identifying the external sender.'),
  threads: z.record(z.string().min(1), z.string().min(1)).default({}).meta({ operational: true }).describe('Optional deliberate audience pins; absent roles resolve registered installation bindings.'),
  schedules: scheduleDeclarationsSchema,
}).describe('Native ADE prompt schedules, explicitly pinned T3 and Orca wakeups, and i247 sensor work; actual scheduler identities and observations belong in installation state.');

export const configuredSchedulingSchema = schedulingSchema.extend({
  command: z.union([z.literal('auto'), schedulingSchema.shape.command]).default('auto')
    .meta({ operational: true })
    .describe('Defaults to auto and uses standard T3 resolution when T3 is needed. An argv array overrides the T3 executable and prefix arguments.'),
  schedules: z.record(role, configuredSchedule),
});

/** Capture prompt text once at the configuration boundary. Backends receive the normal inline shape. */
export function materializeScheduling(root: string, scheduling: z.infer<typeof configuredSchedulingSchema> | undefined) {
  if (!scheduling) return undefined;
  const schedules = Object.fromEntries(Object.entries(scheduling.schedules).map<[string, unknown]>(([id, entry]) => {
    const contents = entry.contents;
    if (contents.kind !== 'prompt' || contents.file === undefined) return [id, entry];
    return [id, { ...entry, contents: { kind: 'prompt', prompt: filePrompt(root, id, contents.file) } }];
  }));
  const command = scheduling.command === 'auto' ? ['t3'] : scheduling.command;
  return { ...scheduling, command, schedules: scheduleDeclarationsSchema.parse(schedules) };
}
