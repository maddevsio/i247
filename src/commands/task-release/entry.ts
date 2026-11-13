import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, load: async () => { const owner = await import('../../cli/verb-cli.js'); return context => owner.runVerbCommand(context.command, context.values as Record<string, string | undefined>, context.positionals, context.write); } });
