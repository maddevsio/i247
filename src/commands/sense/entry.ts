import { registerCommand } from '../registration.js';

registerCommand({
  name: 'sense', order: 37, inputs: '--project id [--sensor id] [--role id]', permission: null,
  description: 'Observe built-in and configured command sensors with act-now thresholds',
  load: async () => {
    const owner = await import('../../sensors/sense-cli.js');
    return owner.showSense;
  },
});
