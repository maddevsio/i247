import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, load: async () => { const owner = await import('../../cli/cli-execution.js'); return context => owner.verifyCliRevision(context); } });
