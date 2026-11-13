import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, load: async () => { const owner = await import('../../bootstrap/owner-report.js'); return context => owner.showOwnerReport(context); } });
