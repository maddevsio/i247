import { z } from 'zod';
import { registerCommand } from '../registration.js';

registerCommand({
  name: 'startup', order: 2, inputs: '[--config path] [--ade t3|orca] [--orca-plan path]', permission: null,
  fields: { ade: z.enum(['t3', 'orca']).optional().describe('Select a local planning backend without asserting caller identity.'),
    'orca-plan': z.string().min(1).optional().describe('Read operator-approved Orca workspace targets and observed identities from JSON.') },
  description: 'Inspect configured roles and schedules and show how to start them (optional --ade t3|orca)',
  load: async () => (await import('../../onboarding/start.js')).runStart,
});
