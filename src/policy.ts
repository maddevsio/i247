import { z } from 'zod';

// Node timers clamp larger delays to 1 ms; reject them instead.
const maximumTimerMilliseconds = 2147483647;
const milliseconds = z.number().int().positive().max(maximumTimerMilliseconds);
const label = z.string().trim().min(1).max(50).regex(/^[^,\r\n]+$/);
/** Operating defaults; platform boundaries are enforced separately. */
export const policySchema = z.strictObject({
  ciWaitInitialMs: milliseconds.describe("Initial read-only CI polling delay in milliseconds."),
  ciWaitMaxMs: milliseconds.describe("Maximum CI polling delay in milliseconds."),
  ciWaitTimeoutMs: milliseconds.describe("Read-only CI wait deadline in milliseconds."),
  capacityReuseMs: milliseconds.describe("Successful capacity reuse age in milliseconds."),
  capacityFreshMs: milliseconds.describe("Fresh capacity observation age in milliseconds."),
  capacityHistoryMs: milliseconds.describe("Last-known capacity retention age in milliseconds."),
  taskReadyLabel: label.describe("Ready task label."),
  taskWaitingLabel: label.describe("Dependency-waiting task label."),
  taskBacklogLabel: label.describe("Backlog task label."),
  decisionNotesCharacters: z.number().int().positive().safe().describe("Maximum independent decision note characters."),
  taskInputBytes: z.number().int().positive().safe().describe("Maximum task input UTF-8 bytes."),
});
export const defaultPolicy = {
  ciWaitInitialMs: 15000, ciWaitMaxMs: 60000, ciWaitTimeoutMs: 1800000,
  capacityReuseMs: 60000, capacityFreshMs: 300000, capacityHistoryMs: 3600000,
  taskReadyLabel: 'ready', taskWaitingLabel: 'waiting', taskBacklogLabel: 'backlog',
  decisionNotesCharacters: 16000, taskInputBytes: 60000,
} satisfies z.infer<typeof policySchema>;
export type Policy = z.infer<typeof policySchema>;

export function validatePolicy(policy: Policy): Policy {
  if (policy.ciWaitInitialMs > policy.ciWaitMaxMs) throw new Error('CI initial interval must not exceed maximum');
  if (new Set([policy.taskReadyLabel, policy.taskWaitingLabel, policy.taskBacklogLabel].map(name => name.toLowerCase())).size !== 3) throw new Error('Task labels must differ');
  return policy;
}

/** GitHub label identity is case-insensitive; retain configured spelling for writes. */
export function taskLabelEqual(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}
