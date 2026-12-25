import { z } from 'zod';
import { quotaSelectors } from '../../capacity/source-selection.js';
import { registerCommand } from '../registration.js';

registerCommand({
  name: 'sense', order: 37, inputs: '[--sensor id] [--role id] [--diagnostics] [--ade orca|t3] [--native] [--refresh]', installation: true, permission: null,
  fields: { ...quotaSelectors, diagnostics: z.boolean().optional().describe('Report per-sensor timing, GitHub accounting and outcome.') },
  description: 'Observe built-in and configured command sensors with act-now thresholds',
  load: async () => {
    const owner = await import('../../sensors/sense-cli.js');
    return owner.showSense;
  },
});
