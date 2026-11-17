import { z } from 'zod';
import { registerCommand } from '../registration.js';
registerCommand({ name: 'state', order: 2, permission: null,
  inputs: '<subcommand> [--config path] [--project id] [--role id --session actual-thread-id] [--key selection --value confirmation --text provenance --apply]',
  description: 'Inspect managed installation state; explicit initialization, binding, clean/reset preview/apply, restore and export.',
  fields: { command: z.enum(['status', 'check', 'initialize', 'bind', 'guard', 'reconcile', 'resume', 'clean', 'reset', 'restore', 'export', 'migrate', 'relocate', 'import']), apply: z.boolean().optional() },
  load: async () => { const owner = await import('../../state/state-cli.js'); return owner.runStateCli; },
});
