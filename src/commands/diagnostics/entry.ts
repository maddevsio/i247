import { z } from 'zod';
import { registerCommand } from '../registration.js';
registerCommand({
  name: 'diagnostics', order: 2, inputs: '[--config path] [--id schedule-id]', permission: null,
  fields: { id: z.string().min(1).optional().describe('Inspect one configured T3 schedule directly.') },
  description: 'Inspect startup state and report one next action without changing it',
  load: async () => (await import('../../onboarding/start.js')).runStart,
});
