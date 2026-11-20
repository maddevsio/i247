import { registerCommand } from '../registration.js';
registerCommand({
  name: 'diagnostics', order: 2, inputs: '[--config path]', permission: null,
  description: 'Inspect startup state and report one next action without changing it',
  load: async () => (await import('../../onboarding/start.js')).runStart,
});
