import { configProblem } from './diagnostics.js';
import { z } from 'zod';
import { labelSchema as label } from './label.js';

// Node timers clamp larger delays to 1 ms; reject them instead.
const maximumTimerMilliseconds = 2147483647;
const milliseconds = z.int().positive().max(maximumTimerMilliseconds);
const timerDescriptions = {
  ciWaitInitialMs: "Initial read-only CI polling delay in milliseconds.",
  ciWaitMaxMs: "Maximum CI polling delay in milliseconds.",
  ciWaitTimeoutMs: "Read-only CI wait deadline in milliseconds.",
  capacityReuseMs: "Successful capacity reuse age in milliseconds.",
  capacityFreshMs: "Fresh capacity observation age in milliseconds.",
  capacityHistoryMs: "Last-known capacity retention age in milliseconds.",
};
const timerFields = Object.fromEntries(Object.entries(timerDescriptions).map(([key, description]) => [key, milliseconds.describe(description)])) as { [Key in keyof typeof timerDescriptions]: typeof milliseconds };

/** Operating defaults; platform boundaries are enforced separately. */
export const policySchema = z.strictObject({
  ...timerFields,
  labelPrefix: z.string().regex(/^[a-z0-9][a-z0-9_-]*:$/i).optional().describe("Cooperative GitHub label namespace, ending in a colon."),
  taskReadyLabel: label.describe("Ready task label."),
  taskWaitingLabel: label.describe("Dependency-waiting task label."),
  taskBacklogLabel: label.describe("Backlog task label."),
  decisionNotesCharacters: z.int().positive().describe("Maximum independent decision note characters."),
  taskInputBytes: z.int().positive().describe("Maximum task input UTF-8 bytes."),
});
export const defaultPolicy = {
  ciWaitInitialMs: 15000, ciWaitMaxMs: 60000, ciWaitTimeoutMs: 1800000,
  capacityReuseMs: 60000, capacityFreshMs: 300000, capacityHistoryMs: 3600000,
  taskReadyLabel: 'ready', taskWaitingLabel: 'waiting', taskBacklogLabel: 'backlog',
  decisionNotesCharacters: 16000, taskInputBytes: 60000,
} satisfies z.infer<typeof policySchema>;
export type Policy = z.infer<typeof policySchema>;

export function validatePolicy(policy: Policy, path = 'policy'): Policy {
  if (policy.ciWaitInitialMs > policy.ciWaitMaxMs) configProblem(`${path}.ciWaitInitialMs`, 'CI initial interval must not exceed maximum', `An interval at most ${policy.ciWaitMaxMs} ms`, policy.ciWaitMaxMs);
  const stateLabels = [policy.taskReadyLabel, policy.taskWaitingLabel, policy.taskBacklogLabel];
  if (new Set(stateLabels.map(name => name.toLowerCase())).size !== stateLabels.length) configProblem(path, 'Task labels must differ', 'Distinct task labels (case-insensitive)', { taskReadyLabel: 'ready', taskWaitingLabel: 'waiting', taskBacklogLabel: 'backlog' });
  return policy;
}

/** GitHub label identity is case-insensitive; retain configured spelling for writes. */
export function taskLabelEqual(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}
