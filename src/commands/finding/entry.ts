import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
import { localFindingFields } from '../../findings/local-input.js';
registerCommand({ ...metadata, fields: localFindingFields, load: async () => { const owner = await import('../../findings/finding.js'); return context => owner.runFinding(context.values, context.positionals, context.write); } });
