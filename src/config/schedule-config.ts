import { z } from 'zod';

const text = z.string().trim().min(1).max(16000);
const role = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const sensorWork = z.strictObject({
  sensors: z.array(text).min(1),
  condition: z.enum(['threshold', 'changed']),
});
const timing = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('interval'), intervalSeconds: z.number().int().positive().max(31536000) }),
  z.strictObject({ kind: z.literal('once'), at: z.iso.datetime() }),
]);
const declaration = {
  owner: role,
  audience: z.array(role).min(1).refine(values => new Set(values).size === values.length, 'Duplicate schedule audience'),
  timing,
  enabled: z.boolean().default(true),
  graceSeconds: z.number().int().nonnegative().max(86400).default(60),
  observationMaxAgeSeconds: z.number().int().positive().max(86400).default(900),
};

/** Canonical declarations; the existing sensor runner is switched at its explicit integration boundary. */
export const scheduleDeclarationSchema = z.discriminatedUnion('backend', [
  z.strictObject({ ...declaration, backend: z.literal('t3'), contents: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('prompt'), prompt: text }),
    z.strictObject({ kind: z.literal('context'), reference: role }),
  ]) }),
  z.strictObject({ ...declaration, backend: z.literal('i247'), contents: sensorWork.extend({ kind: z.literal('sensors') }) }),
]).refine(value => value.backend !== 't3' || value.timing.kind !== 'interval' || value.timing.intervalSeconds >= 60,
  'T3 interval schedules require at least 60 seconds');
export type ScheduleDeclaration = z.infer<typeof scheduleDeclarationSchema>;

export function parseScheduleDeclarations(input: unknown, roles: readonly string[], contexts: readonly string[]) {
  return z.record(role, scheduleDeclarationSchema).superRefine((entries, context) => {
    for (const [id, entry] of Object.entries(entries)) {
      for (const selected of [entry.owner, ...entry.audience]) if (!roles.includes(selected)) {
        context.addIssue({ code: 'custom', path: [id], message: `Unknown schedule role: ${selected}` });
      }
      if (entry.backend === 't3' && entry.contents.kind === 'context' && !contexts.includes(entry.contents.reference)) {
        context.addIssue({ code: 'custom', path: [id, 'contents'], message: `Unknown configured context: ${entry.contents.reference}` });
      }
    }
  }).parse(input);
}

export const schedulingSchema = z.strictObject({
  command: z.array(z.string().min(1)).min(1).meta({ operational: true }).describe('T3 CLI executable and prefix argv; bare t3 resolves through PATH then ~/.t3/bin/t3.'),
  alias: z.string().trim().min(1).default('[i247 scheduler · automation]').describe('Message prefix identifying the external sender.'),
  threads: z.record(z.string().min(1), z.string().min(1)).default({}).meta({ operational: true }).describe('Optional deliberate audience pins; absent roles resolve registered installation bindings.'),
  schedules: z.record(z.string().regex(/^[a-z][a-z0-9_-]*$/), z.strictObject({
    intervalSeconds: z.number().int().positive().describe('Minimum interval between observations.'),
    sensors: z.array(z.string().min(1)).min(1).describe('Existing sensor IDs to observe.'),
    audience: z.array(z.string().min(1)).min(1).describe('Roles receiving this digest.'),
    condition: z.enum(['threshold', 'changed']).describe('Send on entering act-now, or changed sensor data.'),
  })),
}).describe('Sensor digest delivery for schedule run or loop; uncertain sends require explicit reconciliation.');
