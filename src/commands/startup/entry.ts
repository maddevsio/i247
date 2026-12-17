import { z } from 'zod';
import { registerCommand } from '../registration.js';

registerCommand({
  name: 'startup', order: 2, inputs: '[--config path] [--ade orca]', permission: null,
  fields: { ade: z.literal('orca').optional().describe('Inspect the local Orca runtime without asserting caller identity.') },
  description: 'Inspect configured roles and schedules and show how to start them',
  load: async () => (await import('../../onboarding/start.js')).runStart,
});
