import { z } from 'zod';
import { registerCommand } from '../registration.js';

registerCommand({
  name: 'sense', order: 37, inputs: '[--sensor id] [--role id] [--diagnostics]', installation: true, permission: null,
  fields: { diagnostics: z.boolean().optional().describe('Report per-sensor timing, GitHub accounting and outcome.') },
  description: 'Observe built-in and configured command sensors with act-now thresholds',
  load: async () => {
    const owner = await import('../../sensors/sense-cli.js');
    return owner.showSense;
  },
});
