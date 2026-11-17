import { z } from 'zod';

const deliveryProjectionSchema = z.strictObject({
  strategy: z.enum(['serial', 'batch']).nullable(), mode: z.enum(['serial', 'batch']), batchMax: z.number().int().positive(),
});
const snapshotSchema = z.strictObject({ revision: z.string(), projection: deliveryProjectionSchema });
export const applicationStateSchema = z.strictObject({
  current: snapshotSchema.extend({ before: snapshotSchema.nullable(), recipient: z.strictObject({ role: z.string(), threadId: z.string().nullable() }), rule: z.string() }),
  pending: z.array(z.strictObject({ role: z.string(), threadId: z.string().nullable() })),
  latestConsumedRevision: z.string().nullable(),
});
export type ApplicationState = z.infer<typeof applicationStateSchema>;

