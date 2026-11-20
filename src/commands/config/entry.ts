import { z } from 'zod';
import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, fields: { native: z.boolean().optional() }, load: async () => { const owner = await import('../../cli/config-cli.js'); return owner.runConfigCli; } });
