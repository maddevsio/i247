import { z } from 'zod';

const findingTextLimit = 16_000;
const text = z.string().trim().min(1).max(findingTextLimit);
const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);
const source = z.strictObject({ reference: text, text, recordedAt: z.iso.datetime().nullable() });
const status = z.enum(['open', 'fixing', 'verifying', 'closed']);

/** Source text and event history remain evidence independently of the current lifecycle. */
export const localFindingSchema = z.strictObject({
  schemaVersion: z.literal(1), kind: z.literal('finding'), id,
  class: text, title: text, problem: text, status,
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
  sources: z.array(source), fixes: z.array(text),
  history: z.array(z.strictObject({
    at: z.iso.datetime(), type: z.enum(['created', 'occurrence', 'status', 'updated']),
    status, evidence: text, source: text,
  })).min(1),
  verification: z.strictObject({ at: z.iso.datetime(), evidence: text }).nullable(),
  nextVerification: text.nullable(),
});

/** Unknown is a recorded observation state, never an inferred actionable finding. */
export const localObservationSchema = z.strictObject({
  schemaVersion: z.literal(1), kind: z.literal('observation'), id,
  text, observedAt: z.iso.datetime().nullable(), recordedAt: z.iso.datetime(),
  classification: z.enum(['unknown', 'informational', 'actionable']),
  findings: z.array(id), sources: z.array(source),
});

export type LocalFinding = z.infer<typeof localFindingSchema>;
export type LocalObservation = z.infer<typeof localObservationSchema>;
