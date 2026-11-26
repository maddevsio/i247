import { z } from 'zod';

export const supervisorOutcome = z.enum(['observed', 'blocked', 'unknown']);
const issueNumber = z.int().positive();
const payloads = z.discriminatedUnion('type', [
  z.object({ type: z.literal('observer-fact'), payload: z.object({
    factId: z.string().min(1), audience: z.string().min(1), load5: z.number().nullable(),
  }) }),
  z.object({ type: z.literal('supervisor-result'), payload: z.object({ issue: issueNumber, outcome: supervisorOutcome }) }),
  z.object({ type: z.literal('task-started'), payload: z.object({ issue: issueNumber, threadId: z.string().min(1) }) }),
]);

export type WorkflowEvent = z.input<typeof payloads>;
export const workflowNotification = payloads.and(z.object({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  version: z.literal(1),
  occurredAt: z.iso.datetime(),
  source: z.url({ protocol: /^https?$/ }),
}));
export type WorkflowNotification = z.infer<typeof workflowNotification>;

export function workflowNotificationText(event: WorkflowNotification) {
  switch (event.type) {
    case 'observer-fact':
      return `Host load observed for ${event.payload.audience}: load5 ${event.payload.load5 ?? 'unavailable'}.\n${event.source}`;
    case 'supervisor-result':
      return `Supervisor result for issue #${event.payload.issue}: ${event.payload.outcome}.\n${event.source}`;
    case 'task-started':
      return `Task #${event.payload.issue} started.\n${event.source}`;
  }
}
