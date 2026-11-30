import { configProblem } from './config-diagnostics.js';
import { z } from 'zod';
import { labelSchema as label } from './label.js';

// Node timers clamp larger delays to 1 ms; reject them instead.
const maximumTimerMilliseconds = 2147483647;
const milliseconds = z.int().positive().max(maximumTimerMilliseconds);
const timerDescriptions = {
  capacityReuseMs: "Successful capacity reuse age in milliseconds.",
  capacityFreshMs: "Fresh capacity observation age in milliseconds.",
  capacityHistoryMs: "Last-known capacity retention age in milliseconds.",
};
const timerFields = Object.fromEntries(Object.entries(timerDescriptions).map(([key, description]) => [key, milliseconds.describe(description)])) as { [Key in keyof typeof timerDescriptions]: typeof milliseconds };

export const defaultCiWait = { waitInitialMs: 15000, waitMaxMs: 60000, waitTimeoutMs: 1800000 };

export const ciWaitFields = {
  waitInitialMs: milliseconds.default(defaultCiWait.waitInitialMs).describe('Initial CLI delay and fixed T3 polling interval in milliseconds.'),
  waitMaxMs: milliseconds.default(defaultCiWait.waitMaxMs).describe('Maximum CLI polling delay after backoff in milliseconds.'),
  waitTimeoutMs: milliseconds.default(defaultCiWait.waitTimeoutMs).describe('CLI wait deadline and T3 polling budget in milliseconds.'),
};

/** Operating defaults; platform boundaries are enforced separately. */
export const policySchema = z.strictObject({
  ...timerFields,
  taskReadyLabel: label.describe("Ready task label."),
  taskWaitingLabel: label.describe("Dependency-waiting task label."),
  taskBacklogLabel: label.describe("Backlog task label."),
  decisionNotesCharacters: z.int().positive().describe("Maximum independent decision note characters."),
  taskInputBytes: z.int().positive().describe("Maximum task input UTF-8 bytes."),
});
export const defaultPolicy = {
  capacityReuseMs: 60000, capacityFreshMs: 300000, capacityHistoryMs: 3600000,
  taskReadyLabel: 'ready', taskWaitingLabel: 'waiting', taskBacklogLabel: 'backlog',
  decisionNotesCharacters: 16000, taskInputBytes: 60000,
} satisfies z.infer<typeof policySchema>;
export type Policy = z.infer<typeof policySchema>;

export function validatePolicy(policy: Policy, path = 'policy'): Policy {
  const stateLabels = [policy.taskReadyLabel, policy.taskWaitingLabel, policy.taskBacklogLabel];
  if (new Set(stateLabels.map(name => name.toLowerCase())).size !== stateLabels.length) configProblem(path, 'Task labels must differ', 'Distinct task labels (case-insensitive)', { taskReadyLabel: 'ready', taskWaitingLabel: 'waiting', taskBacklogLabel: 'backlog' });
  return policy;
}

/** GitHub label identity is case-insensitive; retain configured spelling for writes. */
export function taskLabelEqual(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}
