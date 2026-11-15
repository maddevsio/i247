import { z } from 'zod';
import { registerCommand } from '../registration.js';

registerCommand({
  name: 'schedule', order: 38, inputs: '<command> --project id [--dry-run]', permission: null,
  fields: { command: z.literal('run') },
  description: 'Run one configured sensor delivery pass for an external timer',
  load: async () => {
    const owner = await import('../../schedules/schedule-cli.js');
    return owner.runScheduleCli;
  },
});
