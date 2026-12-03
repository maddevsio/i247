import { z } from 'zod';
import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, fields: { inventory: z.boolean().optional(), command: z.enum(['read', 'record']).default('read') }, load: async () => { const owner = await import('../../cli/cli-read.js'); return owner.showHandover; } });
