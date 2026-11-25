import { registerCommand } from '../registration.js';

registerCommand({
  name: 'start', order: 2, inputs: '[--config path]', permission: null,
  description: 'Explicitly start the configured T3 management workflow',
  load: async () => (await import('../../runtime/start-management.js')).startManagement,
});
