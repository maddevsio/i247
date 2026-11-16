import { z } from 'zod';
import { registerCommand } from '../registration.js';
registerCommand({
  name: 'init', order: 1, inputs: '[--project id] [--defaults]', permission: null,
  description: 'Generate a commented root i247.yaml after confirmation',
  fields: { defaults: z.boolean().optional(), project: z.string().regex(/^[a-z][a-z0-9_-]*$/).optional() },
  load: async () => (await import('../../onboarding/init.js')).runInit,
});
