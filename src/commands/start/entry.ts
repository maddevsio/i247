import { z } from 'zod';
import { registerCommand } from '../registration.js';

registerCommand({
  name: 'start', order: 2, inputs: '[--config path] [--mode retry-acceptance|recover-decision --issue N --pr N --sha full-head]', permission: null,
  fields: { mode: z.enum(['retry-acceptance', 'recover-decision']).optional().describe('Retry an existing T3 acceptance refusal or recover a paused decision checkpoint.') },
  description: 'Explicitly start the configured T3 management workflow or an acceptance retry',
  load: async () => async context => {
    if (context.values.mode === 'recover-decision') return (await import('../../runtime/recover-decision.js')).recoverDecision(context);
    if (context.values.mode === 'retry-acceptance') return (await import('../../runtime/retry-acceptance.js')).retryAcceptance(context);
    return (await import('../../runtime/start-management.js')).startManagement(context);
  },
});
