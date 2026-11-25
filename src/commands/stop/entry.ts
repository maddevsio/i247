import { registerCommand } from '../registration.js';

registerCommand({
  name: 'stop', order: 2, inputs: '[--config path]', permission: null,
  description: 'Persist STOP for the T3 workflow installation',
  load: async () => (await import('../../runtime/start-management.js')).stopInstallation,
});
