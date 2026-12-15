import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, hidden: true, load: async () => { const owner = await import('../../cli/runtime.js'); return owner.runCliRuntime; } });
