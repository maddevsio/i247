import { quotaSelectors } from '../../capacity/source-selection.js';
import { registerCommand } from '../registration.js';
import metadata from './metadata.json' with { type: 'json' };
registerCommand({ ...metadata, fields: quotaSelectors, load: async () => { const owner = await import('../../cli/execution.js'); return owner.showCliCapacity; } });
