import { z } from 'zod';
import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, fields: { check: z.boolean().optional() }, load: async () => { const owner = await import('../../cli/package-runtime.js'); return owner.runCliPackageRuntime; } });
