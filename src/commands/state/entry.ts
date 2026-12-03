import { z } from 'zod';
import { registerCommand } from '../registration.js';
import { bindingPlacementSchema } from '../../config/state/state-schema.js';
registerCommand({ name: 'state', order: 2, installation: true, permission: null,
  inputs: '<subcommand> [--config path] [--role id --session actual-thread-id] [--key selection --value confirmation --text provenance --apply --placement json] [--pr number --sha full-sha]',
  description: 'Inspect managed installation state; explicit initialization, binding, clean/reset/restore preview/apply export and archived work receipts.',
  fields: { command: z.enum(['status', 'check', 'initialize', 'bind', 'guard', 'reconcile', 'stop', 'resume', 'clean', 'reset', 'restore', 'export', 'relocate', 'import', 'work-import', 'work-read']), apply: z.boolean().optional(),
    placement: z.union([bindingPlacementSchema, z.string().min(1)]).optional().describe('state bind only: observed host placement receipt as an object in JSON input, or JSON-encoded flag value. Caller identity remains in trusted role/session flags.'),
  },
  load: async () => { const owner = await import('../../state/state-cli.js'); return owner.runStateCli; },
});
