import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, load: async () => { const owner = await import('../../adr/adr-cli.js'); return context => owner.runAdrCli(context); } });
