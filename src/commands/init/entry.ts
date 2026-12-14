import { z } from 'zod';
import { registerCommand } from '../registration.js';
registerCommand({
  name: 'init', order: 1, inputs: '[--draft] [--defaults]', permission: null,
  description: 'Print a commented i247.yaml draft or write it after confirmation',
  fields: { draft: z.boolean().optional(), defaults: z.boolean().optional() },
  load: async () => (await import('../../onboarding/init.js')).runInit,
});
