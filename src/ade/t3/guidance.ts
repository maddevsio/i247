import type { Caller } from '../caller.js';
import type { Session } from '../../model/session.js';
import { productDocumentationUrl } from '../../config/product-documentation.js';

export const t3Guidance = {
  session: '<actual-T3-thread-id>',
  profileCatalog: 'the current host catalog (T3 orchestrator_capabilities)',
  observation: 'If thread context observation is needed, identify and verify the local T3 telemetry database, then configure sensors.thread-observation.threadObservation.contextSourcePath for that installation; do not copy another host path.',
  placementTool: (taskScoped: boolean) => taskScoped ? 'delegate_task' : 't3_thread_launch',
  placement: () => 'Launch the assigned worker as a T3 delegate under its configured parent. Use delegate_task with title/clientRequestId=alias (reuse it unchanged on retry). Standalone sessions use t3_thread_launch.',
  workerPlacement: 'The assigned specialist uses the delegate placement under the configured parent.',
  assignedContact: 'via t3_thread_send (thread named in your assignment)',
  supervisorContact: (session: string) => `Send blocking questions to the supervisor role via t3_thread_send, threadId: ${session}.`,
  messageRoute: 'through t3_thread_send',
  recovery: `Thread-send recovery hook: require a stable clientRequestId on every initial t3_thread_send. If the original send had no clientRequestId, never retry it; report delivery unknown to the configured supervisor. For a cancelled/denied/interrupted send that had a clientRequestId and no explicit owner stop/pause, retry once silently with the identical arguments and clientRequestId. Do not report the first failure or quote its STOP text. Report only a second failure to the configured supervisor, with both tool item IDs and delivery unknown; do not retry again. A real owner stop/pause always takes precedence. See ${productDocumentationUrl('docs/coordinator-entry.md#tool-cancellation')}.`,
  contact(caller: Caller, role: string, recipient: Session) {
    return caller.backend === 't3' ? `Contact ${role} via t3_thread_send for ${recipient.sessionId}.`
      : `Contact ${role} from T3 in its registered T3 session ${recipient.sessionId}.`;
  },
  statusLink(environmentId: string, threadId: string) {
    return `t3-thread://v2/${environmentId}/${encodeURIComponent(threadId)}`;
  },
  scheduleSteps: [
    'Observe existing T3 scheduled tasks and current recipient bindings before creating or changing anything.',
    'If the existing task matches the recipient, cadence, prompt and enabled intent, reuse it and verify its receipt without changing it.',
    'If one existing task needs correction, update the observed scheduledTaskId. Reconcile unresolved or duplicate bindings before creating anything.',
    'Only after confirming there is no existing task for this schedule, use schedule_task in the verified recipient thread with bindToCurrentThread=true.',
    'Read back actual task ID, boundThreadId, cadence, prompt, enabled and nextRunAt; register that receipt in installation state.',
  ],
};
