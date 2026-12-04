import { registerCommand } from '../registration.js';
import { acEvidenceOption } from '../../cli/ac-evidence-option.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, fields: { 'ac-evidence': acEvidenceOption }, load: async () => { const owner = await import('../../cli/verb-cli.js'); return context => owner.runVerbCommand(context.command, context.values as Record<string, string | undefined>, context.positionals, context.write); } });
