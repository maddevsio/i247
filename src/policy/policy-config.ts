import { z } from 'zod';
export const policiesSchema = z.strictObject({
  overrides: z.record(z.string(), z.strictObject({ enabled: z.boolean().optional(), params: z.record(z.string(), z.unknown()).optional() })).optional(),
}).describe('Built-in policy guidance overrides; tool checks remain authoritative.');
