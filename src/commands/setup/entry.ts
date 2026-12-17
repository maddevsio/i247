import { registerCommand } from '../registration.js';

registerCommand({
  name: 'setup', order: 2, inputs: '[--config path]', permission: null,
  description: 'Prepare an installation and validate its configuration',
  load: async () => (await import('../../onboarding/setup.js')).runSetup,
});
