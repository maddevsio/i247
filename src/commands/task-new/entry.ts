import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, load: async () => { const owner = await import('../../task/task-new.js'); return context => owner.runTaskNew(context.values, context.positionals, context.write); } });
