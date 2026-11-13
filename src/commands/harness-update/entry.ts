import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, load: async () => { const owner = await import('../../cli/cli-runtime.js'); return context => owner.runCliRuntime(context); } });
