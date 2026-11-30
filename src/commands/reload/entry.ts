import { registerCommand } from '../registration.js';

registerCommand({
  name: 'reload', order: 2, inputs: '[--config path]', permission: null,
  description: 'Apply the compatible host-load threshold for the next T3 management passes',
  load: async () => (await import('../../runtime/reload-management.js')).reloadManagement,
});
