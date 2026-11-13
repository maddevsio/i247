import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, load: async () => { const owner = await import('../../task/task-edit.js'); return context => owner.runTaskEdit(context.values, context.positionals, context.write); } });
