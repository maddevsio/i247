import { registerCommand } from '../registration.js';

registerCommand({
  name: 'sense', order: 37, inputs: '[--sensor id] [--role id]', installation: true, permission: null,
  description: 'Observe built-in and configured command sensors with act-now thresholds',
  load: async () => {
    const owner = await import('../../sensors/sense-cli.js');
    return owner.showSense;
  },
});
