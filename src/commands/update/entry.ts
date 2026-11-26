import { z } from 'zod';
import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, fields: { ref: z.string().min(1).optional() }, load: async () => { const owner = await import('../../cli/cli-package-runtime.js'); return owner.runCliPackageRuntime; } });
