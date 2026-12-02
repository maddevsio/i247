import { z } from 'zod';
import { registerCommand } from '../registration.js';

registerCommand({
  name: 'start', order: 2, inputs: '[--config path] [--mode retry-acceptance|recover-decision --issue N --pr N --sha full-head] [--mode plan-queue-recovery|apply-queue-recovery --input-file manifest.json]', permission: null,
  fields: {
    mode: z.enum(['retry-acceptance', 'recover-decision', 'plan-queue-recovery', 'apply-queue-recovery']).optional(),
    'input-file': z.string().min(1).optional().describe('JSON manifest for stopped queue recovery.'),
  },
  description: 'Explicitly start the configured T3 management workflow or an acceptance retry',
  load: async () => async context => {
    if (context.values.mode === 'recover-decision') return (await import('../../runtime/recover-decision.js')).recoverDecision(context);
    if (context.values.mode === 'retry-acceptance') return (await import('../../runtime/retry-acceptance.js')).retryAcceptance(context);
    if (context.values.mode === 'plan-queue-recovery' || context.values.mode === 'apply-queue-recovery') {
      return (await import('../../runtime/plan-stopped-queue.js')).recoverStoppedQueue(context);
    }
    return (await import('../../runtime/start-management.js')).startManagement(context);
  },
});
