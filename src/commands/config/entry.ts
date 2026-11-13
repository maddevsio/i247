import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, load: async () => { const owner = await import('../../config/config-cli.js'); return context => owner.runConfigCli(context); } });
