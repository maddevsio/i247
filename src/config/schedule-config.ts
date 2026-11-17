import { z } from 'zod';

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
