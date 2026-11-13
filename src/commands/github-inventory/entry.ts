import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, load: async () => { const owner = await import('../../github/github-inventory.js'); return context => owner.showGithubInventory(context); } });
