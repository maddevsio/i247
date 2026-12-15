import { registerCommand } from '../registration.js';

registerCommand({
  name: 'pr-create',
  inputs: '--role implementer --session actual-thread-id --issue N --head branch --title text [--format json]',
  description: 'Open a pull request for an assigned issue from an already-pushed repository branch',
  installation: true, globalOptions: true, releasedWriter: true, permission: 'work.submit', order: 29,
  load: async () => (await import('../../pr/create.js')).createTaskPull,
});
