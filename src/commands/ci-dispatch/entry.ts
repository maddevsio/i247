import { z } from 'zod';
import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, fields: { lane: z.enum(['ordinary', 'candidate']).optional().describe('Runner lane; delivery is reserved for the selected delivery candidate.') }, load: async () => { const owner = await import('../../cli/cli-ci.js'); return owner.dispatchCliCi; } });
