import { z } from 'zod';

const milliseconds = z.number().int().positive().safe();
const label = z.string().trim().min(1).max(50);
/** Operating defaults; platform boundaries are enforced separately. */
export const policySchema = z.strictObject({
  ciWaitInitialMs: milliseconds.default(15000),
  ciWaitMaxMs: milliseconds.default(60000),
  ciWaitTimeoutMs: milliseconds.default(1800000),
  capacityReuseMs: milliseconds.default(60000),
  capacityFreshMs: milliseconds.default(300000),
  capacityHistoryMs: milliseconds.default(3600000),
  taskReadyLabel: label.default('ready'),
  taskWaitingLabel: label.default('waiting'),
  taskBacklogLabel: label.default('backlog'),
  decisionNotesCharacters: z.number().int().positive().max(60000).default(16000),
  taskInputBytes: z.number().int().positive().max(60000).default(60000),
});
export const defaultPolicy = policySchema.parse({});
export type Policy = z.infer<typeof policySchema>;

export function validatePolicy(policy: Policy): Policy {
  if (policy.ciWaitInitialMs > policy.ciWaitMaxMs) throw new Error('CI initial interval must not exceed maximum');
  if (new Set([policy.taskReadyLabel, policy.taskWaitingLabel, policy.taskBacklogLabel]).size !== 3) throw new Error('Task labels must differ');
  return policy;
}
