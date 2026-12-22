import { z } from 'zod';

const deliveryProjectionSchema = z.strictObject({
  strategy: z.enum(['serial', 'batch']).nullable(), mode: z.enum(['serial', 'batch']), batchMax: z.int().positive(),
});
const snapshotSchema = z.strictObject({ revision: z.string(), projection: deliveryProjectionSchema });
const recipient = z.strictObject({
  role: z.string(), threadId: z.string().nullable(),
  orcaSessionId: z.string().min(1).optional(),
});
const notice = z.strictObject({
  id: z.string(), revision: z.string(), role: z.string(),
  recipient: z.strictObject({ backend: z.literal('orca'), sessionId: z.string().min(1) }),
  requestId: z.string().min(1).optional(),
  admission: z.enum(['pending', 'accepted', 'refused', 'unknown']),
  turn: z.enum(['pending', 'succeeded', 'failed', 'unknown']),
});
export type OrcaNotice = z.infer<typeof notice>;
export const applicationStateSchema = z.strictObject({
  current: snapshotSchema.extend({ before: snapshotSchema.nullable(), recipient, rule: z.string() }),
  pending: z.array(recipient),
  orcaNotice: notice.optional(),
  supersededNotices: z.array(notice).optional(),
  latestConsumedRevision: z.string().nullable(),
});
export type ApplicationState = z.infer<typeof applicationStateSchema>;

