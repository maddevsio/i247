import { z } from 'zod';
import { registerCommand } from '../registration.js';
registerCommand({
  name: 'preflight', inputs: '[check] --role id --project id [--issue N] [--input-file checklist.md]',
  description: 'Render startup intent prompt, or check a checklist with check --input checklist.md',
  permission: null, order: 3,
  fields: { command: z.literal('check').optional() },
  load: async () => { const owner = await import('../../preflight/cli.js'); return owner.runPreflight; },
});
