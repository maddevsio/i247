import { projectThreadObservation } from '../../../src/sensors/thread-observation/observation.js';
import { snapshot } from '../../sensors/thread-observation/fixtures.js';

export const workerNow = Date.parse('2030-01-01T12:00:00Z');

/** Runtime facts pass through the owning projection; token telemetry is deliberately unavailable. */
export function workerSubject(role: string, threadId: string, running = true, pendingRequestCount = 0) {
  const input = snapshot();
  input.context = null; input.queue = null; input.questions = null;
  input.subject = { ...input.subject, role, threadId };
  Object.assign(input.runtime!.thread, { threadId, activeRunId: running ? 'run-' + threadId : null, status: running ? 'running' : 'completed', pendingRequestCount });
  return { subjectRole: role, worker: true, binding: { threadId, stateStatus: 'available', mismatch: false },
    actionable: pendingRequestCount > 0, recipientRole: 'coordinator', recipientThreadId: 'thread-c', brief: 'Controlled worker observation',
    observation: projectThreadObservation(input) };
}
