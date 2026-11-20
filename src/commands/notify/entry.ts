import { z } from 'zod';
import { registerCommand } from '../registration.js';

registerCommand({
  name: 'notify', order: 39, inputs: '--role id --session actual-thread-id --to owner --text text', installation: true, permission: null,
  fields: { to: z.literal('owner'), text: z.string().trim().min(1) },
  description: 'Send an explicit message to the owner through configured notification channels',
  load: async () => {
    const owner = await import('../../notifications/notify-cli.js');
    return owner.notifyCli;
  },
});
