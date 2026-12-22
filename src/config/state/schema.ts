import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { applicationStateSchema } from './application-schema.js';
import { scheduleDeclarationSchema } from '../schedule-config.js';
import { orcaCheckoutSchema, sessionSchema } from '../../model/session.js';
export const persistedLimits = {
  stateTextLimit: 16_000,
  ownedPathLimit: 4_096,
  schedulerIdLimit: 256,
  scheduleRecipientLimit: 128,
  scheduleReceiptLimit: 128,
  pendingObligationLimit: 1_024,
  migrationHistoryLimit: 128,
  resolutionReceiptLimit: 128,
  snapshotFileLimit: 100_000,
};

const text = z.string().trim().min(1).max(persistedLimits.stateTextLimit);
/** Reject record keys the JSON-schema parser would otherwise silently discard. */
const safeRecordInput = z.unknown().refine(
  input => !input || typeof input !== 'object' || !Object.keys(input).some(key => key.trim() === '__proto__'),
  'Unsupported prototype metadata key; preserve the original record and correct its explicit source',
);

export const handoverRecordSchema = z.object({
  role: z.string().trim().min(1), session: z.string().trim().min(1),
  recordedAt: z.iso.datetime(), text,
});

const keyedText = safeRecordInput.pipe(z.record(text, text));

const ownedPath = z.string().min(1).max(persistedLimits.ownedPathLimit).refine(path => !isAbsolute(path) && path.split(/[\\/]/).every(part => part.length > 0 && part !== '.' && part !== '..'), 'Owned path must stay inside the managed directory');
export const bindingPlacementSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('standalone'), role: text }),
  z.strictObject({ kind: z.literal('delegate'), role: text, parentRole: text, parentThreadId: text, task: text,
    orca: orcaCheckoutSchema.optional(),
  }),
]);
export const bindingReceiptSchema = z.discriminatedUnion('kind', [
  bindingPlacementSchema.options[0].extend({ session: sessionSchema.optional() }),
  bindingPlacementSchema.options[1].extend({ session: sessionSchema.optional() }),
]);
export type BindingPlacement = z.infer<typeof bindingPlacementSchema>;
const bindingMetadata = {
  source: text, observedAt: z.iso.datetime(), status: z.enum(['registered', 'stale']),
  placement: bindingPlacementSchema.optional(),
};
const legacyBinding = z.strictObject({ ...bindingMetadata, threadId: text });
export const legacyBindingRecords = safeRecordInput.pipe(z.record(text, legacyBinding));
const binding = z.union([
  legacyBinding,
  z.strictObject({ ...bindingMetadata, threadId: z.never().optional(), session: sessionSchema }),
]);
/** Actual backend readbacks only. Desired declarations do not establish these facts. */
export const scheduleObservationSchema = z.strictObject({
  installationId: z.uuid(), scheduleId: z.string().regex(/^[a-z][a-z0-9_-]*$/),
  backend: z.enum(['t3', 'i247', 'orca']), schedulerId: z.string().trim().min(1).max(persistedLimits.schedulerIdLimit),
  configAdeOverride: z.literal(true).optional(),
  orcaCli: text.refine(isAbsolute).optional(),
  processInstance: text.optional(),
  invocation: z.strictObject({
    launcher: text.refine(isAbsolute),
    lastAttemptSha: z.string().regex(/^[a-f0-9]{40}$/).optional(),
  }).optional(),
  observedAt: z.iso.datetime(), source: text,
  availability: z.enum(['observed', 'unavailable']), enabled: z.boolean().nullable(), nextRunAt: z.iso.datetime().nullable(),
  ownerSession: text.nullable(), recipients: keyedText.refine(value => Object.keys(value).length <= persistedLimits.scheduleRecipientLimit, 'Schedule recipient bound exceeded'),
  acceptedRevision: text.nullable(), timing: scheduleDeclarationSchema.options[0].shape.timing.nullable(),
  contents: z.union([scheduleDeclarationSchema.options[0].shape.contents, scheduleDeclarationSchema.options[1].shape.contents]).nullable(),
  lastAttempt: z.strictObject({ at: z.iso.datetime(), result: z.enum(['success', 'failed', 'unknown']) }).optional(),
  completedAt: z.iso.datetime().optional(), obligationId: text.optional(),
}).refine(value => value.backend !== 'i247' || /^[1-9][0-9]*$/.test(value.schedulerId), 'i247 scheduler identity must be an actual PID')
  .refine(value => value.contents === null || (value.backend === 'i247' ? value.contents.kind === 'sensors' : value.contents.kind !== 'sensors'), 'Backend receipt contents are incompatible');
export type ScheduleObservation = z.infer<typeof scheduleObservationSchema>;
export const coreStateSchema = z.strictObject({
  schemaVersion: z.literal(1),
  lifecycle: z.enum(['initialized', 'uninitialized']).default('initialized'),
  installation: z.strictObject({ id: z.uuid(), project: text, root: text, directory: text, config: text.nullable().default(null) }),
  application: applicationStateSchema.optional(),
  configuration: z.strictObject({ desired: text.nullable(), accepted: keyedText }),
  ownerProfiles: z.strictObject({
    required: z.literal(true).optional(),
    approval: z.strictObject({
      assignments: safeRecordInput.pipe(z.record(text, z.strictObject({
        provider: text, model: text, effort: text.nullable(), options: z.record(z.string(), z.unknown()),
      }))),
      source: text, recordedAt: z.iso.datetime(),
    }).optional(),
  }).optional(),
  bindings: safeRecordInput.pipe(z.record(text, binding)),
  schedules: safeRecordInput.pipe(z.record(text, scheduleObservationSchema)).refine(value => Object.keys(value).length <= persistedLimits.scheduleReceiptLimit, 'Schedule receipt bound exceeded').optional(),
  recovery: z.strictObject({ status: z.enum(['unknown', 'operator-reconciled']), source: text, at: z.iso.datetime().nullable(), hold: z.boolean().default(true) }).default({ status: 'unknown', source: 'External obligations have not been reconciled', at: null, hold: true }),
  stop: z.strictObject({ active: z.boolean(), source: text }).nullable(),
  pending: z.array(z.strictObject({ id: text, source: text, obligation: text })).max(persistedLimits.pendingObligationLimit),
  handovers: safeRecordInput.pipe(z.record(text, handoverRecordSchema.extend({ source: text }))),
  issueFacts: safeRecordInput.pipe(z.record(z.url(), z.json())).optional(),
  issueCreations: safeRecordInput.pipe(z.record(text, z.strictObject({ issue: z.int().positive().nullable() }))).optional(),
  migration: z.array(z.strictObject({ source: text, digest: text, importedAt: z.iso.datetime(), bindings: keyedText.optional() })).max(persistedLimits.migrationHistoryLimit),
  resolutions: safeRecordInput.pipe(z.record(text, z.strictObject({ id: text, source: text, obligation: text, disposition: z.enum(['observed-resolved', 'handed-off']), evidence: text, at: z.iso.datetime() }))).refine(records => Object.keys(records).length <= persistedLimits.resolutionReceiptLimit, 'Resolution receipt bound exceeded').optional(),
  restoration: z.strictObject({ source: text, files: z.array(ownedPath).max(persistedLimits.snapshotFileLimit) }).optional(),
  relocation: z.strictObject({ from: text, to: text, config: text }).optional(),
  maintenance: z.strictObject({ selection: z.enum(['all', 'handovers', 'bindings']), snapshot: text, phase: z.enum(['snapshot', 'apply']), files: z.array(ownedPath).max(persistedLimits.snapshotFileLimit) }).optional(),
  guards: safeRecordInput.pipe(z.record(text, z.strictObject({ pid: z.int().positive(), processInstance: text.optional(), source: text, observedAt: z.iso.datetime() }))),
});
export type CoreState = z.infer<typeof coreStateSchema>;
