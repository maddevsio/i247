import { isAbsolute } from 'node:path';
import { z } from 'zod';

const nativeIdLimit = 16_000;
const nativeId = z.string().trim().min(1).max(nativeIdLimit);
const launchRef = z.strictObject({ id: nativeId, lookupId: nativeId.optional() });

export const sessionSchema = z.discriminatedUnion('backend', [
  z.strictObject({ backend: z.literal('t3'), sessionId: nativeId, launchRef: launchRef.optional() }),
  z.strictObject({
    backend: z.literal('orca'), sessionId: nativeId,
    surface: z.enum(['chat', 'terminal']), launchRef: launchRef.optional(),
  }),
]);

export type Session = z.infer<typeof sessionSchema>;

/** Legacy snapshots and observation-only imports retain their original T3 identity. */
export function normalizeSession(record: { threadId: string } | { session: Session }): Session {
  return 'session' in record ? record.session : { backend: 't3', sessionId: record.threadId };
}


export const orcaCheckoutSchema = z.strictObject({
  workCycle: z.int().positive(), sha: z.string().regex(/^[a-f0-9]{40}$/),
  checkout: nativeId.refine(isAbsolute), branch: nativeId.nullable(),
});
