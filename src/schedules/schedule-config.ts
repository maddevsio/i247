import { z } from 'zod';

export const schedulingSchema = z.strictObject({
  command: z.array(z.string().min(1)).min(1).describe('T3 CLI executable and prefix argv.'),
  threads: z.record(z.string().min(1), z.string().min(1)).describe('Audience role to existing T3 thread ID.'),
  schedules: z.record(z.string().regex(/^[a-z][a-z0-9_-]*$/), z.strictObject({
    intervalSeconds: z.number().int().positive().describe('Minimum interval between observations.'),
    sensors: z.array(z.string().min(1)).min(1).describe('Existing sensor IDs to observe.'),
    audience: z.array(z.string().min(1)).min(1).describe('Roles receiving this digest.'),
    condition: z.enum(['threshold', 'changed']).describe('Send on entering act-now, or changed sensor data.'),
  })),
}).describe('One-pass external timer delivery; no daemon or automatic retries.');
