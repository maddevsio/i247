import { z } from 'zod';
import { registerCommand } from '../registration.js';
registerCommand({
  name: 'init', order: 1, inputs: '[--defaults] [--t3-project value --t3-environment value]', permission: null,
  description: 'Generate a commented root i247.yaml after confirmation',
  fields: {
    defaults: z.boolean().optional(),
    't3-project': z.string().trim().min(1).optional().describe('T3 project selector for a workflow installation.'),
    't3-environment': z.string().trim().min(1).optional().describe('ID of the selected T3 environment.'),
  },
  load: async () => (await import('../../onboarding/init.js')).runInit,
});
