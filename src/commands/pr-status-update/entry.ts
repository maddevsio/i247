import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, load: async () => { const owner = await import('../../github/github-cli.js'); return context => owner.runGithubCommand(context.command, context.values as Record<string, string | undefined>, context.positionals, context.write); } });
