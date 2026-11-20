import { registerCommand } from '../registration.js';
registerCommand({
  name: 'hello', order: 2, inputs: '[--config path]', permission: null,
  description: 'Guide agent setup for a target repository without writing',
  load: async () => (await import('../../onboarding/hello.js')).runHello,
});
