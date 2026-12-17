import { registerCommand } from '../registration.js';
registerCommand({
  name: 'hello', order: 2, inputs: '[--config path]', permission: null,
  description: 'Find the next setup or startup command',
  load: async () => (await import('../../onboarding/hello.js')).runHello,
});
